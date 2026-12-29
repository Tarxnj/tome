import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { copyJson, isRecord, jsonEqual, parseJson, stringifyJson } from "../json.ts";
import { raceWithAbort } from "../platform.ts";
import type { SqliteDatabase, SqliteExecutor } from "./database.ts";

declare const commitId: unique symbol;
/** A globally unique edit ID. Supply the same ID when retrying an interrupted edit. */
export type SessionHistoryCommitId = string & { readonly [commitId]: true };
export type SessionHistoryCommit<T> = {
	readonly id: SessionHistoryCommitId;
	readonly parents: readonly SessionHistoryCommitId[];
	readonly writer: string;
	readonly at: number;
	/** A complete application-defined history snapshot, never an executable command. */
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
	validate?(snapshot: Static<S>): void | Promise<void>;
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
function compareEdits<T>(a: SessionHistoryCommit<T>, b: SessionHistoryCommit<T>) {
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
function ordered<T>(commits: readonly SessionHistoryCommit<T>[]): SessionHistoryCommit<T>[] {
	const ids = new Set(commits.map((commit) => commit.id));
	if (ids.size !== commits.length) throw new TypeError("Duplicate session history edit");
	const children = new Map<SessionHistoryCommitId, { commit: SessionHistoryCommit<T>; remaining: number }[]>();
	const ready: SessionHistoryCommit<T>[] = [];
	for (const commit of [...commits].sort(compareEdits)) {
		if (!commit.parents.length) {
			ready.push(commit);
			continue;
		}
		const child = { commit, remaining: commit.parents.length };
		for (const parent of commit.parents) {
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
function heads<T>(commits: readonly SessionHistoryCommit<T>[]): SessionHistoryCommit<T>[] {
	const parents = new Set(commits.flatMap((commit) => commit.parents));
	return commits.filter((commit) => !parents.has(commit.id)).sort(compareEdits);
}
function state<T>(latest: readonly SessionHistoryCommit<T>[]): SessionHistoryState<T> {
	const first = latest[0];
	return first === undefined
		? { kind: "empty" }
		: latest.length === 1
			? { kind: "ready", head: first }
			: { kind: "conflict", heads: latest };
}

/** Store and exchange immutable history snapshots. Independent edits are retained as explicit heads. */
export async function openSessionHistory<S extends TSchema>(
	db: SqliteDatabase,
	options: SessionHistoryOptions<S>,
): Promise<SessionHistory<Static<S>>> {
	const session = identifier(options.session);
	const writer = identifier(options.replica);
	const maximum = positive(options.maxCommits ?? 10_000, "commit limit");
	const maxBytes = positive(options.maxBytes ?? 32 * 1024 * 1024, "byte limit");
	if (typeof options.authorize !== "function") throw new TypeError("Session history requires an authorization check");
	const envelope = size(stringifyJson({ version: 1, session, commits: [] }));
	if (envelope > maxBytes) throw new RangeError("Session history exceeded its byte limit");
	if (!db.readOnly)
		await db.transaction(async (sql) => {
			await sql.exec(`CREATE TABLE IF NOT EXISTS tome_session_history (
 session TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, tip INTEGER NOT NULL CHECK(tip IN(0,1)),
 octets INTEGER NOT NULL CHECK(octets>0), PRIMARY KEY(session,id)
 ) STRICT, WITHOUT ROWID`);
			await sql.exec("CREATE INDEX IF NOT EXISTS tome_session_tips ON tome_session_history(session,id) WHERE tip=1");
			await sql.exec("CREATE INDEX IF NOT EXISTS tome_session_sizes ON tome_session_history(session,octets)");
		});
	const readTransaction = db.readTransaction?.bind(db) ?? db.transaction.bind(db);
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
	function parseBundle(input: unknown) {
		const captured = copyJson(input);
		if (
			!isRecord(captured) ||
			Object.keys(captured).length !== 3 ||
			captured.version !== 1 ||
			captured.session !== session ||
			!Array.isArray(captured.commits)
		)
			throw new TypeError("Invalid bundle for this session history");
		if (captured.commits.length > maximum) throw new RangeError("Session history exceeded its commit limit");
		return pack(captured.commits.map(parseCommit));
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
	async function insert(sql: SqliteExecutor, commit: Edit, body = stringifyJson(commit)) {
		if (options.validate) await options.validate(value(commit.value));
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
	async function receive(sql: SqliteExecutor, incoming: SessionHistoryBundle<Static<S>>) {
		const prior = await load(sql);
		const byId = new Map(prior.commits.map((commit) => [commit.id, commit]));
		const fresh: SessionHistoryCommit<Static<S>>[] = [];
		for (const commit of incoming.commits) {
			const old = byId.get(commit.id);
			if (old && !jsonEqual(old, commit)) throw new SessionHistoryCollision(commit.id);
			if (!old) {
				byId.set(commit.id, commit);
				fresh.push(commit);
			}
		}
		const next = pack([...byId.values()]);
		if (fresh.some((item) => item.parents.length <= 1)) await grant(sql, "append");
		if (fresh.some((item) => item.parents.length > 1)) await grant(sql, "resolve");
		for (const commit of fresh) await insert(sql, commit);
		return next;
	}
	function editId(input: string | undefined) {
		return identifier(input ?? crypto.randomUUID());
	}
	async function save(
		sql: SqliteExecutor,
		id: SessionHistoryCommitId,
		parents: readonly SessionHistoryCommitId[],
		next: Static<S>,
	) {
		const existing = await lookup(sql, id);
		if (existing) {
			if (!jsonEqual(existing.parents, parents) || existing.writer !== writer || !jsonEqual(existing.value, next))
				throw new SessionHistoryCollision(id);
			return existing;
		}
		const latest = (await tips(sql)).map((head) => head.id);
		if (!jsonEqual(latest, parents)) throw new SessionHistoryConflict(latest);
		const commit = { id, parents, at: Date.now(), writer, value: next };
		const body = stringifyJson(commit);
		const stats = await sql.get<{ count: number; total: number }>(
			"SELECT count(*) AS count,coalesce(sum(octets),0) AS total FROM tome_session_history WHERE session=?",
			session,
		);
		if (!stats || stats.count >= maximum) throw new RangeError("Session history exceeded its commit limit");
		// Each previous record contributes one comma to the new bundle.
		if (envelope + stats.total + stats.count + size(body) > maxBytes)
			throw new RangeError("Session history exceeded its byte limit");
		await insert(sql, commit, body);
		return commit;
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
		async append(edit) {
			const id = editId(edit.id);
			const next = value(edit.value);
			const parents = edit.expected === null ? [] : [identifier(edit.expected)];
			return db.transaction(async (sql) => {
				await grant(sql, "append");
				return save(sql, id, parents, next);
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
			const incoming = parseBundle(input);
			return db.transaction(async (sql) => {
				await grant(sql, "exchange");
				signal?.throwIfAborted();
				const next = await receive(sql, incoming);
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
			const incoming = parseBundle(await raceWithAbort(peer(outgoing, signal), signal));
			signal?.throwIfAborted();
			return db.transaction(async (sql) => {
				await grant(sql, "exchange");
				signal?.throwIfAborted();
				const next = await receive(sql, incoming);
				signal?.throwIfAborted();
				return state(heads(next.commits));
			});
		},
	};
}
