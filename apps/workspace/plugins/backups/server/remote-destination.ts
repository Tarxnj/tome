import { WebDavReplicaStore, type ReplicaObjectStore } from "@tome/kit/backup/node";
import type { RemoteBackupConnection } from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";

export async function useBackupStore<T>(
	db: TomeDb,
	connection: RemoteBackupConnection,
	signal: AbortSignal,
	write: boolean,
	run: (store: ReplicaObjectStore) => Promise<T>,
): Promise<T> {
	signal.throwIfAborted();
	if ("password" in connection) {
		const store = new WebDavReplicaStore({ ...connection.destination, password: connection.password });
		if (write) await store.check(signal);
		return run(store);
	}
	const { machine, directory } = connection.destination;
	const target = !db.isolateWorkspaces && db.ssh.targets().get(machine);
	if (!target) throw new Error("Choose an already configured, trusted SSH machine.");
	const store = target.backupStore(directory);
	try {
		return await run(store);
	} finally {
		await store.close();
	}
}
