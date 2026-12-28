import { createRuntime, type AgentRuntime, type CreateRuntimeOptions, type ToolRegistration } from "@tome/agent";
import { documentLifecycle } from "@tome/agent/documents";
import { SqliteConversationStore } from "@tome/agent/store";
import { openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { SqliteDurableEngine, type SqliteEngineOptions } from "@tome/engine-sqlite";
import type { Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import { openOpfsSqlite, openIndexedDbSqlite, type BrowserSqliteOptions } from "./sqlite.ts";
export { BrowserDatabaseBusyError, openIndexedDbSqlite, openOpfsSqlite, type BrowserSqliteOptions } from "./sqlite.ts";

export type BrowserRuntimeOptions<T extends ToolRegistration = ToolRegistration> = BrowserSqliteOptions & {
	readonly sqlite: Sqlite3Static;
	/** Storage is explicit. OPFS and IndexedDB never share or silently migrate a name. */
	readonly storage?: "opfs" | "indexeddb";
	readonly runtime: Omit<CreateRuntimeOptions<T>, "store" | "engine" | "ownsStore" | "ownsEngine">;
	readonly engine?: Omit<SqliteEngineOptions, "ownsDb" | "readOnly"> & { readonly readOnly?: false };
};

export type BrowserRuntime<T extends ToolRegistration = ToolRegistration> = {
	readonly runtime: AgentRuntime<T>;
	readonly engine: SqliteDurableEngine;
	readonly store: SqliteConversationStore;
	close(): Promise<void>;
};

type Resources = readonly ({ close(): Promise<void> } | undefined)[];
function closeResources(resources: Resources): Promise<void>;
function closeResources(resources: Resources, cause: unknown): Promise<never>;
async function closeResources(resources: Resources, ...errors: unknown[]) {
	for (const resource of resources) {
		try {
			await resource?.close();
		} catch (error) {
			errors.push(error);
		}
	}
	if (errors.length === 1) throw errors[0];
	if (errors.length > 1) throw new AggregateError(errors, "Browser runtime cleanup failed");
}

/** Own the agent, engine and store together inside the application's dedicated worker. */
export async function openBrowserRuntime<T extends ToolRegistration = ToolRegistration>(
	options: BrowserRuntimeOptions<T>,
): Promise<BrowserRuntime<T>> {
	const { storage, engine: engineOptions } = options;
	if (engineOptions?.readOnly)
		throw new TypeError("Browser runtime requires writable storage; query the owning worker for read-only views");
	if (storage !== undefined && storage !== "opfs" && storage !== "indexeddb")
		throw new TypeError("Unknown browser storage");
	const open = storage === "indexeddb" ? openIndexedDbSqlite : openOpfsSqlite;
	const rawDatabase = await open(options.sqlite, options);
	let database: Awaited<ReturnType<typeof openObservedSqliteDatabase>> | undefined;
	let engine: SqliteDurableEngine | undefined;
	let store: SqliteConversationStore | undefined;
	try {
		database = await openObservedSqliteDatabase(rawDatabase);
		store = await SqliteConversationStore.open(database);
		engine = await SqliteDurableEngine.open(database, {
			...engineOptions,
			readOnly: false,
			ownsDb: false,
			terminalParticipants: [documentLifecycle(store), ...(engineOptions?.terminalParticipants ?? [])],
		});
		const runtime = createRuntime<T>({ ...options.runtime, engine, store, ownsEngine: true, ownsStore: true });
		const observed = database;
		let closing: Promise<void> | undefined;
		return {
			runtime,
			engine,
			store,
			close: () => (closing ??= closeResources([runtime, observed])),
		};
	} catch (error) {
		return closeResources([engine, store, database ?? rawDatabase], error);
	}
}
