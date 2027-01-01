import { Type, type Static } from "typebox";
import { THINKING_LEVELS } from "../providers/contract.js";
import { TOOL_POLICY_MODES } from "../approvals/contract.js";

// Profile and project IDs restored from backups may contain periods.
export const AgentIdSchema = Type.String({ pattern: "^[A-Za-z0-9_.-]{0,127}[A-Za-z0-9_-]$" });
export const ProjectAccessSchema = Type.Record(AgentIdSchema, Type.Enum(["allow", "block"]), {
	additionalProperties: false,
	maxProperties: 256,
});
export type ProjectAccess = Static<typeof ProjectAccessSchema>;

export const ProjectDefaultsSchema = Type.Object(
	{
		parentId: Type.String({ minLength: 1, maxLength: 128 }),
		model: Type.Boolean(),
		instructions: Type.Boolean(),
	},
	{ additionalProperties: false },
);
export const CreateProfileSchema = Type.Object(
	{
		name: Type.String({ trim: true, minLength: 1, maxLength: 80 }),
		instructions: Type.Optional(Type.String({ maxLength: 12000 })),
		avatarSeed: Type.Optional(Type.String({ trim: true, maxLength: 80 })),
		enabledTools: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 256 })),
	},
	{ additionalProperties: false },
);
export type CreateProfileInput = Static<typeof CreateProfileSchema>;

export const InstructionFilesSchema = Type.Enum(["off", "root", "workspace", "parents"]);
export const AgentSchema = Type.Object({
	kind: Type.Enum(["profile", "project"]),
	profileId: Type.Optional(Type.String()),
	profileName: Type.Optional(Type.String()),
	ownerProfileId: Type.Optional(Type.String()),
	defaults: Type.Optional(ProjectDefaultsSchema),
	projectMachine: Type.Optional(Type.String()),
	id: Type.String(),
	name: Type.String(),
	title: Type.String(),
	roleDescription: Type.String(),
	instructions: Type.String(),
	instructionFiles: Type.Optional(InstructionFilesSchema),
	avatarSeed: Type.String(),
	provider: Type.Union([Type.String(), Type.Null()]),
	modelId: Type.Union([Type.String(), Type.Null()]),
	thinkingLevel: Type.Union([Type.Enum(THINKING_LEVELS), Type.Null()]),
	workspaceDir: Type.String(),
	toolPolicy: Type.Enum(TOOL_POLICY_MODES),
	enabledTools: Type.Array(Type.String()),
	a2aExposed: Type.Boolean(),
	allowSubagents: Type.Boolean(),
	allowDelegation: Type.Boolean(),
	pinned: Type.Boolean(),
	hidden: Type.Boolean(),
	paused: Type.Boolean(),
	builtIn: Type.Boolean(),
	createdAt: Type.String(),
	updatedAt: Type.String(),
});
export type Agent = Static<typeof AgentSchema>;

export function hasInstructionParent(
	project: Agent,
	parent: Agent | undefined,
	folder = project.workspaceDir,
): parent is Agent {
	if (
		project.kind !== "project" ||
		project.projectMachine ||
		parent?.kind !== "project" ||
		parent.projectMachine ||
		project.defaults?.parentId !== parent.id ||
		!parent.workspaceDir ||
		folder === parent.workspaceDir
	)
		return false;
	const root = parent.workspaceDir;
	const separator = root.startsWith("/") ? "/" : "\\";
	return folder.startsWith(root.endsWith(separator) ? root : root + separator);
}

export const AgentMemorySchema = Type.Object(
	{
		text: Type.String({ maxLength: 2048 }),
		revision: Type.Union([Type.Null(), Type.String({ minLength: 1, maxLength: 64 })]),
	},
	{ additionalProperties: false },
);
export type AgentMemory = Static<typeof AgentMemorySchema>;

export const ToolChangesSchema = Type.Record(Type.String(), Type.Boolean(), { minProperties: 1 });
export type ToolChanges = Static<typeof ToolChangesSchema>;

export function applyToolChanges(enabled: readonly string[], changes: ToolChanges) {
	const selected = new Set(enabled);
	for (const [name, value] of Object.entries(changes)) {
		if (value) selected.add(name);
		else selected.delete(name);
	}
	return [...selected];
}

export function parentAllowsTool(project: Agent, parent: Agent | undefined, name: string) {
	if (!project.defaults) return true;
	if (!parent || parent.id !== project.defaults.parentId) return false;
	return parent.enabledTools.includes(name) || (name === "remote_command" && !!project.projectMachine);
}

export const UpdateAgentSchema = Type.Object({
	resumeDefaults: Type.Optional(Type.Enum(["model", "instructions"])),
	name: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 80 })),
	title: Type.Optional(Type.String({ trim: true, maxLength: 160 })),
	roleDescription: Type.Optional(Type.String({ trim: true, maxLength: 500 })),
	instructions: Type.Optional(Type.String({ maxLength: 12_000 })),
	instructionFiles: Type.Optional(InstructionFilesSchema),
	avatarSeed: Type.Optional(Type.String({ trim: true, maxLength: 80 })),
	provider: Type.Optional(Type.Union([Type.String({ trim: true }), Type.Null()])),
	modelId: Type.Optional(Type.Union([Type.String({ trim: true }), Type.Null()])),
	thinkingLevel: Type.Optional(Type.Union([Type.Enum(THINKING_LEVELS), Type.Null()])),
	workspaceDir: Type.Optional(Type.String({ trim: true, maxLength: 500 })),
	toolPolicy: Type.Optional(Type.Enum(TOOL_POLICY_MODES)),
	enabledTools: Type.Optional(Type.Array(Type.String())),
	a2aExposed: Type.Optional(Type.Boolean()),
	allowSubagents: Type.Optional(Type.Boolean()),
	allowDelegation: Type.Optional(Type.Boolean()),
	pinned: Type.Optional(Type.Boolean()),
	hidden: Type.Optional(Type.Boolean()),
	paused: Type.Optional(Type.Boolean()),
});

export type UpdateAgentInput = Static<typeof UpdateAgentSchema>;
