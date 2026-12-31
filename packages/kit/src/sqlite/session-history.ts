import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { copyJson, isRecord, jsonEqual, parseJson, stringifyJson } from "../json.ts";
import { raceWithAbort } from "../platform.ts";
import { byText } from "../text-order.ts";
import { snapshotReader, type SqliteDatabase, type SqliteExecutor } from "./database.ts";

declare const commitId: unique symbol;
/** A globally unique edit ID. Supply the same ID when retrying an interrupted edit. */
export type SessionHistoryCommitId = string & { readonly [commitId]: true };
export type SessionHistoryCommit<T> = {
	readonly id: SessionHistoryCommitId;
	readonly parents: readonly SessionHistoryCommitId[];
	readonly writer: string;
	readonly at: number;
	/** Application-defined history data, never an executable command. */
	readonly value: T;
};
export type SessionHistoryState<T> =
	| { readonly kind: "empty" }
	| { readonly kind: "ready"; readonly head: SessionHistoryCommit<T> }
	| { readonly kind: "conflict"; readonly heads: readonly SessionHistoryCommit<T>[] };
export type SessionHistoryBundle<T> = {
	readonly version: 1;
	readonly session: string;
	readonly commits: readonly SessionHistoryCommit<T>[];
};
/** Known immutable revisions in one authenticated session. */
export type SessionHistoryInventory = {
	readonly version: 1;
	readonly session: string;
	readonly ids: readonly SessionHistoryCommitId[];
};
/** Revisions whose parents can be present on the receiver. Distinct from a self-contained bundle. */
export type SessionHistoryChanges<T> = {
	readonly version: 2;
	readonly session: string;
	readonly commits: readonly SessionHistoryCommit<T>[];
};
export type SessionHistoryEdit<T> = {
	readonly expected: SessionHistoryCommitId | null;
	readonly value: T;
	readonly id?: string;
};
export type SessionHistoryResolution<T> = {
	readonly expected: readonly SessionHistoryCommitId[];
	readonly id?: string;
} & ({ readonly keep: SessionHistoryCommitId; readonly value?: never } | { readonly value: T; readonly keep?: never });
export interface SessionHistoryOptions<S extends TSchema> {
	/** One private, stable namespace per account and session. */
	readonly session: string;
	/** An application-chosen label for this copy. It does not grant access. */
	readonly replica: string;
	readonly value: S;
	/** Validate a snapshot before it enters this history. Throw on any application-level error. */
	validate?(snapshot: Static<S>, parents: readonly SessionHistoryCommitId[]): void | Promise<void>;
	/** Check the current local grant in the same transaction as the operation. Throw or return false to deny. */
	authorize(sql: SqliteExecutor, action: "read" | "append" | "resolve" | "exchange"): Promise<boolean>;
	/** Full-snapshot exchange is bounded. Defaults to 10,000 commits and 32 MiB per complete history. */
	readonly maxCommits?: number;
	readonly maxBytes?: number;
}
export interface SessionHistory<T> {
	read(): Promise<SessionHistoryState<T>>;
	get(id: SessionHistoryCommitId): Promise<SessionHistoryCommit<T> | undefined>;
	/** Refuse an independently changed or conflicted head. An identical edit ID is safe to retry. */
	append(edit: SessionHistoryEdit<T>): Promise<SessionHistoryCommit<T>>;
	/** Record edits made offline against a known revision, even if the head advanced in the meantime. */
	branch(edit: SessionHistoryEdit<T>): Promise<SessionHistoryCommit<T>>;
	inventory(): Promise<SessionHistoryInventory>;
	/** Return only the edits absent from the peer's inventory. */
	changes(inventory: unknown): Promise<SessionHistoryChanges<T>>;
	/** Reject ancestry gaps atomically. Return the number of new revisions, including zero for a retry. */
	applyChanges(changes: unknown): Promise<number>;
	/** A resolution records every expected head as a parent and retains every alternative. */
	resolve(resolution: SessionHistoryResolution<T>): Promise<SessionHistoryCommit<T>>;
	bundle(): Promise<SessionHistoryBundle<T>>;
	/** Authenticate and bind the remote caller before exposing this method. */
	exchange(bundle: unknown, signal?: AbortSignal): Promise<SessionHistoryBundle<T>>;
	/** Call again on reconnect. No local transaction remains open during transport. */
	synchronize(
		peer: (bundle: SessionHistoryBundle<T>, signal?: AbortSignal) => Promise<unknown>,
		signal?: AbortSignal,
	): Promise<SessionHistoryState<T>>;
}

