import { assignDocument } from "../../notes/server/agent-notes.js";
import { checkout, type Checkout } from "../../git/server/checkout.js";
import { isRecord } from "@tome/kit/json";
import {
	conversationId,
	entryId,
	extractAssistantText,
	type Conversation,
	type EntryId,
	type ToolPark,
	type ToolExecutionApi,
} from "@tome/agent";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import type { Agent, ChannelSummary, ChannelDetail, SubagentRunSummary } from "@tome/shared";
import type { LaunchSubagentInput } from "./delegation.js";
import type { AuthManager } from "../../providers/server/auth-manager.js";
import type { CreateChannelOptions } from "../../chat/server/channel-lifecycle.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { restrictTools, AgentContextState } from "../../../src/agent-context.js";
import { latestReply } from "../../chat/latest-reply.js";
import { buildTranscript } from "../../chat/server/transcript.js";
import { sha256Hex } from "../../../src/security.js";

import { onMachine } from "../../execution/server/remote-workspace.js";
import { helperWasStopped } from "./subagent-store.js";
import { expectReply, prepareReview } from "./replies.js";
import { checkMachine, namedSubagents, namedTeam } from "./messages.js";
type SubagentHost = Pick<ExtensionHost, "runtime" | "db" | "events" | "availableTools"> & {
	auth: AuthManager;
	bind(
		conversation: Conversation,
		agent: Agent,
		model: Awaited<ReturnType<AuthManager["resolveModelRef"]>>,
		input: CreateChannelOptions,
		tree?: Checkout,
	): Promise<ChannelSummary>;
	maxDepth: number;
	git?: boolean;
	signal: AbortSignal;
	detail(id: string): Promise<ChannelDetail | undefined>;
};
export class SubagentRuns {
	readonly host: SubagentHost;
	constructor(host: SubagentHost) {
		this.host = host;
	}
	readonly pending = new Map<string, Promise<SubagentRunSummary>>();
	readonly #restarted = new Set<string>();
	readonly byChannel = new Map<string, string>();
	async recover(parentChannelId?: string) {
		const activeSubs = await this.host.db.listActiveSubagents(parentChannelId);
		for (const sub of activeSubs) {
			if (this.pending.has(sub.id)) continue;
			const childChannel = await this.host.db.getChannel(sub.childChannelId);
			if (!childChannel) {
				await this.host.db.updateSubagent(sub.id, {
					status: "failed",
					error: "Subagent conversation no longer exists.",
					finishedAt: new Date().toISOString(),
				});
				continue;
			}
			const child = await this.host.runtime().openConversation(conversationId(childChannel.runtimeConversationId));
			if (
				child &&
				!(await this.host.runtime().store.getActiveRun(child.id)) &&
				(await child.entries({ order: "descending" }, 1)).items[0]?.conversationId !== child.id
			) {
				const parent = await this.host.db.getChannel(sub.parentChannelId);
				if (
					!parent ||
					!(await this.host.runtime().store.getActiveRun(conversationId(parent.runtimeConversationId)))
				)
					await this.host.db.updateSubagent(sub.id, {
						status: "failed",
						error: "Parent stopped before submitting child work.",
						finishedAt: new Date().toISOString(),
					});
				continue;
			}
			this.watch(sub, childChannel);
		}
	}

