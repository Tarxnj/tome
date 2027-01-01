import type { StructuredPatchHunk } from "diff";
import { Type, type Static } from "typebox";

const commit = Type.String({ pattern: "^(?:[a-f0-9]{40}|[a-f0-9]{64})$" });
export const BranchHistorySchema = Type.Object({
	branch: Type.Union([Type.String(), Type.Null()]),
	base: commit,
	commits: Type.Array(Type.Object({ hash: commit, parent: commit, subject: Type.String() })),
	more: Type.Boolean(),
});
export type BranchHistory = Static<typeof BranchHistorySchema>;
const snapshot = Type.String({ pattern: "^[a-f0-9]{64}$" });
const id = Type.String({ pattern: "^[a-f0-9-]{36,64}$" });
const path = Type.String({ minLength: 1, maxLength: 4096 });
const body = Type.String({ trim: true, minLength: 1, maxLength: 8000 });
const version = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
export const ReviewSelectionSchema = Type.Union([
	Type.Object({ kind: Type.Literal("commits"), base: commit, head: commit }, { additionalProperties: false }),
	Type.Object({ kind: Type.Literal("worktree"), base: commit, snapshot }, { additionalProperties: false }),
	Type.Object({ kind: Type.Literal("working"), snapshot, staged: Type.Boolean() }, { additionalProperties: false }),
]);
export type ReviewSelection = Static<typeof ReviewSelectionSchema>;
export const ReviewLineSchema = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
export const ReviewAnchorSchema = Type.Object(
	{
		side: Type.Union([Type.Literal("old"), Type.Literal("new")]),
		line: ReviewLineSchema,
		endLine: Type.Optional(ReviewLineSchema),
	},
	{ additionalProperties: false },
);
export type ReviewAnchor = Static<typeof ReviewAnchorSchema>;

export function reviewHunk(hunks: readonly StructuredPatchHunk[], { side, line }: ReviewAnchor) {
	for (const hunk of hunks) {
		const start = side === "old" ? hunk.oldStart : hunk.newStart;
		const end = start + (side === "old" ? hunk.oldLines : hunk.newLines) - 1;
		if (line >= start && line <= end) return { hunk, start, end };
	}
	return undefined;
}

const location = {
	review: id,
	selection: ReviewSelectionSchema,
	path,
	anchor: ReviewAnchorSchema,
	quote: Type.String(),
};
const suggestion = Type.Object({
	...location,
	thread: id,
	version,
	body,
	choices: Type.Array(ReviewAnchorSchema),
});
export type ReviewSuggestion = Static<typeof suggestion>;

const post = Type.Object({ id, body, at: Type.Integer(), author: Type.Optional(Type.Literal("agent")) });
export const ReviewThreadSchema = Type.Object({
	id,
	anchor: ReviewAnchorSchema,
	quote: Type.String(),
	resolved: Type.Boolean(),
	version,
	posts: Type.Array(post),
	origin: Type.Optional(Type.Object({ ...location, movedAtVersion: version })),
});
export type ReviewThread = Static<typeof ReviewThreadSchema>;
const ReviewFileSchema = Type.Object({ path, status: Type.String() });
export const ComparisonSchema = Type.Object({
	selection: ReviewSelectionSchema,
	files: Type.Array(ReviewFileSchema),
});
export type Comparison = Static<typeof ComparisonSchema>;
export const ReviewSchema = Type.Object({
	id,
	selection: ReviewSelectionSchema,
	path,
	patch: Type.String(),
	outdated: Type.Boolean(),
	threads: Type.Array(ReviewThreadSchema),
	suggestions: Type.Array(suggestion),
	markers: Type.Array(
		Type.Object({ review: id, thread: id, body, side: ReviewAnchorSchema.properties.side, line: ReviewLineSchema }),
	),
	moved: Type.Array(Type.Object({ ...location, thread: id })),
});
export type Review = Static<typeof ReviewSchema>;
export const ReviewHistorySchema = Type.Array(
	Type.Object({
		id,
		selection: ReviewSelectionSchema,
		path,
		updatedAt: Type.Integer(),
		open: Type.Integer(),
		total: Type.Integer(),
	}),
);
const SendReviewSchema = Type.Object(
	{
		kind: Type.Literal("send"),
		requestId: id,
		review: id,
		threads: Type.Array(Type.Object({ id, version }, { additionalProperties: false }), { minItems: 1, maxItems: 32 }),
	},
	{ additionalProperties: false },
);
export type SendReview = Static<typeof SendReviewSchema>;
export const ReviewActionSchema = Type.Union([
	SendReviewSchema,
	Type.Object(
		{
			kind: Type.Literal("comment"),
			requestId: id,
			selection: ReviewSelectionSchema,
			path,
			anchor: ReviewAnchorSchema,
			body,
		},
		{ additionalProperties: false },
	),
	Type.Object(
		{
			kind: Type.Literal("move"),
			requestId: id,
			review: id,
			thread: id,
			version,
			selection: ReviewSelectionSchema,
			path,
			anchor: ReviewAnchorSchema,
		},
		{ additionalProperties: false },
	),
	Type.Object(
		{ kind: Type.Literal("reply"), requestId: id, review: id, thread: id, body },
		{ additionalProperties: false },
	),
	Type.Object(
		{ kind: Type.Literal("resolve"), requestId: id, review: id, thread: id, version, resolved: Type.Boolean() },
		{ additionalProperties: false },
	),
]);
export type ReviewAction = Static<typeof ReviewActionSchema>;
