import { Type, type Static } from "typebox";
import {
	openSessionHistory,
	type SqliteExecutor,
	type SessionHistory,
	type SessionHistoryCommit,
	type SessionHistoryCommitId,
} from "@tome/kit/sqlite";
import { conversationId, entryId, type ConversationId } from "../conversations/record-ids.ts";
import type { EntryRecord } from "../conversations/conversation-records.ts";
import type { ConversationTransaction } from "./conversation-store.ts";
import type { ConversationHistoryOptions } from "./offline-conversation.ts";
import { requireStored } from "./require-stored.ts";

const strict = { additionalProperties: false };
const turn = Type.Object(
	{
		role: Type.Enum(["user", "assistant"]),
		content: Type.String({ minLength: 1 }),
		createdAt: Type.String({ minLength: 1, maxLength: 64 }),
	},
	strict,
);
const revision = Type.Union([
	Type.Object({ kind: Type.Enum(["append", "replace"]), turns: Type.Array(turn, { minItems: 1 }) }, strict),
	Type.Object({ kind: Type.Literal("choose"), keep: Type.String() }, strict),
]);
export type TranscriptTurn = Static<typeof turn>;
type Revision = Static<typeof revision>;
type Commit = SessionHistoryCommit<Revision>;

/** Local cursor. Persist with the corresponding entries in the same conversation transaction. */
export type TranscriptCursor = { readonly applied: string | null; readonly through: number | null };
export interface ConversationTranscript
	extends Pick<SessionHistory<Revision>, "inventory" | "changes" | "applyChanges"> {
	capture(cursor: TranscriptCursor, project: (entry: EntryRecord) => TranscriptTurn[]): Promise<TranscriptCursor>;
	choose(expected: readonly string[], keep: string): Promise<void>;
	continuation(
		applied: string | null,
	): Promise<
		{ kind: "empty" | "conflict" } | { kind: "ready"; id: string; replace: boolean; turns: TranscriptTurn[] }
	>;
	/** List alternatives by revision ID. Writer and time identify the last text change. Select which versions need turns. */
	versions(
		includeTurns?: (id: string, current: boolean) => boolean,
	): Promise<{ id: string; current: boolean; writer: string; at: number; turns?: TranscriptTurn[] }[]>;
}

function previous(commit: Commit) {
	const value = commit.value;
	if (value.kind !== "choose") return value.kind === "append" ? commit.parents[0] : undefined;
	return requireStored(
		commit.parents.find((id) => id === value.keep),
		"chosen transcript",
	);
}

