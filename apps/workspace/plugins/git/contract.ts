import { Type, type Static } from "typebox";

export const GitFileSchema = Type.Object({
	path: Type.String(),
	index: Type.String(),
	worktree: Type.String(),
	conflict: Type.Optional(Type.String()),
});

export const RepositorySchema = Type.Object({
	branch: Type.String(),
	head: Type.String(),
	merging: Type.Optional(Type.Literal(true)),
	snapshot: Type.String(),
	files: Type.Array(GitFileSchema),
	upstream: Type.Optional(Type.String()),
	reviewed: Type.Optional(Type.Boolean()),
	check: Type.Optional(
		Type.Object({
			label: Type.String(),
			exitCode: Type.Union([Type.Number(), Type.Null()]),
			stale: Type.Boolean(),
			at: Type.String(),
		}),
	),
});
export type Repository = Static<typeof RepositorySchema>;

const snapshot = Type.String({ pattern: "^[a-f0-9]{64}$" });
const path = Type.String({ minLength: 1, maxLength: 4096 });
export const GitAction = Type.Union([
	Type.Object({ kind: Type.Literal("review"), snapshot }),
	Type.Object({ kind: Type.Enum(["stage", "unstage"]), path, snapshot }),
	Type.Object({
		kind: Type.Literal("commit"),
		message: Type.String({ trim: true, minLength: 1, maxLength: 4000 }),
		snapshot,
	}),
	Type.Object({
		kind: Type.Literal("worktree"),
		branch: Type.String({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,70}$" }),
		snapshot,
	}),
]);

export const integrationStrategies = ["ff-only", "merge", "squash", "rebase"] as const;
export type IntegrationStrategy = (typeof integrationStrategies)[number];
export const WorktreeAction = Type.Union([
	Type.Object(
		{ kind: Type.Literal("integrate"), snapshot, strategy: Type.Optional(Type.Enum(integrationStrategies)) },
		{ additionalProperties: false },
	),
	Type.Object({ kind: Type.Enum(["discard", "resolve"]), snapshot }, { additionalProperties: false }),
]);
export type WorktreeRequest = Static<typeof WorktreeAction>;
export const WorktreeReviewSchema = Type.Object({
	snapshot: Type.String(),
	patch: Type.String(),
	files: Type.Array(Type.String()),
	head: Type.String(),
	branch: Type.String(),
	integrateBlocked: Type.Optional(Type.String()),
	integration: Type.Enum(["linear", "diverged", "conflict", "included"]),
	canResolve: Type.Boolean(),
	discardBlocked: Type.Optional(Type.String()),
});
export type WorktreeReview = Static<typeof WorktreeReviewSchema>;

export function checkLabel(command: string) {
	return /^((?:(?:npm|pnpm|yarn|bun) (?:run )?(?:test|check|build|lint|typecheck|verify)(?::[\w-]+)?|(?:npx )?(?:vitest|jest|tsc)|node --test|(?:python3? -m )?pytest|(?:cargo|go|make) test))(?: [\w./@=,:+-]+)*$/.exec(
		command.trim(),
	)?.[1];
}
