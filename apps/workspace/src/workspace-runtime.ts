import { readChannelDetail } from "../plugins/chat/server/channel-detail.js";
import { LocalDiagnostics } from "../plugins/workspace/server/local-diagnostics.js";
import type { TelemetryContext } from "@tome/telemetry";
import { closeInOrder } from "./shutdown.js";
import { runLocalTask, type LocalTask } from "../plugins/a2a/server/local-task.js";
import { createHash } from "node:crypto";
import { onMachine, remoteRoot, WorkspaceUnavailable } from "../plugins/execution/server/remote-workspace.js";
import { assignedMachines, requireWork } from "../plugins/execution/server/machine-work.js";
import { machines } from "../plugins/execution/server/machines.js";
import { restrictTools } from "../plugins/subagents/server/messages.js";
import { chatFolder, IsolatedEnvironment } from "./workers/workspace-isolation.js";
import { SessionPool } from "@tome/spine/workers";
import { launchLocalSession, type SessionHost, type SessionLauncher } from "./workers/session-workers.js";
import { type AgentExtension, extensionViews } from "./extensions/agent-extension.js";
import { bundleContract } from "./extensions/extension-bundle.js";
import { prepareMessage } from "../plugins/chat/server/prepare-message.js";
import { previousMessage, requestHash } from "../plugins/chat/server/message-receipts.js";
import { AgentContextState, type AgentContextValue } from "./agent-context.js";
import { approvalExtension } from "../plugins/approvals/server/approval-extension.js";
import { builtinExtensions } from "./extensions/tool-groups.js";
import {
	type AttachmentSummary,
	builtinName,
	builtins,
	type Builtin,
	readUiExtensions,
	type UiExtension,
	type SavedTool,
	type ApprovalDecision,
	type ApprovalRequest,
	type Agent,
	type ChannelDetail,
	type ChannelStarter,
	type ChannelSummary,
	type SendMessageInput,
	type AgentRequest,
	type GuestAuthor,
	type ThinkingLevel,
} from "@tome/shared";
import {
	notifyApproval,
	confirmGoogleTool,
	APPROVAL_SIGNAL,
	type ApprovalHost,
} from "../plugins/approvals/server/approval-gate.js";
import {
	chatStreamEvent,
	type ChatStreamEvent,
	forwardTurnEvent,
	type LiveRunBuffer,
} from "../plugins/chat/server/live-reply.js";
import type { Checkout } from "../plugins/git/server/checkout.js";
import { SubagentRuns } from "../plugins/subagents/server/lifecycle.js";
import {
	deleteSavedTool,
	insertSavedTool,
	listSavedTools,
	savedToolsExtension,
	SAVED_TOOLS_EXTENSION,
} from "../plugins/authoring/server/saved-tools.js";
import { buildTranscript, forkBoundary } from "../plugins/chat/server/transcript.js";
import { READ_ONLY_TOOLS } from "../plugins/approvals/server/policy.js";
import { mkdirSync } from "node:fs";
import {
	type AgentRuntime,
	type Conversation,
	configureAgent,
	conversationId,
	createRegistry,
	createRuntime,
	type Extension,
	type HookApi,
	type Registry,
	SqliteConversationStore,
	type ToolExecutionApi,
	type ToolRegistration,
} from "@tome/agent";
import { sqliteEngineFactory } from "@tome/engine-sqlite/node";
import { NodeExecutionEnv, type ExecutionEnv } from "@tome/environments";
import { CODEMODE_TOOL_NAME } from "@tome/tools";
import type { A2aManager } from "../plugins/a2a/server/agent-bridge.js";
import type { AuthManager } from "../plugins/providers/server/auth-manager.js";
import type { OpenPreview } from "../plugins/preview/server/output-watcher.js";
import type { ToolComputer } from "./workers/session-services.js";
import { initializeHistory } from "../plugins/workspace/server/history-index.js";
import { bindProfile } from "../plugins/agents/server/profile.js";
import { HttpError } from "./http/http-body.js";
import { DEFAULT_AGENT_ID, type TomeDb, type StoredAttachment } from "./storage/database.js";
import type { McpManager } from "../plugins/connections/server/mcp-connections.js";
import { scrubbedChildEnv } from "./security.js";
import type { EventHub } from "./http/websocket-events.js";
const lastGuestRequestKey = "workspace.lastGuestRequest";
type MessageOrigin = "user" | "automation" | { guest: GuestAuthor; authorize: () => Promise<unknown> };
function initialChannelTitle(text: string): string {
	const oneLine = text.replace(/\s+/g, " ").trim();
	if (oneLine.length <= 72) return oneLine;
	return `${oneLine.slice(0, 69)}…`;
}

/** Open a workspace conversation, optionally importing a history or assigning a parent and execution machine. */
export type CreateChannelOptions = {
	openingRequest?: { id: string; hash: string };
	profileId?: string;
	history?: {
		key: string;
		text: string;
		turns?: {
			role: "user" | "assistant";
			content: string;
			createdAt: string;
			attachments?: AttachmentSummary[];
		}[];
		uploads?: StoredAttachment[];
	};
	allowedTools?: string[];
	helperOwner?: number;
	machine?: string;
	a2aContextId?: string;
	agentId: string;
	startedBy?: ChannelStarter;
	parentChannelId?: string | null;
	parentAgentId?: string | null;
	subagentRole?: string | null;
	depth?: number;
	readOnly?: boolean;
	opening?: string;
	provider?: string | null;
	modelId?: string | null;
	thinkingLevel?: ThinkingLevel | null;
	approvalMode?: ChannelSummary["approvalMode"];
};

type SessionBinding =
	| { kind: "host"; files: readonly string[]; launch?: SessionLauncher }
	| {
			kind: "worker";
			telemetry: TelemetryContext;
			id: number;
			stream(event: ChatStreamEvent): void;
			toolsChanged(): void;
	  };

/** Connect the workspace database, active sessions and tools to the framework runtime. */
export class WorkspaceRuntime {
	readonly #session: SessionBinding | undefined;
	#workers?: SessionPool<SessionHost>;
	#savedTools: SavedTool[] = [];
	readonly #pendingSavedTools = new Set<SavedTool>();
	#hostExtensions: readonly AgentExtension[] = [];
	#standaloneViews: readonly UiExtension[] = [];
	#views = extensionViews([], []);
	readonly #db: TomeDb;
	readonly #auth: AuthManager;
	readonly #computer: ToolComputer;
	readonly #mcp: McpManager;
	readonly #a2a: A2aManager;
	readonly #events: EventHub;
	readonly #registry: Registry<ToolRegistration>;
	readonly #envs = new Map<string, ExecutionEnv>();
	readonly #activeRunsByChannel = new Map<string, LiveRunBuffer>();
	readonly #channelByRuntimeId = new Map<number, string>();
	readonly #subagents: SubagentRuns;
	readonly #approvalWaitersByChannel = new Map<string, Array<(approvalId: string) => void>>();
	readonly #streamQueues = new Map<number, Promise<void>>();
	#store: SqliteConversationStore | undefined;
	#activeRuntime: AgentRuntime<ToolRegistration> | undefined;
	#unsubscribe: (() => void) | null = null;
	readonly #stopping = new AbortController();
	readonly #maxSubagentDepth: number;

