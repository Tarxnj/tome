import { defineExtension, defineTool } from "@tome/agent";
import { randomUUID } from "node:crypto";
import { HttpError } from "@tome/spine/http";
import {
	canUseApp,
	type Agent,
	type ApprovalRequest,
	APP_SIGN_IN_SCOPE,
	suggestedApp,
	APP_PRESETS,
} from "@tome/shared";
import { Type } from "typebox";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import type { TomeDb } from "../../../src/storage/database.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { getMcpServer } from "./connection-store.js";
import { privateAppChat } from "./app-grants.js";
import type { McpManager } from "./mcp-connections.js";

async function appOwner(db: TomeDb, agentId: string, channelId: string, tx: SqliteExecutor = db.sqlite) {
	const agent = await db.getAgent(agentId, channelId, tx);
	if (!agent?.enabledTools.includes("app_access")) return;
	const chat = await privateAppChat(db, channelId, tx);
	return chat?.agentId === agent.id ? { id: agent.id, profileId: chat.profileId } : undefined;
}

export async function accessibleApp(
	db: TomeDb,
	agentId: string,
	channelId: string,
	id: string,
	tx: SqliteExecutor = db.sqlite,
) {
	const row = await getMcpServer(tx, id);
	const owner = await appOwner(db, agentId, channelId, tx);
	return row?.transport === "http" && owner && canUseApp(owner, row) ? row : undefined;
}

export async function reviewAppSuggestion(db: TomeDb, agent: Agent, channelId: string, suggest: unknown) {
	const target = suggestedApp(suggest);
	if (!target)
		return { problem: "Choose a supported app or an HTTPS MCP address without credentials or query parameters." };
	const existing = (await db.listMcpServersRaw()).find((row) => row.url === target.url && canUseApp(agent, row));
	const chat = await appOwner(db, agent.id, channelId);
	if (!chat) return { problem: "App access requires a private owner chat." };
	if (existing) return { problem: "This app is already assigned. List apps and use its appId." };
	return { suggest: target.url, profileId: chat.profileId, appId: `mcp-${randomUUID()}` };
}

export async function readAppSuggestion(db: TomeDb, id: string, tx: SqliteExecutor) {
	const item = await db.approvals.get(id, tx);
	if (!item) throw new HttpError(404, "App request not found.");
	const { appId, profileId, suggest } = item.args;
	const target = suggestedApp(suggest);
	const owner = await appOwner(db, item.agentId, item.channelId, tx);
	if (
		item.status !== "pending" ||
		item.toolName !== "app_access" ||
		item.scope !== APP_SIGN_IN_SCOPE ||
		!target ||
		target.url !== suggest ||
		typeof appId !== "string" ||
		!owner ||
		owner.profileId !== profileId
	)
		throw new HttpError(409, "This chat can no longer add the requested app.");
	return {
		appId,
		name: target.name,
		url: target.url,
		agentIds: [...new Set([owner.profileId, owner.id])],
	};
}

export async function requireConnected(db: TomeDb, mcp: McpManager, request: ApprovalRequest, tx: SqliteExecutor) {
	const appId = request.args.appId;
	if (typeof appId !== "string" || !(await accessibleApp(db, request.agentId, request.channelId, appId, tx))) {
		if (request.args.suggest && typeof appId === "string" && !(await getMcpServer(tx, appId)))
			throw new Error("Add and connect the app before continuing.");
		throw new Error("This chat no longer has access to the app. Decline this request.");
	}
	if (!mcp.connectedAppIds.has(appId)) throw new Error("Connect the app before continuing.");
}

export function appAccess(host: ExtensionHost) {
	const tool = defineTool({
		name: "app_access",
		description: `List remote apps assigned to this private chat with connection status and callable tool count. Use appId for a listed app. To propose a new app, set suggest to its name (${APP_PRESETS.map((app) => app.name).join(", ")}) or its public HTTPS MCP endpoint. Include a short reason. Only the owner can add or sign in to an app. Never include credentials.`,
		parameters: Type.Object(
			{
				suggest: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
				appId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
				reason: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
			},
			{ additionalProperties: false },
		),
		execute: async ({ appId: savedId, suggest }, api) => {
			const { ctx, agent } = await host.resolveToolContext(api);
			if (!agent || ctx.startedBy !== "user" || ctx.readOnly || !ctx.channelId)
				throw new Error("App access requires a private owner chat.");
			let appId = savedId;
			if (suggest !== undefined) {
				const grant = await host.db.approvals.byRunCall(api.runId, api.callId);
				if (
					grant?.status !== "allow_once" ||
					grant.scope !== APP_SIGN_IN_SCOPE ||
					typeof grant.args.appId !== "string"
				)
					throw new Error("Adding an app requires the owner’s approval.");
				appId = grant.args.appId;
			}
			const tools = await host.availableTools(agent, false, true, undefined, ctx.channelId);
			const rows = await host.db.listMcpServersRaw();
			const owner = await appOwner(host.db, agent.id, ctx.channelId);
			if (!owner) throw new Error("App access requires a private owner chat.");
			const assigned = rows
				.filter((row) => row.transport === "http" && canUseApp(owner, row))
				.map((row) => ({
					appId: row.id,
					name: row.name,
					tools: tools.filter(
						(name) =>
							name.startsWith(`mcp__${row.slug}__`) && (!ctx.allowedTools || ctx.allowedTools.includes(name)),
					),
				}));
			if (!appId) {
				const connected = host.connectedAppIds();
				const apps = assigned.map(({ appId, name, tools }) => ({
					appId,
					name,
					connected: connected.has(appId),
					toolCount: tools.length,
				}));
				return { output: [{ type: "text", text: JSON.stringify({ apps }) }] };
			}
			const app = assigned.find((item) => item.appId === appId);
			if (!app) throw new Error("This app has no available tools in this chat.");
			if (!app.tools.length) {
				return {
					output: [
						{
							type: "text",
							text: "No callable tools are available in this chat. If the app offers prompts or resources the owner can add them with /context.",
						},
					],
				};
			}
			const conversation = await host.runtime().openConversation(api.conversationId);
			if (!conversation) throw new Error("This chat is no longer available.");
			const current = await api.agent();
			const active = new Set([...(current.activeTools ?? current.tools.map(({ name }) => name)), ...app.tools]);
			await conversation.configure({ activeTools: tools.filter((name) => active.has(name)) });
			if (!(await accessibleApp(host.db, agent.id, ctx.channelId, appId)))
				throw new Error("This chat no longer has access to the app.");
			return { output: [{ type: "text", text: JSON.stringify(app) }] };
		},
	});
	return defineExtension({ name: "tome-connections", tools: [tool] });
}
