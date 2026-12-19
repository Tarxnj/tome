import { checkout, type Checkout } from "../../git/server/checkout.js";
import { conversationId, type Conversation, type ToolPark, type ToolExecutionApi } from "@tome/agent";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/core/context";
import type { Agent, ChannelSummary, ChannelDetail, SubagentRunSummary } from "@tome/shared";
import type { LaunchSubagentInput } from "./delegation.js";
import type { AuthManager } from "../../providers/server/auth-manager.js";
import type { CreateChannelOptions } from "../../../src/workspace-runtime.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { AgentContextState } from "../../../src/agent-context.js";
import { buildTranscript } from "../../chat/server/transcript.js";
import { sha256Hex } from "../../../src/security.js";

import { onMachine } from "../../execution/server/remote-workspace.js";
import { expectReply, prepareReview } from "./replies.js";
import { checkMachine, namedSubagents, previousTurn, restrictTools } from "./messages.js";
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
	readonly byChannel = new Map<string, string>();
	readonly cancelled = new Set<string>();
	async recover(parentId?: number) {
		const activeSubs = await this.host.db.listActiveSubagents();
		for (const sub of activeSubs) {
			if (this.pending.has(sub.id)) continue;
			if (
				parentId !== undefined &&
				(await this.host.db.getChannel(sub.parentChannelId))?.runtimeConversationId !== parentId
			)
				continue;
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
		if (record.finishedAt) return record;
		const channel = await this.host.db.getChannel(record.childChannelId);
		if (!channel) throw new Error("Child conversation no longer exists.");
		const active =
			runId ?? (await this.host.runtime().store.getActiveRun(conversationId(channel.runtimeConversationId)))?.runId;
		if (active && api.wake?.kind !== "children") return { kind: "wait", runIds: [active], policy: "allSettled" };
		const finished = await (this.pending.get(record.id) ?? this.#completion(record, channel));
		this.host.signal.throwIfAborted();
		return finished;
	}

	watch(record: SubagentRunSummary, channel: ChannelSummary) {
		if (this.pending.has(record.id)) return;
		this.byChannel.set(channel.id, record.id);
		this.pending.set(record.id, this.#completion(record, channel));
	}

	async #completion(created: SubagentRunSummary, childChannel: ChannelSummary): Promise<SubagentRunSummary> {
		const finish = async (
			status: "completed" | "cancelled" | "failed",
			error: string | null,
			summary: string | null = null,
		) => {
			const result = { status, error, summary, finishedAt: new Date().toISOString() };
			const saved = await this.host.db.updateSubagent(created.id, result);
			if (saved) this.host.events.emit({ type: "subagent.updated", subagent: saved });
			return saved ?? { ...created, ...result };
		};
		try {
			const conv = await this.host.runtime().openConversation(conversationId(childChannel.runtimeConversationId));
			if (conv) await conv.waitForIdle(withAbortSignal(this.host.signal, BACKGROUND_CONTEXT));
			if (this.host.signal.aborted) return created;
			const detail = await this.host.detail(childChannel.id);
			if (this.host.signal.aborted) return created;
			const latest = detail?.messages.at(-1);
			const answer = latest?.role === "assistant" && !latest.isCompaction ? latest : undefined;
			if (this.cancelled.has(childChannel.id) || answer?.stopReason === "aborted")
				return await finish("cancelled", "Cancelled");
			if (!answer || answer.errorMessage)
				return await finish("failed", answer?.errorMessage ?? "Helper finished without a reply.");
			return await finish("completed", null, answer.content || "Completed.");
		} catch (error) {
			if (this.host.signal.aborted) return created;
			return await finish("failed", error instanceof Error ? error.message : String(error));
		} finally {
			this.cancelled.delete(childChannel.id);
			this.byChannel.delete(childChannel.id);
			this.pending.delete(created.id);
		}
	}

	async launch(input: LaunchSubagentInput): Promise<SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>> {
		const { api } = input;
		const machine = input.machine ?? input.targetAgent.projectMachine;
		let targetAgent = onMachine(input.targetAgent, machine);
		const parent = await this.host.runtime().openConversation(api.conversationId);
		if (!parent) throw new Error("Parent conversation not found.");
		if (input.depth > this.host.maxDepth)
			throw new Error(`Maximum delegation nesting depth (${this.host.maxDepth}) reached.`);
		const model = await this.host.auth.resolveModelRef({
			provider: targetAgent.provider,
			modelId: input.modelId ?? targetAgent.modelId,
			thinkingLevel: targetAgent.thinkingLevel,
		});
		if (!model) throw new Error("Connect a model for the child agent.");
		if (input.modelId && input.modelId !== model.modelId) throw new Error("Unknown helper model.");
		const key = JSON.stringify([api.runId, api.callId]);
		const id = `sub-${sha256Hex(key).slice(0, 32)}`;
		const parentState = await parent.readState(AgentContextState);
		if (input.machine)
			checkMachine(
				input.parentAgent,
				input.machine,
				restrictTools(await this.host.availableTools(input.parentAgent, false), parentState.allowedTools),
			);
		if (input.name) {
			if (parentState.helperOwner) throw new Error("Only the main chat can name helpers.");
			if ((await parent.readState(namedSubagents)).some((h) => h.name === input.name && h.id !== id))
				throw new Error("Helper name already taken. Use message_subagent.");
		}
		const available = restrictTools(
			await this.host.availableTools(targetAgent, input.readOnly),
			parentState.allowedTools,
		);
		if (input.allowedTools?.some((t) => !available.includes(t)))
			throw new Error("Requested tool unavailable for this assignment.");
		const limit = input.allowedTools ?? parentState.allowedTools;
		let task = input.task;
		if (input.context === "recent") {
			const recent = (await buildTranscript(this.host.db, parent, input.parentChannelId)).messages
				.filter((m) => m.content && ["user", "assistant"].includes(m.role))
				.slice(-12)
				.map((m) => `${m.role}: ${m.content}`)
				.join("\n")
				.slice(-12000);
			task = `Recent conversation for context:\n${recent}\n\nAssignment:\n${task}`;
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
		const forkAt = input.context === "fork" ? await previousTurn(api) : undefined;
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
			return record;
		}
		const channel = await this.host.db.getChannelByRuntimeId(Number(handle.conversationId));
		if (!channel) throw new Error("Started subagent has no conversation.");
		this.watch(record, channel);
		return input.wait ? this.wait(record, api, handle.runId) : record;
	}
}