/** The supplied head changed or the session needs an explicit conflict resolution. */
export class SessionHistoryConflict extends Error {
	readonly heads: readonly SessionHistoryCommitId[];
	constructor(heads: readonly SessionHistoryCommitId[]) {
		super("Session history changed. Read its heads before editing or resolving the conflict.");
		this.name = "SessionHistoryConflict";
		this.heads = [...heads];
	}
}
/** An immutable edit ID was offered with different contents. Neither version is overwritten. */
export class SessionHistoryCollision extends Error {
	readonly id: SessionHistoryCommitId;
	constructor(id: SessionHistoryCommitId) {
		super("Session history edit ID already has different contents.");
		this.name = "SessionHistoryCollision";
		this.id = id;
	}
}
function validIdentifier(value: unknown): value is SessionHistoryCommitId {
	return (
		typeof value === "string" &&
		value.length <= 256 &&
		value === value.trim() &&
		value.length > 0 &&
		!value.includes("\0") &&
		value.isWellFormed()
	);
}
function identifier(value: unknown): SessionHistoryCommitId {
	if (!validIdentifier(value)) throw new TypeError("Invalid session history identifier");
	return value;
}
const encoder = new TextEncoder();
const size = (text: string) => encoder.encode(text).byteLength;
function positive(value: number, label: string) {
	if (!Number.isSafeInteger(value) || value < 1) throw new RangeError(`Invalid session history ${label}`);
	return value;
}
const compareEdits = byText("id");
function ordered<T>(
	commits: readonly SessionHistoryCommit<T>[],
	known?: ReadonlySet<SessionHistoryCommitId>,
): SessionHistoryCommit<T>[] {
	const ids = new Set(commits.map((commit) => commit.id));
	if (ids.size !== commits.length) throw new TypeError("Duplicate session history edit");
	const children = new Map<SessionHistoryCommitId, { commit: SessionHistoryCommit<T>; remaining: number }[]>();
	const ready: SessionHistoryCommit<T>[] = [];
	for (const commit of [...commits].sort(compareEdits)) {
		const parents = known ? commit.parents.filter((parent) => !known.has(parent)) : commit.parents;
		if (!parents.length) {
			ready.push(commit);
			continue;
		}
		const child = { commit, remaining: parents.length };
		for (const parent of parents) {
			if (!ids.has(parent)) throw new TypeError("Incomplete session history ancestry");
			const entries = children.get(parent);
			if (entries) entries.push(child);
			else children.set(parent, [child]);
		}
	}
	// Each parent releases one dependency. The queue grows in the same order as the output.
	for (const commit of ready)
		for (const child of children.get(commit.id) ?? []) if (--child.remaining === 0) ready.push(child.commit);
	if (ready.length !== commits.length) throw new TypeError("Cyclic session history ancestry");
	return ready;
}
function state<T>(latest: readonly SessionHistoryCommit<T>[]): SessionHistoryState<T> {
	const first = latest[0];
	return first === undefined
		? { kind: "empty" }
		: latest.length === 1
			? { kind: "ready", head: first }
			: { kind: "conflict", heads: latest };
}

/** Prepare the history table before creating dependent triggers in a host migration. */
export async function initializeSessionHistory(sql: SqliteExecutor): Promise<void> {
	await sql.exec(`CREATE TABLE IF NOT EXISTS tome_session_history (
 session TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, tip INTEGER NOT NULL CHECK(tip IN(0,1)),
 octets INTEGER NOT NULL CHECK(octets>0), PRIMARY KEY(session,id)
 ) STRICT, WITHOUT ROWID`);
	await sql.exec("CREATE INDEX IF NOT EXISTS tome_session_tips ON tome_session_history(session,id) WHERE tip=1");
	await sql.exec("CREATE INDEX IF NOT EXISTS tome_session_sizes ON tome_session_history(session,octets)");
}

