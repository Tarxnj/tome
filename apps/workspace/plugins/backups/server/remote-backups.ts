import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Type, type Static } from "typebox";
import {
	downloadRemoteReplica,
	pruneRemoteReplicas,
	remoteReplicaKey,
	type ReplicaObjectStore,
	writeRemoteReplica,
} from "@tome/kit/backup/node";
import { readStableFile } from "@tome/kit/files";
import { parseJson } from "@tome/kit/json";
import {
	readSchema,
	BackupScheduleSchema,
	RemoteBackupDestinationSchema,
	type RemoteBackupAction,
	type RemoteBackupConnection,
	type RemoteBackupStatus,
} from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import { readWorkspaceKey } from "../../../src/storage/workspace-key.js";
import { SecretBox } from "../../../src/security.js";
import { systemErrorCode } from "../../../src/system-error.js";
import { recoverySnapshot, persistBackupOptions, type SnapshotDetails } from "./continuous.js";
import { useBackupStore } from "./remote-destination.js";

const preferencesSchema = Type.Object(
	{
		writer: Type.String({ minLength: 1 }),
		setup: Type.Union([
			Type.Null(),
			Type.Object(
				{ destination: RemoteBackupDestinationSchema, schedule: BackupScheduleSchema, secrets: Type.String() },
				{ additionalProperties: false },
			),
		]),
	},
	{ additionalProperties: false },
);
const secretsSchema = Type.Object(
	{
		key: Type.String(),
		password: Type.Optional(Type.String()),
		recoverySettings: Type.Optional(Type.String({ minLength: 1 })),
	},
	{ additionalProperties: false },
);

async function checkRecoverySettings(store: ReplicaObjectStore, signal: AbortSignal, expected?: string) {
	const record = await store.read("recovery-key", 1024, signal);
	const settings = record && Buffer.from(record).toString("base64");
	if (!settings || (expected && expected !== settings))
		throw new Error(
			"Remote recovery settings are missing or changed. Reconnect the original folder and check its recovery-key file.",
		);
	return settings;
}

