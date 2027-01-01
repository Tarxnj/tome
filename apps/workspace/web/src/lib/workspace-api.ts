import {
	BootstrapDataSchema,
	UserSettingsSchema,
	ModelCatalogueSchema,
	type EndpointApi,
	type PromptCachePreference,
	type EndpointEdit,
	type EndpointModels,
	OAuthSessionStateSchema,
	AgentSchema,
	ChannelSummarySchema,
	TranscriptPageSchema,
	ChannelDetailSchema,
	CompactionResultSchema,
	ChatFileSchema,
	AttachmentSummarySchema,
	SkillSchema,
	GlobalSearchResultSchema,
	BackupInfoSchema,
	RecoveryStatusSchema,
	KeyStorageSchema,
	type KeyStorage,
	type RecoveryAction,
	TomeImportSummarySchema,
	ApprovalRequestSchema,
	ApprovalRuleSchema,
	AuditEventSchema,
	ActiveWorkSchema,
	DirectoryAppSchema,
	McpServerConfigSchema,
	A2aPeerConfigSchema,
	ComputerControlStateSchema,
	ComputerActivityEntrySchema,
	ExtensionSuggestionSchema,
	WorkspaceFileEntrySchema,
	WorkspaceFilePreviewSchema,
	type CreateProfileInput,
	type ApprovalDecision,
	type ArchiveChat,
	type ChannelSummary,
	type CreateChannelInput,
	type SendMessageInput,
	type CreateA2aPeerInput,
	type CreateApprovalRuleInput,
	type CreateMcpServerInput,
	type ChangeAppAuthentication,
	type CreateSkillInput,
	type McpServerConfig,
	type ThinkingLevel,
	type ToolChanges,
	type UpdateAgentInput,
	type UpdateSettingsInput,
	type UpdateSkillInput,
} from "@tome/shared";
import { Type, type TSchema } from "typebox";
import { requestData, successResponse } from "./http-client.js";
import { downloadAuthenticatedFile, fetchDownload } from "./downloads.js";