/** Store and exchange immutable history snapshots. Independent edits are retained as explicit heads. */
export async function openSessionHistory<S extends TSchema>(
	db: Pick<SqliteDatabase, "transaction" | "readTransaction" | "readOnly">,
	options: SessionHistoryOptions<S>,
): Promise<SessionHistory<Static<S>>> {
	const session = identifier(options.session);
	const writer = identifier(options.replica);
	const maximum = positive(options.maxCommits ?? 10_000, "commit limit");
	const maxBytes = positive(options.maxBytes ?? 32 * 1024 * 1024, "byte limit");
	if (typeof options.authorize !== "function") throw new TypeError("Session history requires an authorization check");
	const envelope = size(stringifyJson({ version: 1, session, commits: [] }));
	if (envelope > maxBytes) throw new RangeError("Session history exceeded its byte limit");
	if (!db.readOnly) await db.transaction(initializeSessionHistory);
	const readTransaction = snapshotReader(db);
	async function grant(sql: SqliteExecutor, action: "read" | "append" | "resolve" | "exchange") {
		if ((await options.authorize(sql, action)) !== true) throw new Error("Session history access denied");
		if (action === "exchange") await grant(sql, "read");
	}
	function value(input: unknown): Static<S> {
		const captured = copyJson(input);
		if (!Check(options.value, captured)) throw new TypeError("Invalid session history snapshot");
		return captured;
	}
	function parseCommit(input: unknown): SessionHistoryCommit<Static<S>> {
		if (
			!isRecord(input) ||
			Object.keys(input).length !== 5 ||
			!Array.isArray(input.parents) ||
			typeof input.at !== "number" ||
			!Number.isSafeInteger(input.at) ||
			input.at < 0 ||
			!Object.hasOwn(input, "value")
		)
			throw new TypeError("Invalid session history edit");
		const id = identifier(input.id);
		const parents = input.parents.map(identifier).sort();
		if (parents.includes(id) || new Set(parents).size !== parents.length)
			throw new TypeError("Invalid session history parents");
		return { id, parents, writer: identifier(input.writer), at: input.at, value: value(input.value) };
	}
	function pack(commits: readonly SessionHistoryCommit<Static<S>>[]): SessionHistoryBundle<Static<S>> {
		if (commits.length > maximum) throw new RangeError("Session history exceeded its commit limit");
		const bundle = { version: 1 as const, session, commits: ordered(commits) };
		if (size(stringifyJson(bundle)) > maxBytes) throw new RangeError("Session history exceeded its byte limit");
		return bundle;
	}
	function parseEdits(input: unknown, version: 1 | 2) {
		const captured = copyJson(input);
		if (
			!isRecord(captured) ||
			Object.keys(captured).length !== 3 ||
			captured.version !== version ||
			captured.session !== session ||
			!Array.isArray(captured.commits)
		)
			throw new TypeError("Invalid bundle for this session history");
		if (captured.commits.length > maximum) throw new RangeError("Session history exceeded its commit limit");
		const commits = captured.commits.map(parseCommit);
		if (size(stringifyJson(captured)) > maxBytes) throw new RangeError("Session history exceeded its byte limit");
		return commits;
	}
	type Edit = SessionHistoryCommit<Static<S>>;
	type Row = { id: string; body: string; octets: number };
	function decode(row: Row) {
		const commit = parseCommit(parseJson(row.body));
		if (commit.id !== row.id || row.octets !== size(row.body))
			throw new TypeError("Invalid stored session history identity or size");
		return commit;
	}
	async function lookup(sql: SqliteExecutor, id: SessionHistoryCommitId) {
		const row = await sql.get<Row>(
			"SELECT id,body,octets FROM tome_session_history WHERE session=? AND id=?",
			session,
			id,
		);
		return row && decode(row);
	}
	async function tips(sql: SqliteExecutor) {
		const rows = await sql.all<Row>(
			"SELECT id,body,octets FROM tome_session_history WHERE session=? AND tip=1",
			session,
		);
		return rows.map(decode).sort(compareEdits);
	}
	async function load(sql: SqliteExecutor) {
		const rows = await sql.all<Row>("SELECT id,body,octets FROM tome_session_history WHERE session=?", session);
		return pack(rows.map(decode));
	}
	async function insert(sql: SqliteExecutor, commit: Edit, body: string) {
		if (options.validate) await options.validate(value(commit.value), [...commit.parents]);
		const count = await sql.runCounted(
			"INSERT INTO tome_session_history(session,id,body,tip,octets) VALUES(?,?,?,1,?)",
			session,
			commit.id,
			body,
			size(body),
		);
		if (count !== 1) throw new Error("Session history edit was not stored");
		for (const parent of commit.parents) {
			const updated = await sql.runCounted(
				"UPDATE tome_session_history SET tip=0 WHERE session=? AND id=?",
				session,
				parent,
			);
			if (updated !== 1) throw new Error("Session history parent was not updated");
		}
	}
	async function ids(sql: SqliteExecutor) {
		const rows = await sql.all<{ id: string }>(
			"SELECT id FROM tome_session_history WHERE session=? ORDER BY id",
			session,
		);
		if (rows.length > maximum) throw new RangeError("Session history exceeded its commit limit");
		return rows.map((row) => identifier(row.id));
	}
	async function write(sql: SqliteExecutor, pending: readonly Edit[]) {
		if (!pending.length) return 0;
		const stats = await sql.get<{ count: number; total: number }>(
			"SELECT count(*) AS count,coalesce(sum(octets),0) AS total FROM tome_session_history WHERE session=?",
			session,
		);
		if (!stats || stats.count + pending.length > maximum)
			throw new RangeError("Session history exceeded its commit limit");
		const edits = pending.map((commit) => ({ commit, body: stringifyJson(commit) }));
		// Every record after the first adds one comma to the complete bundle.
		const bytes = edits.reduce(
			(total, edit) => total + size(edit.body) + 1,
			envelope + stats.total + stats.count - 1,
		);
		if (bytes > maxBytes) throw new RangeError("Session history exceeded its byte limit");
		for (const { commit, body } of edits) await insert(sql, commit, body);
		return edits.length;
	}
	async function receive(sql: SqliteExecutor, incoming: readonly Edit[]) {
		if (!incoming.length) return 0;
		const known = new Set(await ids(sql));
		const retries = incoming.filter((commit) => known.has(commit.id));
		if (retries.length) {
			const rows = await sql.all<Row>(
				"SELECT id,body,octets FROM tome_session_history WHERE session=? AND id IN (SELECT value FROM json_each(?))",
				session,
				stringifyJson(retries.map((commit) => commit.id)),
			);
			const saved = new Map(rows.map((row) => [row.id, decode(row)]));
			for (const commit of retries)
				if (!jsonEqual(saved.get(commit.id), commit)) throw new SessionHistoryCollision(commit.id);
		}
		const pending = ordered(
			incoming.filter((commit) => !known.has(commit.id)),
			known,
		);
		if (pending.some((item) => item.parents.length <= 1)) await grant(sql, "append");
		if (pending.some((item) => item.parents.length > 1)) await grant(sql, "resolve");
		return write(sql, pending);
	}
	function editId(input: string | undefined) {
		return identifier(input ?? crypto.randomUUID());
	}
	async function save(
		sql: SqliteExecutor,
		id: SessionHistoryCommitId,
		parents: readonly SessionHistoryCommitId[],
		next: Static<S>,
		branch = false,
	) {
		const existing = await lookup(sql, id);
		if (existing) {
			if (!jsonEqual(existing.parents, parents) || existing.writer !== writer || !jsonEqual(existing.value, next))
				throw new SessionHistoryCollision(id);
			return existing;
		}
		if (branch) {
			for (const parent of parents)
				if (!(await sql.get("SELECT 1 FROM tome_session_history WHERE session=? AND id=?", session, parent)))
					throw new TypeError("Incomplete session history ancestry");
		} else {
			const latest = (await tips(sql)).map((head) => head.id);
			if (!jsonEqual(latest, parents)) throw new SessionHistoryConflict(latest);
		}
		const commit = { id, parents, at: Date.now(), writer, value: next };
		await write(sql, [commit]);
		return commit;
	}
	async function append(edit: SessionHistoryEdit<Static<S>>, branch: boolean) {
		const id = editId(edit.id);
		const next = value(edit.value);
		const parents = edit.expected === null ? [] : [identifier(edit.expected)];
		return db.transaction(async (sql) => {
			await grant(sql, "append");
			return save(sql, id, parents, next, branch);
		});
	}
	return {
		read: () =>
			readTransaction(async (sql) => {
				await grant(sql, "read");
				return state(await tips(sql));
			}),
		async get(input) {
			const id = identifier(input);
			return readTransaction(async (sql) => {
				await grant(sql, "read");
				return lookup(sql, id);
			});
		},
		append: (edit) => append(edit, false),
		branch: (edit) => append(edit, true),
		inventory: () =>
			readTransaction(async (sql) => {
				await grant(sql, "exchange");
				return { version: 1, session, ids: await ids(sql) };
			}),
		async changes(input) {
			const peer = copyJson(input);
			if (
				!isRecord(peer) ||
				Object.keys(peer).length !== 3 ||
				peer.version !== 1 ||
				peer.session !== session ||
				!Array.isArray(peer.ids) ||
				peer.ids.length > maximum
			)
				throw new TypeError("Invalid session history inventory");
			const known = new Set(peer.ids.map(identifier));
			if (known.size !== peer.ids.length) throw new TypeError("Duplicate session history edit");
			return readTransaction(async (sql) => {
				await grant(sql, "exchange");
				const rows = await sql.all<Row>(
					"SELECT id,body,octets FROM tome_session_history WHERE session=? AND id NOT IN (SELECT value FROM json_each(?))",
					session,
					stringifyJson(peer.ids),
				);
				const commits = ordered(rows.map(decode), known);
				if (commits.length > maximum || rows.reduce((sum, row) => sum + row.octets + 1, envelope) - 1 > maxBytes)
					throw new RangeError("Session history exceeded its exchange limit");
				return { version: 2, session, commits };
			});
		},
		async applyChanges(input) {
			const commits = parseEdits(input, 2);
			if (new Set(commits.map((commit) => commit.id)).size !== commits.length)
				throw new TypeError("Duplicate session history edit");
			return db.transaction(async (sql) => {
				await grant(sql, "exchange");
				return receive(sql, commits);
			});
		},
		async resolve(resolution) {
			const id = editId(resolution.id);
			const expected = resolution.expected.map(identifier).sort();
			if (expected.length < 2 || new Set(expected).size !== expected.length)
				throw new TypeError("A resolution needs distinct competing heads");
			const keep = resolution.keep === undefined ? undefined : identifier(resolution.keep);
			if (keep !== undefined && !expected.includes(keep))
				throw new TypeError("Choose one of the competing session heads");
			if (keep !== undefined && Object.hasOwn(resolution, "value"))
				throw new TypeError("Provide a resolution value or chosen edit");
			const choice =
				keep === undefined
					? { kind: "write" as const, value: value(resolution.value) }
					: { kind: "keep" as const, id: keep };
			return db.transaction(async (sql) => {
				await grant(sql, "resolve");
				const chosen = choice.kind === "keep" ? await lookup(sql, choice.id) : choice;
				if (!chosen) throw new TypeError("Missing chosen session history");
				return save(sql, id, expected, chosen.value);
			});
		},
		bundle: () =>
			readTransaction(async (sql) => {
				await grant(sql, "read");
				return load(sql);
			}),
		async exchange(input, signal) {
			signal?.throwIfAborted();
			const incoming = ordered(parseEdits(input, 1));
			return db.transaction(async (sql) => {
				await grant(sql, "exchange");
				signal?.throwIfAborted();
				await receive(sql, incoming);
				const next = await load(sql);
				signal?.throwIfAborted();
				return next;
			});
		},
		async synchronize(peer, signal) {
			signal?.throwIfAborted();
			const outgoing = await readTransaction(async (sql) => {
				await grant(sql, "exchange");
				return load(sql);
			});
			signal?.throwIfAborted();
			const incoming = ordered(parseEdits(await raceWithAbort(peer(outgoing, signal), signal), 1));
			signal?.throwIfAborted();
			return db.transaction(async (sql) => {
				await grant(sql, "exchange");
				signal?.throwIfAborted();
				await receive(sql, incoming);
				const latest = await tips(sql);
				signal?.throwIfAborted();
				return state(latest);
			});
		},
	};
}
