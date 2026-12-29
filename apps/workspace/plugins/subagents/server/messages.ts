import type { Agent } from "@tome/shared";
import { carryReport } from "./handoff.js";
import { expectReply, prepareReview } from "./replies.js";
import { onMachine } from "../../execution/server/remote-workspace.js";
import { answer, assignment, resultSchema, repair, reviewOf } from "./results.js";
import {
	AssistantEntry,
	type Cursor,
	type Conversation,
	type ToolExecutionApi,
	conversationId,
	defineState,
	defineTool,
} from "@tome/agent";
import { Type } from "typebox";
import { restrictTools, AgentContextState } from "../../../src/agent-context.js";

import type { ExtensionHost } from "../../../src/extensions/host-context.js";

type NamedSubagent = { name: string; id: string; archived: boolean };
export const namedSubagents = defineState<NamedSubagent[]>({
	namespace: "workspace.helpers",
	forkPolicy: "initial",
	initial: () => [],
});

/** Deleting a helper cascades its workspace record but leaves the parent's conversation state. */
export async function namedTeam(db: ExtensionHost["db"], parent: Conversation) {
	const team = await parent.readState(namedSubagents);
	if (!team.length) return team;
	const missing = new Set(team.map((item) => item.id));
	const records = await db.sqlite.all<{ id: string }>(
		`SELECT s.id FROM tome_app_subagents s JOIN tome_app_channels c ON c.id=s.parent_channel_id
		WHERE c.runtime_conversation_id=?`,
		Number(parent.id),
	);
	for (const record of records) missing.delete(record.id);
	return missing.size
		? parent.updateState(namedSubagents, (rows) => rows.filter((row) => !missing.has(row.id)))
		: team;
}

export const subagentName = Type.String({ pattern: "^[a-zA-Z][a-zA-Z0-9_-]{0,47}$" });
export const allowedTools = Type.Array(Type.String({ minLength: 1, maxLength: 180 }), {
	maxItems: 128,
	description: "Limit the helper to exact tool names it can already use. An empty list disables all tools.",
});
export function checkMachine(db: ExtensionHost["db"], agent: Agent, machine: string, allowed: string[]) {
	if (
		!allowed.includes("remote_command") ||
		!db.ssh.targets().has(machine) ||
		(agent.kind === "project" && agent.projectMachine !== machine)
	)
		throw new Error("Machine is not available for this assignment.");
}