	async wait(
		record: SubagentRunSummary,
		api: ToolExecutionApi,
		runId?: string,
	): Promise<SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>> {
		const channel = await this.host.db.getChannel(record.childChannelId);
		if (!channel) throw new Error("Child conversation no longer exists.");
		const child = conversationId(channel.runtimeConversationId);
		const { store } = this.host.runtime();
		if (api.wake?.kind === "children") {
			const outcome = api.wake.outcomes[0];
			const value = outcome?.status === "completed" && isRecord(outcome.value) ? outcome.value : undefined;
			if (outcome?.status === "cancelled" || value?.reason === "aborted")
				return { ...record, status: "cancelled", error: "Cancelled", summary: null };
			if (value?.status === "done" && typeof value.answerEntryId === "number") {
				const entry = await store.getEntry(child, entryId(value.answerEntryId));
				const answer = entry?.model?.find((m) => m.role === "assistant");
				if (answer && !answer.errorMessage && (answer.stopReason === "stop" || answer.stopReason === "length"))
					return {
						...record,
						status: "completed",
						error: null,
						summary: extractAssistantText(answer) || "Completed.",
					};
			}
			const error = typeof value?.error === "string" ? value.error : outcome?.error;
			return { ...record, status: "failed", error: error || "Helper finished without a reply.", summary: null };
		}
		const active = runId ?? (await store.getActiveRun(child))?.runId;
		if (active) return { kind: "wait", runIds: [active], policy: "allSettled" };
		if (record.finishedAt) return record;
		const finished = await this.watch(record, channel);
		this.host.signal.throwIfAborted();
		return finished;
	}

	async restart(channel: ChannelSummary, id?: string) {
		if (!channel.parentChannelId) return;
		const current = id
			? await this.host.db.getSubagent(id)
			: (await this.host.db.listActiveSubagents(channel.parentChannelId)).find(
					(sub) => sub.childChannelId === channel.id,
				);
		if (!current || current.finishedAt) return current;
		if (this.pending.has(current.id)) this.#restarted.add(current.id);
		this.watch(current, channel);
		this.host.events.emit({ type: "subagent.updated", subagent: current });
		return current;
	}

	watch(record: SubagentRunSummary, channel: ChannelSummary) {
		const pending = this.pending.get(record.id);
		if (pending) return pending;
		this.byChannel.set(channel.id, record.id);
		const completion = this.#completion(record, channel);
		void completion.catch(() => {
			if (!this.host.signal.aborted) process.emitWarning("Could not refresh the helper result.");
		});
		this.pending.set(record.id, completion);
		return completion;
	}

	async #completion(created: SubagentRunSummary, childChannel: ChannelSummary): Promise<SubagentRunSummary> {
		try {
			while (!this.host.signal.aborted) {
				this.#restarted.delete(created.id);
				const result = await this.#saveReply(created, childChannel);
				if (!result.finishedAt || this.host.signal.aborted) continue;
				const current = await this.host.db.getSubagent(created.id);
				if (!current || this.host.signal.aborted) return result;
				if (!current.finishedAt || this.#restarted.has(created.id)) continue;
				this.host.events.emit({ type: "subagent.updated", subagent: current });
				return current;
			}
			return created;
		} finally {
			this.byChannel.delete(childChannel.id);
			this.pending.delete(created.id);
			this.#restarted.delete(created.id);
		}
	}

