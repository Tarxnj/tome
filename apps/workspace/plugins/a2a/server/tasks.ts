import { submissionId } from "@tome/agent";
import { taskReply } from "./local-task.js";
import { isRecord } from "@tome/spine/json";
import { sha256Hex } from "../../../src/security.js";
import { acceptCopy } from "./thread-copy.js";
import type { Agent, ChannelDetail } from "@tome/shared";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import type { TomeDb } from "../../../src/storage/database.js";

export const MAX_A2A_HOP_DEPTH = 3;
type RemoteTask = Awaited<ReturnType<WorkspaceRuntime["runA2aTask"]>>;

function error(code: number, message: string) {
	return { error: { code, message } };
}

function text(value: unknown) {
	return typeof value === "string" ? value.trim() : "";
}

export function messageText(message: unknown): string {
	if (!isRecord(message)) return "";
	if (!Array.isArray(message.parts)) return text(message.text);
	return message.parts
		.filter(isRecord)
		.map((part) => text(part.text))
		.filter(Boolean)
		.join("\n");
}

function renderTask(
	task: RemoteTask,
	agent: Agent,
	context: string | undefined,
	v1: boolean,
	timestamp = new Date().toISOString(),
) {
	const id = task.channelId;
	const contextId = context ?? id;
	const parts = (value: string) => (v1 ? [{ text: value }] : [{ type: "text", text: value }]);
	const state = v1 ? `TASK_STATE_${task.state.toUpperCase().replace("-", "_")}` : task.state;
	return {
		id,
		...(v1 ? { contextId } : {}),
		status: {
			state,
			timestamp,
			...(task.error
				? {
						message: {
							...(v1
								? { messageId: `${id}-error`, role: "ROLE_AGENT", taskId: id, contextId }
								: { role: "agent" }),
							parts: parts(task.error),
						},
					}
				: {}),
		},
		artifacts: task.output
			? [{ ...(v1 ? { artifactId: `${id}-response` } : {}), name: "response", parts: parts(task.output) }]
			: [],
		metadata: {
			channelId: id,
			agentId: agent.id,
			agentName: agent.name,
			pendingApprovalIds: task.pendingApprovalIds,
		},
	};
}

async function peerMessage(db: TomeDb, runtime: WorkspaceRuntime, detail: ChannelDetail) {
	const row = await db.sqlite.get<{ id: number }>(
		"SELECT id FROM tome_submissions WHERE conversation_id = ? AND request_id GLOB 'a2a:*' ORDER BY id DESC LIMIT 1",
		detail.channel.runtimeConversationId,
	);
	return row && runtime.store.getSubmission(submissionId(row.id));
}