export function subagentControl(host: ExtensionHost) {
	return defineTool({
		name: "message_subagent",
		replay: "unsafe",
		description:
			"List named helpers, read the latest answer, send a follow-up to an existing helper or stop, archive, restore or narrow its tools. Use action wait to wait for existing work without sending a message. Siblings may request a reply with wait:true when the recipient is idle. Only the parent may configure a helper. Configure a machine with wait:true to move after the current turn. Optionally carryFile for one relative text file.",
		parameters: Type.Object({
			action: Type.Enum(["list", "answer", "wait", "send", "stop", "archive", "restore", "configure"]),
			name: Type.Optional(subagentName),
			message: Type.Optional(Type.String({ minLength: 1, maxLength: 16000 })),
			tools: Type.Optional(allowedTools),
			machine: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
			carryFile: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
			modelId: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
			wait: Type.Optional(Type.Boolean()),
			resultSchema,
			repair,
		}),
		async execute(args, api) {
			const { action, name, message, tools, modelId, machine } = args;
			if (args.carryFile && (!machine || tools || modelId))
				throw new Error("Carry a file only when changing the machine by itself.");
			if (machine && action !== "configure") throw new Error("Choose configure to assign a machine.");
			if ((args.repair || args.resultSchema !== undefined) && action !== "send")
				throw new Error("Only messages accept a reply schema.");
			const { ctx, agent } = await host.resolveToolContext(api);
			if (!agent?.allowSubagents) throw new Error("Subagents are disabled.");
			const runtime = host.runtime();
			const directory = await runtime.openConversation(
				ctx.helperOwner ? conversationId(ctx.helperOwner) : api.conversationId,
			);
			if (!directory) throw new Error("The team conversation is unavailable.");
			const reply = (text: string) => ({ output: [{ type: "text" as const, text }] });
			if (action === "list") return reply(JSON.stringify(await namedTeam(host.db, directory)));
			const item = (await directory.readState(namedSubagents)).find((row) => row.name === name);
			const record = item && (await host.db.getSubagent(item.id));
			if (!item || !record || record.targetAgentId !== agent.id) throw new Error("Unknown helper in this chat.");
			const channel = await host.db.getChannel(record.childChannelId);
			if (!channel || channel.id === ctx.channelId) throw new Error("Choose another helper.");
			const child = await runtime.openConversation(conversationId(channel.runtimeConversationId));
			if (!child) throw new Error("The helper conversation is unavailable.");
			const owner = directory.id === api.conversationId;
			if (!owner && action !== "send" && action !== "answer" && action !== "wait")
				throw new Error("Only the parent can change this helper.");
			const active = await runtime.store.getActiveRun(child.id);
			if (action === "archive" || action === "restore") {
				if (active && action === "archive") throw new Error("Stop this helper before archiving.");
				await directory.updateState(namedSubagents, (rows) =>
					rows.map((row) => (row.id === item.id ? { ...row, archived: action === "archive" } : row)),
				);
				return reply(action === "archive" ? "Archived." : "Restored.");
			}
			if (item.archived) throw new Error("Restore the helper before using it.");
			if (action === "wait") {
				if (message) throw new Error("Wait does not send another message.");
				if (api.wake?.kind === "children" && api.wake.outcomes.some((o) => o.status !== "completed"))
					throw new Error("Helper turn did not complete.");
				const result = await host.waitForSubagent(record, api, active?.runId);
				if (result.kind === "wait") return result;
				return reply(JSON.stringify({ status: result.status, summary: result.summary, error: result.error }));
			}
			if (action === "answer")
				return reply(JSON.stringify({ status: record.status, summary: record.summary, error: record.error }));
			if (action === "stop") {
				await host.stopChild(channel.id);
				return reply("Stopped.");
			}
			const state = await child.readState(AgentContextState);
			if (machine) {
				if (state.assignedDocument) throw new Error("A document helper must remain on this host.");
				const permitted = restrictTools(await host.availableTools(agent, ctx.readOnly), ctx.allowedTools);
				checkMachine(host.db, agent, machine, permitted);
				if (args.carryFile && !["read", "write"].every((tool) => permitted.includes(tool)))
					throw new Error("Transferring a report requires read and write access.");
				if (active || !record.finishedAt || api.wake?.kind === "children") {
					if (!args.wait) throw new Error("Wait for the helper to finish before changing machines.");
					if (api.wake?.kind === "children" && (active || api.wake.outcomes.some((o) => o.status !== "completed")))
						throw new Error("The helper did not finish normally or has new work.");
					const result = await host.waitForSubagent(record, api, active?.runId);
					if (result.kind === "wait") return result;
					if (result.status !== "completed") throw new Error("The helper did not finish normally.");
				}
			}
			const profile = await host.db.getAgent(record.targetAgentId, channel.id);
			if (!profile || profile.paused) throw new Error("Helper profile unavailable.");
			const assigned = onMachine(host.db, profile, machine ?? state.machine);
			const available = restrictTools(
				await host.availableTools(assigned, state.readOnly, false, state.assignedDocument),
				state.allowedTools,
			);
			if (action === "configure") {
				if (tools?.some((tool) => !available.includes(tool)))
					throw new Error("A helper's tools can only be narrowed.");
				if (args.carryFile && machine) {
					if (!available.includes("read") || !available.includes("write"))
						throw new Error("The helper must have read and write access.");
					await carryReport(
						host.db,
						onMachine(host.db, profile, state.machine),
						channel.id,
						machine,
						args.carryFile,
					);
				}
				if (modelId) await host.changeSubagentModel(channel.id, modelId);
				if (tools || machine)
					await child.updateState(AgentContextState, (old) => ({
						...old,
						...(tools ? { allowedTools: tools } : {}),
						...(machine ? { machine } : {}),
					}));
				await child.configure({ cwd: assigned.workspaceDir, activeTools: tools ?? available });
				return reply("Updated helper settings.");
			}
			if (!message?.trim()) throw new Error("Provide a message.");
			const wait = args.wait ?? owner;
			if (!owner && wait && active && api.wake?.kind !== "children")
				throw new Error("The other helper is busy. Send without waiting.");
			const content = assignment(message, { ...args, wait });
			const requestId = JSON.stringify(["helper", api.runId, api.callId]);
			let current = record;
			let runId: string | undefined;
			if (api.wake?.kind !== "children") {
				await child.configure({ cwd: assigned.workspaceDir, activeTools: available });
				if (args.repair && active) throw new Error("Wait until the helper is idle to request a correction.");
				await prepareReview(child, JSON.stringify([api.runId, api.callId]), reviewOf(args));
				const submitted = await child.submit({
					type: "input",
					requestId,
					content,
					whenBusy: "steer",
				});
				if (!submitted.runId) host.events.emit({ type: "queue.updated", channelId: record.childChannelId });
				runId = submitted.runId ?? active?.runId;
				if (submitted.runId || record.finishedAt) {
					const restarted = await host.restartSubagent(channel, record.id);
					if (!restarted) throw new Error("The helper no longer exists.");
					current = restarted;
				}
				if (!wait) {
					await expectReply(api, record.id);
					return reply("Sent.");
				}
			} else {
				const outcome = api.wake.outcomes[0];
				if (outcome?.status !== "completed") throw new Error("Helper turn did not complete.");
				const sent = await host.db.sqlite.get<{ runId: string | null; status: string }>(
					"SELECT run_id AS runId, status FROM tome_submissions WHERE conversation_id = ? AND request_id = ?",
					child.id,
					requestId,
				);
				if (sent?.runId !== outcome.runId) {
					const next = sent?.runId ?? (sent?.status === "queued" ? active?.runId : undefined);
					if (!next || next === outcome.runId) throw new Error("The helper did not receive the message.");
					return { kind: "wait", runIds: [next], policy: "allSettled" };
				}
			}
			const result = await host.waitForSubagent(current, api, runId);
			if (result.kind === "wait") return result;
			if (result.status !== "completed" || !result.summary)
				throw new Error(result.error ?? "Helper did not return an answer.");
			return reply(args.resultSchema !== undefined ? JSON.stringify(answer(result.summary, args)) : result.summary);
		},
	});
}

export async function previousTurn(api: ToolExecutionApi) {
	let cursor: Cursor | undefined;
	do {
		const page = await api.entries({ order: "descending" }, 64, cursor);
		for (const entry of page.items) {
			if (!AssistantEntry.is(entry)) continue;
			const message = entry.model?.[0];
			if (
				message?.role === "assistant" &&
				(message.stopReason === "stop" || message.stopReason === "length") &&
				!message.content.some((block) => block.type === "toolCall")
			)
				return entry.id;
		}
		cursor = page.next;
	} while (cursor !== undefined);
	return undefined;
}
