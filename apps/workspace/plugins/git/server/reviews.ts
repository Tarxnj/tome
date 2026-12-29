import { createHash, randomUUID } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { HttpError, parseSchema } from "@tome/kit/http";
import {
	ReviewSelectionSchema,
	ReviewThreadSchema,
	type ReviewAction,
	type Review,
	type ReviewSelection,
	type ReviewThread,
} from "../review-contract.js";
import {
	reviewId,
	reviewQuote,
	reviewRevisions,
	selectionKey,
	type ReviewCapture,
	type ReviewScope,
} from "./review-revisions.js";

interface ReviewRow {
	id: string;
	selection: string;
	path: string;
	patch: string;
}
interface ThreadRow {
	id: string;
	anchor: string;
	quote: string;
	resolved: number;
	version: number;
	posts: string;
}

export async function initializeReviews(sqlite: SqliteExecutor) {
	await sqlite.exec(`CREATE TABLE IF NOT EXISTS tome_app_git_reviews (
		id TEXT PRIMARY KEY, project TEXT NOT NULL, channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
		folder TEXT NOT NULL, selection TEXT NOT NULL, path TEXT NOT NULL, patch TEXT NOT NULL, updated_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS tome_app_git_reviews_scope ON tome_app_git_reviews(project,channel,folder,updated_at);
	CREATE TABLE IF NOT EXISTS tome_app_git_threads (
		id TEXT PRIMARY KEY, review TEXT NOT NULL REFERENCES tome_app_git_reviews(id) ON DELETE CASCADE,
		anchor TEXT NOT NULL, quote TEXT NOT NULL, resolved INTEGER NOT NULL, version INTEGER NOT NULL, posts TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS tome_app_git_threads_review ON tome_app_git_threads(review);
	CREATE TABLE IF NOT EXISTS tome_app_git_review_requests (
		channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE, scope TEXT NOT NULL, id TEXT NOT NULL,
		fingerprint TEXT NOT NULL, review TEXT NOT NULL REFERENCES tome_app_git_reviews(id) ON DELETE CASCADE,
		PRIMARY KEY(scope,id)
	);`);
}

function thread(row: ThreadRow): ReviewThread {
	return parseSchema(ReviewThreadSchema, {
		id: row.id,
		anchor: JSON.parse(row.anchor),
		posts: JSON.parse(row.posts),
		quote: row.quote,
		version: row.version,
		resolved: row.resolved === 1,
	});
}
function capture(row: ReviewRow): ReviewCapture {
	return { ...row, selection: parseSchema(ReviewSelectionSchema, JSON.parse(row.selection)) };
}
type Edit = Exclude<ReviewAction, { kind: "send" }>;
function fingerprint(action: Edit) {
	const content =
		action.kind === "comment"
			? [
					selectionKey(action.selection),
					action.path,
					action.anchor.side,
					action.anchor.line,
					...(action.anchor.endLine === undefined ? [] : [action.anchor.endLine]),
					action.body,
				]
			: action.kind === "reply"
				? [action.review, action.thread, action.body]
				: [action.review, action.thread, action.version, action.resolved];
	return createHash("sha256")
		.update(JSON.stringify([action.kind, ...content]))
		.digest("hex");
}

