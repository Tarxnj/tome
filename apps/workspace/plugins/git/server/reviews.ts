import { createHash, randomUUID } from "node:crypto";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { HttpError, parseSchema } from "@tome/kit/http";
import {
	ReviewAnchorSchema,
	ReviewSelectionSchema,
	ReviewThreadSchema,
	type Comparison,
	type ReviewAction,
	type Review,
	type ReviewSelection,
	type ReviewThread,
	type ReviewSuggestion,
} from "../review-contract.js";
import { reviewLocations } from "./review-locations.js";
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
interface LocationRow {
	review: string;
	selection: string;
	path: string;
	anchor: string;
	quote: string;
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
	CREATE TABLE IF NOT EXISTS tome_app_git_thread_locations (
		thread TEXT NOT NULL REFERENCES tome_app_git_threads(id) ON DELETE CASCADE,
		review TEXT NOT NULL REFERENCES tome_app_git_reviews(id) ON DELETE CASCADE,
		version INTEGER NOT NULL, anchor TEXT NOT NULL, quote TEXT NOT NULL,
		PRIMARY KEY(thread,version)
	);
	CREATE INDEX IF NOT EXISTS tome_app_git_locations_review ON tome_app_git_thread_locations(review);
	CREATE TABLE IF NOT EXISTS tome_app_git_review_requests (
		channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE, scope TEXT NOT NULL, id TEXT NOT NULL,
		fingerprint TEXT NOT NULL, review TEXT NOT NULL REFERENCES tome_app_git_reviews(id) ON DELETE CASCADE,
		PRIMARY KEY(scope,id)
	);`);
}

function location(row: LocationRow) {
	return {
		review: row.review,
		selection: parseSchema(ReviewSelectionSchema, JSON.parse(row.selection)),
		path: row.path,
		anchor: parseSchema(ReviewAnchorSchema, JSON.parse(row.anchor)),
		quote: row.quote,
	};
}
function thread(row: ThreadRow & { origin?: string | null }): ReviewThread {
	return parseSchema(ReviewThreadSchema, {
		id: row.id,
		anchor: JSON.parse(row.anchor),
		posts: JSON.parse(row.posts),
		quote: row.quote,
		version: row.version,
		resolved: row.resolved === 1,
		...(row.origin && { origin: JSON.parse(row.origin) }),
	});
}
function capture(row: ReviewRow): ReviewCapture {
	return { ...row, selection: parseSchema(ReviewSelectionSchema, JSON.parse(row.selection)) };
}
type Edit = Exclude<ReviewAction, { kind: "send" }>;
function fingerprint(action: Edit) {
	const content =
		action.kind === "comment" || action.kind === "move"
			? [
					selectionKey(action.selection),
					action.path,
					action.anchor.side,
					action.anchor.line,
					...(action.anchor.endLine === undefined ? [] : [action.anchor.endLine]),
					...(action.kind === "comment" ? [action.body] : [action.review, action.thread, action.version]),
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
	async function relatedThreads(target: ReviewCapture & { added: boolean }) {
		const find = reviewLocations(target, async (id) => (await read(id))?.patch);
		const rows = await sqlite.all<LocationRow & { thread: string; version: number; body: string }>(
			`SELECT r.id AS review,r.selection,r.path,t.id AS thread,t.anchor,t.quote,t.version,json_extract(t.posts,'$[0].body') AS body
			FROM tome_app_git_reviews r JOIN tome_app_git_threads t ON t.review=r.id
			WHERE r.project=? AND r.channel=? AND r.folder=? AND r.id<>? AND (r.path=? OR ?) AND t.resolved=0
			ORDER BY r.updated_at DESC,r.id,t.rowid`,
			scope.project,
			scope.channel,
			scope.folder,
			target.id,
			target.path,
			target.added ? 1 : 0,
		);
		const suggestions: ReviewSuggestion[] = [];
		const markers: Review["markers"] = [];
		for (const row of rows) {
			const prior = location(row);
			const [marker] = await find(prior, "marker");
			if (marker)
				markers.push({
					review: prior.review,
					thread: row.thread,
					body: row.body,
					side: marker.side,
					line: marker.line,
				});
			const choices = await find(prior);
			if (choices.length)
				suggestions.push({
					...prior,
					thread: row.thread,
					version: row.version,
					body: row.body,
					choices,
				});
		}
		return { suggestions, markers };
	}
	async function present(saved: ReviewCapture, suggest = false): Promise<Review> {
		const rows = await sqlite.all<ThreadRow & { origin: string | null }>(
			`SELECT t.*, (
				SELECT json_object('review',l.review,'selection',json(r.selection),'path',r.path,
					'anchor',json(l.anchor),'quote',l.quote,'movedAtVersion',
					(SELECT max(version) FROM tome_app_git_thread_locations WHERE thread=t.id))
				FROM tome_app_git_thread_locations l JOIN tome_app_git_reviews r ON r.id=l.review
				WHERE l.thread=t.id ORDER BY l.version LIMIT 1
			) AS origin FROM tome_app_git_threads t WHERE t.review=? ORDER BY t.rowid`,
			saved.id,
		);
		const threads = rows.map(thread);
		const moved = await sqlite.all<LocationRow & { thread: string }>(
			`SELECT l.thread,t.review,r.selection,r.path,l.anchor,l.quote
			FROM tome_app_git_thread_locations l JOIN tome_app_git_threads t ON t.id=l.thread
			JOIN tome_app_git_reviews r ON r.id=t.review
			WHERE l.review=? AND t.review<>l.review AND l.version=(
				SELECT max(version) FROM tome_app_git_thread_locations WHERE review=l.review AND thread=l.thread
			)`,
			saved.id,
		);
		const { outdated, added } = await revisions.inspect(saved);
		return {
			...saved,
			threads,
			outdated,
			moved: moved.map((row) => ({ thread: row.thread, ...location(row) })),
			...(suggest && (!outdated || saved.selection.kind === "commits")
				? await relatedThreads({ ...saved, added })
				: { suggestions: [], markers: [] }),
		};
	}
	async function open(id: string) {
		const row = await read(id);
		if (!row) throw new HttpError(404, "Review unavailable in this conversation.");
		return present(capture(row));
	}
	async function file(selection: ReviewSelection, path: string, listed?: Comparison["files"]) {
		const row = await read(reviewId(scope, selection, path));
		return present(row ? capture(row) : await revisions.capture(selection, path, listed), true);
	}
	async function history() {
		const rows = await sqlite.all<ReviewRow & { updatedAt: number; open: number; total: number }>(
			`SELECT r.id,r.selection,r.path,r.updated_at AS updatedAt,
			(SELECT count(*) FROM tome_app_git_threads t WHERE t.review=r.id AND t.resolved=0) AS open,
			(SELECT count(*) FROM tome_app_git_threads t WHERE t.review=r.id) +
			(SELECT count(DISTINCT l.thread) FROM tome_app_git_thread_locations l
			JOIN tome_app_git_threads t ON t.id=l.thread WHERE l.review=r.id AND t.review<>r.id) AS total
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
		if (agent && action.kind === "move") throw new HttpError(403, "Only the reviewer can move a thread.");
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
		async function moveContent(selection: ReviewSelection, path: string) {
			const target = await revisions.capture(selection, path);
			const { added, outdated } = await revisions.inspect(target);
			if (selection.kind !== "commits" && outdated)
				throw new HttpError(409, "Revision changed. Refresh the file list.");
			return { ...target, added };
		}
		const change =
			action.kind === "comment"
				? { ...action, content: await commentContent(action.selection, action.path) }
				: action.kind === "move"
					? { ...action, content: await moveContent(action.selection, action.path) }
					: action;
		const id = await sqlite.transaction(async (tx) => {
			const saved = await receipt(tx);
			if (saved) return saved.review;
			const at = Date.now();
			let id: string;
			if (change.kind === "comment" || change.kind === "move") {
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
				if (persisted.patch !== change.content.patch)
					throw new HttpError(409, "Patch changed. Refresh the review.");
				if (change.kind === "comment") {
					const quote = reviewQuote(persisted.patch, change.anchor);
					await tx.run(
						"INSERT INTO tome_app_git_threads(id,review,anchor,quote,resolved,version,posts) VALUES(?,?,?,?,0,1,?)",
						randomUUID(),
						id,
						JSON.stringify(change.anchor),
						quote,
						JSON.stringify([{ id: randomUUID(), body: change.body, at, ...author }]),
					);
				}
			} else id = change.review;
			if (change.kind !== "comment") {
				const prior = await read(change.review, tx);
				if (!prior) throw new HttpError(404, "Review unavailable in this conversation.");
				const row = await tx.get<ThreadRow>(
					"SELECT * FROM tome_app_git_threads WHERE id=? AND review=?",
					change.thread,
					change.review,
				);
				if (!row) throw new HttpError(404, "Review thread unavailable.");
				const current = thread(row);
				if (change.kind === "move") {
					const target = change.content;
					if (current.resolved || current.version !== change.version)
						throw new HttpError(409, "Thread changed. Refresh before moving it.");
					const find = reviewLocations(target, async () => prior.patch);
					const choices = await find({
						...capture(prior),
						review: change.review,
						anchor: current.anchor,
						quote: current.quote,
					});
					const { side, line, endLine } = change.anchor;
					if (
						!choices.some((option) => option.side === side && option.line === line && option.endLine === endLine)
					)
						throw new HttpError(409, "Choose a matching location in this patch.");
					await tx.run(
						"INSERT INTO tome_app_git_thread_locations(thread,review,version,anchor,quote) VALUES(?,?,?,?,?)",
						row.id,
						change.review,
						row.version + 1,
						row.anchor,
						row.quote,
					);
					await tx.run(
						"UPDATE tome_app_git_threads SET review=?,anchor=?,quote=?,version=version+1 WHERE id=?",
						id,
						JSON.stringify(change.anchor),
						reviewQuote(target.patch, change.anchor),
						row.id,
					);
				} else if (change.kind === "reply") {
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
