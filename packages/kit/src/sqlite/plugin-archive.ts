import type { TSchema } from "typebox";
import { Check } from "typebox/value";
import { isPluginName } from "../host/plugins.ts";
import { isRecord, parseJson, stringifyJson } from "../json.ts";
import { validateSqliteSchemaPrefix } from "./schema-prefix.ts";
import { initializeDocuments, validateKey } from "./documents.ts";
import { changeCount, type ObservedSqliteDatabase } from "./observation.ts";
import type { SqliteExecutor, SqliteValue } from "./database.ts";

export interface ArchiveTable {
	/** Trusted table declaration. Each table must include a scope column populated with pluginScope(). */
	readonly name: string;
	/** Declare all payload columns, excluding scope. Binary columns accept null or a blob. */
	readonly columns: Readonly<Record<string, TSchema | "bytes">>;
}
export interface PluginArchiveOptions<P> {
	readonly plugin: string;
	readonly version: number;
	readonly documents?: TSchema;
	/** Parent tables first. Deletion runs in reverse order. */
	readonly tables?: readonly ArchiveTable[];
	readonly maxBytes?: number;
	readonly maxRecords?: number;
	authorize(
		tx: SqliteExecutor,
		principal: P,
		scope: string,
		action: "export" | "restore" | "remove",
	): Promise<boolean>;
	/** Transform an older { documents, tables } payload before validating it against the current declarations. */
	migrate?(from: number, payload: unknown): unknown;
}
export interface PluginData {
	export(): Promise<string>;
	/** The target must be empty unless expected matches a fresh export. Name a different source explicitly. */
	restore(input: string, options?: { expected?: string; from?: string }): Promise<void>;
	remove(expected: string): Promise<void>;
}
export interface PluginArchive<P> {
	readonly plugin: string;
	bind(principal: P, scope: string): PluginData;
}

export function pluginScope(plugin: string, address: string) {
	if (!isPluginName(plugin)) throw new TypeError("Invalid plugin owner.");
	validateKey(address);
	return JSON.stringify([plugin, address]);
}

function record(value: unknown, keys: readonly string[]) {
	if (!isRecord(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key)))
		throw new TypeError("Unexpected plugin archive fields.");
	return value;
}
function version(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < Number.MAX_SAFE_INTEGER;
}

