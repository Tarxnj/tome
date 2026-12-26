import { reviewChat } from "../../a2a/server/thread-copy.js";
import type { AppExtension, HostRequest } from "../../../src/extensions/app-registry.js";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "@tome/spine/http";
import {
	AppContextRequestSchema,
	RemoteTaskSchema,
	CreateA2aPeerSchema,
	CreateMcpServerSchema,
	ConfigureAppSchema,
	ChangeAppAuthenticationSchema,
} from "@tome/shared";
import { Type } from "typebox";
import type { A2aManager } from "../../a2a/server/agent-bridge.js";
import { searchDirectory } from "./directory.js";
import type { McpManager } from "./mcp-connections.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";

export async function handleConnectionRequest(
	{ req, res, url, method, device }: HostRequest,
	liveMcp: McpManager,
	liveA2a: A2aManager,
	liveRuntime: WorkspaceRuntime,
): Promise<boolean> {
	const path = url.pathname;
	if (method === "POST" && path === "/api/a2a") {
		let body: unknown;
		try {
			body = await readJsonBody(req);
		} catch (error) {
			if (error instanceof HttpError && error.status === 400) {
				sendJson(res, 200, {
					jsonrpc: "2.0",
					id: null,
					error: { code: -32700, message: "Parse error" },
				});
				return true;
			}
			throw error;
		}
		sendJson(
			res,
			200,
			await liveA2a.handleJsonRpc(
				body,
				liveRuntime,
				req.headers["a2a-version"] ?? url.searchParams.get("A2A-Version"),
			),
		);
		return true;
	}

	if (method === "GET" && path === "/api/a2a/peers") {
		sendJson(res, 200, await liveA2a.listPeers());
		return true;
	}

	if (method === "POST" && path === "/api/a2a/peers") {
		const input = parseSchema(CreateA2aPeerSchema, await readJsonBody(req));
		sendJson(res, 201, await liveA2a.addPeer(input));
		return true;
	}

	const peerTasks = path.match(/^\/api\/a2a\/peers\/([^/]+)\/tasks$/);
	if (method === "POST" && peerTasks) {
		const id = safeDecodeParam(peerTasks[1]);
		const input = parseSchema(RemoteTaskSchema, await readJsonBody(req, 50000));
		const peer = (await liveA2a.listPeers()).find((p) => p.id === id);
		if (!peer) throw new HttpError(404, "Agent not found.");
		if (!peer.enabled || peer.status !== "connected")
			throw new HttpError(409, "Enable and refresh this agent first.");
		const history = input.action === "copy" ? await reviewChat(liveRuntime, input.channelId) : undefined;
		if (input.action === "copy" && input.digest !== history?.digest)
			throw new HttpError(409, "This conversation changed. Review the latest text before sending.");
		const controller = new AbortController();
		const close = () => controller.abort();
		res.once("close", close);
		try {
			sendJson(res, 200, await liveA2a.remoteTask(id, input, controller.signal, history));
		} catch (error) {
			throw new HttpError(502, error instanceof Error ? error.message : "Remote task failed.");
		} finally {
			res.off("close", close);
		}
		return true;
	}
	const a2aPeerMatch = path.match(/^\/api\/a2a\/peers\/([^/]+)$/);
	if (a2aPeerMatch) {
		const peerId = safeDecodeParam(a2aPeerMatch[1]);
		if (method === "PATCH") {
			const patch = parseSchema(Type.Object({ enabled: Type.Optional(Type.Boolean()) }), await readJsonBody(req));
			const updated = await liveA2a.updatePeer(peerId, patch);
			if (!updated) throw new HttpError(404, "A2A agent not found.");
			sendJson(res, 200, updated);
			return true;
		}
		if (method === "DELETE") {
			const ok = await liveA2a.removePeer(peerId);
			if (!ok) throw new HttpError(404, "A2A agent not found.");
			sendJson(res, 200, { ok: true });
			return true;
		}
	}

	const a2aRefreshMatch = path.match(/^\/api\/a2a\/peers\/([^/]+)\/refresh$/);
	if (method === "POST" && a2aRefreshMatch) {
		const peerId = safeDecodeParam(a2aRefreshMatch[1]);
		const updated = await liveA2a.refreshPeer(peerId);
		if (!updated) throw new HttpError(404, "A2A agent not found.");
		sendJson(res, 200, updated);
		return true;
	}

	if (method === "POST" && path === "/api/apps/search") {
		const { q } = parseSchema(
			Type.Object({ q: Type.String({ trim: true, minLength: 2, maxLength: 80 }) }),
			await readJsonBody(req),
		);
		sendJson(res, 200, await searchDirectory(q));
		return true;
	}

	if (method === "GET" && path === "/api/apps") {
		sendJson(res, 200, await liveMcp.listServers());
		return true;
	}

	if (method === "POST" && path === "/api/apps") {
		const input = parseSchema(CreateMcpServerSchema, await readJsonBody(req));
		sendJson(res, 201, await liveMcp.addServer(input));
		return true;
	}

	const configuration = path.match(/^\/api\/apps\/([^/]+)\/configuration$/);
	if (method === "POST" && configuration) {
		if (device) throw new HttpError(403, "Edit this connection on the host computer.");
		const edit = parseSchema(ConfigureAppSchema, await readJsonBody(req));
		sendJson(res, 200, await liveMcp.configureServer(safeDecodeParam(configuration[1]), edit));
		return true;
	}

	const suggestion = path.match(/^\/api\/apps\/requests\/([^/]+)$/);
	if (method === "POST" && suggestion) {
		if (device) throw new HttpError(403, "Add the app on the host computer.");
		sendJson(res, 200, await liveMcp.addSuggestedApp(safeDecodeParam(suggestion[1])));
		return true;
	}

	const context = path.match(/^\/api\/apps\/([^/]+)\/context$/);
	if (method === "POST" && context) {
		const request = parseSchema(AppContextRequestSchema, await readJsonBody(req));
		const controller = new AbortController();
		const stop = () => controller.abort();
		res.once("close", stop);
		try {
			sendJson(res, 200, await liveMcp.context(safeDecodeParam(context[1]), request, controller.signal));
		} finally {
			res.off("close", stop);
		}
		return true;
	}

	const auth = path.match(/^\/api\/apps\/([^/]+)\/(authentication|sign-out|cancel-sign-in)$/);
	if (method === "POST" && auth) {
		if (device) throw new HttpError(403, "Manage sign-in on the host computer.");
		const id = safeDecodeParam(auth[1]);
		if (auth[2] === "cancel-sign-in") {
			liveMcp.cancelSignIn(id);
			sendJson(res, 200, { ok: true });
		} else {
			const updated = await liveMcp.changeAuthentication(
				id,
				auth[2] === "sign-out"
					? { method: "sign-out" }
					: parseSchema(ChangeAppAuthenticationSchema, await readJsonBody(req, 16_384)),
			);
			if (!updated) throw new HttpError(404, "App not found.");
			sendJson(res, 200, updated);
		}
		return true;
	}
	const googleMatch = path.match(/^\/api\/apps\/([^/]+)\/google-sign-in$/);
	const oauthMatch = path.match(/^\/api\/apps\/([^/]+)\/sign-in$/);
	if (method === "POST" && (oauthMatch || googleMatch) && device)
		throw new HttpError(403, "Sign in from Apps on the host computer.");
	if (method === "POST" && oauthMatch) {
		const redirect = `http://127.0.0.1:${req.socket.localPort}/app-sign-in-callback`;
		sendJson(res, 200, { url: await liveMcp.beginSignIn(safeDecodeParam(oauthMatch[1]), redirect) });
		return true;
	}
	if (method === "POST" && googleMatch) {
		const redirect = `http://127.0.0.1:${req.socket.localPort}/google-workspace-callback`;
		sendJson(res, 200, { url: await liveMcp.google.begin(safeDecodeParam(googleMatch[1]), redirect) });
		return true;
	}
	const appMatch = path.match(/^\/api\/apps\/([^/]+)$/);
	if (appMatch) {
		const id = safeDecodeParam(appMatch[1]);
		if (method === "PATCH") {
			const patch = parseSchema(
				Type.Object({
					enabled: Type.Optional(Type.Boolean()),
					agentIds: Type.Optional(Type.Array(Type.String())),
				}),
				await readJsonBody(req),
			);
			const updated = await liveMcp.updateServer(id, patch);
			if (!updated) throw new HttpError(404, "App not found.");
			sendJson(res, 200, updated);
			return true;
		}
		if (method === "DELETE") {
			const ok = await liveMcp.removeServer(id);
			if (!ok) throw new HttpError(404, "App not found.");
			sendJson(res, 200, { ok: true });
			return true;
		}
	}

	const appReconnectMatch = path.match(/^\/api\/apps\/([^/]+)\/reconnect$/);
	if (method === "POST" && appReconnectMatch) {
		const id = safeDecodeParam(appReconnectMatch[1]);
		await liveMcp.connect(id);
		const list = await liveMcp.listServers();
		const target = list.find((s) => s.id === id);
		if (!target) throw new HttpError(404, "App not found.");
		sendJson(res, 200, target);
		return true;
	}

	return false;
}

export const connectionsApp: AppExtension = {
	name: "connections",
	toolGroups: ["connections"],
	start: ({ mcp, a2a, runtime }) => ({ handle: (request) => handleConnectionRequest(request, mcp, a2a, runtime) }),
};