function pendingTask(detail: ChannelDetail, canceled: boolean): RemoteTask {
	return {
		channelId: detail.channel.id,
		state: canceled ? "canceled" : detail.pendingApprovals.length ? "input-required" : "working",
		output: "",
		pendingApprovalIds: canceled ? [] : detail.pendingApprovals.map((a) => a.id),
	};
}
export async function handleTask(
	db: TomeDb,
	runtime: WorkspaceRuntime,
	method: string,
	params: Record<string, unknown>,
) {
	if (method === "tome/threads/copy") return acceptCopy(db, runtime, params);
	const v1 = method === "SendMessage" || method === "GetTask" || method === "CancelTask";
	const send = method === "SendMessage" || method === "tasks/send" || method === "message/send";
	const cancel = method === "CancelTask" || method === "tasks/cancel";
	if (!send && !cancel && method !== "GetTask" && method !== "tasks/get")
		return error(-32601, `Unknown A2A method: ${method}`);
	const message = isRecord(params.message) ? params.message : {};
	const config = isRecord(params.configuration) ? params.configuration : {};
	const historyLength = send ? config.historyLength : params.historyLength;
	if (
		v1 &&
		historyLength !== undefined &&
		(typeof historyLength !== "number" || !Number.isSafeInteger(historyLength) || historyLength < 0)
	)
		return error(-32602, "Invalid history length.");
	if (send && v1) {
		if (
			!text(message.messageId) ||
			message.role !== "ROLE_USER" ||
			!Array.isArray(message.parts) ||
			!message.parts.length ||
			(message.taskId !== undefined && !text(message.taskId)) ||
			(message.contextId !== undefined && !text(message.contextId)) ||
			(params.configuration !== undefined && !isRecord(params.configuration)) ||
			(config.returnImmediately !== undefined && typeof config.returnImmediately !== "boolean")
		)
			return error(-32602, "Expected a user message with an ID and at least one part.");
		if (
			message.parts.some(
				(part) =>
					!isRecord(part) ||
					typeof part.text !== "string" ||
					"data" in part ||
					"raw" in part ||
					"url" in part ||
					(part.mediaType && part.mediaType !== "text/plain"),
			)
		)
			return error(-32005, "Only text/plain messages are supported.");
		if (config.taskPushNotificationConfig) return error(-32003, "Push notifications are unavailable.");
	}
	const taskId = send ? text(message.taskId) || (v1 ? "" : text(params.id)) : text(params.id);
	if (!send && !taskId) return error(-32602, "Task id is required.");
	const existing = taskId ? await db.a2aTaskInfo(taskId) : undefined;
	let target: Agent | undefined;
	if (existing) {
		const detail = await runtime.getChannelDetail(taskId);
		if (detail?.channel.startedBy !== "a2a" || !detail.agent.a2aExposed || detail.agent.hidden || detail.agent.paused)
			return error(-32001, "Task not found.");
		target = detail.agent;
		const cancelRun = cancel ? await runtime.currentRunId(taskId) : undefined;
		const request = await peerMessage(db, runtime, detail);
		if (!request) return error(-32001, "Task not found.");
		const task =
			!existing.canceled && request.settlement
				? await taskReply(runtime.store, taskId, request.conversationId, request.settlement)
				: pendingTask(detail, existing.canceled);
		const active = task.state === "working" || task.state === "input-required";
		if (cancel) {
			const run = request.runId ?? cancelRun;
			if (!active || !run) return error(-32002, "Task cannot be canceled.");
			await db.markChannelA2aCanceled(taskId);
			await runtime.stopChannel(taskId, run);
			return { result: renderTask(pendingTask(detail, true), target, existing.contextId, v1) };
		}
		if (!send) {
			const result = renderTask(task, target, existing.contextId, v1, detail.channel.updatedAt);
			if (!isRecord(params.metadata) || params.metadata.tomeActivity !== true) return { result };
			const tools = new Map<string, { id: string; name: string; status: string }>();
			const end = request.settlement?.status === "done" ? request.settlement.answerEntryId : undefined;
			const calls = detail.messages.flatMap((m) => {
				if (
					!m.forkEntryId ||
					!request.entryId ||
					m.forkEntryId < request.entryId ||
					(!active && (!end || m.forkEntryId > end))
				)
					return [];
				return m.toolCalls ?? [];
			});
			if (active && request.entryId) calls.push(...detail.streaming.toolCalls);
			for (const t of calls) {
				tools.set(t.id, {
					id: sha256Hex(`${taskId}:${t.id}`).slice(0, 16),
					name: t.name.slice(0, 160),
					status:
						active && detail.pendingApprovals.some((a) => a.toolCallId === t.id) ? "waiting_approval" : t.status,
				});
			}
			return {
				result: { ...result, metadata: { ...result.metadata, tomeActivity: [...tools.values()].slice(-40) } },
			};
		}
		if (v1 && message.contextId && message.contextId !== existing.contextId)
			return error(-32602, "Task and context do not match.");
		if (v1 && !active) return error(-32004, "A finished task cannot receive more messages.");
		if (v1 && task.state === "input-required")
			return error(-32004, "The owner must decide the pending approval locally.");
	} else if (taskId && (!send || v1 || message.taskId)) {
		return error(-32001, "Task not found.");
	}

	const metadata = isRecord(params.metadata) ? params.metadata : {};
	const depth = metadata.hopDepth ?? 0;
	if (typeof depth !== "number" || !Number.isSafeInteger(depth) || depth < 0)
		return error(-32602, "Invalid delegation depth.");
	if (depth >= MAX_A2A_HOP_DEPTH) return error(-32000, `Maximum A2A delegation depth (${MAX_A2A_HOP_DEPTH}) reached.`);
	const prompt = messageText(message) || (v1 ? "" : text(params.prompt ?? params.task));
	if (!prompt) return error(-32602, "Missing message text in A2A request.");
	if (!target) {
		const requested = text(params.agentId ?? metadata.agentId);
		target = (await db.listAgents(false)).find(
			(agent) =>
				agent.a2aExposed &&
				!agent.paused &&
				!agent.hidden &&
				(!requested || agent.id === requested || agent.name.toLowerCase() === requested.toLowerCase()),
		);
	}
	if (!target) return error(-32001, "Requested A2A agent is unavailable or hidden.");
	const contextId = existing?.contextId ?? (v1 ? text(message.contextId) || undefined : undefined);
	const skillSlug = text(params.skillSlug ?? metadata.skillSlug) || null;
	if (skillSlug) {
		const skill = await db.skills.get(skillSlug);
		if (!skill?.shareWithPeers || (skill.agentIds.length && !skill.agentIds.includes(target.id)))
			return error(-32001, "Requested A2A skill is unavailable.");
	}
	const result = await runtime.runA2aTask({
		agentId: target.id,
		prompt,
		skillSlug,
		...(existing && { existingChannelId: taskId }),
		...(contextId !== undefined && { contextId }),
		depth,
		returnImmediately: v1 && config.returnImmediately === true,
	});
	const task = renderTask(result, target, contextId, v1);
	return { result: v1 ? { task } : task };
}