	async #saveReply(created: SubagentRunSummary, childChannel: ChannelSummary): Promise<SubagentRunSummary> {
		let ifIdleAt: number | undefined;
		const finish = async (
			status: "completed" | "cancelled" | "failed",
			error: string | null,
			summary: string | null = null,
		) => {
			const result = { status, error, summary, finishedAt: new Date().toISOString() };
			const saved = await this.host.db.updateSubagent(created.id, {
				...result,
				...(ifIdleAt !== undefined && { ifIdleAt }),
			});
			return saved ?? { ...created, ...result };
		};
		try {
			const runtime = this.host.runtime();
			const child = conversationId(childChannel.runtimeConversationId);
			const conv = await runtime.openConversation(child);
			if (conv) {
				await conv.waitForIdle(withAbortSignal(this.host.signal, BACKGROUND_CONTEXT));
				this.#restarted.delete(created.id);
				ifIdleAt = (await runtime.store.latestEntryId(child)) ?? 0;
			}
			if (this.host.signal.aborted) return created;
			const detail = await this.host.detail(childChannel.id);
			if (this.host.signal.aborted) return created;
			const reply = detail && latestReply(detail.messages);
			if (
				reply?.status === "aborted" ||
				(ifIdleAt && (await helperWasStopped(this.host.db.sqlite, child, ifIdleAt)))
			)
				return await finish("cancelled", "Cancelled");
			if (reply?.status !== "done")
				return await finish("failed", reply?.error || "Helper finished without a reply.");
			return await finish("completed", null, reply.message.content || "Completed.");
		} catch (error) {
			if (this.host.signal.aborted) return created;
			return await finish("failed", error instanceof Error ? error.message : String(error));
		}
	}

	async launch(input: LaunchSubagentInput): Promise<SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>> {
		const { api } = input;
		const machine = input.machine ?? input.targetAgent.projectMachine;
		if (input.documentId && (machine || input.kind !== "subagent"))
			throw new Error("Assign a document only to a local subagent.");
		let targetAgent = onMachine(this.host.db, input.targetAgent, machine);
		const parent = await this.host.runtime().openConversation(api.conversationId);
		if (!parent) throw new Error("Parent conversation not found.");
		if (input.depth > this.host.maxDepth)
			throw new Error(`Maximum delegation nesting depth (${this.host.maxDepth}) reached.`);
		const model = await this.host.auth.resolveModelRef({
			provider: targetAgent.provider,
			modelId: input.modelId ?? targetAgent.modelId,
			thinkingLevel: targetAgent.thinkingLevel,
		});
		if (!model)
			throw new Error(
				input.modelId ? "Unknown helper model. Choose an available model." : "Connect a model for the child agent.",
			);
		const key = JSON.stringify([api.runId, api.callId]);
		const id = `sub-${sha256Hex(key).slice(0, 32)}`;
		const parentState = await parent.readState(AgentContextState);
		if (input.machine)
			checkMachine(
				this.host.db,
				input.parentAgent,
				input.machine,
				restrictTools(await this.host.availableTools(input.parentAgent, false), parentState.allowedTools),
			);
		if (input.name) {
			if (parentState.helperOwner) throw new Error("Only the main chat can name helpers.");
			if ((await namedTeam(this.host.db, parent)).some((h) => h.name === input.name && h.id !== id))
				throw new Error("Helper name already taken. Use message_subagent.");
		}
		const assignedDocument = input.documentId
			? await assignDocument(
					this.host.db.sqlite,
					parentState,
					input.documentId,
					restrictTools(
						await this.host.availableTools(input.parentAgent, input.readOnly || parentState.readOnly, true),
						parentState.allowedTools,
					),
				)
			: undefined;
		const available = restrictTools(
			await this.host.availableTools(targetAgent, input.readOnly, false, assignedDocument),
			parentState.allowedTools,
		);
		if (input.allowedTools?.some((tool) => !available.includes(tool))) {
			if (!input.readOnly) throw new Error("Requested tool unavailable for this assignment.");
			const hint = available.length
				? `This read-only assignment allows ${available.join(", ")}.`
				: "No tools are available for this read-only assignment.";
			throw new Error(`Requested tool unavailable. ${hint}`);
		}
		const limit = input.allowedTools ?? parentState.allowedTools;
		let task = input.task;
		if (input.context === "recent") {
			const { messages } = await buildTranscript(this.host.db, parent, input.parentChannelId);
			const recent = messages
				.slice(messages.findLastIndex((message) => message.isCompaction) + 1)
				.filter(
					(message) =>
						message.content && !message.errorMessage && (message.role === "user" || message.role === "assistant"),
				)
				.slice(-12)
				.map((message) => `${message.role}: ${message.content}`)
				.join("\n")
				.slice(-12000)
				.toWellFormed();
			if (recent) task = `Recent chat text (background only):\n${JSON.stringify(recent)}\n\nAssignment:\n${task}`;
		}
		if (assignedDocument) {
			const reader = assignedDocument.kind === "board" ? "read_board" : "read_document";
			if (!restrictTools(available, limit).includes(reader))
				throw new Error(`Include ${reader} to use the assigned page.`);
			task += `\nUse ${reader} for the assigned page (${assignedDocument.id}). Only that document is shared with this helper.`;
		}
		let forkAt: EntryId | undefined;
		if (input.context === "fork") {
			const run = await this.host.runtime().store.getActiveRun(parent.id);
			if (run?.runId !== api.runId) throw new Error("The parent turn is no longer running.");
			if (run.firstEntryId !== undefined && run.firstEntryId > 1) {
				const before = entryId(run.firstEntryId - 1);
				const page = await api.entries({ order: "descending", maxEntryId: before }, 1);
				forkAt = page.items[0]?.id;
			}
		}
		const required = input.workspace === "isolated";
		const local =
			this.host.git &&
			input.kind === "subagent" &&
			!machine &&
			targetAgent.projectMachine === "" &&
			!this.host.db.isolateWorkspaces;
		if (required && !local) throw new Error("Isolation requires a local Git project with worktrees enabled.");
		const separate = required || (!input.readOnly && !input.wait && input.workspace !== "shared");
		const tree = local && separate ? await checkout(this.host.db, targetAgent.workspaceDir, id, required) : undefined;
		if (tree) {
			targetAgent = { ...targetAgent, workspaceDir: tree.folder };
			task +=
				"\nYou are on " +
				tree.branch +
				" in a separate worktree at committed HEAD. Keep your changes there and report what remains to integrate.";
		}
		const handle = await parent.spawnSubagent({
			...(forkAt !== undefined && { forkAt }),
			id,
			input: task,
			role: input.role,
			owned: true,
			parentRunId: api.runId,
			idempotencyKey: key,
			maxDepth: this.host.maxDepth,
			agent: {
				cwd: targetAgent.workspaceDir,
				model: { provider: model.provider, modelId: model.modelId },
				thinkingLevel: model.thinkingLevel,
				activeTools: restrictTools(available, limit),
			},
			prepareConversation: async (conv) => {
				const channel = await this.host.bind(
					conv,
					targetAgent,
					model,
					{
						agentId: targetAgent.id,
						startedBy: "subagent",
						...(limit !== undefined && { allowedTools: limit }),
						...(machine && { machine }),
						...(assignedDocument && { assignedDocument }),
						...(input.name && { helperOwner: Number(parent.id) }),
						parentChannelId: input.parentChannelId,
						parentAgentId: input.parentAgent.id,
						subagentRole: input.role,
						depth: input.depth,
						readOnly: input.readOnly,
						opening: input.task,
					},
					tree,
				);
				const record = await this.host.db.createSubagent({
					id,
					parentChannelId: input.parentChannelId,
					childChannelId: channel.id,
					parentAgentId: input.parentAgent.id,
					targetAgentId: targetAgent.id,
					kind: input.kind,
					role: input.role,
					task: input.task,
					readOnly: input.readOnly,
				});
				if (input.name) {
					const name = input.name;
					await parent.updateState(namedSubagents, (items) =>
						items.some((h) => h.id === id) ? items : [...items, { id, name, archived: false }],
					);
				}
				await prepareReview(conv, key, input.review);
				if (!input.wait) await expectReply(api, id);
				this.byChannel.set(channel.id, id);
				this.host.events.emit({ type: "subagent.updated", subagent: record });
			},
		});
		const record = await this.host.db.getSubagent(id);
		if (!record) throw new Error("Started subagent is unavailable.");
		if (record.finishedAt) {
			this.byChannel.delete(record.childChannelId);
		} else {
			const channel = await this.host.db.getChannelByRuntimeId(Number(handle.conversationId));
			if (!channel) throw new Error("Started subagent has no conversation.");
			this.watch(record, channel);
		}
		return input.wait ? this.wait(record, api, handle.runId) : record;
	}
}
