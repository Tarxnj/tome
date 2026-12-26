import type { AuthOperationOptions, Credential, CredentialInfo, CredentialStore } from "@tome/ai";
import type { SqliteDatabase } from "@tome/spine/sqlite";
import { keyFingerprint, openWorkspaceKey } from "./workspace-key.js";
import { SecretBox } from "../security.js";
import { Type } from "typebox";
import { Check } from "typebox/value";

/** Validate the original workspace key before recording its identity, including on a first upgrade. */
export async function openHostKey(db: SqliteDatabase, root: string) {
	await db.exec(
		"CREATE TABLE IF NOT EXISTS tome_app_key_identity(id INTEGER PRIMARY KEY CHECK(id=1), fingerprint TEXT NOT NULL)",
	);
	const expected = await db.get<{ fingerprint: string }>("SELECT fingerprint FROM tome_app_key_identity WHERE id=1");
	const saved = expected
		? undefined
		: await db.get<{ value: string }>(`
		SELECT payload_enc AS value FROM tome_app_credentials
		UNION ALL SELECT api_key_enc FROM tome_app_custom_providers WHERE api_key_enc IS NOT NULL
		UNION ALL SELECT env_enc FROM tome_app_mcp_servers WHERE env_enc IS NOT NULL
		UNION ALL SELECT auth_token_enc FROM tome_app_a2a_peers WHERE auth_token_enc IS NOT NULL
		UNION ALL SELECT private_key FROM tome_app_push_keys LIMIT 1`);
	const key = openWorkspaceKey(root, !expected && !saved);
	const marker = keyFingerprint(key);
	if (expected && expected.fingerprint !== marker)
		throw new Error(
			"The key in master.key does not match this workspace. Restore the original key file or keychain reference.",
		);
	if (saved) {
		try {
			new SecretBox(key).decrypt(saved.value);
		} catch {
			throw new Error("Could not unlock existing credentials. Check the original master.key before upgrading.");
		}
	}
	if (!expected) await db.run("INSERT INTO tome_app_key_identity VALUES(1,?)", marker);
	return key;
}

const credentialSchema = Type.Union([
	Type.Object({
		type: Type.Literal("api_key"),
		key: Type.Optional(Type.String()),
		env: Type.Optional(Type.Record(Type.String(), Type.String())),
	}),
	Type.Object({ type: Type.Literal("oauth"), access: Type.String(), refresh: Type.String(), expires: Type.Number() }),
]);
function checkCredential(value: unknown): Credential {
	if (!Check(credentialSchema, value)) throw new TypeError("Invalid credential");
	return value;
}

/** Stores provider credentials using the workspace database. */
export class SqliteCredentialStore implements CredentialStore {
	readonly #sqlite: SqliteDatabase;
	readonly #secrets: SecretBox;
	readonly #pending = new Map<string, Promise<unknown>>();

	constructor(sqlite: SqliteDatabase, secrets: SecretBox) {
		this.#sqlite = sqlite;
		this.#secrets = secrets;
	}

	#enqueue<T>(providerId: string, fn: () => Promise<T>, options?: AuthOperationOptions): Promise<T> {
		const signal = options?.signal;
		const prior = this.#pending.get(providerId) ?? Promise.resolve();
		const task = prior.then(() => {
			signal?.throwIfAborted();
			return fn();
		});
		const tail = task.catch(() => {});
		this.#pending.set(providerId, tail);
		void tail.then(() => {
			if (this.#pending.get(providerId) === tail) this.#pending.delete(providerId);
		});
		if (!signal) return task;
		return new Promise<T>((resolve, reject) => {
			const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
			if (signal.aborted) {
				onAbort();
				return;
			}
			signal.addEventListener("abort", onAbort, { once: true });
			task.then(
				(value) => {
					signal.removeEventListener("abort", onAbort);
					resolve(value);
				},
				(error) => {
					signal.removeEventListener("abort", onAbort);
					reject(error);
				},
			);
		});
	}

	async read(providerId: string, options?: AuthOperationOptions): Promise<Credential | undefined> {
		options?.signal?.throwIfAborted();
		const row = await this.#sqlite.get<{ credential_type: string; payload_enc: string }>(
			"SELECT credential_type,payload_enc FROM tome_app_credentials WHERE provider_id = ?",
			providerId,
		);
		if (!row) return undefined;
		try {
			const credential = checkCredential(JSON.parse(this.#secrets.decrypt(row.payload_enc)));
			if (row.credential_type !== credential.type) throw new TypeError("Credential kind mismatch");
			return credential;
		} catch {
			throw new Error(
				"Cannot read the saved credential. Check the keychain or restore the original master.key. If the credential is damaged, remove it before reconnecting.",
			);
		}
	}

	async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
		options?.signal?.throwIfAborted();
		const rows = await this.#sqlite.all<{ provider_id: string; credential_type: string }>(
			"SELECT provider_id, credential_type FROM tome_app_credentials ORDER BY provider_id ASC",
		);
		return rows.map(({ provider_id, credential_type }) => {
			if (credential_type !== "api_key" && credential_type !== "oauth")
				throw new TypeError("Invalid stored credential type");
			return { providerId: provider_id, type: credential_type };
		});
	}

	modify(
		providerId: string,
		fn: (current: Credential | undefined) => Promise<Credential | undefined>,
		options?: AuthOperationOptions,
	): Promise<Credential | undefined> {
		return this.#enqueue(
			providerId,
			async () => {
				const before = await this.read(providerId, options);
				const next = await fn(before);
				options?.signal?.throwIfAborted();
				if (next !== undefined) {
					const encrypted = this.#secrets.encrypt(JSON.stringify(checkCredential(next)));
					await this.#sqlite.run(
						`INSERT INTO tome_app_credentials (provider_id, credential_type, payload_enc, updated_at)
						 VALUES (?, ?, ?, ?)
						 ON CONFLICT(provider_id) DO UPDATE SET
							credential_type = excluded.credential_type,
							payload_enc = excluded.payload_enc,
							catalog_enc = NULL,
							updated_at = excluded.updated_at`,
						providerId,
						next.type,
						encrypted,
						new Date().toISOString(),
					);
				}
				return next ?? before;
			},
			options,
		);
	}

	delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
		return this.#enqueue(
			providerId,
			async () => {
				await this.#sqlite.run("DELETE FROM tome_app_credentials WHERE provider_id = ?", providerId);
			},
			options,
		);
	}
}
