import { ManagedPolicyInfoSchema } from "./managed-policy.js";
import { BuiltinSchema } from "../tools/contract.js";
import { ComputerControlStateSchema } from "../computer/contract.js";
import { Type, type Static } from "typebox";
import { ModelCatalogueSchema } from "../providers/contract.js";
import { ApprovalRequestSchema } from "../approvals/contract.js";
import { AgentSchema } from "../agents/contract.js";
import { ChannelSummarySchema, SubagentRunSummarySchema } from "../chat/contract.js";
import { A2aPeerConfigSchema, McpServerConfigSchema } from "../connections/contract.js";
import { SavedToolSchema } from "../authoring/contract.js";
import { SkillSchema } from "../skills/contract.js";
import { ProviderCatalogEntrySchema } from "../providers/provider-catalog.js";

export const guideStages = ["review", "edit", "history", "return"] as const;
const guideStage = Type.Enum(guideStages);
const guideChat = Type.String({ minLength: 1, maxLength: 128 });
export const GuideProgressSchema = Type.Object(
	{
		progress: Type.Union([
			Type.Null(),
			Type.Object({ chat: guideChat, stage: guideStage }, { additionalProperties: false }),
		]),
	},
	{ additionalProperties: false },
);
export type GuideProgress = NonNullable<Static<typeof GuideProgressSchema>["progress"]>;
export const GuideChangeSchema = Type.Object(
	{
		chat: guideChat,
		stage: Type.Union([guideStage, Type.Literal("done")]),
	},
	{ additionalProperties: false },
);

export const WorkspaceFoldersSchema = Type.Object({ directory: Type.String(), folders: Type.Array(Type.String()) });
export type WorkspaceFolders = Static<typeof WorkspaceFoldersSchema>;

export const THEME_PREFERENCES = ["system", "light", "dark"] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const CONVERSATION_VIEWS = ["detailed", "compact"] as const;

export type ConversationView = (typeof CONVERSATION_VIEWS)[number];

export function foldSearchText(text: string) {
	return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export const GlobalSearchResultSchema = Type.Object({
	skills: Type.Optional(
		Type.Array(Type.Object({ slug: Type.String(), title: Type.String(), summary: Type.String() })),
	),
	messages: Type.Array(
		Type.Object({
			channelId: Type.String(),
			channelTitle: Type.String(),
			entryId: Type.Optional(Type.Integer({ minimum: 1 })),
			agentId: Type.String(),
			agentName: Type.String(),
			agentAvatarSeed: Type.String(),
			role: Type.Enum(["user", "assistant", "tool", "note"]),
			snippet: Type.String(),
			createdAt: Type.String(),
		}),
	),
});
export type GlobalSearchResult = Static<typeof GlobalSearchResultSchema>;

export const BackupInfoSchema = Type.Object({
	filename: Type.String(),
	bytes: Type.Number(),
	createdAt: Type.String(),
	integrityOk: Type.Optional(Type.Boolean()),
});
export type BackupInfo = Static<typeof BackupInfoSchema>;

export const TomeImportSummarySchema = Type.Object({
	conversationsImported: Type.Number(),
	entriesImported: Type.Number(),
	agentsImported: Type.Number(),
	skillsImported: Type.Number(),
	savedToolsImported: Type.Number(),
	channelsImported: Type.Number(),
});
export type TomeImportSummary = Static<typeof TomeImportSummarySchema>;

export const scriptLimitBounds = {
	codeSeconds: { minimum: 1, maximum: 600 },
	codeMemoryMiB: { minimum: 8, maximum: 256 },
} as const;
const codeSeconds = Type.Integer(scriptLimitBounds.codeSeconds);
const codeMemoryMiB = Type.Integer(scriptLimitBounds.codeMemoryMiB);
export const UserSettingsSchema = Type.Object({
	codeSeconds,
	codeMemoryMiB,
	userName: Type.String(),
	askFirst: Type.Boolean(),
	defaultWorkspaceDir: Type.String(),
	theme: Type.Enum(THEME_PREFERENCES),
	conversationView: Type.Enum(CONVERSATION_VIEWS),
	onboardingCompleted: Type.Boolean(),
});
export type UserSettings = Static<typeof UserSettingsSchema>;

export const UpdateSettingsSchema = Type.Object({
	codeSeconds: Type.Optional(codeSeconds),
	codeMemoryMiB: Type.Optional(codeMemoryMiB),
	userName: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 80 })),
	askFirst: Type.Optional(Type.Boolean()),
	defaultWorkspaceDir: Type.Optional(Type.String({ trim: true, minLength: 1, maxLength: 500 })),
	theme: Type.Optional(Type.Enum(THEME_PREFERENCES)),
	conversationView: Type.Optional(Type.Enum(CONVERSATION_VIEWS)),
	onboardingCompleted: Type.Optional(Type.Boolean()),
});

export type UpdateSettingsInput = Static<typeof UpdateSettingsSchema>;

export const DiscussionSummarySchema = Type.Object({
	names: Type.Array(Type.String()),
	lastGuest: Type.Union([Type.String(), Type.Null()]),
});
export type DiscussionSummary = Static<typeof DiscussionSummarySchema>;

export const BootstrapDataSchema = Type.Object({
	managedPolicy: Type.Optional(ManagedPolicyInfoSchema),
	managedInstallation: Type.Optional(Type.Boolean()),
	sourceUpdates: Type.Optional(Type.Boolean()),
	administration: Type.Optional(Type.Boolean()),
	backgroundHost: Type.Optional(Type.Enum(["desktop", "service"])),
	disabledApps: Type.Optional(Type.Immutable(Type.Array(Type.String()))),
	isolateWorkspaces: Type.Boolean(),
	discussions: Type.Optional(Type.Record(Type.String(), DiscussionSummarySchema)),
	settings: UserSettingsSchema,
	catalogue: ModelCatalogueSchema,
	providerCatalog: Type.Immutable(Type.Array(ProviderCatalogEntrySchema)),
	shellTools: Type.Optional(Type.Immutable(Type.Array(Type.String()))),
	extensionTools: Type.Immutable(Type.Array(Type.String())),
	disabledExtensions: Type.Immutable(Type.Array(BuiltinSchema)),
	savedTools: Type.Immutable(Type.Array(SavedToolSchema)),
	agents: Type.Array(AgentSchema),
	channels: Type.Array(ChannelSummarySchema),
	skills: Type.Array(SkillSchema),
	pendingApprovals: Type.Array(ApprovalRequestSchema),
	apps: Type.Array(McpServerConfigSchema),
	a2aPeers: Type.Array(A2aPeerConfigSchema),
	activeSubagents: Type.Array(SubagentRunSummarySchema),
	browserAvailable: Type.Boolean(),
	browserStatus: ComputerControlStateSchema.properties.browserStatus,
	defaultAgentId: Type.String(),
});
export type BootstrapData = Static<typeof BootstrapDataSchema>;
export * from "./diagnostics.js";
export * from "./pending-work.js";

export * from "./managed-policy.js";
export * from "./shortcuts.js";
