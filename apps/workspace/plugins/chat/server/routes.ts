import { isRecord } from "@tome/kit/json";
import { setChatArchive } from "./archive.js";
import { reviewChat } from "../../a2a/server/thread-copy.js";
import { unavailableModel } from "./channel-lifecycle.js";
import { conversationId } from "@tome/agent";
import { recordedInstructions } from "./prompt-history.js";
import { usageReport } from "./usage-report.js";
import { messageResult, requestHash } from "./message-receipts.js";
import { requireMachineAccess } from "../../execution/server/machine-work.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { Type } from "typebox";
import { safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "@tome/kit/http";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import {
	ArchiveChatSchema,
	CreateChannelSchema,
	SendMessageSchema,
	THINKING_LEVELS,
	TOOL_POLICY_MODES,
} from "@tome/shared";
export const chatApp: AppExtension = {
	name: "chat",
	start({ db, runtime, computer, events, auth }) {
		return {
			async handle(request) {
				const { req, res, url, method, device } = request;
				async function checkTemplate(agentId: string) {
					const machine = (await db.getAgent(agentId))?.projectMachine;
					if (machine) await requireMachineAccess(db, agentId, machine, "read", request);
				}
				const path = url.pathname;
				if (method === "GET" && path === "/api/channels") {
					const agentId = url.searchParams.get("agentId") || undefined;
					const search = url.searchParams.get("q") || undefined;
					sendJson(
						res,
						200,
						await runtime.listChannels({
							...(agentId !== undefined && { agentId }),
							...(search !== undefined && { search }),
						}),
					);
					return true;
				}

				if (method === "POST" && path === "/api/channels") {
					const body = parseSchema(CreateChannelSchema, await readJsonBody(req));
					if (body.projectId !== undefined && body.agentId !== undefined)
						throw new HttpError(400, "Choose a project once.");
					if (body.projectId && (await db.getAgent(body.projectId))?.kind !== "project")
						throw new HttpError(400, "Unknown project.");
					if (body.profileId && (await db.getAgent(body.profileId))?.kind !== "profile")
						throw new HttpError(400, "Unknown profile.");
					if (body.templateRevision) await checkTemplate(body.projectId ?? body.agentId ?? DEFAULT_AGENT_ID);
					const channel = await runtime.createChannel({
						...(body.requestId && { openingRequest: { id: body.requestId, hash: requestHash(body) } }),
						agentId: body.projectId ?? body.agentId ?? body.profileId ?? DEFAULT_AGENT_ID,
						...(body.profileId !== undefined && { profileId: body.profileId }),
						...(body.message !== undefined && { opening: body.message }),
						...(body.readOnly !== undefined && { readOnly: body.readOnly }),
						...(body.approvalMode !== undefined && { approvalMode: body.approvalMode }),
						...(body.provider !== undefined && { provider: body.provider }),
						...(body.modelId !== undefined && { modelId: body.modelId }),
						...(body.thinkingLevel !== undefined && { thinkingLevel: body.thinkingLevel }),
					});
					if (body.message?.trim() || (body.attachmentIds && body.attachmentIds.length > 0) || body.skillSlug) {
						try {
							const sent = await runtime.sendMessage(
								channel.id,
								{
									...(body.requestId && { requestId: body.requestId }),
									content: body.message ?? "",
									...(body.attachmentIds !== undefined && { attachmentIds: body.attachmentIds }),
									...(body.skillSlug !== undefined && { skillSlug: body.skillSlug }),
									...(body.templateRevision !== undefined && { templateRevision: body.templateRevision }),
									...(body.templateExtras && { templateExtras: body.templateExtras }),
									...(body.mentions && { mentions: body.mentions }),
									...(body.provider !== undefined && { provider: body.provider }),
									...(body.modelId !== undefined && { modelId: body.modelId }),
									...(body.thinkingLevel !== undefined && { thinkingLevel: body.thinkingLevel }),
								},
								device ? "device" : "user",
							);
							sendJson(res, 201, sent);
							return true;
						} catch (error) {
							if (
								runtime.isSubmitting(channel.id) ||
								(await runtime.store.latestEntryId(conversationId(channel.runtimeConversationId)))
							)
								throw error;
							await runtime
								.deleteChannel(channel.id)
								.catch(() => process.emitWarning("Could not remove a failed conversation."));
							throw error;
						}
					}
					sendJson(res, 201, { channel, runId: null });
					return true;
				}

				const receipt = path.match(/^\/api\/channels\/([^/]+)\/submissions\/(\d+)$/);
				if (method === "DELETE" && receipt) {
					await runtime.withdrawMessage(safeDecodeParam(receipt[1]), Number(receipt[2]));
					sendJson(res, 200, { ok: true });
					return true;
				}
				if (method === "GET" && receipt) {
					sendJson(
						res,
						200,
						await messageResult({ db, runtime }, safeDecodeParam(receipt[1]), Number(receipt[2])),
					);
					return true;
				}

				const context = path.match(/^\/api\/channels\/([^/]+)\/context$/);
				if (method === "GET" && context) {
					sendJson(res, 200, await runtime.contextSuggestions(safeDecodeParam(context[1])));
					return true;
				}

				const history = path.match(/^\/api\/channels\/([^/]+)\/history$/);
				if (method === "GET" && history) {
					const through = Number(url.searchParams.get("through"));
					if (!Number.isSafeInteger(through) || through < 1) throw new HttpError(400, "Invalid history position.");
					const page = await runtime.transcriptPage(safeDecodeParam(history[1]), through);
					if (!page) throw new HttpError(404, "Conversation not found.");
					sendJson(res, 200, page);
					return true;
				}

				const handoff = path.match(/^\/api\/channels\/([^/]+)\/handoff$/);
				if (method === "GET" && handoff) {
					sendJson(res, 200, await reviewChat(runtime, safeDecodeParam(handoff[1])));
					return true;
				}
				const report = path.match(/^\/api\/channels\/([^/]+)\/(usage|instructions)$/);
				if (method === "GET" && report) {
					const id = safeDecodeParam(report[1]);
					const promptId = (key: string) => {
						const value = url.searchParams.get(key);
						if (value === null) return undefined;
						if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
							throw new HttpError(400, "Choose a saved prompt request.");
						return Number(value);
					};
					sendJson(
						res,
						200,
						report[2] === "instructions"
							? await recordedInstructions({ db, runtime }, id, {
									...(url.searchParams.has("request") && { request: promptId("request") }),
									...(url.searchParams.has("before") && { before: promptId("before") }),
								})
							: await usageReport({ db, runtime, auth }, id),
					);
					return true;
				}

				const chMatch = path.match(/^\/api\/channels\/([^/]+)$/);
				if (chMatch) {
					const channelId = safeDecodeParam(chMatch[1]);
					if (method === "GET") {
						const history = url.searchParams.get("history") === "page" ? "page" : "recent";
						const detail = await runtime.getChannelDetail(channelId, history);
						if (!detail) throw new HttpError(404, "Conversation not found.");
						sendJson(res, 200, detail);
						return true;
					}
					if (method === "PATCH") {
						const body = await readJsonBody(req);
						if (isRecord(body) && ("archived" in body || "ifUpdatedAt" in body)) {
							const change = parseSchema(ArchiveChatSchema, body);
							sendJson(res, 200, await setChatArchive({ db, runtime, events }, channelId, change));
							return true;
						}
						const patch = parseSchema(
							Type.Object({
								summary: Type.Optional(Type.Union([Type.String({ trim: true, maxLength: 160 }), Type.Null()])),
								pinned: Type.Optional(Type.Boolean()),
								modelProvider: Type.Optional(Type.Union([Type.String(), Type.Null()])),
								modelId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
								thinkingLevel: Type.Optional(Type.Union([Type.Enum(THINKING_LEVELS), Type.Null()])),
								approvalMode: Type.Optional(Type.Union([Type.Enum(TOOL_POLICY_MODES), Type.Null()])),
							}),
							body,
						);
						if (patch.modelProvider || patch.modelId) {
							const current = await db.getChannel(channelId);
							if (!current) throw new HttpError(404, "Conversation not found.");
							const choice = await auth.resolveModelRef({
								provider: patch.modelProvider ?? current.modelProvider,
								modelId: patch.modelId ?? null,
							});
							if (!choice) throw unavailableModel();
							patch.modelProvider = choice.provider;
							patch.modelId = choice.modelId;
						}
						const updated = await db.updateChannel(channelId, patch);
						if (!updated) throw new HttpError(404, "Conversation not found.");
						if (
							patch.modelProvider !== undefined ||
							patch.modelId !== undefined ||
							patch.thinkingLevel !== undefined
						) {
							try {
								await runtime.syncChannelConfig(channelId);
							} catch {
								throw new HttpError(
									503,
									"Settings saved, but the chat could not apply them. Retry the change.",
								);
							}
						}
						const fresh = await runtime.getChannelSummary(channelId);
						if (!fresh) throw new HttpError(404, "Conversation unavailable.");
						events.emit({ type: "channel.updated", channel: fresh });
						sendJson(res, 200, fresh);
						return true;
					}
					if (method === "DELETE") {
						const ok = await runtime.deleteChannel(channelId);
						if (ok && db.isolateWorkspaces) await computer.closeTerminal(channelId);
						if (!ok) throw new HttpError(404, "Conversation not found.");
						sendJson(res, 200, { ok: true });
						return true;
					}
				}

				const chMsgMatch = path.match(/^\/api\/channels\/([^/]+)\/messages$/);
				if (method === "POST" && chMsgMatch) {
					const channelId = safeDecodeParam(chMsgMatch[1]);
					const body = parseSchema(SendMessageSchema, await readJsonBody(req));
					if (
						!body.content.trim() &&
						(!body.attachmentIds || body.attachmentIds.length === 0) &&
						!body.skillSlug
					) {
						throw new HttpError(400, "Message content, skill, or attachment is required.");
					}
					if (body.templateRevision) {
						const chat = await db.getChannel(channelId);
						if (chat) await checkTemplate(chat.agentId);
					}
					sendJson(res, 200, await runtime.sendMessage(channelId, body, device ? "device" : "user"));
					return true;
				}

				const chStopMatch = path.match(/^\/api\/channels\/([^/]+)\/stop$/);
				if (method === "POST" && chStopMatch) {
					await runtime.stopChannel(safeDecodeParam(chStopMatch[1]), url.searchParams.get("runId") ?? undefined);
					sendJson(res, 200, { ok: true });
					return true;
				}

				const chReadMatch = path.match(/^\/api\/channels\/([^/]+)\/read$/);
				if (method === "POST" && chReadMatch) {
					const channelId = safeDecodeParam(chReadMatch[1]);
					const changed = await db.sqlite.runCounted(
						`UPDATE tome_app_channels SET last_read_at=last_message_at
						 WHERE id=? AND last_message_role='assistant'
						 AND last_message_at=COALESCE(?,last_message_at)
						 AND (last_read_at IS NULL OR last_read_at<last_message_at)`,
						channelId,
						url.searchParams.get("at"),
					);
					if (changed) {
						const fresh = await runtime.getChannelSummary(channelId);
						if (fresh) events.emit({ type: "channel.updated", channel: fresh });
					}
					sendJson(res, 200, { ok: true });
					return true;
				}

				const chForkMatch = path.match(/^\/api\/channels\/([^/]+)\/fork$/);
				if (method === "POST" && chForkMatch) {
					const channelId = safeDecodeParam(chForkMatch[1]);
					const body = parseSchema(
						Type.Object({
							atEntryId: Type.Optional(Type.Integer({ minimum: 0 })),
							requestId: SendMessageSchema.properties.requestId,
						}),
						await readJsonBody(req),
					);
					const request = body.requestId ? { id: body.requestId, ...(device && { device }) } : undefined;
					sendJson(res, 201, await runtime.forkChannel(channelId, body.atEntryId, request));
					return true;
				}

				const chCompactMatch = path.match(/^\/api\/channels\/([^/]+)\/compact$/);
				if (method === "DELETE" && chCompactMatch) {
					const runId = url.searchParams.get("runId");
					if (!runId) throw new HttpError(400, "Choose the compaction to cancel.");
					await runtime.cancelCompaction(safeDecodeParam(chCompactMatch[1]), runId);
					sendJson(res, 200, { ok: true });
					return true;
				}
				if (method === "POST" && chCompactMatch) {
					const channelId = safeDecodeParam(chCompactMatch[1]);
					const body = parseSchema(
						Type.Object({ instructions: Type.Optional(Type.String({ maxLength: 2000 })) }),
						await readJsonBody(req),
					);
					sendJson(res, 200, await runtime.compactChannel(channelId, body.instructions));
					return true;
				}

				if (method === "GET" && path === "/api/subagents") {
					const channelId = url.searchParams.get("channelId") || undefined;
					sendJson(res, 200, await db.listSubagents(channelId));
					return true;
				}

				return false;
			},
		};
	},
};
