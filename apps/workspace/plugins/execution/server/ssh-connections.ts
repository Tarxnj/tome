import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync, watchFile, unwatchFile } from "node:fs";
import { join, posix, win32 } from "node:path";
import { SshMachine, sshFingerprint } from "@tome/environments/node";
import { ManagedMachineSchema, MachineSecretSchema, readSchema, type ManagedMachine } from "@tome/shared";
import { Type, type Static } from "typebox";
import type { SecretBox } from "../../../src/security.js";

const record = Type.Object(
	{ summary: ManagedMachineSchema, hostKey: Type.String(), authentication: MachineSecretSchema },
	{ additionalProperties: false },
);
export type SshRecord = Static<typeof record>;
const records = Type.Array(record, { maxItems: 128 });
const roots = Type.Record(Type.String(), Type.String({ minLength: 1, maxLength: 4096 }));
type Active = { row: SshRecord; target: SshMachine; stop: AbortController };
export function remoteFolder(value: string) {
	if (/[\p{Cc}]/u.test(value)) throw new Error("Invalid remote workspace folder.");
	if (value.startsWith("/")) return posix.resolve(value);
	if (/^[a-z]:[\\/]/i.test(value)) return win32.resolve(value).replaceAll("\\", "/");
	throw new Error("Use an absolute folder on the remote computer.");
}
function aliases() {
	return (process.env.TOME_MACHINES ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter(Boolean);
}

function connect(row: SshRecord): Active {
	const { machine: host, hostname, port, user, worker, fingerprint } = row.summary;
	if (sshFingerprint(row.hostKey) !== fingerprint) throw new Error("Saved SSH host identity changed.");
	const stop = new AbortController();
	const target = new SshMachine({
		host,
		connection: { hostname, port, user, hostKey: row.hostKey, authentication: row.authentication },
		worker,
		signal: stop.signal,
	});
	return { row, target, stop };
}

// The host is the only writer. Session processes recheck this local, encrypted
// file on access and watch for revocation while a managed target is in use.
export class SshConnections {
	readonly path: string;
	readonly #active = new Map<string, Active>();
	#secrets?: SecretBox;
	#stamp = "";
	#watching = false;
	#closed = false;
	constructor(
		dataDir: string,
		readonly isolated: boolean,
	) {
		this.path = join(dataDir, "ssh-connections");
	}
	unlock(secrets: SecretBox) {
		if (!this.isolated) this.#secrets = secrets;
	}
	#changed = () => {
		try {
			this.#reload();
		} catch {
			process.emitWarning("SSH settings could not be refreshed. Configured connections have been closed.");
		}
	};
	#drop() {
		for (const item of this.#active.values()) item.stop.abort();
		this.#active.clear();
		this.#stamp = "";
		if (this.#watching) {
			unwatchFile(this.path, this.#changed);
			this.#watching = false;
		}
	}
	close() {
		this.#closed = true;
		this.#drop();
	}
	#reload() {
		if (!this.#secrets || this.#closed) return;
		try {
			const info = lstatSync(this.path, { throwIfNoEntry: false, bigint: true });
			if (!info) {
				if (this.#active.size) this.#drop();
				return;
			}
			if (!info.isFile() || info.nlink !== 1n || info.size > 16n * 1024n * 1024n)
				throw new Error("Invalid local SSH settings.");
			const stamp = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
			if (this.#stamp === stamp) return;
			const rows = readSchema(records, JSON.parse(this.#secrets.decrypt(readFileSync(this.path, "utf8"))));
			const keep = new Set<string>();
			for (const row of rows) {
				const { machine, id } = row.summary;
				if (keep.has(machine)) throw new Error("Duplicate SSH machine.");
				keep.add(machine);
				const prior = this.#active.get(machine);
				if (prior?.row.summary.id === id) continue;
				prior?.stop.abort();
				this.#active.set(machine, connect(row));
			}
			for (const [machine, item] of this.#active)
				if (!keep.has(machine)) {
					item.stop.abort();
					this.#active.delete(machine);
				}
			if (this.#active.size && !this.#watching) {
				watchFile(this.path, { interval: 500, persistent: false }, this.#changed);
				this.#watching = true;
			} else if (!this.#active.size) this.#drop();
			this.#stamp = stamp;
		} catch (cause) {
			this.#drop();
			throw new Error("Unlock or repair the SSH settings on this host.", { cause });
		}
	}
	#save(next: SshRecord[]) {
		if (!this.#secrets || this.#closed) throw new Error("SSH setup unavailable.");
		const cipher = this.#secrets.encrypt(JSON.stringify(readSchema(records, next)));
		if (cipher.length > 16 * 1024 * 1024) throw new Error("SSH settings exceed the host limit.");
		const file = `${this.path}.${randomUUID()}`;
		try {
			writeFileSync(file, cipher, { mode: 0o600, flag: "wx", flush: true });
			renameSync(file, this.path);
		} finally {
			rmSync(file, { force: true });
		}
		this.#reload();
	}
	add(row: SshRecord) {
		if (this.targets().has(row.summary.machine)) throw new Error("Machine name already in use.");
		this.#save([...this.#active.values()].map((item) => item.row).concat(row));
	}
	forget(machine: string, id: string) {
		this.#reload();
		if (this.#active.get(machine)?.row.summary.id !== id) throw new Error("Reload the machine list.");
		this.#save(
			[...this.#active.values()].filter((item) => item.row.summary.machine !== machine).map((item) => item.row),
		);
	}
	summaries(): ManagedMachine[] {
		this.#reload();
		return [...this.#active.values()].map((item) => item.row.summary);
	}
	managed(machine: string) {
		this.#reload();
		return this.#active.get(machine)?.row.summary;
	}
	root(machine?: string) {
		if (!machine || this.isolated) return;
		const managed = this.managed(machine);
		if (managed) return managed.folder;
		if (!process.env.TOME_MACHINE_ROOTS) return;
		const configured = readSchema(roots, JSON.parse(process.env.TOME_MACHINE_ROOTS));
		const root = Object.hasOwn(configured, machine) ? configured[machine] : undefined;
		return root ? remoteFolder(root) : undefined;
	}
	targets() {
		const result = new Map<string, SshMachine>();
		if (this.isolated || this.#closed) return result;
		this.#reload();
		for (const host of aliases())
			result.set(
				host,
				new SshMachine({
					host,
					...(process.env.TOME_SSH_CONFIG !== undefined && { config: process.env.TOME_SSH_CONFIG }),
				}),
			);
		for (const [machine, { target }] of this.#active) {
			if (result.has(machine)) throw new Error("A saved machine conflicts with an SSH alias. Choose a unique name.");
			result.set(machine, target);
		}
		return result;
	}
}
