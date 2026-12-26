import { privateAppChat, type AppGrants } from "./app-grants.js";
import type { McpClient } from "@tome/mcp/client";
import { AppCatalogSchema, canUseApp, readSchema, type AppContextRequest } from "@tome/shared";
import { HttpError } from "@tome/spine/http";
import type { TomeDb } from "../../../src/storage/database.js";

export function appCatalog(client: McpClient) {
	const resources = Boolean(client.capabilities?.resources);
	const prompts = Boolean(client.capabilities?.prompts);
	return resources || prompts ? { context: { resources, prompts } } : {};
}

function forbidden() {
	return new HttpError(403, "Choose a private chat with access to this app.");
}

async function checkAccess(db: TomeDb, channelId: string, serverId: string) {
	const channel = await privateAppChat(db, channelId);
	const row = await db.getMcpServer(serverId);
	if (!channel || !row || !canUseApp({ id: channel.agentId, profileId: channel.profileId }, row)) throw forbidden();
	return channel;
}

function plainText(parts: (string | undefined)[]) {
	const text = parts.join("\n\n");
	if (!text.trim() || parts.includes(undefined)) throw new HttpError(422, "This item has no complete text version.");
	if (text.length > 65536) throw new HttpError(413, "Choose a shorter item to insert into the draft.");
	return { text };
}

async function load(client: McpClient, request: AppContextRequest, signal: AbortSignal) {
	const { context } = appCatalog(client);
	if (!context) throw new HttpError(400, "This app has no prompts or resources.");
	switch (request.action) {
		case "list": {
			const [catalog, prompts] = await Promise.all([
				context.resources ? client.listResourceCatalog({ signal }) : { resources: [], resourceTemplates: [] },
				context.prompts ? client.listPrompts({ signal }) : [],
			]);
			return readSchema(AppCatalogSchema, { ...catalog, prompts });
		}
		case "resource": {
			if (!context.resources) throw new HttpError(400, "This app has no resources.");
			const parts = await client.readResource(request.uri, { signal });
			return plainText(parts.map((item) => item.text));
		}
		case "prompt": {
			if (!context.prompts) throw new HttpError(400, "This app has no prompts.");
			const { messages } = await client.getPrompt(request.name, request.arguments, { signal });
			return plainText(
				messages.map(({ role, content }) => {
					if (content.type !== "text") return undefined;
					return messages.length > 1 ? `[${role}] ${content.text}` : content.text;
				}),
			);
		}
	}
}

export async function readAppContext(
	db: TomeDb,
	serverId: string,
	{ client, grants }: { client: McpClient; grants: AppGrants },
	request: AppContextRequest,
	signal: AbortSignal,
) {
	const chat = await checkAccess(db, request.channelId, serverId);
	using access = grants.watch(chat, signal);
	const value = await load(client, request, access.signal).catch((error: unknown) => {
		throw access.revoked.aborted ? forbidden() : error;
	});
	await checkAccess(db, request.channelId, serverId);
	if (access.revoked.aborted) throw forbidden();
	return value;
}