function decodeColumn(type: TSchema | "bytes", value: unknown): SqliteValue {
	if (type === "bytes") {
		if (value === null) return null;
		if (typeof value !== "string" || value.length % 2 !== 0 || /[^0-9a-f]/i.test(value))
			throw new TypeError("Invalid binary column.");
		const result = new Uint8Array(value.length / 2);
		for (let i = 0; i < result.length; i++) result[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
		return result;
	}
	if (typeof value === "string" && !value.isWellFormed()) throw new TypeError("Invalid plugin table text.");
	if (Check(type, value) && (typeof value === "string" || typeof value === "number" || value === null)) return value;
	throw new TypeError("Invalid plugin table value.");
}
function prepare({ name, columns }: ArchiveTable) {
	validateSqliteSchemaPrefix(name);
	if (/^tome_(?:spine|kit)_/i.test(name)) throw new TypeError("Reserved plugin table.");
	const entries = Object.entries(columns);
	const keys = Object.keys(columns);
	if (!keys.length || new Set(["scope", ...keys.map((key) => key.toLowerCase())]).size !== keys.length + 1)
		throw new TypeError("Invalid archive columns.");
	for (const key of keys) validateSqliteSchemaPrefix(key);
	const selected = entries.map(([key, type]) =>
		type === "bytes"
			? `CASE typeof("${key}") WHEN 'null' THEN NULL WHEN 'blob' THEN hex("${key}") ELSE 0 END AS "${key}"`
			: `CASE WHEN typeof("${key}")='text' THEN json_quote("${key}") ELSE "${key}" END AS "${key}"`,
	);
	const fields = keys.map((key) => `"${key}"`);
	const ordering = fields.map((field) => `"${name}".${field}`);
	const query = `SELECT ${selected} FROM "${name}" WHERE scope COLLATE BINARY=? ORDER BY ${ordering} LIMIT +?`;
	return {
		name,
		async read(sql: SqliteExecutor, scope: string, limit: number) {
			const rows = await sql.all<Record<string, unknown>>(query, scope, limit);
			for (const row of rows)
				for (const [key, type] of entries) {
					const value = row[key];
					if (type !== "bytes" && typeof value === "string") row[key] = parseJson(value, "string");
				}
			return rows;
		},
		remove: `DELETE FROM "${name}" WHERE scope COLLATE BINARY=?`,
		insert: `INSERT OR ABORT INTO "${name}" (scope,${fields}) VALUES (?,${keys.map(() => "?")})`,
		// Archive row order is immaterial, but repeated rows, field types and byte values must all survive.
		rowKey(input: unknown) {
			const row = record(input, keys);
			return JSON.stringify(
				entries.map(([key, type]) => {
					const value = row[key];
					return type === "bytes" && typeof value === "string" ? value.toUpperCase() : value;
				}),
			);
		},
		decode(input: unknown) {
			const row = record(input, keys);
			return entries.map(([key, type]) => decodeColumn(type, row[key]));
		},
	};
}

/** Store plugin-owned documents and rows in one existing observed database. The archive never supplies SQL. */
export async function openPluginArchive<P>(
	db: ObservedSqliteDatabase,
	options: PluginArchiveOptions<P>,
): Promise<PluginArchive<P>> {
	const {
		plugin,
		version: current,
		documents,
		authorize,
		migrate,
		maxBytes = 32 * 1024 * 1024,
		maxRecords = 50_000,
	} = options;
	const tables = (options.tables ?? []).map(prepare);
	const names = tables.map((table) => table.name);
	if (
		!isPluginName(plugin) ||
		!version(current) ||
		typeof authorize !== "function" ||
		(!tables.length && !documents) ||
		new Set(names.map((name) => name.toLowerCase())).size !== names.length
	)
		throw new TypeError("Invalid plugin archive declaration.");
	if (!version(maxBytes) || !version(maxRecords)) throw new RangeError("Invalid archive limits.");
	if (documents) await initializeDocuments(db);
	const encoder = new TextEncoder();
	function sized(text: string) {
		if (typeof text !== "string" || text.length > maxBytes || encoder.encode(text).length > maxBytes)
			throw new RangeError("Plugin archive exceeds its size limit.");
		return text;
	}
	function decode(data: unknown) {
		const payload = record(data, ["documents", "tables"]);
		const rows = record(payload.tables, names);
		if (!Array.isArray(payload.documents) || (!documents && payload.documents.length))
			throw new TypeError("Unexpected plugin documents.");
		let total = payload.documents.length;
		if (total > maxRecords) throw new RangeError("Plugin archive record limit reached.");
		const seen = new Set<string>();
		const docs = payload.documents.map((item: unknown) => {
			const { id, revision, value } = record(item, ["id", "revision", "value"]);
			if (!documents || typeof id !== "string" || seen.has(id) || !version(revision) || !Check(documents, value))
				throw new TypeError("Invalid archived document.");
			validateKey(id);
			seen.add(id);
			return { id, revision, body: stringifyJson(value) };
		});
		const inserts = tables.map((table) => {
			const items = rows[table.name];
			if (!Array.isArray(items)) throw new TypeError("Invalid archived rows.");
			total += items.length;
			if (total > maxRecords) throw new RangeError("Plugin archive record limit reached.");
			return { insert: table.insert, values: items.map(table.decode), keys: () => items.map(table.rowKey).sort() };
		});
		return { docs, inserts, count: total };
	}
	async function snapshot(sql: SqliteExecutor, scope: string, key: string, restored?: ReturnType<typeof decode>) {
		const docs = documents
			? await sql.all<{ id: string; revision: number; body: string }>(
					"SELECT id,revision,body FROM tome_spine_documents WHERE scope=? AND body IS NOT NULL ORDER BY id LIMIT +?",
					key,
					maxRecords + 1,
				)
			: [];
		let count = docs.length;
		const rows: Record<string, object[]> = Object.create(null);
		for (const table of tables) {
			const batch = await table.read(sql, key, maxRecords - count + 1);
			rows[table.name] = batch;
			count += batch.length;
			if (count > maxRecords) throw new RangeError("Plugin archive record limit reached.");
		}
		const payload = {
			documents: docs.map(({ id, revision, body }) => ({ id, revision, value: parseJson(body) })),
			tables: rows,
		};
		const saved = decode(payload);
		if (restored) {
			const byId = new Map(saved.docs.map((doc) => [doc.id, doc]));
			for (const doc of restored.docs) {
				const found = byId.get(doc.id);
				if (!found || found.revision < doc.revision || found.body !== doc.body)
					throw new Error("Stored plugin data differs from the archived document.");
			}
			for (const [index, table] of restored.inserts.entries()) {
				const actual = saved.inserts[index]?.keys();
				if (
					!actual ||
					table.values.length !== actual.length ||
					table.keys().some((value, i) => value !== actual[i])
				)
					throw new Error("Stored plugin data differs from the archived rows.");
			}
		}
		return { count, docs, text: sized(stringifyJson({ format: 1, plugin, scope, version: current, ...payload })) };
	}
	function bind(principal: P, scope: string): PluginData {
		const key = pluginScope(plugin, scope);
		async function grant(sql: SqliteExecutor, action: "export" | "restore" | "remove") {
			if ((await authorize(sql, principal, scope, action)) !== true) throw Error("Plugin data access denied.");
		}
		async function replace(sql: SqliteExecutor, expected: string | undefined, restored?: ReturnType<typeof decode>) {
			const before = await snapshot(sql, scope, key);
			if (expected === undefined ? before.count > 0 : expected !== before.text)
				throw Error(expected === undefined ? "Plugin data target is not empty." : "Plugin data changed.");
			const start = await changeCount(sql);
			let direct = 0;
			for (const table of tables.toReversed()) direct += await sql.runCounted(table.remove, key);
			if (documents) {
				const next = new Set(restored?.docs.map((doc) => doc.id));
				for (const row of before.docs)
					if (!next.has(row.id))
						direct += await sql.runCounted(
							"UPDATE tome_spine_documents SET revision=revision+1,body=NULL WHERE scope=? AND id=?",
							key,
							row.id,
						);
				for (const doc of restored?.docs ?? []) {
					const saved = await sql.runCounted(
						"INSERT INTO tome_spine_documents(scope,id,revision,body) VALUES(?,?,?,?) ON CONFLICT(scope,id) DO UPDATE SET revision=max(revision+1,excluded.revision),body=excluded.body",
						key,
						doc.id,
						doc.revision,
						doc.body,
					);
					if (saved !== 1) throw new Error("Plugin document was not restored.");
					direct += saved;
				}
			}
			for (const table of restored?.inserts ?? [])
				for (const values of table.values) {
					const inserted = await sql.runCounted(table.insert, key, ...values);
					if (inserted !== 1) throw new Error("Plugin row was not restored.");
					direct += inserted;
				}
			const after = await snapshot(sql, scope, key, restored);
			if (after.count !== (restored?.count ?? 0)) throw new Error("Incomplete plugin data change.");
			// Scoped snapshots cannot see writes a cascade or trigger made to another owner.
			if ((await changeCount(sql)) - start !== direct) throw new Error("Plugin data change caused indirect writes.");
			await grant(sql, restored ? "restore" : "remove");
		}
		return {
			export: () =>
				db.readTransaction(async (sql) => {
					await grant(sql, "export");
					const snapshotText = (await snapshot(sql, scope, key)).text;
					await grant(sql, "export");
					return snapshotText;
				}),
			restore: (input, { expected, from = scope } = {}) =>
				db.transaction(async (sql) => {
					await grant(sql, "restore");
					const raw = record(parseJson(sized(input)), [
						"format",
						"plugin",
						"version",
						"scope",
						"documents",
						"tables",
					]);
					if (
						raw.format !== 1 ||
						raw.plugin !== plugin ||
						raw.scope !== from ||
						!version(raw.version) ||
						raw.version > current
					)
						throw new TypeError("Wrong plugin archive, version or scope.");
					validateKey(from);
					const payload = { documents: raw.documents, tables: raw.tables };
					if (raw.version !== current && !migrate) throw new TypeError("Missing plugin archive migration.");
					const value =
						raw.version !== current && migrate
							? parseJson(sized(stringifyJson(migrate(raw.version, payload))))
							: payload;
					await replace(sql, expected, decode(value));
				}),
			remove: (expected) =>
				db.transaction(async (sql) => {
					await grant(sql, "remove");
					await replace(sql, sized(expected));
				}),
		};
	}
	return Object.freeze({ plugin, bind });
}