/** Share only the caller's visible text projection. Never serialize execution, private state or hidden fork tails. */
export async function openConversationTranscript(
	{ sql, store }: ConversationTransaction & { readonly sql: SqliteExecutor },
	options: ConversationHistoryOptions & { readonly selected: ConversationId },
): Promise<ConversationTranscript> {
	async function grant(action: "read" | "append") {
		if ((await options.authorize(sql, action)) !== true) throw new Error("Conversation history access denied");
	}
	await grant("read");
	const selected = conversationId(options.selected);
	if (!(await store.getConversation(selected))) throw new Error("Missing conversation");
	if (await store.getActiveRun(selected)) throw new Error("Wait for the conversation to become idle before syncing");
	const history = await openSessionHistory(
		{ transaction: (fn) => fn(sql) },
		{
			...options,
			value: revision,
			validate(value, parents) {
				if (
					value.kind === "choose"
						? parents.length < 2 || !parents.some((id) => id === value.keep)
						: parents.length > 1 || value.turns.some((t) => !Number.isFinite(Date.parse(t.createdAt)))
				)
					throw new TypeError("Invalid transcript revision");
			},
		},
	);
	async function collect(head: Commit, since: string | null, snapshot?: ReadonlyMap<SessionHistoryCommitId, Commit>) {
		const batches: TranscriptTurn[][] = [];
		let current = head;
		const seen = new Set<SessionHistoryCommitId>();
		while (current.id !== since) {
			if (seen.has(current.id)) throw new TypeError("Cyclic transcript");
			seen.add(current.id);
			if (current.value.kind !== "choose") batches.push(current.value.turns);
			const parent = previous(current);
			if (parent === undefined) break;
			if (parent === since) return { replace: false, turns: batches.reverse().flat() };
			current = requireStored(snapshot ? snapshot.get(parent) : await history.get(parent), "transcript ancestor");
		}
		return { replace: since !== null && current.id !== since, turns: batches.reverse().flat() };
	}
	return {
		inventory: history.inventory,
		changes: history.changes,
		applyChanges: history.applyChanges,
		async capture(cursor, project) {
			await grant("read");
			await grant("append");
			const latest = await store.latestEntryId(selected);
			if ((latest ?? null) === cursor.through) return cursor;
			if (
				latest === undefined ||
				(cursor.through !== null && !(await store.getEntry(selected, entryId(cursor.through))))
			)
				throw new Error("Transcript cursor is no longer visible");
			const query = {
				conversationId: selected,
				minEntryId: entryId(cursor.through === null ? 0 : cursor.through + 1),
				maxEntryId: latest,
			};
			const turns: TranscriptTurn[] = [];
			let kind: "append" | "replace" = "append";
			let page = await store.scanEntries(query, 500);
			for (;;) {
				for (const entry of page.items) {
					const visible = project(entry);
					if (visible.length && entry.head === entry.id) {
						turns.length = 0;
						if (cursor.applied !== null) kind = "replace";
					}
					for (const message of visible) turns.push(message);
				}
				if (page.next === undefined) break;
				page = await store.scanEntries(query, 500, page.next);
			}
			if (!turns.length) return { applied: cursor.applied, through: latest };
			const expected =
				cursor.applied === null
					? null
					: requireStored(
							(await history.inventory()).ids.find((id) => id === cursor.applied),
							"applied transcript",
						);
			const commit = await history.branch({ expected, value: { kind, turns } });
			return { applied: commit.id, through: latest };
		},
		async choose(expected, keep) {
			const state = await history.read();
			if (
				state.kind !== "conflict" ||
				state.heads.length !== expected.length ||
				!state.heads.every((head) => expected.includes(head.id)) ||
				!expected.includes(keep)
			)
				throw new Error("Transcript changed. Review both versions again.");
			await history.resolve({ expected: state.heads.map((head) => head.id), value: { kind: "choose", keep } });
		},
		async continuation(applied) {
			const state = await history.read();
			if (state.kind !== "ready") return { kind: state.kind };
			return { kind: "ready", id: state.head.id, ...(await collect(state.head, applied)) };
		},
		async versions(includeTurns = () => true) {
			const { commits } = await history.bundle();
			const snapshot = new Map<SessionHistoryCommitId, Commit>();
			const heads = new Set<SessionHistoryCommitId>();
			const retained = new Set<SessionHistoryCommitId>();
			// Parents precede their children. A choice points to existing text and does not change its origin.
			for (const commit of commits) {
				const { id, value } = commit;
				const kept = value.kind === "choose" ? previous(commit) : undefined;
				snapshot.set(id, kept ? requireStored(snapshot.get(kept), "chosen transcript") : commit);
				heads.add(id);
				for (const parent of commit.parents) {
					heads.delete(parent);
					if (kept && parent !== kept) retained.add(parent);
				}
			}
			const versions = [];
			for (const [id, commit] of snapshot) {
				const current = heads.has(id);
				if (!current && !retained.has(id)) continue;
				const item = { id, current, writer: commit.writer, at: commit.at };
				if (includeTurns(id, current)) {
					const { turns } = await collect(commit, null, snapshot);
					versions.push({ ...item, turns: turns.map((turn) => ({ ...turn })) });
				} else versions.push(item);
			}
			return versions.sort((a, b) => Number(b.current) - Number(a.current) || b.at - a.at);
		},
	};
}