export async function remoteBackups(db: TomeDb, options?: { checkIntervalMs?: number; now?: () => number }) {
	const path = join(db.dataDir, "remote-recovery.json");
	const secrets = new SecretBox(readWorkspaceKey(db.dataDir));

	const now = options?.now ?? Date.now;
	let preference: Static<typeof preferencesSchema> = { writer: randomUUID(), setup: null };
	let status: RemoteBackupStatus = { enabled: false, running: false };
	try {
		preference = readSchema(preferencesSchema, parseJson((await readStableFile(path, 1)).toString()));
	} catch (error) {
		if (systemErrorCode(error) !== "ENOENT")
			status.error = "Review remote-recovery.json on the host. Remote backups could not start.";
	}
	async function persist(next: typeof preference) {
		await persistBackupOptions(path, next);
		preference = next;
	}
	function configured() {
		const setup = preference.setup;
		if (!setup) throw new Error("Set up a remote backup destination first.");
		const secret = readSchema(secretsSchema, parseJson(secrets.decrypt(setup.secrets)));
		const key = Buffer.from(secret.key, "base64");
		if (key.length !== 32 || key.toString("base64") !== secret.key)
			throw new Error("The saved remote backup key is invalid.");
		const destination = setup.destination;
		const connection: RemoteBackupConnection =
			destination.kind === "ssh" ? { destination } : { destination, password: secret.password ?? "" };
		return { connection, key, schedule: setup.schedule, recoverySettings: secret.recoverySettings };
	}
	let pending: Promise<RemoteBackupStatus> | undefined;
	let closed = false;
	let due = 0;
	const stopping = new AbortController();
	async function apply(action: RemoteBackupAction) {
		const signal = stopping.signal;
		signal.throwIfAborted();
		if (action.action === "disable") {
			await persist({ writer: preference.writer, setup: null });
			status = { enabled: false, running: false };
			return;
		}
		if (action.action === "schedule") {
			if (!preference.setup) throw new Error("Set up a remote backup destination first.");
			await persist({ ...preference, setup: { ...preference.setup, schedule: action.schedule } });
			status = { ...status, schedule: action.schedule };
			due = now() + action.schedule.intervalMinutes * 60000;
			return;
		}
		if (action.action === "enable" && preference.setup)
			throw new Error("Turn off remote backups before changing the destination.");
		const current = { ...status };
		status = { ...status, running: true };
		try {
			const currentSetup = action.action === "enable" ? action : configured();
			const connection = currentSetup.connection;
			await useBackupStore(db, connection, signal, action.action === "enable", async (store) => {
				const key =
					"key" in currentSetup
						? currentSetup.key
						: await remoteReplicaKey(store, currentSetup.passphrase, { create: true, signal });
				const expected = "key" in currentSetup ? currentSetup.recoverySettings : undefined;
				const settings = await checkRecoverySettings(store, signal, expected);
				if ("passphrase" in currentSetup) {
					const recovered = await remoteReplicaKey(store, currentSetup.passphrase, { signal });
					if (!key.equals(recovered))
						throw new Error("The remote folder changed the recovery-key file. Choose another backup folder.");
				}
				if (action.action === "verify") {
					if (action.revision !== status.revision)
						throw new Error("The saved revision changed. Check the latest remote backup.");
					const directory = await mkdtemp(join(db.backupsDir, ".remote-verify-"));
					try {
						const item = await downloadRemoteReplica({
							store,
							key,
							directory,
							revision: action.revision,
							signal,
						});
						if (item.writer !== preference.writer || item.origin !== db.dataDir)
							throw new Error("Unexpected remote backup source.");
						await checkRecoverySettings(store, signal, settings);
						status = { ...current, verifiedAt: now() };
						if (current.error) status.error = "The last save failed. Choose Back up now to save recent changes.";
					} finally {
						await rm(directory, { recursive: true, force: true });
					}
					return;
				}
				if (action.action === "enable") await persist(preference);
				const details: SnapshotDetails = {};
				const schedule = currentSetup.schedule;
				const info = await writeRemoteReplica({
					store,
					key,
					writer: preference.writer,
					origin: db.dataDir,
					stagingDirectory: db.backupsDir,
					files: recoverySnapshot(db, details, db.backupsDir),
					signal,
				});
				await checkRecoverySettings(store, signal, settings);
				await pruneRemoteReplicas({
					store,
					key,
					writer: preference.writer,
					keep: schedule.keep,
					stagingDirectory: db.backupsDir,
					signal,
				});
				if (!expected)
					await persist({
						writer: preference.writer,
						setup: {
							destination: connection.destination,
							schedule,
							secrets: secrets.encrypt(
								JSON.stringify({
									key: key.toString("base64"),
									recoverySettings: settings,
									...("password" in connection && { password: connection.password }),
								}),
							),
						},
					});
				status = {
					enabled: true,
					running: false,
					destination: connection.destination,
					schedule,
					revision: info.revision,
					createdAt: info.createdAt,
					bytesSent: info.bytesSent,
					...details,
					...(current.revision === info.revision && current.verifiedAt && { verifiedAt: current.verifiedAt }),
				};
				due = now() + schedule.intervalMinutes * 60000;
			});
		} catch (error) {
			const message =
				error instanceof Error ? error.message : "Remote backup failed. Check the destination and sign-in.";
			status = action.action === "verify" ? current : { ...current, running: false, error: message };
			delete status.verifiedAt;
			if (action.action !== "verify") due = now() + 60000;
			throw new Error(message, { cause: error });
		}
	}
	function change(action: RemoteBackupAction): Promise<RemoteBackupStatus> {
		if (closed) return Promise.reject(new Error("The host is shutting down."));
		const previous = pending;
		const result = (async () => {
			await previous?.catch(() => undefined);
			await apply(action);
			return status;
		})().finally(() => {
			if (pending === result) pending = undefined;
		});
		pending = result;
		return result;
	}
	function tick() {
		if (!closed && preference.setup && !pending && now() >= due)
			void change({ action: "save" }).catch(() => process.emitWarning("Remote backup failed. Check Data & Backup."));
	}
	if (preference.setup) {
		status = {
			enabled: true,
			running: false,
			destination: preference.setup.destination,
			schedule: preference.setup.schedule,
		};
		tick();
	}
	const timer = setInterval(tick, options?.checkIntervalMs ?? 10000);
	timer.unref();
	return {
		status: () => status,
		change,
		async close() {
			closed = true;
			clearInterval(timer);
			stopping.abort();
			await pending?.catch(() => undefined);
		},
	};
}