export function reviews(sqlite: SqliteDatabase, scope: ReviewScope) {
	const revisions = reviewRevisions(scope);
	const scopeKey = createHash("sha256").update(JSON.stringify(scope)).digest("hex");
	const read = (id: string, tx: SqliteExecutor = sqlite) =>
		tx.get<ReviewRow>(
			"SELECT id,selection,path,patch FROM tome_app_git_reviews WHERE id=? AND project=? AND channel=? AND folder=?",
			id,
			scope.project,
			scope.channel,
			scope.folder,
		);
	async function present(saved: ReviewCapture): Promise<Review> {
		const rows = await sqlite.all<ThreadRow>(
			"SELECT * FROM tome_app_git_threads WHERE review=? ORDER BY rowid",
			saved.id,
		);
		return { ...saved, threads: rows.map(thread), outdated: await revisions.outdated(saved.selection) };
	}
	async function open(id: string) {
		const row = await read(id);
		if (!row) throw new HttpError(404, "Review unavailable in this conversation.");
		return present(capture(row));
	}
	async function file(selection: ReviewSelection, path: string) {
		const row = await read(reviewId(scope, selection, path));
		return present(row ? capture(row) : await revisions.capture(selection, path));
	}
	async function history() {
		const rows = await sqlite.all<ReviewRow & { updatedAt: number; open: number; total: number }>(
			`SELECT r.id,r.selection,r.path,r.updated_at AS updatedAt,
			(SELECT count(*) FROM tome_app_git_threads t WHERE t.review=r.id AND t.resolved=0) AS open,
			(SELECT count(*) FROM tome_app_git_threads t WHERE t.review=r.id) AS total
			FROM tome_app_git_reviews r WHERE project=? AND channel=? AND folder=? ORDER BY r.updated_at DESC,r.id`,
			scope.project,
			scope.channel,
			scope.folder,
		);
		return rows.map((row) => ({
			id: row.id,
			selection: parseSchema(ReviewSelectionSchema, JSON.parse(row.selection)),
			path: row.path,
			updatedAt: row.updatedAt,
			open: row.open,
			total: row.total,
		}));
	}
	async function act(action: Edit, agent?: { version?: number }) {
		const hash = fingerprint(action);
		const requestId = agent ? `agent:${action.requestId}` : action.requestId;
		const author = agent ? { author: "agent" as const } : {};
		const receipt = async (tx: SqliteExecutor) => {
			const saved = await tx.get<{ fingerprint: string; review: string }>(
				"SELECT fingerprint,review FROM tome_app_git_review_requests WHERE scope=? AND id=?",
				scopeKey,
				requestId,
			);
			if (saved && saved.fingerprint !== hash)
				throw new HttpError(409, "This request ID already belongs to another change.");
			return saved;
		};
		const previous = await receipt(sqlite);
		if (previous) return open(previous.review);
		async function commentContent(selection: ReviewSelection, path: string) {
			const saved = await read(reviewId(scope, selection, path));
			return saved ? capture(saved) : revisions.capture(selection, path);
		}
		const change =
			action.kind === "comment"
				? { ...action, content: await commentContent(action.selection, action.path) }
				: action;
		const id = await sqlite.transaction(async (tx) => {
			const saved = await receipt(tx);
			if (saved) return saved.review;
			const at = Date.now();
			let id: string;
			if (change.kind === "comment") {
				id = change.content.id;
				await tx.run(
					"INSERT INTO tome_app_git_reviews(id,project,channel,folder,selection,path,patch,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
					id,
					scope.project,
					scope.channel,
					scope.folder,
					JSON.stringify(change.content.selection),
					change.content.path,
					change.content.patch,
					at,
				);
				const persisted = await read(id, tx);
				if (!persisted) throw new Error("Captured review was not saved.");
				const quote = reviewQuote(persisted.patch, change.anchor);
				await tx.run(
					"INSERT INTO tome_app_git_threads(id,review,anchor,quote,resolved,version,posts) VALUES(?,?,?,?,0,1,?)",
					randomUUID(),
					id,
					JSON.stringify(change.anchor),
					quote,
					JSON.stringify([{ id: randomUUID(), body: change.body, at, ...author }]),
				);
			} else {
				id = change.review;
				if (!(await read(id, tx))) throw new HttpError(404, "Review unavailable in this conversation.");
				const row = await tx.get<ThreadRow>(
					"SELECT * FROM tome_app_git_threads WHERE id=? AND review=?",
					change.thread,
					id,
				);
				if (!row) throw new HttpError(404, "Review thread unavailable.");
				const current = thread(row);
				if (change.kind === "reply") {
					if (agent && current.version !== agent.version)
						throw new HttpError(409, "Thread changed. Refresh before replying.");
					current.posts.push({ id: randomUUID(), body: change.body, at, ...author });
					await tx.run(
						"UPDATE tome_app_git_threads SET posts=?,version=version+1 WHERE id=?",
						JSON.stringify(current.posts),
						current.id,
					);
				} else {
					if (current.version !== change.version)
						throw new HttpError(409, "Thread changed. Refresh before updating its status.");
					await tx.run(
						"UPDATE tome_app_git_threads SET resolved=?,version=version+1 WHERE id=?",
						change.resolved ? 1 : 0,
						current.id,
					);
				}
			}
			await tx.run("UPDATE tome_app_git_reviews SET updated_at=? WHERE id=?", at, id);
			await tx.run(
				"INSERT INTO tome_app_git_review_requests(channel,scope,id,fingerprint,review) VALUES(?,?,?,?,?)",
				scope.channel,
				scopeKey,
				requestId,
				hash,
				id,
			);
			return id;
		});
		return open(id);
	}
	return { compare: revisions.compare, file, open, history, act };
}