	readonly #approvals: ApprovalHost;
	readonly diagnostics: LocalDiagnostics | undefined;
	readonly #workspaceGuide: string | undefined;
	#builtins: Extension<ToolRegistration>[];
	#preview: OpenPreview | undefined;
	#git: boolean;
	readonly #memory: boolean;
	#disabled: ReadonlySet<Builtin>;
	constructor(options: {
		workspaceGuide?: string;
		db: TomeDb;
		auth: AuthManager;
		computer: ToolComputer;
		mcp: McpManager;
		a2a: A2aManager;
		events: EventHub;
		maxSubagentDepth?: number;
		preview?: OpenPreview;
		git?: boolean;
		memory?: boolean;
		disabledExtensions?: readonly Builtin[];
		session?: SessionBinding;
	}) {
		this.#session = options.session;
		this.#workspaceGuide = options.workspaceGuide;
		this.#maxSubagentDepth = options.maxSubagentDepth ?? 3;
		if (!Number.isSafeInteger(this.#maxSubagentDepth) || this.#maxSubagentDepth < 1)
			throw new Error("maxSubagentDepth must be a positive integer.");
		this.#db = options.db;
		if (options.session?.kind !== "worker") this.diagnostics = new LocalDiagnostics(options.db.dataDir);
		this.#auth = options.auth;
		this.#computer = options.computer;
		this.#mcp = options.mcp;
		this.#a2a = options.a2a;
		this.#events = options.events;
		this.#registry = createRegistry<ToolRegistration>();
		this.#git = options.git ?? true;
		this.#memory = options.memory ?? false;
		this.#preview = options.preview;
		this.#disabled = new Set(options.disabledExtensions?.map(builtinName));
		this.#subagents = new SubagentRuns({
			git: this.#git,
			db: this.#db,
			runtime: () => this.#runtime,
			auth: this.#auth,
			events: this.#events,
			availableTools: this.availableTools.bind(this),
			signal: this.#stopping.signal,
			bind: this.#bindChannel.bind(this),
			maxDepth: this.#maxSubagentDepth,
			detail: this.getChannelDetail.bind(this),
		});
		this.#builtins = this.#buildBuiltins();
		this.#approvals = {
			activeRunsByChannel: this.#activeRunsByChannel,
			approvalWaitersByChannel: this.#approvalWaitersByChannel,
			computer: this.#computer,
			db: this.#db,
			events: this.#events,
			internalDataScope: this.#internalDataScope.bind(this),
			mcp: this.#mcp,
			resolveToolContext: this.#resolveToolContext.bind(this),
			isSandboxed: (name, agentId) =>
				name === CODEMODE_TOOL_NAME
					? !this.#disabled.has("codemode") &&
						!this.#hostExtensions.some((extension) => extension.name === "codemode")
					: this.#savedTools.some((tool) => tool.name === name && tool.agentId === agentId),
			subagentByChildChannel: this.#subagents.byChannel,
			getChannelSummary: this.getChannelSummary.bind(this),
		};
	}

	get #runtime(): AgentRuntime<ToolRegistration> {
		if (!this.#activeRuntime) throw new Error("Initialize the workspace before starting agent work");
		return this.#activeRuntime;
	}

	get store(): SqliteConversationStore {
		if (!this.#store) throw new Error("Initialize the workspace before reading conversations");
		return this.#store;
	}

	get savedTools(): readonly SavedTool[] {
		return this.#savedTools;
	}

	get extensionTools(): string[] {
		return this.#registry
			.snapshot()
			.tools()
			.filter(
				({ extension, tool }) =>
					tool.name !== CODEMODE_TOOL_NAME &&
					!this.#builtins.some((item) => item.name === extension.name) &&
					extension.name !== SAVED_TOOLS_EXTENSION &&
					!extension.name.startsWith("tome-mcp-"),
			)
			.map(({ tool }) => tool.name);
	}

	get views() {
		return this.#views;
	}

	reloadUiExtensions(extensions: readonly UiExtension[]) {
		const standalone = readUiExtensions(extensions);
		this.#views = extensionViews(this.#hostExtensions, standalone);
		this.#standaloneViews = standalone;
		this.#events.emit({ type: "ui.updated" });
	}

	validateExtensions(extensions: readonly AgentExtension[]) {
		return this.#install(extensions, createRegistry<ToolRegistration>());
	}

	async changeModules(
		extensions: readonly AgentExtension[],
		files: readonly string[],
		save: () => void,
		start?: () => Promise<void>,
	) {
		const standalone = this.#standaloneViews;
		const views = this.validateExtensions(extensions);
		if (start) await start();
		const publish = () => {
			// Run the durable switch after the live registry's job validators, before it becomes visible.
			const detach = this.#registry.beforeChange?.(save);
			if (!detach) throw new Error("Extension registry does not support live updates.");
			try {
				this.#install(extensions, this.#registry, standalone === this.#standaloneViews ? views : undefined);
			} finally {
				detach();
			}
		};
		if (this.#workers) await this.#workers.changeModules(files, publish, bundleContract(extensions));
		else publish();
		this.#events.emit({ type: "tools.updated" });
	}

	updateTools(git: boolean, preview: OpenPreview | undefined, skills: boolean, save: () => void) {
		if (this.#activeRunsByChannel.size || this.#submitting.size) return false;
		const disabled = new Set(this.#disabled);
		if (skills) disabled.delete("skills");
		else disabled.add("skills");
		const publish = () => {
			const previous = {
				git: this.#git,
				preview: this.#preview,
				disabled: this.#disabled,
				builtins: this.#builtins,
			};
			const detach = this.#registry.beforeChange?.(save);
			if (!detach) throw new Error("Extension registry cannot apply this change.");
			try {
				this.#git = git;
				this.#preview = preview;
				this.#disabled = disabled;
				this.#builtins = this.#buildBuiltins();
				this.#install(this.#hostExtensions, this.#registry);
				this.#subagents.host.git = git;
			} catch (error) {
				this.#git = previous.git;
				this.#preview = previous.preview;
				this.#disabled = previous.disabled;
				this.#builtins = previous.builtins;
				throw error;
			} finally {
				detach();
			}
		};
		if (this.#workers)
			return this.#workers.whenIdle((host) => {
				publish();
				host.settings.git = git;
				host.settings.disabledExtensions = [...disabled];
				host.settings.preview = !!preview;
				if (preview) host.openPreview = preview;
				else delete host.openPreview;
			});
		publish();
		return true;
	}

	reloadExtensions(extensions: readonly AgentExtension[]): void {
		this.#install(extensions, this.#registry);
		this.#events.emit({ type: "tools.updated" });
		this.#workers?.reload();
	}

	#install(
		extensions: readonly AgentExtension[],
		registry: Registry<ToolRegistration>,
		views = extensionViews(extensions, this.#standaloneViews),
	) {
		const suppliedCode = extensions.some((ext) => ext.name === "codemode");
		const active = this.#builtins.filter((ext) => ext.name !== "codemode" || !suppliedCode);
		const registered = new Set<string>([
			...Object.values(builtins).flat(),
			...this.#savedTools.map((t) => t.name),
			...Array.from(this.#pendingSavedTools, (t) => t.name),
		]);
		if (suppliedCode && !this.#disabled.has("codemode")) registered.delete(CODEMODE_TOOL_NAME);

		for (const extension of extensions) {
			if (
				extension.name === "tome-core" ||
				extension.name === "tome-approvals" ||
				Object.keys(builtins).some((name) => extension.name === `tome-${name}`) ||
				extension.name === SAVED_TOOLS_EXTENSION ||
				extension.name.startsWith("tome-mcp-")
			)
				throw new Error(`Reserved tome extension name: ${extension.name}`);
			for (const tool of extension.tools ?? []) {
				if (registered.has(tool.name) || tool.name.startsWith("mcp__"))
					throw new Error(`Duplicate or reserved tome tool: ${tool.name}`);
				registered.add(tool.name);
			}
		}
		const saved = savedToolsExtension(
			this.#savedTools,
			async (api) => (await api.readState(AgentContextState)).agentId,
		);
		const apps = this.#disabled.has("connections")
			? []
			: this.#mcp.buildExtensions((api, tool, args, form) =>
					confirmGoogleTool(this.#approvals, api, tool, args, form),
				);
		const installed = [
			...active,
			...extensions,
			...(this.#disabled.has("tools") ? [] : [saved]),
			...apps,
			approvalExtension(this.#approvals, extensions),
		];
		registry.reload(
			installed.map((extension) =>
				extension.tools?.length
					? {
							...extension,
							tools: extension.tools.map((tool) => ({
								...tool,
								executionMode:
									this.#builtins.includes(extension) && ["ls", "read", "grep", "find"].includes(tool.name)
										? ("parallel" as const)
										: ("sequential" as const),
							})),
						}
					: extension,
			),
			{
				replaceAll: true,
			},
		);
		if (registry === this.#registry) {
			this.#hostExtensions = extensions;
			this.#views = views;
		}
		return views;
	}

	async init(extensions: readonly AgentExtension[] = []): Promise<void> {
		this.#savedTools = await listSavedTools(this.#db.sqlite);
		this.reloadExtensions(extensions);

		this.#store = await SqliteConversationStore.open(this.#db.sqlite, { ownsDb: false });
		await initializeHistory(this.#db.sqlite);
		const session = this.#session;
		const worker = session?.kind === "worker" ? session : undefined;
		const engine = await sqliteEngineFactory.create({
			db: this.#db.sqlite,
			...(!worker && { workerId: "tome-local" }),
			...(session && { workerPartition: { field: "conversationId", value: worker?.id ?? null } }),
			...(worker && { leaseMs: 5000 }),
			concurrency: 48,
			pollIntervalMs: 50,
			reclaimOwnLeasesOnOpen: !worker,
		});

		this.#activeRuntime = createRuntime({
			...(worker
				? { telemetry: worker.telemetry }
				: this.diagnostics
					? { telemetry: this.diagnostics.telemetry }
					: {}),
			onReport(_error, info) {
				if (info.kind !== "host_error") return;
				if (info.callback === "store.putProgress")
					process.emitWarning("Final progress could not be saved. Recovery may show an earlier draft.");
				if (info.callback === "store.deleteProgress")
					process.emitWarning("Saved progress could not be cleared. The committed result is available.");
			},
			models: () => this.#auth.models,
			registry: this.#registry,
			store: this.#store,
			engine,
			ownsStore: false,
			ownsEngine: true,
			env: async (target) => {
				const ch = await this.#db.getChannelByRuntimeId(Number(target.conversationId));
				if (this.#db.isolateWorkspaces) {
					if (!ch || worker?.id !== ch.runtimeConversationId)
						throw new Error("Private work requires an assigned conversation.");
					return this.#getExecutionEnv(chatFolder(this.#db.workspacesDir, ch.runtimeConversationId));
				}
				const agent = ch ? await this.#db.getAgent(ch.agentId, ch.id) : undefined;
				if (agent) {
					const remote = await this.#machine(agent, Number(target.conversationId));
					if (remote) return remote.env;
				}
				const settings = await this.#db.getSettings();
				const workspaceDir = agent?.workspaceDir || settings.defaultWorkspaceDir;
				return this.#getExecutionEnv(workspaceDir);
			},
			settings: {
				toolExecution: "parallel",
				steeringMode: "one-at-a-time",
				followUpMode: "one-at-a-time",
			},
		});

		this.#unsubscribe = this.#runtime.subscribe((message) => {
			const event = chatStreamEvent(message);
			if (!event) return;
			if (worker) worker.stream(event);
			else this.#enqueueStreamEvent(event);
		});
		if (worker) return;
		await this.#recoverActiveWork();
		if (session?.kind === "host") {
			const contract = bundleContract(extensions);
			this.#workers = new SessionPool<SessionHost>(
				{
					...(this.diagnostics && { diagnostics: this.diagnostics }),
					settings: {
						dataDir: this.#db.dataDir,
						...(this.#workspaceGuide !== undefined && { workspaceGuide: this.#workspaceGuide }),
						isolate: this.#db.isolateWorkspaces,
						files: session.files,
						...(contract && { contract }),
						maxSubagentDepth: this.#maxSubagentDepth,
						git: this.#git,
						memory: this.#memory,
						preview: !!this.#preview,
						disabledExtensions: [...this.#disabled],
					},
					apps: this.#mcp,
					...(this.#preview !== undefined && { openPreview: this.#preview }),
					renew: async (provider, signal) => {
						await this.#auth.models.getAuth(provider, { ...(signal !== undefined && { signal }) });
					},
					computer: this.#computer,
					runnable: () => engine.listRunnablePartitions(),
					receive: (message) => {
						if (message.kind === "stream") return this.#enqueueStreamEvent(message.event);
						if (message.kind === "tools") {
							void this.refreshSavedTools().catch((error) => process.emitWarning(String(error)));
							return;
						}
						const { event } = message;
						if (event.type === "approval.pending") notifyApproval(this.#approvals, event.approval);
						if (event.type === "subagent.updated") {
							const sub = event.subagent;
							if (sub.finishedAt) this.#subagents.byChannel.delete(sub.childChannelId);
							else this.#subagents.byChannel.set(sub.childChannelId, sub.id);
						}
						this.#events.emit(event);
					},
					exited: async (id, failed) => {
						await this.#streamQueues.get(id);
						const channelId = await this.#resolveChannelId(id);
						if (channelId) this.#activeRunsByChannel.delete(channelId);
						if (failed)
							process.emitWarning(`Session worker ${id} exited. Pending work will resume through tome.`);
						await this.#subagents.recover(id);
					},
				},
				session.launch ?? launchLocalSession,
			);
		}
	}

	#internalDataScope(): { dataDir: string; workspacesDir: string } {
		return { dataDir: this.#db.dataDir, workspacesDir: this.#db.workspacesDir };
	}

	#enqueueStreamEvent(event: ChatStreamEvent): void {
		const convId = Number(event.conversationId);
		const prev = this.#streamQueues.get(convId) ?? Promise.resolve();
		const next = prev
			.then(() => this.#handleStreamEvent(event))
			.catch(() => process.emitWarning(`Could not process ${event.type} for conversation ${convId}.`))
			.finally(() => {
				if (this.#streamQueues.get(convId) === next) {
					this.#streamQueues.delete(convId);
				}
			});
		this.#streamQueues.set(convId, next);
	}

	async #cancelFinishedApprovals(channelId?: string, completedRunId?: string): Promise<void> {
		for (const runId of await this.#db.pendingApprovalIds("run", channelId)) {
			if (runId !== completedRunId) {
				const run = await this.#runtime.engine.getRun(runId);
				if (!run || run.status === "running") continue;
			}
			await this.#db.cancelPendingApprovalsForRun(runId);
		}
	}

	async #recoverActiveWork(): Promise<void> {
		await this.#cancelFinishedApprovals();
		for (const approval of await this.#db.listApprovalWakes()) await this.#wakeApprovedTool(approval);
		await this.#subagents.recover();
	}

	syncWorkerProviders() {
		this.#workers?.syncProviders();
	}

	syncMcpTools(): void {
		this.reloadExtensions(this.#hostExtensions);
	}

	async refreshSavedTools(extensions?: readonly AgentExtension[]): Promise<void> {
		this.#savedTools = await listSavedTools(this.#db.sqlite);
		this.reloadExtensions(extensions ?? this.#hostExtensions);
	}

	async #registerSavedTool(tool: SavedTool, write: () => Promise<boolean>): Promise<boolean> {
		this.#pendingSavedTools.add(tool);
		try {
			const result = await write();
			await this.refreshSavedTools();
			if (this.#session?.kind === "worker") this.#session.toolsChanged();
			return result;
		} finally {
			this.#pendingSavedTools.delete(tool);
		}
	}

	async importSavedTool(tool: SavedTool): Promise<boolean> {
		if (this.extensionTools.includes(tool.name)) return false;
		return this.#registerSavedTool(tool, () => insertSavedTool(this.#db.sqlite, tool));
	}

	async removeSavedTool(agentId: string, name: string): Promise<boolean> {
		const removed = await deleteSavedTool(this.#db.sqlite, agentId, name);
		if (removed) await this.refreshSavedTools();
		return removed;
	}

	async availableTools(agent: Agent, readOnly: boolean, ownerChat = false): Promise<string[]> {
		agent = onMachine(agent);
		if (agent.projectMachine) await requireWork(this.#db, agent.id, agent.projectMachine);
		const registered = new Set(
			this.#registry
				.snapshot()
				.tools()
				.map(({ tool }) => tool.name),
		);
		const [apps, peers, skills] = await Promise.all([
			this.#disabled.has("connections") ? [] : this.#db.listMcpServersRaw(),
			registered.has("a2a_call_agent") && agent.enabledTools.includes("a2a_call_agent") && !readOnly
				? this.#a2a.listPeers()
				: [],
			ownerChat && registered.has("load_skill") && agent.enabledTools.includes("load_skill")
				? this.#db.skills.hasDiscoverable(agent.id)
				: false,
		]);
		const connected = [...this.#mcp.allowedMcpTools(agent, apps).keys()].sort();
		const local = agent.enabledTools.filter((name) => !name.startsWith("mcp__"));
		const remote =
			local.includes("remote_command") && registered.has("remote_command")
				? await assignedMachines(this.#db, agent.id, [...machines().keys()])
				: [];
		return [...local, ...connected].filter(
			(name) =>
				registered.has(name) &&
				(name !== "search_history" || (ownerChat && !agent.projectMachine && !this.#db.isolateWorkspaces)) &&
				(name !== "load_skill" || skills) &&
				(name !== "preview_app" || (ownerChat && !agent.projectMachine && local.includes("bash"))) &&
				!this.#savedTools.some((tool) => tool.name === name && tool.agentId !== agent.id) &&
				(!readOnly || READ_ONLY_TOOLS.has(name)) &&
				(name !== "remote_command" ||
					(agent.kind === "profile" ? remote.length > 0 : remote.includes(agent.projectMachine ?? ""))) &&
				(name !== "a2a_call_agent" || peers.some((peer) => peer.enabled)) &&
				((name !== "spawn_subagent" && name !== "message_subagent") || agent.allowSubagents) &&
				(name !== "delegate_to_agent" || agent.allowDelegation),
		);
	}

	async #machine(agent: Agent, id?: number, caller: "agent" | "owner" = "agent") {
		const state =
			id === undefined
				? undefined
				: await this.store.getState<AgentContextValue>(conversationId(id), AgentContextState.namespace);
		const machine = state?.machine || agent.projectMachine;
		if (!machine) return;
		if (caller === "agent") await requireWork(this.#db, agent.id, machine);
		const target = !this.#disabled.has("machines") && machines().get(machine);
		if (!target) throw new WorkspaceUnavailable("Assigned machine is unavailable.");
		const cwd = remoteRoot(machine);
		if (!cwd) return { env: undefined };
		const key = JSON.stringify([machine, cwd]);
		let env = this.#envs.get(key);
		if (!env) {
			env = target.environment(cwd);
			this.#envs.set(key, env);
		}
		return { env, target };
	}

	async remoteWorkspace(agent: Agent, chatId: string) {
		if (this.#db.isolateWorkspaces) return;
		const chat = chatId ? await this.#db.getChannel(chatId) : undefined;
		if (chatId && chat?.agentId !== agent.id) throw new Error("Conversation not found.");
		const remote = await this.#machine(agent, chat?.runtimeConversationId, "owner");
		if (!remote) return;
		if (!remote.env) throw new WorkspaceUnavailable("This machine has no configured workspace folder.");
		const session = JSON.stringify([chatId, remote.env.id, remote.env.cwd]);
		const tmux =
			chat && process.env.TOME_REMOTE_TMUX === "1"
				? {
						tmuxSession:
							"tome_app_" +
							createHash("sha256")
								.update(JSON.stringify([this.#db.dataDir, session]))
								.digest("hex")
								.slice(0, 32),
					}
				: undefined;
		return { env: remote.env, attach: remote.target.terminal(remote.env.cwd, tmux), session };
	}

	#getExecutionEnv(workspaceDir: string): ExecutionEnv {
		mkdirSync(workspaceDir, { recursive: true });
		let env = this.#envs.get(workspaceDir);
		if (!env) {
			const ExecutionEnv = this.#db.isolateWorkspaces ? IsolatedEnvironment : NodeExecutionEnv;
			env = new ExecutionEnv({
				cwd: workspaceDir,
				shellEnv: scrubbedChildEnv(),
			});
			this.#envs.set(workspaceDir, env);
		}
		return env;
	}

	async #resolveToolContext(api: ToolExecutionApi | HookApi): Promise<{
		ctx: AgentContextValue;
		agent: Agent | undefined;
		workspaceDir: string;
	}> {
		const ctx = await api.readState(AgentContextState);
		const profile = ctx.agentId ? await this.#db.getAgent(ctx.agentId, ctx.channelId) : undefined;
		const agent = profile ? onMachine(profile, ctx.machine) : undefined;
		if (this.#db.isolateWorkspaces && !agent) throw new Error("Private work requires an assigned conversation.");
		const workspaceDir = agent?.workspaceDir || (await this.#db.getSettings()).defaultWorkspaceDir;
		return { ctx, agent, workspaceDir };
	}

	#buildBuiltins() {
		return builtinExtensions(
			{
				a2a: this.#a2a,
				availableTools: this.availableTools.bind(this),
				watchSubagent: this.#subagents.watch.bind(this.#subagents),
				stopChild: this.stopChannel.bind(this),
				changeSubagentModel: async (id, modelId) => {
					const ch = await this.#db.getChannel(id);
					const model =
						ch &&
						(await this.#auth.resolveModelRef({
							provider: ch.modelProvider,
							modelId,
							thinkingLevel: ch.thinkingLevel,
						}));
					if (model?.modelId !== modelId) throw new Error("Unknown helper model.");
					await this.#db.updateChannel(id, { modelId });
					await this.syncChannelConfig(id);
				},
				computer: this.#computer,
				db: this.#db,
				events: this.#events,
				git: this.#git,
				memory: this.#memory,
				...(this.#preview && { preview: { events: this.#events, open: this.#preview } }),
				launchSubagent: this.#subagents.launch.bind(this.#subagents),
				registerSavedTool: this.#registerSavedTool.bind(this),
				resolveToolContext: this.#resolveToolContext.bind(this),
				runtime: () => this.#runtime,
				waitForSubagent: this.#subagents.wait.bind(this.#subagents),
				extensionTools: () => this.extensionTools,
				...(this.#workspaceGuide !== undefined && { workspaceGuide: this.#workspaceGuide }),
			},
			this.#disabled,
		);
	}

	async #resolveChannelId(runtimeConversationId: number): Promise<string | undefined> {
		const cached = this.#channelByRuntimeId.get(runtimeConversationId);
		if (cached) return cached;
		const ch = await this.#db.getChannelByRuntimeId(runtimeConversationId);
		if (ch) {
			this.#channelByRuntimeId.set(runtimeConversationId, ch.id);
			return ch.id;
		}
		return undefined;
	}

	async #handleStreamEvent(event: ChatStreamEvent): Promise<void> {
		const channelId = await this.#resolveChannelId(Number(event.conversationId));
		if (!channelId) return;

		if (event.type === "assistant_saved") {
			const live = this.#activeRunsByChannel.get(channelId);
			if (live) live.savedEntryId = event.entryId;
			return;
		}

		if (event.type === "run_start" || (event.type !== "run_end" && !this.#activeRunsByChannel.has(channelId))) {
			const buf: LiveRunBuffer = {
				channelId,
				runId: event.runId,
				text: "",
				thinking: "",
				lastCompletedText: "",
				toolCalls: new Map(),
			};
			this.#activeRunsByChannel.set(channelId, buf);
			this.#events.emit({ type: "stream.start", channelId, runId: event.runId });
			const ch = await this.getChannelSummary(channelId);
			if (ch) this.#events.emit({ type: "channel.updated", channel: ch });
			if (event.type === "run_start") return;
		}

		if (event.type === "run_end") {
			const buf = this.#activeRunsByChannel.get(channelId);
			if (buf?.runId === event.runId) this.#activeRunsByChannel.delete(channelId);

			await this.#cancelFinishedApprovals(channelId, event.runId).catch(() =>
				process.emitWarning("Could not clear completed approvals. The host will retry on startup."),
			);
			if (buf && buf.runId !== event.runId) return;
			const lastText = buf?.text.trim() || buf?.lastCompletedText || null;
			if (lastText) {
				await this.#db
					.updateChannel(channelId, {
						lastMessage: lastText.slice(0, 280),
						lastMessageRole: "assistant",
						lastMessageAt: new Date().toISOString(),
					})
					.catch(() => process.emitWarning("Could not save the conversation summary."));
			}

			this.#events.emit({
				type: "stream.end",
				channelId,
				runId: event.runId,
				...(event.summary.error ? { error: event.summary.error } : {}),
			});
			const ch = await this.getChannelSummary(channelId);
			if (ch) this.#events.emit({ type: "channel.updated", channel: ch });
			return;
		}
		forwardTurnEvent(event, channelId, this.#activeRunsByChannel.get(channelId), this.#events);
	}

	async getBusySets(): Promise<{ busy: Set<string>; waiting: Set<string> }> {
		const busy = new Set(this.#activeRunsByChannel.keys());
		const waiting = await this.#db.pendingApprovalIds("channel");
		return { busy, waiting };
	}

	async listChannels(options: { agentId?: string; search?: string } = {}): Promise<ChannelSummary[]> {
		const { busy, waiting } = await this.getBusySets();
		return this.#db.listChannels({ ...options, busyChannels: busy, waitingApprovalChannels: waiting });
	}

	async getChannelSummary(channelId: string): Promise<ChannelSummary | undefined> {
		const { busy, waiting } = await this.getBusySets();
		return this.#db.getChannel(channelId, busy, waiting);
	}

	async createChannel(input: CreateChannelOptions): Promise<ChannelSummary> {
		let agent = await this.#db.getAgent(
			input.agentId,
			this.#db.isolateWorkspaces ? undefined : (input.parentChannelId ?? undefined),
		);
		if (!agent) throw new HttpError(404, "Choose an active profile or project.");
		if (agent.kind === "project" && !agent.profileId) {
			agent = bindProfile(agent, await this.#db.getAgent(input.profileId ?? DEFAULT_AGENT_ID));
		}
		if (input.profileId && input.profileId !== (agent.profileId ?? agent.id))
			throw new HttpError(400, "Choose a valid profile.");
		if (input.profileId && (agent.paused || agent.hidden))
			throw new HttpError(409, "Choose an active profile or project.");

		const resolved = await this.#auth.resolveModelRef({
			provider: input.provider ?? agent.provider,
			modelId: input.modelId ?? agent.modelId,
			thinkingLevel: input.thinkingLevel ?? agent.thinkingLevel,
		});

		const assigned = onMachine(agent, input.machine);
		const opening = input.openingRequest;
		const conv = await this.#runtime.createConversation({
			...(opening ? { idempotencyKey: `workspace:new:${opening.id}`, metadata: { openingHash: opening.hash } } : {}),
			...(input.history ? { idempotencyKey: input.history.key } : {}),
			agent: {
				cwd: assigned.workspaceDir,
				activeTools: restrictTools(
					await this.availableTools(assigned, Boolean(input.readOnly), (input.startedBy ?? "user") === "user"),
					input.allowedTools,
				),
				...(resolved
					? {
							model: { provider: resolved.provider, modelId: resolved.modelId },
							thinkingLevel: resolved.thinkingLevel,
						}
					: {}),
			},
		});

		if (opening) {
			const record = await this.store.getConversation(conv.id);
			if (record?.metadata?.openingHash !== opening.hash)
				throw new HttpError(409, "This request ID was already used for a different chat.");
			const existing = await this.#db.getChannelByRuntimeId(Number(conv.id));
			if (existing && (await conv.readState(AgentContextState)).channelId === existing.id) return existing;
			if (!existing && (await this.store.latestEntryId(conv.id))) throw new HttpError(410, "This chat was deleted.");
		}
		if (input.history) {
			const existing = await this.#db.getChannelByRuntimeId(Number(conv.id));
			if (existing) return existing;
			const timestamp = Date.now();
			await this.store.appendEntries(
				conv.id,
				[
					{
						kind: "workspace.user",
						timestamp,
						data: {
							displayText: input.history.text,
							...(input.history.turns ? { turns: input.history.turns } : {}),
						},
						model: [{ role: "user", content: input.history.text, timestamp }],
					},
				],
				{ idempotencyKey: input.history.key },
			);
		}
		return this.#bindChannel(conv, agent, resolved, input);
	}

	async #bindChannel(
		conv: Conversation,
		agent: Agent,
		resolved: Awaited<ReturnType<AuthManager["resolveModelRef"]>>,
		input: CreateChannelOptions,
		tree?: Checkout,
	) {
		const channel = await this.#db.createChannel({
			...(input.history?.uploads !== undefined && { uploads: input.history?.uploads }),
			...(tree !== undefined && { tree }),
			runtimeConversationId: Number(conv.id),
			agentId: agent.id,
			profileId: agent.profileId ?? (agent.kind === "project" ? DEFAULT_AGENT_ID : agent.id),
			name: agent.name,
			opening: input.opening ? initialChannelTitle(input.opening) : null,
			summary: input.opening ? initialChannelTitle(input.opening) : null,
			startedBy: input.startedBy ?? "user",
			...(input.a2aContextId !== undefined && { a2aContextId: input.a2aContextId }),
			parentChannelId: input.parentChannelId ?? null,
			parentAgentId: input.parentAgentId ?? null,
			subagentRole: input.subagentRole ?? null,
			modelProvider: resolved?.provider ?? null,
			modelId: resolved?.modelId ?? null,
			thinkingLevel: resolved?.thinkingLevel ?? null,
			approvalMode: input.approvalMode ?? null,
		});

		this.#channelByRuntimeId.set(channel.runtimeConversationId, channel.id);
		if (this.#db.isolateWorkspaces)
			await conv.configure({ cwd: chatFolder(this.#db.workspacesDir, channel.runtimeConversationId) });
		if ((await conv.readState(AgentContextState)).channelId !== channel.id)
			await conv.writeState(AgentContextState, {
				agentId: agent.id,
				channelId: channel.id,
				startedBy: input.startedBy ?? "user",
				depth: input.depth ?? 0,
				readOnly: Boolean(input.readOnly),
				...(input.machine ? { machine: input.machine } : {}),
				...(input.allowedTools ? { allowedTools: input.allowedTools } : {}),
				...(input.helperOwner ? { helperOwner: input.helperOwner } : {}),
				...(input.subagentRole ? { subagentRole: input.subagentRole } : {}),
			});

		this.#events.emit({ type: "channel.updated", channel });
		return channel;
	}

	readonly #submitting = new Map<string, number>();
	isSubmitting(id: string) {
		return this.#submitting.has(id);
	}
	async sendMessage(channelId: string, input: SendMessageInput, origin: "user" | "automation" = "user") {
		return this.#submitMessage(channelId, input, origin, input.requestId ? `owner:${input.requestId}` : undefined);
	}

	lastGuestRequest(runtimeConversationId: number) {
		return this.store.getState<GuestAuthor>(conversationId(runtimeConversationId), lastGuestRequestKey);
	}

	async submitGuest(
		channelId: string,
		request: AgentRequest,
		guest: GuestAuthor,
		member: string,
		authorize: () => Promise<unknown>,
	) {
		await this.#submitMessage(
			channelId,
			{ content: request.body, delivery: request.delivery },
			{ guest, authorize },
			`guest:${member}:${request.nonce}`,
		);
	}

	async submitEvent(channelId: string, content: string, requestId: string) {
		const { submissionId } = await this.#submitMessage(
			channelId,
			{ content, delivery: "reject" },
			"automation",
			requestId,
		);
		return submissionId;
	}

	async #submitMessage(channelId: string, input: SendMessageInput, origin: MessageOrigin, requestId?: string) {
		this.#submitting.set(channelId, (this.#submitting.get(channelId) ?? 0) + 1);
		try {
			return await this.#sendMessage(channelId, input, origin, requestId);
		} finally {
			const count = (this.#submitting.get(channelId) ?? 1) - 1;
			if (count) this.#submitting.set(channelId, count);
			else this.#submitting.delete(channelId);
		}
	}

	async #sendMessage(channelId: string, input: SendMessageInput, origin: MessageOrigin, requestId?: string) {
		const channel = await this.#db.getChannel(channelId);
		if (!channel) throw new Error("Conversation not found.");
		if (channel.movedTo)
			throw new Error(`Conversation transfer to ${channel.movedTo}. Open Devices to check delivery.`);
		const hash = input.requestId ? requestHash(input) : undefined;
		const previous = () =>
			requestId && hash ? previousMessage({ db: this.#db, runtime: this }, channel, requestId, hash) : undefined;
		const saved = await previous();
		if (saved) return saved;
		const agent = await this.#db.getAgent(channel.agentId, channel.id);
		if (!agent) throw new Error("Agent not found.");
		if (agent.paused) throw new Error(`${agent.name} is paused. Resume the agent before sending messages.`);

		const conv = await this.#runtime.openConversation(conversationId(channel.runtimeConversationId));
		if (!conv) throw new Error("Underlying conversation record not found.");
		this.#channelByRuntimeId.set(channel.runtimeConversationId, channel.id);

		const resolved = await this.#auth.resolveModelRef({
			provider: input.provider ?? channel.modelProvider ?? agent.provider,
			modelId: input.modelId ?? channel.modelId ?? agent.modelId,
			thinkingLevel: input.thinkingLevel ?? channel.thinkingLevel ?? agent.thinkingLevel,
		});
		if (!resolved) {
			throw new Error("No AI provider is connected yet. Connect a provider in AI Providers to start chatting.");
		}

		const currentCtx = await conv.readState(AgentContextState);
		const assigned = onMachine(agent, currentCtx.machine);
		const config = {
			cwd: assigned.workspaceDir,
			activeTools: restrictTools(
				await this.availableTools(assigned, currentCtx.readOnly, channel.startedBy === "user"),
				currentCtx.allowedTools,
			),
			model: { provider: resolved.provider, modelId: resolved.modelId },
			thinkingLevel: resolved.thinkingLevel,
		};

		const guest = typeof origin === "object" ? origin.guest : undefined;
		const { draft, attachments, displayPreview } = await prepareMessage({
			db: this.#db,
			channel,
			agent: assigned,
			ctx: currentCtx,
			input,
			...(guest !== undefined && { guest }),
			...(requestId !== undefined && { requestId }),
			...(hash && { requestHash: hash }),
			skills: !this.#disabled.has("skills"),
			files: origin === "user" && !this.#disabled.has("files"),
			remote: async () => (await this.#machine(agent, channel.runtimeConversationId))?.env,
		});
		const now = new Date().toISOString();
		if (typeof origin === "object") await origin.authorize();
		let fresh = false;
		const submission = await conv.submitWithState(draft, async (tx) => {
			await configureAgent(tx, conv.id, config);
			await tx.updateState<AgentContextValue>(
				conv.id,
				AgentContextState.namespace,
				(state) => ({
					...(state ?? currentCtx),
					agentId: agent.id,
					channelId: channel.id,
					startedBy: channel.startedBy,
				}),
				{ forkPolicy: AgentContextState.forkPolicy },
			);
			if (guest) await tx.putState(conv.id, lastGuestRequestKey, guest, { forkPolicy: "initial" });
			fresh = true;
		});
		// A repeated admission must not replace a newer answer in the sidebar.
		const receipt = { runId: submission.runId ?? null, submissionId: submission.id };
		if (!fresh) return (await previous()) ?? { channel, ...receipt };

		// Admission is durable. Retrying the message to fix a sidebar failure could run it twice.
		for (const att of attachments) {
			if (att.channelId === null) {
				await this.#db
					.linkUpload(att.id, channel.id)
					.catch(() => process.emitWarning("Could not list the accepted upload in Files."));
			}
		}

		let updated: ChannelSummary | undefined;
		try {
			await this.#db.updateChannel(channel.id, {
				summary: channel.summary || initialChannelTitle(displayPreview),
				opening: channel.opening || initialChannelTitle(displayPreview),
				lastMessage: displayPreview.slice(0, 280),
				lastMessageRole: "user",
				lastMessageAt: now,
				...(guest ? {} : { lastReadAt: now }),
				modelProvider: resolved.provider,
				modelId: resolved.modelId,
				thinkingLevel: resolved.thinkingLevel,
			});

			updated = await this.getChannelSummary(channel.id);
		} catch {
			process.emitWarning("Could not refresh the conversation summary after sending.");
		}
		if (updated) this.#events.emit({ type: "channel.updated", channel: updated });
		return { channel: updated ?? channel, ...receipt };
	}

	async currentRunId(channelId: string): Promise<string | undefined> {
		const live = this.#activeRunsByChannel.get(channelId);
		if (live) return live.runId;
		const channel = await this.#db.getChannel(channelId);
		if (!channel) return undefined;
		return (await this.store.getActiveRun(conversationId(channel.runtimeConversationId)))?.runId;
	}

	async isChannelRunning(channelId: string): Promise<boolean> {
		return (await this.currentRunId(channelId)) !== undefined;
	}

	async syncChannelConfig(channelId: string): Promise<void> {
		const channel = await this.#db.getChannel(channelId);
		if (!channel) return;
		const agent = await this.#db.getAgent(channel.agentId, channel.id);
		if (!agent) return;
		const conv = await this.#runtime.openConversation(conversationId(channel.runtimeConversationId));
		if (!conv) return;
		const resolved = await this.#auth.resolveModelRef({
			provider: channel.modelProvider ?? agent.provider,
			modelId: channel.modelId ?? agent.modelId,
			thinkingLevel: channel.thinkingLevel ?? agent.thinkingLevel,
		});
		if (!resolved) return;
		const { machine } = await conv.readState(AgentContextState);
		await conv.configure({
			cwd: onMachine(agent, machine).workspaceDir,
			model: { provider: resolved.provider, modelId: resolved.modelId },
			thinkingLevel: resolved.thinkingLevel,
		});
	}

	async stopChannel(channelId: string, expectedRunId?: string): Promise<void> {
		const channel = await this.#db.getChannel(channelId);
		if (!channel) return;
		const conversation = conversationId(channel.runtimeConversationId);
		const active = await this.store.getActiveRun(conversation);
		if (expectedRunId !== undefined && active?.runId !== expectedRunId) return;
		if (this.#subagents.byChannel.has(channelId)) {
			this.#subagents.cancelled.add(channelId);
		}
		const activeChildren = await this.#db.listActiveSubagents(channelId);
		await closeInOrder([
			...activeChildren.map(({ childChannelId }) => () => {
				this.#subagents.cancelled.add(childChannelId);
				return this.stopChannel(childChannelId);
			}),
			async () => {
				if (!active) return;
				const conv = await this.#runtime.openConversation(conversation);
				await conv?.abort({ runId: active.runId, reason: "Stopped by user" });
				await this.#db.cancelPendingApprovalsForRun(active.runId);
			},
		]);
		const fresh = await this.getChannelSummary(channelId);
		if (fresh) this.#events.emit({ type: "channel.updated", channel: fresh });
	}

	async deleteChannel(channelId: string): Promise<boolean> {
		const existing = await this.#db.getChannel(channelId);
		await this.stopChannel(channelId);
		await this.#db.cancelPendingApprovalsForChannel(channelId);
		const deleted = await this.#db.deleteChannel(channelId);
		if (deleted) {
			if (existing) this.#channelByRuntimeId.delete(existing.runtimeConversationId);
			this.#activeRunsByChannel.delete(channelId);
			this.#events.emit({ type: "channel.deleted", channelId });
		}
		return deleted;
	}

	async deleteAgentCleanup(agentId: string): Promise<void> {
		const agent = await this.#db.getAgent(agentId);
		const channels = await this.#db.listChannels({ agentId });
		await closeInOrder(channels.map((ch) => () => this.stopChannel(ch.id)));
		for (const ch of channels) {
			this.#channelByRuntimeId.delete(ch.runtimeConversationId);
			this.#activeRunsByChannel.delete(ch.id);
		}
		if (agent?.workspaceDir) {
			const allAgents = await this.#db.listAgents(true);
			const shared = allAgents.some((b) => b.id !== agentId && b.workspaceDir === agent.workspaceDir);
			if (!shared) {
				const env = this.#envs.get(agent.workspaceDir);
				if (env) {
					await env.cleanup();
					this.#envs.delete(agent.workspaceDir);
				}
			}
		}
	}

	async transcriptPage(channelId: string, through?: number) {
		const channel = await this.#db.getChannel(channelId);
		if (!channel) return;
		const conv = await this.#runtime.openConversation(conversationId(channel.runtimeConversationId));
		return conv
			? buildTranscript(this.#db, conv, channelId, through === undefined ? "recent" : { through })
			: undefined;
	}

	async sharedMessages(channelId: string) {
		return (await this.transcriptPage(channelId))?.messages ?? [];
	}

	async getChannelDetail(
		channelId: string,
		history: "recent" | "transfer" | "page" = "recent",
	): Promise<ChannelDetail | undefined> {
		const channel = await this.getChannelSummary(channelId);
		if (!channel) return undefined;
		const agent = await this.#db.getAgent(channel.agentId, channel.id);
		if (!agent) return undefined;

		const conv = await this.#runtime.openConversation(conversationId(channel.runtimeConversationId));
		const runId = await this.currentRunId(channelId);
		return readChannelDetail({
			db: this.#db,
			store: this.store,
			channel,
			agent,
			conv,
			runId,
			current: () => this.#activeRunsByChannel.get(channelId),
			history,
		});
	}

	async #wakeApprovedTool(approval: Pick<ApprovalRequest, "runId" | "toolCallId" | "status" | "id">): Promise<void> {
		if (approval.status === "cancelled" || approval.status === "pending") return;
		await this.#runtime.sendSignal(approval.runId, APPROVAL_SIGNAL, approval.toolCallId, {
			decision: approval.status,
		});
		await this.#db.acknowledgeApprovalWake(approval.id);
	}

	async decideApproval(approvalId: string, decision: ApprovalDecision): Promise<ApprovalRequest> {
		const result = await this.#db.decideApproval(approvalId, decision);
		if (!result) throw new Error("Approval request not found.");
		const { approval } = result;
		await this.#wakeApprovedTool(approval);
		this.#events.emit({ type: "approval.decided", approval });
		const subId = this.#subagents.byChannel.get(approval.channelId);
		if (subId && approval.status !== "pending") {
			const updatedSub = await this.#db.updateSubagent(subId, { status: "running" });
			if (updatedSub) this.#events.emit({ type: "subagent.updated", subagent: updatedSub });
		}
		const ch = await this.getChannelSummary(approval.channelId);
		if (ch) this.#events.emit({ type: "channel.updated", channel: ch });
		return approval;
	}

	async forkChannel(channelId: string, atEntryNumber?: number): Promise<ChannelSummary> {
		const source = await this.#db.getChannel(channelId);
		if (!source) throw new Error("Conversation not found.");
		const agent = await this.#db.getAgent(source.agentId, source.id);
		if (!agent) throw new Error("Agent not found.");
		const conv = await this.#runtime.openConversation(conversationId(source.runtimeConversationId));
		if (!conv) throw new Error("Underlying conversation record not found.");

		const { readOnly, allowedTools, machine } = await conv.readState(AgentContextState);
		const targetId = await forkBoundary(conv, atEntryNumber);
		if (targetId === undefined) {
			return this.createChannel({
				agentId: agent.id,
				...(machine !== undefined && { machine }),
				...(allowedTools !== undefined && { allowedTools }),
				readOnly,
				approvalMode: source.approvalMode,
				profileId: source.profileId,
				parentChannelId: source.id,
				parentAgentId: agent.id,
				opening: `${source.summary || source.opening || agent.name} (branch)`,
				provider: source.modelProvider,
				modelId: source.modelId,
				thinkingLevel: source.thinkingLevel,
			});
		}

		const resolved = await this.#auth.resolveModelRef({
			provider: source.modelProvider ?? agent.provider,
			modelId: source.modelId ?? agent.modelId,
			thinkingLevel: source.thinkingLevel ?? agent.thinkingLevel,
		});
		const assigned = onMachine(agent, machine);
		const forkedConv = await conv.fork(targetId, {
			agent: {
				activeTools: restrictTools(await this.availableTools(assigned, readOnly, true), allowedTools),
				cwd: assigned.workspaceDir,
				...(resolved
					? {
							model: { provider: resolved.provider, modelId: resolved.modelId },
							thinkingLevel: resolved.thinkingLevel,
						}
					: {}),
			},
		});
		if (this.#db.isolateWorkspaces)
			await forkedConv.configure({ cwd: chatFolder(this.#db.workspacesDir, Number(forkedConv.id)) });
		const baseTitle = source.summary || source.opening || agent.name;
		const forkedChannel = await this.#db.createChannel({
			runtimeConversationId: Number(forkedConv.id),
			profileId: source.profileId,
			agentId: agent.id,
			name: agent.name,
			summary: baseTitle.endsWith("(branch)") ? baseTitle : `${baseTitle} (branch)`,
			opening: source.opening,
			startedBy: "user",
			approvalMode: source.approvalMode,
			parentChannelId: source.id,
			parentAgentId: agent.id,
			modelProvider: resolved?.provider ?? source.modelProvider,
			modelId: resolved?.modelId ?? source.modelId,
			thinkingLevel: resolved?.thinkingLevel ?? source.thinkingLevel,
		});
		this.#channelByRuntimeId.set(forkedChannel.runtimeConversationId, forkedChannel.id);
		await forkedConv.writeState(AgentContextState, {
			agentId: agent.id,
			channelId: forkedChannel.id,
			startedBy: "user",
			depth: 0,
			...(machine ? { machine } : {}),
			...(allowedTools ? { allowedTools } : {}),
			readOnly,
		});

		const { messages: forkedMessages } = await buildTranscript(this.#db, forkedConv, forkedChannel.id);
		const lastMsg = [...forkedMessages].reverse().find((m) => m.content.trim().length > 0);
		const hydrated = lastMsg
			? ((await this.#db.updateChannel(forkedChannel.id, {
					lastMessage: lastMsg.content.slice(0, 280),
					lastMessageRole: lastMsg.role,
					lastMessageAt: lastMsg.createdAt,
				})) ?? forkedChannel)
			: forkedChannel;

		this.#events.emit({ type: "channel.updated", channel: hydrated });
		return hydrated;
	}

	async compactChannel(
		channelId: string,
		instructions?: string,
	): Promise<{ status: "compacted" | "queued" | "skipped" | "failed"; error?: string }> {
		const channel = await this.#db.getChannel(channelId);
		if (!channel) throw new Error("Conversation not found.");
		if (channel.movedTo)
			throw new Error(`Conversation transfer to ${channel.movedTo}. Open Devices to check delivery.`);
		const agent = await this.#db.getAgent(channel.agentId, channel.id);
		if (!agent) throw new Error("Agent not found.");
		const conv = await this.#runtime.openConversation(conversationId(channel.runtimeConversationId));
		if (!conv) throw new Error("Underlying conversation record not found.");
		const resolved = await this.#auth.resolveModelRef({
			provider: channel.modelProvider ?? agent.provider,
			modelId: channel.modelId ?? agent.modelId,
			thinkingLevel: channel.thinkingLevel ?? agent.thinkingLevel,
		});
		if (!resolved) {
			throw new Error("No AI provider is connected yet. Connect a provider in AI Providers before compacting.");
		}
		const { machine } = await conv.readState(AgentContextState);
		await conv.configure({
			cwd: onMachine(agent, machine).workspaceDir,
			model: { provider: resolved.provider, modelId: resolved.modelId },
			thinkingLevel: resolved.thinkingLevel,
		});
		const outcome = await conv.compact(instructions);
		const fresh = await this.getChannelSummary(channelId);
		if (fresh) this.#events.emit({ type: "channel.updated", channel: fresh });
		if (outcome.status === "completed") {
			return {
				status: outcome.value.status,
				...(outcome.value.error !== undefined && { error: outcome.value.error }),
			};
		}
		if (outcome.status === "failed") {
			return { status: "failed", error: outcome.error.message };
		}
		if (outcome.status === "cancelled") {
			return { status: "failed", error: outcome.reason || "Compaction cancelled." };
		}
		return { status: "skipped" };
	}

	runA2aTask(input: LocalTask) {
		return runLocalTask(this, this.#db, this.#runtime, this.#approvalWaitersByChannel, input);
	}
	async close(): Promise<void> {
		this.#stopping.abort();
		await closeInOrder([
			() => this.#workers?.close(),
			() => {
				this.#unsubscribe?.();
				this.#unsubscribe = null;
			},
			() => this.#activeRuntime?.close(),
			() => this.diagnostics?.close(),
			() => Promise.allSettled(this.#subagents.pending.values()),
			() => closeInOrder(Array.from(this.#envs.values(), (env) => () => env.cleanup())),
			() => this.#envs.clear(),
		]);
	}
}