const messageResponse = Type.Object({
	channel: ChannelSummarySchema,
	runId: Type.Union([Type.String(), Type.Null()]),
	submissionId: Type.Optional(Type.Integer()),
});
function postJson<S extends TSchema>(schema: S, path: string, body?: unknown) {
	return requestData(schema, path, { method: "POST", body: JSON.stringify(body) });
}
function patchJson<S extends TSchema>(schema: S, path: string, body: unknown) {
	return requestData(schema, path, { method: "PATCH", body: JSON.stringify(body) });
}
function deleteJson<S extends TSchema>(schema: S, path: string) {
	return requestData(schema, path, { method: "DELETE" });
}
export const api = {
	terminals: (agentId: string, channelId: string) =>
		requestData(Type.Array(Type.String()), `/api/terminals?${new URLSearchParams({ agentId, channelId })}`),

	voice: () =>
		requestData(
			Type.Object({
				service: Type.Union([Type.String(), Type.Null()]),
				hostPlayback: Type.Optional(Type.Boolean()),
			}),
			"/api/voice",
		),
	transcribe: (audio: Blob, signal: AbortSignal) =>
		requestData(Type.Object({ text: Type.String() }), "/api/voice/transcribe", {
			method: "POST",
			headers: { "content-type": audio.type },
			body: audio,
			signal,
		}),
	bootstrap: () => requestData(BootstrapDataSchema, "/api/bootstrap"),
	updateSettings: (patch: UpdateSettingsInput) => patchJson(UserSettingsSchema, "/api/settings", patch),
	promptTemplates: (agentId: string, channelId: string | null, profileId: string) =>
		requestData(
			Type.Array(SkillSchema),
			`/api/skills/templates/${encodeURIComponent(agentId)}?${new URLSearchParams({ profileId, ...(channelId && { channelId }) })}`,
		),

	saveApiKey: (provider: string, apiKey: string) =>
		postJson(ModelCatalogueSchema, "/api/ai/api-key", { provider, apiKey }),
	saveEndpoint: (input: {
		id: string;
		name: string;
		baseUrl: string;
		apiKey?: string;
		defaultModel?: string;
		api?: EndpointApi;
		models?: EndpointModels;
	}) => postJson(ModelCatalogueSchema, "/api/ai/endpoint", input),
	saveEndpointModel: (input: EndpointEdit) => postJson(ModelCatalogueSchema, "/api/ai/endpoint/model", input),
	discoverEndpoint: (baseUrl: string, apiKey?: string, api?: EndpointApi) =>
		postJson(Type.Object({ models: Type.Array(Type.String()) }), "/api/ai/endpoint/discover", {
			baseUrl,
			apiKey,
			api,
		}),
	setDefaultModel: (provider: string, modelId?: string | null, thinking?: ThinkingLevel) =>
		postJson(ModelCatalogueSchema, "/api/ai/default", { provider, modelId, thinking }),
	removeConnection: (providerId: string) =>
		deleteJson(ModelCatalogueSchema, `/api/ai/connections/${encodeURIComponent(providerId)}`),
	setPromptCache: (provider: string, preference: PromptCachePreference) =>
		postJson(ModelCatalogueSchema, "/api/ai/prompt-cache", { provider, ...preference }),
	setAccountModels: (enabled: boolean) =>
		enabled
			? postJson(ModelCatalogueSchema, "/api/ai/connections/openrouter/models")
			: deleteJson(ModelCatalogueSchema, "/api/ai/connections/openrouter/models"),
	startProviderSignIn: (provider: string, method: "oauth" | "api-key") =>
		postJson(OAuthSessionStateSchema, `/api/ai/${method}/start`, { provider }),
	getOAuth: (id: string) => requestData(OAuthSessionStateSchema, `/api/ai/oauth/${encodeURIComponent(id)}`),
	submitOAuthCode: (id: string, code: string, promptId: string) =>
		postJson(OAuthSessionStateSchema, `/api/ai/oauth/${encodeURIComponent(id)}/submit`, { code, promptId }),
	cancelOAuth: (id: string) => postJson(successResponse, `/api/ai/oauth/${encodeURIComponent(id)}/cancel`),

	getAgent: (id: string) => requestData(AgentSchema, `/api/agents/${encodeURIComponent(id)}`),

	changeTools: (id: string, changes: ToolChanges) =>
		patchJson(successResponse, `/api/agents/${encodeURIComponent(id)}/tools`, changes),
	createProfile: (input: CreateProfileInput) => postJson(AgentSchema, "/api/agents", input),
	updateAgent: (id: string, patch: UpdateAgentInput) =>
		patchJson(AgentSchema, `/api/agents/${encodeURIComponent(id)}`, patch),
	deleteAgent: (id: string) => deleteJson(successResponse, `/api/agents/${encodeURIComponent(id)}`),

	listChannels: () => requestData(Type.Array(ChannelSummarySchema), "/api/channels"),
	createChannel: (input: CreateChannelInput) => postJson(messageResponse, "/api/channels", input),
	getEarlierMessages: async (id: string, through: number, signal?: AbortSignal) => {
		const page = await requestData(
			TranscriptPageSchema,
			`/api/channels/${encodeURIComponent(id)}/history?through=${through}`,
			signal && { signal },
		);
		if (page.earlierThrough !== undefined && page.earlierThrough >= through)
			throw new Error("Could not load earlier messages. Reopen the conversation and try again.");
		return page;
	},
	getChannel: (id: string) => requestData(ChannelDetailSchema, `/api/channels/${encodeURIComponent(id)}?history=page`),
	updateChannel: (
		id: string,
		patch:
			| ArchiveChat
			| Partial<
					Pick<
						ChannelSummary,
						"summary" | "pinned" | "modelProvider" | "modelId" | "thinkingLevel" | "approvalMode"
					>
			  >,
	) => patchJson(ChannelSummarySchema, `/api/channels/${encodeURIComponent(id)}`, patch),
	deleteChannel: (id: string) => deleteJson(successResponse, `/api/channels/${encodeURIComponent(id)}`),
	sendMessage: (channelId: string, input: SendMessageInput) =>
		postJson(messageResponse, `/api/channels/${encodeURIComponent(channelId)}/messages`, input),
	withdrawMessage: (channelId: string, submissionId: number) =>
		deleteJson(successResponse, `/api/channels/${encodeURIComponent(channelId)}/submissions/${submissionId}`),
	stopChannel: (channelId: string, runId: string) =>
		postJson(
			successResponse,
			`/api/channels/${encodeURIComponent(channelId)}/stop?runId=${encodeURIComponent(runId)}`,
		),
	markRead: (channelId: string, at: string) =>
		postJson(successResponse, `/api/channels/${encodeURIComponent(channelId)}/read?at=${encodeURIComponent(at)}`),
	forkChannel: (channelId: string, atEntryId?: number, requestId?: string) =>
		postJson(ChannelSummarySchema, `/api/channels/${encodeURIComponent(channelId)}/fork`, { atEntryId, requestId }),
	compactChannel: (channelId: string, instructions?: string) =>
		postJson(
			CompactionResultSchema,
			`/api/channels/${encodeURIComponent(channelId)}/compact`,
			instructions ? { instructions } : {},
		),
	cancelCompaction: (channelId: string, runId: string) =>
		deleteJson(
			successResponse,
			`/api/channels/${encodeURIComponent(channelId)}/compact?runId=${encodeURIComponent(runId)}`,
		),

	chatFiles: (search: string, origin = "") =>
		requestData(
			Type.Array(ChatFileSchema),
			`/api/attachments?origin=${encodeURIComponent(origin)}&q=${encodeURIComponent(search)}`,
		),
	uploadAttachment: (input: { channelId?: string | null; filename: string; mimeType: string; dataBase64: string }) =>
		postJson(AttachmentSummarySchema, "/api/attachments", input),

	deleteSavedTool: (agentId: string, name: string) =>
		deleteJson(successResponse, `/api/agents/${encodeURIComponent(agentId)}/tools/${encodeURIComponent(name)}`),
	createSkill: (input: CreateSkillInput) => postJson(SkillSchema, "/api/skills", input),
	updateSkill: (slug: string, patch: UpdateSkillInput) =>
		patchJson(SkillSchema, `/api/skills/${encodeURIComponent(slug)}`, patch),
	deleteSkill: (slug: string) => deleteJson(successResponse, `/api/skills/${encodeURIComponent(slug)}`),

	searchGlobal: (q: string, profileId: string, limit = 15) =>
		requestData(
			GlobalSearchResultSchema,
			`/api/search?q=${encodeURIComponent(q)}&limit=${limit}&profile=${encodeURIComponent(profileId)}`,
		),
	keyStorage: () => requestData(KeyStorageSchema, "/api/backups/key-storage"),
	updateKeyStorage: (config: KeyStorage) => postJson(KeyStorageSchema, "/api/backups/key-storage", config),
	recoveryStatus: () => requestData(RecoveryStatusSchema, "/api/backups/continuous"),
	updateRecovery: (action: RecoveryAction) => postJson(RecoveryStatusSchema, "/api/backups/continuous", action),
	listBackups: () => requestData(Type.Array(BackupInfoSchema), "/api/backups"),
	createBackup: () => postJson(BackupInfoSchema, "/api/backup"),
	deleteBackup: (filename: string) => deleteJson(successResponse, `/api/backups/${encodeURIComponent(filename)}`),
	importArchive: (archive: unknown, verifyChecksum = true) =>
		postJson(TomeImportSummarySchema, "/api/import", { archive, verifyChecksum }),

	decideApproval: (id: string, decision: ApprovalDecision) =>
		postJson(ApprovalRequestSchema, `/api/approvals/${encodeURIComponent(id)}/decide`, { decision }),
	listApprovalRules: () => requestData(Type.Array(ApprovalRuleSchema), "/api/approval-rules"),
	createApprovalRule: (input: CreateApprovalRuleInput) => postJson(ApprovalRuleSchema, "/api/approval-rules", input),
	deleteApprovalRule: (id: string) => deleteJson(successResponse, `/api/approval-rules/${encodeURIComponent(id)}`),

	activeWork: (agentId?: string) =>
		requestData(
			Type.Array(ActiveWorkSchema),
			`/api/activity/tasks${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ""}`,
		),
	listAudit: (agentId?: string) =>
		requestData(
			Type.Array(AuditEventSchema),
			`/api/audit${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ""}`,
		),

	appSignIn: (app: McpServerConfig) =>
		postJson(
			Type.Object({ url: Type.String() }),
			`/api/apps/${encodeURIComponent(app.id)}/${app.googleSignIn ? "google-sign-in" : "sign-in"}`,
		),
	previewPdf: async (id: string, signal: AbortSignal, path?: string) => {
		const response = await fetchDownload(path ?? `/api/attachments/${encodeURIComponent(id)}`, signal);
		const bytes = await response.blob();
		if ((await bytes.slice(0, 5).text()) !== "%PDF-") throw new Error("This file has no PDF header.");
		return bytes.slice(0, bytes.size, "application/pdf");
	},
	previewDocument: (id: string) =>
		requestData(
			Type.Object({ text: Type.String(), widget: Type.Optional(Type.Literal(true)) }),
			`/api/attachments/${encodeURIComponent(id)}/preview`,
		),
	searchApps: (q: string) => postJson(Type.Array(DirectoryAppSchema), "/api/apps/search", { q }),
	addRequestedApp: (id: string) => postJson(McpServerConfigSchema, `/api/apps/requests/${encodeURIComponent(id)}`),
	createApp: (input: CreateMcpServerInput) => postJson(McpServerConfigSchema, "/api/apps", input),
	configureApp: (app: McpServerConfig, connection: CreateMcpServerInput) =>
		postJson(McpServerConfigSchema, `/api/apps/${encodeURIComponent(app.id)}/configuration`, {
			updatedAt: app.updatedAt,
			connection,
		}),
	changeAppAuthentication: (id: string, method: ChangeAppAuthentication) =>
		postJson(McpServerConfigSchema, `/api/apps/${encodeURIComponent(id)}/authentication`, method),
	signOutApp: (id: string) => postJson(McpServerConfigSchema, `/api/apps/${encodeURIComponent(id)}/sign-out`),
	cancelAppSignIn: (id: string) => postJson(successResponse, `/api/apps/${encodeURIComponent(id)}/cancel-sign-in`),
	updateApp: (id: string, patch: { enabled?: boolean; agentIds?: string[] }) =>
		patchJson(McpServerConfigSchema, `/api/apps/${encodeURIComponent(id)}`, patch),
	deleteApp: (id: string) => deleteJson(successResponse, `/api/apps/${encodeURIComponent(id)}`),
	reconnectApp: (id: string) => postJson(McpServerConfigSchema, `/api/apps/${encodeURIComponent(id)}/reconnect`),
	createA2aPeer: (input: CreateA2aPeerInput) => postJson(A2aPeerConfigSchema, "/api/a2a/peers", input),
	updateA2aPeer: (id: string, patch: { enabled?: boolean }) =>
		patchJson(A2aPeerConfigSchema, `/api/a2a/peers/${encodeURIComponent(id)}`, patch),
	deleteA2aPeer: (id: string) => deleteJson(successResponse, `/api/a2a/peers/${encodeURIComponent(id)}`),
	refreshA2aPeer: (id: string) => postJson(A2aPeerConfigSchema, `/api/a2a/peers/${encodeURIComponent(id)}/refresh`),

	getComputerStatus: (agentId: string) =>
		requestData(ComputerControlStateSchema, `/api/computers/${encodeURIComponent(agentId)}/status`),
	getComputerActivity: (agentId: string) =>
		requestData(Type.Array(ComputerActivityEntrySchema), `/api/computers/${encodeURIComponent(agentId)}/activity`),
	contextSuggestions: (channelId: string) =>
		requestData(Type.Array(ExtensionSuggestionSchema), `/api/channels/${encodeURIComponent(channelId)}/context`),
	listWorkspaceFiles: (agentId: string, path: string, channelId: string, page = 1) =>
		requestData(
			Type.Object({
				path: Type.String(),
				entries: Type.Array(WorkspaceFileEntrySchema),
				page: Type.Optional(Type.Integer({ minimum: 1 })),
				pages: Type.Optional(Type.Integer({ minimum: 1 })),
				machine: Type.Optional(Type.String()),
				upload: Type.Optional(Type.Boolean()),
			}),
			`/api/computers/${encodeURIComponent(agentId)}/files?${new URLSearchParams({ path, channelId, ...(page > 1 && { page: String(page) }) })}`,
		),
	transferWorkspaceFile: (agentId: string, channelId: string, machine: string, path: string, dataBase64?: string) => {
		const url = `/api/computers/${encodeURIComponent(agentId)}/transfer?${new URLSearchParams({ machine, channelId, path })}`;
		return dataBase64 === undefined
			? downloadAuthenticatedFile(url, path.slice(path.lastIndexOf("/") + 1))
			: postJson(Type.Object({ path: Type.String() }), url, { dataBase64 });
	},
	saveWorkspaceFile: (agentId: string, path: string, channelId: string, version: string, content: string) =>
		patchJson(
			Type.Object({ path: Type.String() }),
			`/api/computers/${encodeURIComponent(agentId)}/file?${new URLSearchParams({ path, channelId })}`,
			{ version, content },
		),
	readWorkspaceFile: (agentId: string, path: string, channelId: string) =>
		requestData(
			WorkspaceFilePreviewSchema,
			`/api/computers/${encodeURIComponent(agentId)}/file?path=${encodeURIComponent(path)}&channelId=${encodeURIComponent(channelId)}`,
		),
	setComputerControl: (agentId: string, holder: "agent" | "human") =>
		postJson(ComputerControlStateSchema, `/api/computers/${encodeURIComponent(agentId)}/control`, { holder }),
	resetTerminal: (agentId: string, channelId: string) =>
		postJson(
			ComputerControlStateSchema,
			`/api/computers/${encodeURIComponent(agentId)}/terminal/reset?channelId=${encodeURIComponent(channelId)}`,
		),
	navigateBrowser: (agentId: string, url: string) =>
		postJson(
			Type.Object({ url: Type.String(), title: Type.String() }),
			`/api/computers/${encodeURIComponent(agentId)}/browser/navigate`,
			{
				url,
			},
		),
};
