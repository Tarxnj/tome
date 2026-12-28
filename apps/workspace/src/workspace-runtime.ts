import type { Management } from "../plugins/extension-manager/server/management-tools.js";
import { chatEngine, chatModels } from "../plugins/chat/server/model-deadlines.js";
import { type QueueSender, withdrawInput } from "../plugins/chat/server/message-queue.js";
import { readChannelDetail } from "../plugins/chat/server/channel-detail.js";
import { LocalDiagnostics } from "../plugins/workspace/server/local-diagnostics.js";
import type { TelemetryContext } from "@tome/telemetry";
import { closeInOrder } from "./shutdown.js";
import { runLocalTask, type LocalTask } from "../plugins/a2a/server/local-task.js";
import { randomUUID } from "node:crypto";
import { onMachine, remoteRoot, WorkspaceUnavailable } from "../plugins/execution/server/remote-workspace.js";
import { assignedMachines, requireWork } from "../plugins/execution/server/machine-work.js";
import { machines } from "../plugins/execution/server/machines.js";
import { removeWithTerminals } from "../plugins/execution/server/terminals.js";
import { chatFolder, IsolatedEnvironment } from "./workers/workspace-isolation.js";
import type { SqliteExecutor } from "@tome/spine/sqlite";
import { SessionPool, type SessionSource } from "@tome/spine/workers";
import { launchLocalSession, type SessionHost, type SessionLauncher } from "./workers/session-workers.js";
import { type AgentExtension, extensionViews } from "./extensions/agent-extension.js";
import { bundleContract } from "./extensions/extension-bundle.js";
import {
	AgentContextState,
	type AgentContextValue,
	type DocumentAssignment,
	type ResolvedToolContext,
} from "./agent-context.js";
import { builtinExtensions } from "./extensions/tool-groups.js";
import {
	builtinName,
	isManagementTool,
	managementTools,
	builtins,
	type Builtin,
	readUiExtensions,
	type UiExtension,
	type SavedTool,
	type ApprovalDecision,
	type ApprovalRequest,
	type Agent,
	type ChannelDetail,
	type ChannelSummary,
	type SendMessageInput,
	type AgentRequest,
	type GuestAuthor,
} from "@tome/shared";
import {
	notifyApproval,
	reportApproval,
	APPROVAL_SIGNAL,
	type ApprovalHost,
} from "../plugins/approvals/server/approval-gate.js";
import { chatStreamEvent, type ChatStreamEvent } from "../plugins/chat/server/live-reply.js";
import { SubagentRuns } from "../plugins/subagents/server/lifecycle.js";
import { initializeHelperMessages } from "../plugins/subagents/server/subagent-store.js";
import {
	deleteSavedTool,
	insertSavedTool,
	listSavedTools,
	SAVED_TOOLS_EXTENSION,
} from "../plugins/authoring/server/saved-tools.js";
import { buildTranscript } from "../plugins/chat/server/transcript.js";
import { READ_ONLY_TOOLS } from "../plugins/approvals/server/policy.js";
import { hasGuestAccess } from "../plugins/sharing/server/inherited-access.js";
import { mkdirSync } from "node:fs";
import {
	type AgentRuntime,
	AGENT_STATE_NS,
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
import { type OpenPreview, previewWrites } from "../plugins/preview/server/output-watcher.js";
import type { ToolComputer } from "./workers/session-services.js";
import { initializeHistory } from "../plugins/workspace/server/history-index.js";
import type { TomeDb } from "./storage/database.js";
import { requireConnected } from "../plugins/connections/server/app-access.js";
import type { McpManager } from "../plugins/connections/server/mcp-connections.js";
import { scrubbedChildEnv, sha256Hex } from "./security.js";
import type { EventHub } from "./http/websocket-events.js";
import { installTools } from "./extensions/install-tools.js";
import { ChannelStreams } from "../plugins/chat/server/channel-streams.js";
import { HttpError } from "@tome/spine/http";
import {
	type ChannelHost,
	type CreateChannelOptions,
	type ForkRequest,
	createChannel,
	bindChannel,
	syncChannelConfig,
	forkChannel,
	compactChannel,
} from "../plugins/chat/server/channel-lifecycle.js";
import { lastGuestRequestKey, type MessageOrigin, sendMessage } from "../plugins/chat/server/submit-message.js";

type WorkspaceTools = {
	git: boolean;
	preview: OpenPreview | undefined;
	disabled: ReadonlySet<Builtin>;
	builtins: Extension<ToolRegistration>[];
};

type SessionBinding =
	| ({ kind: "host"; files: readonly string[]; launch?: SessionLauncher } & Pick<SessionSource, "checkIdleModules">)
	| {
			kind: "worker";
			telemetry: TelemetryContext;
			id: number;
			stream(event: ChatStreamEvent): void;
			toolsChanged(): void;
	  };

/** Connect the workspace database, active sessions and tools to the framework runtime. */
export class WorkspaceRuntime {
	readonly #management: Management | undefined;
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
	readonly #registry = createRegistry<ToolRegistration>();
	readonly #envs = new Map<string, ExecutionEnv>();
	readonly #streams: ChannelStreams;
	readonly #subagents: SubagentRuns;
	#store: SqliteConversationStore | undefined;
	#activeRuntime: AgentRuntime<ToolRegistration> | undefined;
	#unsubscribe: (() => void) | null = null;
	readonly #stopping = new AbortController();
	readonly #maxSubagentDepth: number;

	readonly #approvals: ApprovalHost;
	readonly diagnostics: LocalDiagnostics | undefined;
	readonly #workspaceGuide: string | undefined;
	#tools: WorkspaceTools;
	readonly #memory: boolean;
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
		management?: Management;
	}) {
		this.#session = options.session;
		this.#management = options.management;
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
		this.#streams = new ChannelStreams(
			this.#db,
			this.#events,
			(id) => this.getChannelSummary(id),
			(id, run) => this.#cancelFinishedApprovals(id, run),
		);
		const git = options.git ?? true;
		this.#memory = options.memory ?? false;
		this.#subagents = new SubagentRuns({
			git,
			db: this.#db,
			runtime: () => this.#runtime,
			auth: this.#auth,
			events: this.#events,
			availableTools: this.availableTools.bind(this),
			signal: this.#stopping.signal,
			bind: (...args) => bindChannel(this.#chat(), ...args),
			maxDepth: this.#maxSubagentDepth,
			detail: this.getChannelDetail.bind(this),
		});
		this.#tools = this.#buildTools(git, options.preview, new Set(options.disabledExtensions?.map(builtinName)));
		this.#approvals = {
			activeRunsByChannel: this.#streams.active,
			approvalWaitersByChannel: new Map(),
			computer: this.#computer,
			db: this.#db,
			events: this.#events,
			internalDataScope: this.#internalDataScope.bind(this),
			mcp: this.#mcp,
			resolveToolContext: this.#resolveToolContext.bind(this),
			isSandboxed: (name, agentId) =>
				name === CODEMODE_TOOL_NAME
					? !this.#tools.disabled.has("codemode") &&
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

	get extensionNames() {
		return this.#hostExtensions.map((extension) => extension.name);
	}

	get shellTools(): string[] {
		return this.#registry
			.snapshot()
			.tools()
			.filter(({ extension }) => extension.name === "tome-shell")
			.map(({ tool }) => tool.name);
	}

	get extensionTools(): string[] {
		return this.#registry
			.snapshot()
			.tools()
			.filter(
				({ extension, tool }) =>
					tool.name !== CODEMODE_TOOL_NAME &&
					!this.#tools.builtins.some((item) => item.name === extension.name) &&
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

	async changeModules(extensions: readonly AgentExtension[], files: readonly string[], save: () => void) {
		await this.prepareModules(extensions, files)(save);
	}

	/** Check the full registry and views before any candidate service runs. */
	prepareModules(extensions: readonly AgentExtension[], files: readonly string[]) {
		const standalone = this.#standaloneViews;
		const views = this.validateExtensions(extensions);
		return async (save: () => void) => {
			const publish = () => {
				this.#install(extensions, this.#registry, { save, ...(standalone === this.#standaloneViews && { views }) });
			};
			if (this.#workers) await this.#workers.changeModules(files, publish, bundleContract(extensions));
			else publish();
			this.#events.emit({ type: "tools.updated" });
		};
	}

	get readyForPluginChange() {
		return (
			!this.#streams.active.size && !this.#submitting.size && (!this.#workers || this.#workers.whenIdle(() => {}))
		);
	}

	updateTools(git: boolean, preview: OpenPreview | undefined, skills: boolean, save: () => void) {
		if (this.#streams.active.size || this.#submitting.size) return false;
		const disabled = new Set(this.#tools.disabled);
		if (skills) disabled.delete("skills");
		else disabled.add("skills");
		const publish = () => {
			const tools = this.#buildTools(git, preview, disabled);
			this.#install(this.#hostExtensions, this.#registry, { tools, save });
			this.#subagents.host.git = git;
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
		this.#announceTools();
	}

	#announceTools() {
		this.#events.emit({ type: "tools.updated" });
		this.#workers?.reload();
	}

	#install(
		extensions: readonly AgentExtension[],
		registry: Registry<ToolRegistration>,
		{
			tools = this.#tools,
			views = extensionViews(extensions, this.#standaloneViews),
			savedTools = this.#savedTools,
			sources = this.#mcp.sources,
			save,
		}: {
			tools?: WorkspaceTools;
			views?: ReturnType<typeof extensionViews>;
			savedTools?: SavedTool[];
			sources?: McpManager["sources"];
			save?: () => void;
		} = {},
	) {
		if (this.#workers && registry === this.#registry && !save && extensions !== this.#hostExtensions)
			throw new Error("Use staged file updates to change extensions with session workers.");
		const publishProviders =
			extensions === this.#hostExtensions ? undefined : this.#auth.prepareProviders(extensions);
		installTools(
			{
				builtins: tools.builtins,
				savedTools,
				pendingSavedTools: this.#pendingSavedTools,
				disabled: tools.disabled,
				mcp: this.#mcp,
				approvals: this.#approvals,
			},
			extensions,
			registry,
			sources,
			save,
		);
		if (registry === this.#registry) {
			publishProviders?.();
			this.#tools = tools;
			this.#savedTools = savedTools;
			this.#hostExtensions = extensions;
			this.#views = views;
		}
		return views;
	}

	async init(extensions: readonly AgentExtension[] = []): Promise<void> {
		await this.refreshSavedTools(extensions);

		this.#store = await SqliteConversationStore.open(this.#db.sqlite, { ownsDb: false });
		await initializeHistory(this.#db.sqlite);
		await initializeHelperMessages(this.#db.sqlite);
		const session = this.#session;
		const worker = session?.kind === "worker" ? session : undefined;
		if (worker) {
			const chat = await this.#db.getChannelByRuntimeId(worker.id);
			if (chat?.parentChannelId) {
				const siblings = await this.#db.listActiveSubagents(chat.parentChannelId);
				const current = siblings.find((sub) => sub.childChannelId === chat.id);
				if (current) this.#subagents.byChannel.set(chat.id, current.id);
			}
		}
		const engine = await sqliteEngineFactory.create({
			db: this.#db.sqlite,
			...(!worker && { workerId: "tome-local" }),
			...(session && { workerPartition: { field: "conversationId", value: worker?.id ?? null } }),
			...(worker && { leaseMs: 5000 }),
			concurrency: 48,
			pollIntervalMs: 50,
			reclaimOwnLeasesOnOpen: !worker,
		});

		const chat = chatEngine(engine);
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
			models: chatModels(this.#auth.models),
			registry: this.#registry,
			prepareTools: (tools) => this.#mcp.waitForTools(tools),
			store: this.#store,
			engine: chat.engine,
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
				steeringMode: "all",
				followUpMode: "all",
			},
		});

		this.#unsubscribe = this.#runtime.subscribe((message) => {
			if (message.type === "assistant_event") chat.progress(message.runId);
			const event = chatStreamEvent(message);
			if (!event) return;
			if (worker) worker.stream(event);
			else this.#streams.enqueue(event);
		});
		if (worker) return;
		await this.#recoverActiveWork();
		if (session?.kind === "host") {
			const contract = bundleContract(extensions);
			this.#workers = new SessionPool<SessionHost>(
				{
					...(this.diagnostics && { diagnostics: this.diagnostics }),
					...(session.checkIdleModules && { checkIdleModules: session.checkIdleModules }),
					settings: {
						dataDir: this.#db.dataDir,
						...(this.#workspaceGuide !== undefined && { workspaceGuide: this.#workspaceGuide }),
						isolate: this.#db.isolateWorkspaces,
						files: session.files,
						...(contract && { contract }),
						maxSubagentDepth: this.#maxSubagentDepth,
						git: this.#tools.git,
						memory: this.#memory,
						management: !!this.#management,
						preview: !!this.#tools.preview,
						disabledExtensions: [...this.#tools.disabled],
					},
					apps: this.#mcp,
					...(this.#management && { management: this.#management }),
					...(this.#tools.preview !== undefined && { openPreview: this.#tools.preview }),
					renew: async (provider, signal) => {
						await this.#auth.models.getAuth(provider, { ...(signal !== undefined && { signal }) });
					},
					computer: this.#computer,
					runnable: async () => this.#readyPartitions(await engine.listRunnablePartitions()),
					receive: (message) => {
						if (message.kind === "stream") return this.#streams.enqueue(message.event);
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
						const channelId = await this.#streams.workerExited(id);
						if (failed)
							process.emitWarning(`Session worker ${id} exited. Pending work will resume through tome.`);
						if (channelId) await this.#subagents.recover(channelId);
					},
				},
				session.launch ?? launchLocalSession,
			);
		}
	}

	// A session worker receives a snapshot of the host's tools at launch.
	async #readyPartitions(ids: number[]) {
		if (!this.#mcp.restoring) return ids;
		const ready: number[] = [];
		for (const id of ids) {
			const state = await this.store.getState<{ activeTools?: string[] }>(conversationId(id), AGENT_STATE_NS);
			if (!this.#mcp.pendingTools(state?.activeTools ?? []).length) ready.push(id);
		}
		return ready;
	}

	#internalDataScope(): { dataDir: string; workspacesDir: string } {
		return { dataDir: this.#db.dataDir, workspacesDir: this.#db.workspacesDir };
	}

	async #cancelFinishedApprovals(channelId?: string, completedRunId?: string): Promise<void> {
		for (const runId of await this.#db.approvals.pendingIds("run", channelId)) {
			if (runId !== completedRunId) {
				const run = await this.#runtime.engine.getRun(runId);
				if (!run || run.status === "running") continue;
			}
			await this.#db.approvals.cancelForRun(runId);
		}
	}

	async #recoverActiveWork(): Promise<void> {
		await this.#streams.restoreCompactions(this.#runtime.engine, this.#stopping.signal);
		await this.#cancelFinishedApprovals();
		for (const approval of await this.#db.approvals.listWakes()) await this.#wakeApprovedTool(approval);
		await this.#subagents.recover();
	}

	syncWorkerProviders() {
		this.#workers?.syncProviders();
	}

	async syncMcpTools(): Promise<void> {
		this.reloadExtensions(this.#hostExtensions);
		for (const wake of await this.#db.approvals.listWakes()) {
			if (wake.status !== "cancelled") continue;
			await this.#wakeApprovedTool(wake);
			const approval = await this.#db.approvals.get(wake.id);
			if (approval) await reportApproval(this.#approvals, { ...approval, status: "cancelled" });
		}
	}

	async refreshSavedTools(extensions?: readonly AgentExtension[], sources?: McpManager["sources"]): Promise<void> {
		const savedTools = await listSavedTools(this.#db.sqlite);
		this.#install(extensions ?? this.#hostExtensions, this.#registry, { savedTools, ...(sources && { sources }) });
		this.#announceTools();
	}

	async #registerSavedTools<T>(write: (reserve: (tool: SavedTool) => void) => Promise<T>): Promise<T> {
		const pending: SavedTool[] = [];
		try {
			const result = await write((tool) => {
				pending.push(tool);
				this.#pendingSavedTools.add(tool);
			});
			if (pending.length) {
				await this.refreshSavedTools();
				if (this.#session?.kind === "worker") this.#session.toolsChanged();
			}
			return result;
		} finally {
			for (const tool of pending) this.#pendingSavedTools.delete(tool);
		}
	}

	/** Reserve tool names during a restore and reload the registry only after commit. */
	importSavedTools<T>(
		restore: (insert: (tool: SavedTool, sql: SqliteExecutor) => Promise<boolean>) => Promise<T>,
	): Promise<T> {
		return this.#registerSavedTools((reserve) =>
			restore(async (tool, sql) => {
				if (this.extensionTools.includes(tool.name)) return false;
				reserve(tool);
				return insertSavedTool(sql, tool);
			}),
		);
	}

	importSavedTool(tool: SavedTool): Promise<boolean> {
		return this.importSavedTools((insert) => insert(tool, this.#db.sqlite));
	}

	async removeSavedTool(agentId: string, name: string): Promise<boolean> {
		const removed = await deleteSavedTool(this.#db.sqlite, agentId, name);
		if (removed) await this.refreshSavedTools();
		return removed;
	}

	async #canOfferPrivateTools(channelId: string) {
		try {
			return !(await hasGuestAccess(this.#db.sqlite, channelId));
		} catch {
			this.#stopping.signal.throwIfAborted();
			process.emitWarning("Could not verify chat permissions. Private tools were omitted.");
			return false;
		}
	}

	async availableTools(
		agent: Agent,
		readOnly: boolean,
		ownerChat = false,
		assignedDocument?: DocumentAssignment,
		channelId?: string,
	): Promise<string[]> {
		agent = onMachine(agent);
		if (agent.projectMachine) await requireWork(this.#db, agent.id, agent.projectMachine);
		const tools = this.#registry.snapshot().tools();
		const registered = new Set(tools.map(({ tool }) => tool.name));
		const selected = new Set(
			agent.enabledTools.filter(
				(name) =>
					registered.has(name) &&
					!name.startsWith("mcp__") &&
					!isManagementTool(name) &&
					(!readOnly || READ_ONLY_TOOLS.has(name)),
			),
		);
		if (!ownerChat) {
			for (const name of builtins.documents) {
				if (name === "read_document" && assignedDocument) continue;
				if (name === "edit_document" && assignedDocument?.access === "edit") continue;
				selected.delete(name);
			}
		}
		if (agent.projectMachine || this.#db.isolateWorkspaces) selected.delete("search_history");
		if (!ownerChat || agent.projectMachine || !selected.has("bash")) selected.delete("preview_app");
		if (!agent.allowSubagents) {
			selected.delete("spawn_subagent");
			selected.delete("message_subagent");
		}
		if (!agent.allowDelegation) selected.delete("delegate_to_agent");

		const connected =
			!readOnly &&
			!this.#tools.disabled.has("connections") &&
			tools.some(({ tool }) => tool.name.startsWith("mcp__"));
		const [apps, peers, skills, remote, privateTools] = await Promise.all([
			connected ? this.#db.listMcpServersRaw() : [],
			selected.has("a2a_call_agent") ? this.#a2a.listPeers() : [],
			ownerChat && selected.has("load_skill") ? this.#db.skills.hasDiscoverable(agent.id) : false,
			selected.has("remote_command") ? assignedMachines(this.#db, agent.id, [...machines().keys()]) : [],
			ownerChat && (!channelId || this.#canOfferPrivateTools(channelId)),
		]);
		if (!privateTools) {
			selected.delete("app_access");
			selected.delete("search_history");
		}
		if (!skills) selected.delete("load_skill");
		if (!peers.some((peer) => peer.enabled)) selected.delete("a2a_call_agent");
		if (agent.kind === "profile" ? !remote.length : !remote.some((machine) => machine === agent.projectMachine))
			selected.delete("remote_command");
		for (const tool of this.#savedTools) if (tool.agentId !== agent.id) selected.delete(tool.name);

		if (
			channelId &&
			privateTools &&
			!readOnly &&
			!agent.projectMachine &&
			(await this.#management?.allowed(channelId))
		)
			for (const name of managementTools) if (registered.has(name)) selected.add(name);
		if (apps.length)
			for (const name of [...this.#mcp.allowedMcpTools(agent, apps).keys()].sort())
				if (registered.has(name)) selected.add(name);
		return [...selected];
	}

	async #machine(agent: Agent, id?: number, caller: "agent" | "owner" = "agent") {
		const state =
			id === undefined
				? undefined
				: await this.store.getState<AgentContextValue>(conversationId(id), AgentContextState.namespace);
		const machine = state?.machine || agent.projectMachine;
		if (!machine) return;
		if (caller === "agent") await requireWork(this.#db, agent.id, machine);
		const target = !this.#tools.disabled.has("machines") && machines().get(machine);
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
				? { tmuxSession: `tome_app_${sha256Hex(JSON.stringify([this.#db.dataDir, session])).slice(0, 32)}` }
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
			env.writeFile = previewWrites(env.writeFile.bind(env), () => !!this.#tools.preview);
			this.#envs.set(workspaceDir, env);
		}
		return env;
	}

	async #resolveToolContext(api: ToolExecutionApi | HookApi): Promise<ResolvedToolContext> {
		const ctx = await api.readState(AgentContextState);
		const profile = ctx.agentId ? await this.#db.getAgent(ctx.agentId, ctx.channelId) : undefined;
		if (!profile && (ctx.agentId || this.#db.isolateWorkspaces))
			throw new Error("The assigned workspace is unavailable.");
		const localWorkspaceDir = profile?.workspaceDir || (await this.#db.getSettings()).defaultWorkspaceDir;
		const agent = profile ? onMachine(profile, ctx.machine) : undefined;
		return { ctx, agent, localWorkspaceDir, workspaceDir: agent?.workspaceDir || localWorkspaceDir };
	}

	#buildTools(git: boolean, preview: OpenPreview | undefined, disabled: ReadonlySet<Builtin>): WorkspaceTools {
		const builtins = builtinExtensions(
			{
				a2a: this.#a2a,
				connectedAppIds: () => this.#mcp.connectedAppIds,
				...(this.#management && { manage: this.#management.invoke }),
				availableTools: this.availableTools.bind(this),
				restartSubagent: this.#subagents.restart.bind(this.#subagents),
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
				git,
				memory: this.#memory,
				...(preview && { preview: { events: this.#events, open: preview } }),
				launchSubagent: this.#subagents.launch.bind(this.#subagents),
				registerSavedTool: (tool, write) =>
					this.#registerSavedTools((reserve) => {
						reserve(tool);
						return write();
					}),
				resolveToolContext: this.#resolveToolContext.bind(this),
				runtime: () => this.#runtime,
				waitForSubagent: this.#subagents.wait.bind(this.#subagents),
				extensionTools: () => this.extensionTools,
				...(this.#workspaceGuide !== undefined && { workspaceGuide: this.#workspaceGuide }),
			},
			disabled,
		);
		return { git, preview, disabled, builtins };
	}

	async inspectWorkers(signal: AbortSignal) {
		return this.#workers ? this.#workers.inspect(signal) : null;
	}

	async taskGraph() {
		const graph = await this.#runtime.taskGraph();
		return { ...graph, activityByRun: this.#streams.activityByRun() };
	}

	async getBusySets(): Promise<{ busy: Set<string>; waiting: Set<string> }> {
		const [busy, waiting] = await Promise.all([
			this.#db.activeChannelIds(),
			this.#db.approvals.pendingIds("channel"),
		]);
		for (const id of this.#streams.active.keys()) busy.add(id);
		return { busy, waiting };
	}

	async listChannels(options: { agentId?: string; search?: string } = {}): Promise<ChannelSummary[]> {
		const { busy, waiting } = await this.getBusySets();
		return this.#db.listChannels({ ...options, busyChannels: busy, waitingApprovalChannels: waiting });
	}

	async getChannelSummary(channelId: string): Promise<ChannelSummary | undefined> {
		const channel = await this.#db.getChannel(channelId);
		if (!channel) return undefined;
		const [runId, waiting] = await Promise.all([
			this.#runId(channelId, channel),
			this.#db.approvals.pendingIds("channel", channelId),
		]);
		return { ...channel, busy: runId !== undefined, waitingApproval: waiting.has(channelId) };
	}

	#chat(): ChannelHost {
		return {
			workspace: this,
			db: this.#db,
			auth: this.#auth,
			runtime: this.#runtime,
			events: this.#events,
			streams: this.#streams,
		};
	}
	createChannel(input: CreateChannelOptions): Promise<ChannelSummary> {
		return createChannel(this.#chat(), input);
	}
	readonly #submitting = new Map<string, number>();
	isSubmitting(id: string) {
		return this.#submitting.has(id);
	}
	async sendMessage(
		channelId: string,
		input: SendMessageInput,
		origin: "user" | "device" | "automation" | "a2a" = "user",
	) {
		if (origin === "device") {
			this.#management?.revoke?.(channelId);
			origin = "user";
		}
		if (origin === "a2a") return this.#submitMessage(channelId, input, "automation", `a2a:${randomUUID()}`);
		return this.#submitMessage(channelId, input, origin, input.requestId ? `owner:${input.requestId}` : undefined);
	}

	lastGuestRequest(runtimeConversationId: number) {
		return this.store.getState<GuestAuthor>(conversationId(runtimeConversationId), lastGuestRequestKey);
	}

	async withdrawMessage(channelId: string, sender: QueueSender) {
		const submission = await withdrawInput(this.store, channelId, sender);
		if (submission)
			this.#runtime.stream.publish({
				type: "submission_settled",
				conversationId: submission.conversationId,
				submission,
			});
		this.#events.emit({ type: "queue.updated", channelId });
	}

	async submitGuest(
		channelId: string,
		request: AgentRequest,
		guest: GuestAuthor,
		requestId: string,
		authorize: () => Promise<unknown>,
	) {
		await this.#submitMessage(
			channelId,
			{ content: request.body, delivery: request.delivery, requestId: request.nonce },
			{ guest, authorize },
			requestId,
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
		if (origin !== "user") this.#management?.revoke?.(channelId);
		this.#submitting.set(channelId, (this.#submitting.get(channelId) ?? 0) + 1);
		try {
			return await sendMessage(
				{
					...this.#chat(),
					restartSubagent: this.#subagents.restart.bind(this.#subagents),
					disabled: this.#tools.disabled,
					remote: async (agent, id) => (await this.#machine(agent, id))?.env,
				},
				channelId,
				input,
				origin,
				requestId,
			);
		} finally {
			const count = (this.#submitting.get(channelId) ?? 1) - 1;
			if (count) this.#submitting.set(channelId, count);
			else this.#submitting.delete(channelId);
		}
	}

	currentRunId(channelId: string): Promise<string | undefined> {
		return this.#runId(channelId);
	}

	async #runId(channelId: string, known?: ChannelSummary) {
		const live = this.#streams.active.get(channelId);
		if (live) return live.runId;
		const channel = known ?? (await this.#db.getChannel(channelId));
		if (!channel) return undefined;
		return (await this.store.getActiveRun(conversationId(channel.runtimeConversationId)))?.runId;
	}

	async isChannelRunning(channelId: string): Promise<boolean> {
		return (await this.currentRunId(channelId)) !== undefined;
	}

	syncChannelConfig(channelId: string) {
		return syncChannelConfig(this.#chat(), channelId);
	}
	async stopChannel(channelId: string, expectedRunId?: string): Promise<void> {
		const channel = await this.#db.getChannel(channelId);
		if (!channel) return;
		const conversation = conversationId(channel.runtimeConversationId);
		const active = await this.store.getActiveRun(conversation);
		if (expectedRunId !== undefined && active?.runId !== expectedRunId) return;
		if (active) {
			const candidates = await this.#db.listActiveSubagents(channelId);
			await closeInOrder([
				...candidates.map(({ childChannelId }) => async () => {
					const child = await this.#db.getChannel(childChannelId);
					if (!child) return;
					const target = await this.store.getActiveRun(conversationId(child.runtimeConversationId));
					if (!target) return;
					const run = await this.#runtime.engine.getRunRecord?.(target.runId);
					if (run?.parentRunId === active.runId && run.parentClosePolicy === "cancel")
						await this.stopChannel(childChannelId, target.runId);
				}),
				async () => {
					const conv = await this.#runtime.openConversation(conversation);
					await conv?.abort({ runId: active.runId, reason: "Stopped by user" });
					await this.#db.approvals.cancelForRun(active.runId);
				},
			]);
		}
		const fresh = await this.getChannelSummary(channelId);
		if (fresh) this.#events.emit({ type: "channel.updated", channel: fresh });
	}

	async deleteChannel(channelId: string): Promise<boolean> {
		const existing = await this.#db.getChannel(channelId);
		await this.stopChannel(channelId);
		await this.#db.approvals.cancelForChannel(channelId);
		const deleted = await removeWithTerminals(this.#db, { channelId }, () => this.#db.deleteChannel(channelId));
		if (deleted) {
			if (existing) this.#streams.forget(existing.runtimeConversationId);
			this.#streams.active.delete(channelId);
			this.#events.emit({ type: "channel.deleted", channelId });
		}
		return deleted;
	}

	async deleteAgentCleanup(agentId: string): Promise<void> {
		const agent = await this.#db.getAgent(agentId);
		const channels = await this.#db.listChannels({ agentId });
		await closeInOrder(channels.map((ch) => () => this.stopChannel(ch.id)));
		for (const ch of channels) {
			this.#streams.forget(ch.runtimeConversationId);
			this.#streams.active.delete(ch.id);
		}
		if (!agent?.workspaceDir || !this.#envs.has(agent.workspaceDir)) return;
		const agents = await this.#db.listAgents(true);
		if (agents.some((other) => other.id !== agentId && other.workspaceDir === agent.workspaceDir)) return;
		const env = this.#envs.get(agent.workspaceDir);
		if (!env) return;
		await env.cleanup();
		this.#envs.delete(agent.workspaceDir);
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
		const channel = await this.#db.getChannel(channelId);
		if (!channel) return undefined;
		const agent = await this.#db.getAgent(channel.agentId, channel.id);
		if (!agent) return undefined;

		const conv = await this.#runtime.openConversation(conversationId(channel.runtimeConversationId));
		const detail = await readChannelDetail({
			db: this.#db,
			store: this.store,
			channel,
			agent,
			conv,
			current: () => this.#streams.active.get(channelId),
			history,
		});
		const compaction = history !== "transfer" && this.#streams.compaction(channelId);
		return compaction ? { ...detail, compaction } : detail;
	}

	async #wakeApprovedTool(approval: Pick<ApprovalRequest, "runId" | "status" | "id">): Promise<void> {
		if (approval.status === "pending") return;
		const key = await this.#db.approvals.wakeKey(approval.id);
		if (key === undefined) return;
		await this.#runtime.sendSignal(approval.runId, APPROVAL_SIGNAL, key, {
			decision: approval.status === "cancelled" ? "deny" : approval.status,
		});
		await this.#db.approvals.acknowledgeWake(approval.id);
	}

	async decideApproval(approvalId: string, decision: ApprovalDecision): Promise<ApprovalRequest> {
		const result = await this.#db.approvals.decide(approvalId, decision, (request, tx) =>
			requireConnected(this.#db, this.#mcp, request, tx),
		);
		if (!result) throw new Error("Approval request not found.");
		const { approval } = result;
		if (approval.status !== "cancelled") await this.#wakeApprovedTool(approval);
		await reportApproval(this.#approvals, approval);
		return approval;
	}

	forkChannel(channelId: string, atEntryNumber?: number, request?: ForkRequest) {
		return forkChannel(this.#chat(), channelId, atEntryNumber, request);
	}
	compactChannel(channelId: string, instructions?: string) {
		return this.#streams.compact(channelId, () => compactChannel(this.#chat(), channelId, instructions));
	}
	async cancelCompaction(channelId: string, runId: string) {
		const active = this.#streams.compaction(channelId);
		if (active?.mode !== "manual" || active.runId !== runId) {
			throw new HttpError(409, "This compaction is no longer running.");
		}
		const result = await this.#runtime.engine.cancelRun(runId, "Compaction cancelled.");
		this.#streams.finishCompaction(channelId, runId);
		if (result !== "cancelled") throw new HttpError(409, "This compaction is no longer running.");
	}
	runA2aTask(input: LocalTask) {
		return runLocalTask(this, this.#db, this.#runtime, this.#approvals.approvalWaitersByChannel, input);
	}
	async close(): Promise<void> {
		this.#stopping.abort();
		await closeInOrder([
			() => this.#workers?.close(),
			() => {
				this.#unsubscribe?.();
				this.#unsubscribe = null;
			},
			() => this.#streams.drain(),
			() => this.#activeRuntime?.close(),
			() => this.diagnostics?.close(),
			() => Promise.allSettled(this.#subagents.pending.values()),
			() => closeInOrder(Array.from(this.#envs.values(), (env) => () => env.cleanup())),
			() => this.#envs.clear(),
		]);
	}
}
