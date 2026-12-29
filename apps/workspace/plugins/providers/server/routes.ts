import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { Type } from "typebox";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "@tome/kit/http";
import {
	EndpointApiSchema,
	PromptCachePreferenceSchema,
	EndpointEditSchema,
	EndpointModelsSchema,
	OAuthSubmissionSchema,
	ServiceUrlSchema,
	THINKING_LEVELS,
} from "@tome/shared";
export const providersApp: AppExtension = {
	name: "providers",
	toolGroups: ["models"],
	start({ auth, events }) {
		return {
			async handle({ req, res, method, url }) {
				const path = url.pathname;
				if (method === "GET" && path === "/api/models/catalogue") {
					sendJson(res, 200, await auth.getCatalogue());
					return true;
				}

				if (method === "POST" && path === "/api/ai/api-key") {
					const body = parseSchema(
						Type.Object({ provider: Type.String({ minLength: 1 }), apiKey: Type.String({ minLength: 1 }) }),
						await readJsonBody(req),
					);
					sendJson(res, 200, await auth.saveApiKey(body.provider, body.apiKey));
					events.emit({ type: "settings.updated" });
					return true;
				}

				if (method === "POST" && path === "/api/ai/endpoint") {
					const body = parseSchema(
						Type.Object({
							id: Type.String({
								trim: true,
								minLength: 1,
								maxLength: 48,
								pattern: /^[a-z0-9][a-z0-9-_]*$/.source,
							}),
							name: Type.String({ trim: true, minLength: 1, maxLength: 80 }),
							baseUrl: ServiceUrlSchema,
							api: Type.Optional(EndpointApiSchema),
							apiKey: Type.Optional(Type.String()),
							defaultModel: Type.String({ trim: true, default: "" }),
							models: Type.Optional(EndpointModelsSchema),
						}),
						await readJsonBody(req),
					);
					sendJson(res, 200, await auth.saveCustomEndpoint(body));
					events.emit({ type: "settings.updated" });
					return true;
				}

				if (method === "POST" && path === "/api/ai/endpoint/model") {
					const change = parseSchema(EndpointEditSchema, await readJsonBody(req));
					sendJson(res, 200, await auth.saveEndpointModel(change));
					events.emit({ type: "settings.updated" });
					return true;
				}

				if (method === "POST" && path === "/api/ai/endpoint/discover") {
					const body = parseSchema(
						Type.Object({
							baseUrl: ServiceUrlSchema,
							api: Type.Optional(EndpointApiSchema),
							apiKey: Type.Optional(Type.String()),
						}),
						await readJsonBody(req),
					);
					sendJson(res, 200, { models: await auth.discoverEndpointModels(body.baseUrl, body.apiKey, body.api) });
					return true;
				}

				if (method === "POST" && path === "/api/ai/prompt-cache") {
					const { provider, ...preference } = parseSchema(
						Type.Object({
							provider: Type.String({ minLength: 1, maxLength: 200 }),
							...PromptCachePreferenceSchema.properties,
						}),
						await readJsonBody(req),
					);
					sendJson(res, 200, await auth.setPromptCache(provider, preference));
					events.emit({ type: "settings.updated" });
					return true;
				}
				if (method === "POST" && path === "/api/ai/default") {
					const body = parseSchema(
						Type.Object({
							provider: Type.String({ minLength: 1 }),
							modelId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
							thinking: Type.Optional(Type.Enum(THINKING_LEVELS)),
						}),
						await readJsonBody(req),
					);
					sendJson(res, 200, await auth.setDefaultProvider(body.provider, body.modelId, body.thinking));
					events.emit({ type: "settings.updated" });
					return true;
				}

				if ((method === "POST" || method === "DELETE") && path === "/api/ai/connections/openrouter/models") {
					sendJson(res, 200, await auth.setAccountModels(method === "POST"));
					events.emit({ type: "settings.updated" });
					return true;
				}

				const connDeleteMatch = path.match(/^\/api\/ai\/connections\/([^/]+)$/);
				if (method === "DELETE" && connDeleteMatch) {
					sendJson(res, 200, await auth.removeConnection(safeDecodeParam(connDeleteMatch[1])));
					events.emit({ type: "settings.updated" });
					return true;
				}

				if (method === "POST" && (path === "/api/ai/oauth/start" || path === "/api/ai/api-key/start")) {
					const body = parseSchema(
						Type.Object({ provider: Type.String({ minLength: 1 }) }),
						await readJsonBody(req),
					);
					sendJson(
						res,
						200,
						path === "/api/ai/api-key/start"
							? auth.startApiKeyLogin(body.provider)
							: auth.startOAuth(body.provider),
					);
					return true;
				}

				const oauthGetMatch = path.match(/^\/api\/ai\/oauth\/([^/]+)$/);
				if (method === "GET" && oauthGetMatch) {
					const session = auth.getOAuthSession(safeDecodeParam(oauthGetMatch[1]));
					if (!session) throw new HttpError(404, "Sign-in session not found.");
					sendJson(res, 200, session);
					return true;
				}

				const oauthSubmitMatch = path.match(/^\/api\/ai\/oauth\/([^/]+)\/submit$/);
				if (method === "POST" && oauthSubmitMatch) {
					const body = parseSchema(OAuthSubmissionSchema, await readJsonBody(req));
					sendJson(res, 200, auth.submitOAuthCode(safeDecodeParam(oauthSubmitMatch[1]), body.code, body.promptId));
					return true;
				}

				const oauthCancelMatch = path.match(/^\/api\/ai\/oauth\/([^/]+)\/cancel$/);
				if (method === "POST" && oauthCancelMatch) {
					auth.cancelOAuth(safeDecodeParam(oauthCancelMatch[1]));
					sendJson(res, 200, { ok: true });
					return true;
				}

				return false;
			},
		};
	},
};
