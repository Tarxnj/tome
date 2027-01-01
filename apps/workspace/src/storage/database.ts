import { SshConnections } from "../../plugins/execution/server/ssh-connections.js";
import { WorkspacePolicy, managedSettings } from "../../plugins/workspace/server/managed-policy.js";
import type { SettingsPlugin } from "../../plugins/workspace/server/plugin-settings.js";
import { deviceAccessFile } from "../../plugins/execution/server/device-access.js";
import { CustomProviderStore } from "../../plugins/providers/server/custom-provider-store.js";
import { SkillStore } from "../../plugins/skills/server/skill-store.js";
import { type Static, Type } from "typebox";
import { systemErrorCode } from "../system-error.js";
import type { Checkout } from "../../plugins/git/server/checkout.js";
import { projectLineage, resolveProjects } from "../../plugins/projects/server/inheritance.js";
import { chatFolder } from "../workers/workspace-isolation.js";
import {
	applyToolChanges,
	foldSearchText,
	builtins,
	type ToolChanges,
	type A2aPeerConfig,
	type ChatFile,
	ChatFileSchema,
	AttachmentSummarySchema,
	trySchema,
	type AuditEvent,
	THINKING_LEVELS,
	THEME_PREFERENCES,
	CONVERSATION_VIEWS,
	readSchema,
	type Agent,
	type ChannelStarter,
	type ChannelSummary,
	type UpdateAgentInput,
	type GlobalSearchResult,
	type McpServerConfig,
	type ThinkingLevel,
	type ToolPolicyMode,
	type UserSettings,
	type ModelDefaults,
	type CreateProfileInput,
} from "@tome/shared";
import { decodeAgent, parseJsonStringArray, decodeChannel } from "./database-records.js";
import { channelSearchText, searchWorkspace } from "../../plugins/workspace/server/search.js";
import { bindProfile, DEFAULT_ROLE } from "../../plugins/agents/server/profile.js";
import { initializeWorkspaceSchema } from "./workspace-schema.js";
import { recordAudit, listAuditEvents } from "../../plugins/approvals/server/audit-events.js";
import { initializeMcpApprovals } from "../../plugins/approvals/server/mcp-approvals.js";
import { randomUUID } from "node:crypto";
import { prepareDataDirectory } from "../security.js";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import {
	ApprovalStore,
	initializeApprovalCalls,
	recoveredApprovalsSchema,
} from "../../plugins/approvals/server/approval-store.js";

import * as subagentStore from "../../plugins/subagents/server/subagent-store.js";
import * as connections from "../../plugins/connections/server/connection-store.js";
const theme = Type.Enum(THEME_PREFERENCES);
const conversationView = Type.Enum(CONVERSATION_VIEWS);
const defaultThinking = Type.Enum(THINKING_LEVELS);

/** Stable ID of the first agent created for a workspace. */
export const DEFAULT_AGENT_ID = "agent-tome";

/** Initial tool selection for the built-in agent. */
export const DEFAULT_AGENT_TOOLS = [
	"read",
	"write",
	"edit",
	...builtins.shell.filter((tool) => tool !== "powershell"),
	"grep",
	"find",
	"ls",
	...builtins.web,
	...builtins.browser,
	...builtins.history,
	...builtins.manuals,
	...builtins.documents,
	...builtins.models,
	...builtins.skills,
	...builtins.tools,
	"send_file",
	"git_review",
	...builtins.delegation,
	...builtins.connections,
	"codemode",
	...builtins.appearance,
];

type StoredSettingsRow = UserSettings & ModelDefaults;
type PolicyConfiguration =
	WorkspacePolicy | { policyFile?: string; shortcutsFile?: string; plugins?: readonly SettingsPlugin[] };

const StoredAttachmentSchema = Type.Object({ ...AttachmentSummarySchema.properties, diskPath: Type.String() });
export type StoredAttachment = Static<typeof StoredAttachmentSchema>;
const attachmentFields = `a.id, a.channel_id AS channelId, a.filename, a.mime_type AS mimeType,
a.size_bytes AS sizeBytes, a.modality, ('/api/attachments/' || a.id) AS url, a.created_at AS createdAt`;

type ProjectInput = Pick<Agent, "name" | "defaults" | "projectMachine" | "ownerProfileId"> &
	Partial<
		Pick<
			Agent,
			| "title"
			| "instructions"
			| "roleDescription"
			| "avatarSeed"
			| "provider"
			| "modelId"
			| "thinkingLevel"
			| "workspaceDir"
			| "toolPolicy"
			| "enabledTools"
			| "a2aExposed"
			| "allowSubagents"
			| "allowDelegation"
		>
	>;
const channelQuery = `SELECT c.id, c.runtime_conversation_id, c.agent_id, c.profile_id, c.name, c.summary, c.opening,
	c.last_message, c.last_message_role, c.last_message_at, c.last_read_at, c.pinned, c.archived, c.started_by,
	c.parent_channel_id, c.parent_agent_id, c.subagent_role, c.model_provider, c.model_id, c.thinking_level,
	c.approval_mode, c.created_at, c.updated_at, m.machine AS moved_to, (m.machine IS NOT NULL AND m.receipt IS NULL) AS move_pending,
	b.name AS agent_name, b.avatar_seed AS agent_avatar_seed
	FROM tome_app_channels c JOIN tome_app_agents b ON b.id = c.agent_id
LEFT JOIN tome_app_moves m ON m.channel = c.id`;
const chatTitle = "coalesce(nullif(c.summary,''),nullif(c.opening,''),c.name)";

async function detachChannels(tx: SqliteExecutor, channels: readonly { id: string }[]) {
	if (!channels.length) return;
	const ids = JSON.stringify(channels.map(({ id }) => id));
	await tx.run(
		"UPDATE tome_app_channels SET parent_channel_id=NULL, parent_agent_id=NULL WHERE parent_channel_id IN (SELECT value FROM json_each(?))",
		ids,
	);
	await tx.run("DELETE FROM tome_app_approvals WHERE channel_id IN (SELECT value FROM json_each(?))", ids);
}

/** Owns the workspace SQLite connection and application records. */
export class TomeDb {
	readonly sqlite: SqliteDatabase;
	readonly approvals: ApprovalStore;
	readonly skills: SkillStore;
	readonly customProviders: CustomProviderStore;
	readonly dataDir: string;
	readonly dbPath: string;
	readonly attachmentsDir: string;
	readonly workspacesDir: string;
	readonly backupsDir: string;
	readonly policy: WorkspacePolicy;
	readonly ssh: SshConnections;

	private constructor(
		sqlite: SqliteDatabase,
		dataDir: string,
		dbPath: string,
		readonly isolateWorkspaces: boolean,
		workerId?: number,
		configuration?: PolicyConfiguration,
	) {
		this.policy =
			configuration instanceof WorkspacePolicy
				? configuration
				: new WorkspacePolicy(
						configuration?.policyFile ?? process.env.TOME_POLICY_FILE,
						configuration?.shortcutsFile ?? process.env.TOME_SHORTCUTS_FILE,
						configuration?.plugins,
					);
		this.sqlite = sqlite;
		this.approvals = new ApprovalStore(this);
		this.skills = new SkillStore(sqlite);
		this.customProviders = new CustomProviderStore(sqlite);
		this.dataDir = dataDir;
		this.ssh = new SshConnections(dataDir, isolateWorkspaces);
		this.dbPath = dbPath;
		this.attachmentsDir =
			isolateWorkspaces && workerId !== undefined
				? chatFolder(join(dataDir, "attachments"), workerId)
				: join(dataDir, "attachments");
		this.workspacesDir = join(dataDir, "workspaces");
		this.backupsDir = join(dataDir, "backups");
	}

	static async open(
		directory: string,
		isolateWorkspaces = false,
		workerId?: number,
		configuration?: PolicyConfiguration,
	): Promise<TomeDb> {
		const dataDir = prepareDataDirectory(directory);
		mkdirSync(join(dataDir, "attachments"), { recursive: true, mode: 0o700 });
		mkdirSync(join(dataDir, "workspaces"), { recursive: true, mode: 0o700 });
		mkdirSync(join(dataDir, "backups"), { recursive: true, mode: 0o700 });
		const dbPath = join(dataDir, "tome.sqlite");
		const synchronous = process.env.TOME_SQLITE_SYNCHRONOUS ?? "NORMAL";
		if (synchronous !== "NORMAL" && synchronous !== "FULL")
			throw new Error("TOME_SQLITE_SYNCHRONOUS must be NORMAL or FULL");
		const sqlite = await openNodeSqliteDatabase(dbPath, { synchronous, groupCommit: { maxDelayMs: 0 } });
		try {
			await sqlite.exec("PRAGMA foreign_keys = ON");
			const db = new TomeDb(sqlite, dataDir, dbPath, isolateWorkspaces, workerId, configuration);
			await sqlite.transaction(async (tx) => {
				await initializeWorkspaceSchema(tx);
				await initializeMcpApprovals(tx);
				await initializeApprovalCalls(tx);
				await tx.exec(recoveredApprovalsSchema);
				await db.#seedDefaults(tx);
			});
			for (const suffix of ["", "-wal", "-shm"]) {
				const file = `${dbPath}${suffix}`;
				try {
					chmodSync(file, 0o600);
				} catch (error) {
					if (!suffix || systemErrorCode(error) !== "ENOENT") throw error;
				}
			}
			return db;
		} catch (error) {
			await sqlite
				.close()
				.catch(() => process.emitWarning("Could not close the workspace database after startup failed."));
			throw error;
		}
	}

	async #seedDefaults(tx: SqliteExecutor): Promise<void> {
		const defaultWorkspace = join(this.workspacesDir, "default");
		mkdirSync(defaultWorkspace, { recursive: true });
		const now = new Date().toISOString();
		const settings = await tx.get<{ id: number }>("SELECT id FROM tome_app_settings WHERE id = 1");
		if (!settings) {
			const user = process.env.USER || process.env.LOGNAME || "You";
			const displayName = user[0] ? user[0].toUpperCase() + user.slice(1) : "You";
			await tx.run(
				`INSERT INTO tome_app_settings (
					id, user_name, ask_first, default_workspace_dir, theme, conversation_view,
					onboarding_completed, default_provider, default_model, default_thinking
				) VALUES (1, ?, 0, ?, 'dark', 'detailed', 0, NULL, NULL, 'medium')`,
				displayName,
				defaultWorkspace,
			);
		}

		const personal = await tx.get("SELECT 1 FROM tome_app_agents WHERE id = ?", DEFAULT_AGENT_ID);
		if (!personal) {
			await tx.run(
				`INSERT INTO tome_app_agents (
					id, name, title, role_description, instructions, avatar_seed,
					provider, model_id, thinking_level, workspace_dir, tool_policy,
					enabled_tools_json, pinned, hidden, paused, built_in, created_at, updated_at,kind
				) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 'ask_destructive', ?, 1, 0, 0, 1, ?, ?,'profile')`,
				DEFAULT_AGENT_ID,
				"tome",
				"General assistant",
				DEFAULT_ROLE,
				"Work directly on the request. Verify results with the available tools, and say what you could not check.",
				"tome-lavender",
				defaultWorkspace,
				JSON.stringify(DEFAULT_AGENT_TOOLS),
				now,
				now,
			);
		}
	}

	async #storedSettings(executor: SqliteExecutor): Promise<StoredSettingsRow> {
		const row = await executor.get<{
			user_name: string;
			ask_first: number;
			code_seconds: number;
			code_memory_mib: number;
			default_workspace_dir: string;
			theme: string;
			conversation_view: string;
			onboarding_completed: number;
			default_provider: string | null;
			default_model: string | null;
			default_thinking: string;
		}>("SELECT * FROM tome_app_settings WHERE id = 1");
		if (!row) throw new Error("Workspace settings are missing. Reopen the host to restore defaults.");
		return {
			userName: row.user_name,
			askFirst: row.ask_first === 1,
			codeSeconds: row.code_seconds,
			codeMemoryMiB: row.code_memory_mib,
			defaultWorkspaceDir: row.default_workspace_dir,
			theme: readSchema(theme, row.theme),
			conversationView: readSchema(conversationView, row.conversation_view),
			onboardingCompleted: row.onboarding_completed === 1,
			defaultProvider: row.default_provider,
			defaultModel: row.default_model,
			defaultThinking: readSchema(defaultThinking, row.default_thinking ?? "medium"),
		};
	}

	async #personalSettings(settings: UserSettings, executor: SqliteExecutor) {
		const keys = await executor.all<{ name: string }>("SELECT name FROM tome_app_setting_preferences");
		return Object.fromEntries(keys.map(({ name }) => [name, Reflect.get(settings, name)]));
	}

	async getSettings(executor: SqliteExecutor = this.sqlite): Promise<StoredSettingsRow> {
		const stored = await this.#storedSettings(executor);
		if (!this.policy.configured) return stored;
		const personal = await this.#personalSettings(stored, executor);
		return { ...stored, ...this.policy.resolve(stored, personal).values };
	}

	async managedPolicy() {
		const stored = await this.#storedSettings(this.sqlite);
		const info = this.policy.info(stored, await this.#personalSettings(stored, this.sqlite));
		if (this.policy.plugins.available) info.plugins = await this.policy.plugins.info(this.sqlite);
		return info;
	}

	/** Resolve the active plugin's public settings with current administrator locks. */
	pluginSettings(name: string, executor: SqliteExecutor = this.sqlite) {
		return this.policy.plugins.read(executor, name);
	}

	updatePluginSettings(name: string, patch: unknown) {
		return this.sqlite.transaction((tx) => this.policy.plugins.update(tx, name, patch));
	}

	async updateSettings(input: Partial<StoredSettingsRow>): Promise<StoredSettingsRow> {
		return this.sqlite.transaction(async (tx) => {
			const patch = this.policy.accept(input);
			const current = await this.#storedSettings(tx);
			const next: StoredSettingsRow = {
				...current,
				...patch,
			};
			if (patch.defaultWorkspaceDir) {
				mkdirSync(next.defaultWorkspaceDir, { recursive: true });
				if (next.defaultWorkspaceDir !== current.defaultWorkspaceDir)
					await tx.run(
						`UPDATE tome_app_agents SET workspace_dir = ?, updated_at = ?
						WHERE id = ? AND workspace_dir = ?`,
						next.defaultWorkspaceDir,
						new Date().toISOString(),
						DEFAULT_AGENT_ID,
						current.defaultWorkspaceDir,
					);
			}
			await tx.run(
				`UPDATE tome_app_settings SET
				user_name = ?,
				ask_first = ?,
				code_seconds = ?,
				code_memory_mib = ?,
				default_workspace_dir = ?,
				theme = ?,
				conversation_view = ?,
				onboarding_completed = ?,
				default_provider = ?,
				default_model = ?,
				default_thinking = ?
			WHERE id = 1`,
				next.userName,
				next.askFirst ? 1 : 0,
				next.codeSeconds,
				next.codeMemoryMiB,
				next.defaultWorkspaceDir,
				next.theme,
				next.conversationView,
				next.onboardingCompleted ? 1 : 0,
				next.defaultProvider,
				next.defaultModel,
				next.defaultThinking,
			);
			for (const field of managedSettings)
				if (Object.hasOwn(patch, field))
					await tx.run("INSERT OR IGNORE INTO tome_app_setting_preferences (name) VALUES (?)", field);
			return this.getSettings(tx);
		});
	}

	async listAgents(includeHidden = false, executor: SqliteExecutor = this.sqlite): Promise<Agent[]> {
		const rows = await executor.all<Record<string, unknown>>(
			"SELECT * FROM tome_app_agents ORDER BY pinned DESC, built_in DESC, created_at ASC",
		);
		return resolveProjects(rows.map(decodeAgent)).filter((agent) => includeHidden || !agent.hidden);
	}

	async #storedAgent(sql: SqliteExecutor, id: string, channelId?: string) {
		const rows = await sql.all<Record<string, unknown>>(
			`SELECT a.*, w.folder AS checkout,c.profile_id FROM (${projectLineage("single")}) l
			 JOIN tome_app_agents a ON a.id=l.ancestor
			 LEFT JOIN tome_app_channels c ON c.id=? AND c.agent_id=a.id
			 LEFT JOIN tome_app_checkouts w ON w.channel=c.id`,
			id,
			channelId ?? null,
		);
		const row = rows.find((item) => item.id === id);
		if (!row) return undefined;
		const agent = row.defaults_json
			? resolveProjects(rows.map(decodeAgent)).find((a) => a.id === id)
			: decodeAgent(row);
		return agent && { agent, row };
	}

	async getAgent(id: string, channelId?: string, executor: SqliteExecutor = this.sqlite): Promise<Agent | undefined> {
		const stored = await this.#storedAgent(executor, id, channelId);
		if (!stored) return undefined;
		const { row } = stored;
		let { agent } = stored;
		if (channelId === undefined) return agent;
		if (agent.kind === "project" && typeof row.profile_id === "string")
			agent = bindProfile(agent, await this.getAgent(row.profile_id, undefined, executor));
		if (!this.isolateWorkspaces) {
			const folder = row.checkout;
			if (typeof folder !== "string") return agent;
			if (!folder || agent.projectMachine !== "" || !existsSync(join(folder, ".git")))
				throw new Error("The assigned worktree is unavailable.");
			return { ...agent, workspaceDir: folder };
		}
		const chat = await this.getChannel(channelId, executor);
		if (!chat || chat.agentId !== id) return undefined;
		return { ...agent, workspaceDir: chatFolder(this.workspacesDir, chat.runtimeConversationId) };
	}

	async createProfile(input: CreateProfileInput) {
		return this.#createAgent("profile", {
			...input,
			a2aExposed: false,
			allowDelegation: false,
			allowSubagents: false,
		});
	}

	createProject(input: ProjectInput) {
		return this.#createAgent("project", input);
	}
	async #createAgent(kind: Agent["kind"], input: ProjectInput): Promise<Agent> {
		const id = `agent-${randomUUID().slice(0, 8)}`;
		const now = new Date().toISOString();
		const workspaceDir = input.workspaceDir?.trim() || join(this.workspacesDir, id);
		mkdirSync(workspaceDir, { recursive: true });
		await this.sqlite.run(
			`INSERT INTO tome_app_agents (
				id, name, title, role_description, instructions, avatar_seed,
				provider, model_id, thinking_level, workspace_dir, tool_policy,
				enabled_tools_json, a2a_exposed, allow_subagents, allow_delegation,
				pinned, hidden, paused, built_in, created_at, updated_at,project_machine,defaults_json,kind,owner_profile
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?)`,
			id,
			input.name,
			input.title ?? "",
			input.roleDescription ?? "",
			input.instructions ?? "",
			input.avatarSeed?.trim() || `${input.name.toLowerCase()}-${id}`,
			input.provider ?? null,
			input.modelId ?? null,
			input.thinkingLevel ?? null,
			workspaceDir,
			input.toolPolicy ?? "ask_destructive",
			JSON.stringify(input.enabledTools ?? DEFAULT_AGENT_TOOLS),
			input.a2aExposed === false ? 0 : 1,
			input.allowSubagents === false ? 0 : 1,
			input.allowDelegation === false ? 0 : 1,
			now,
			now,
			kind === "project" ? (input.projectMachine ?? "") : null,
			input.defaults ? JSON.stringify(input.defaults) : null,
			kind,
			input.ownerProfileId ?? null,
		);
		const saved = await this.getAgent(id);
		if (!saved) throw new Error("Agent was not saved.");
		return saved;
	}

	async changeTools(id: string, changes: ToolChanges): Promise<boolean> {
		return this.sqlite.transaction(async (tx) => {
			const row = await tx.get<{ enabled_tools_json: string }>(
				"SELECT enabled_tools_json FROM tome_app_agents WHERE id = ?",
				id,
			);
			if (!row) return false;
			const selected = applyToolChanges(parseJsonStringArray(row.enabled_tools_json), changes);
			await tx.run(
				"UPDATE tome_app_agents SET enabled_tools_json = ?, updated_at = ? WHERE id = ?",
				JSON.stringify(selected),
				new Date().toISOString(),
				id,
			);
			return true;
		});
	}

	async updateAgent(id: string, patch: UpdateAgentInput): Promise<Agent | undefined> {
		return this.sqlite.transaction(async (tx) => {
			const existing = (await this.#storedAgent(tx, id))?.agent;
			if (!existing) return undefined;
			const link = existing.defaults;
			const { resumeDefaults, ...fields } = patch;
			if (fields.provider === "") fields.provider = null;
			if (fields.modelId === "") fields.modelId = null;
			const next: Agent = {
				...existing,
				...(link
					? {
							defaults: {
								...link,
								model:
									resumeDefaults === "model" ||
									(link.model &&
										(["provider", "modelId", "thinkingLevel"] as const).every(
											(k) => fields[k] === undefined || fields[k] === existing[k],
										)),
								instructions:
									resumeDefaults === "instructions" ||
									(link.instructions &&
										(patch.instructions === undefined || patch.instructions === existing.instructions)),
							},
						}
					: {}),
				...fields,
				updatedAt: new Date().toISOString(),
			};
			mkdirSync(next.workspaceDir, { recursive: true });
			await tx.run(
				`UPDATE tome_app_agents SET
					name = ?, title = ?, role_description = ?, instructions = ?, avatar_seed = ?,
					provider = ?, model_id = ?, thinking_level = ?, workspace_dir = ?, tool_policy = ?,
					enabled_tools_json = COALESCE(?,enabled_tools_json), a2a_exposed = ?, allow_subagents = COALESCE(?,allow_subagents), allow_delegation = COALESCE(?,allow_delegation),
					pinned = ?, hidden = ?, paused = COALESCE(?,paused), updated_at = ?,defaults_json = ?,instruction_files = ?
				WHERE id = ?`,
				next.name,
				next.title,
				next.roleDescription,
				next.instructions,
				next.avatarSeed,
				next.provider,
				next.modelId,
				next.thinkingLevel,
				next.workspaceDir,
				next.toolPolicy,
				patch.enabledTools === undefined ? null : JSON.stringify(patch.enabledTools),
				next.a2aExposed ? 1 : 0,
				patch.allowSubagents === undefined ? null : Number(patch.allowSubagents),
				patch.allowDelegation === undefined ? null : Number(patch.allowDelegation),
				next.pinned ? 1 : 0,
				next.hidden ? 1 : 0,
				patch.paused === undefined ? null : Number(patch.paused),
				next.updatedAt,
				next.defaults ? JSON.stringify(next.defaults) : null,
				next.instructionFiles ?? null,
				id,
			);
			return next.defaults ? (await this.#storedAgent(tx, id))?.agent : next;
		});
	}

	async deleteAgent(id: string) {
		return this.sqlite.transaction(async (tx) => {
			// The foreign key removes these chats. Capture the same set before the cascade.
			const channels = await tx.all<{ id: string }>("SELECT id FROM tome_app_channels WHERE agent_id = ?", id);
			const count = await tx.runCounted("DELETE FROM tome_app_agents WHERE id = ? AND built_in = 0", id);
			if (!count) return undefined;
			await detachChannels(tx, channels);
			return channels;
		});
	}

	async activeChannelIds() {
		const rows = await this.sqlite.all<{ id: string }>(
			`SELECT c.id FROM tome_app_channels c JOIN tome_conversations r ON r.id = c.runtime_conversation_id
			 WHERE r.active_run_json IS NOT NULL`,
		);
		return new Set(rows.map((row) => row.id));
	}

	async listChannels(
		options: {
			agentId?: string;
			search?: string;
			busyChannels?: ReadonlySet<string>;
			waitingApprovalChannels?: ReadonlySet<string>;
		} = {},
	): Promise<ChannelSummary[]> {
		const where: string[] = [];
		const params: (string | number)[] = [];
		if (options.agentId) {
			where.push("c.agent_id = ?");
			params.push(options.agentId);
		}
		const text = options.search?.trim();
		if (text) {
			const query = foldSearchText(text);
			if (!query || query.includes("\0")) return [];
			where.push("instr(c.search_text, ?)");
			params.push(query);
		}
		const sql = `
			${channelQuery}
			${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
			ORDER BY c.pinned DESC, COALESCE(c.last_message_at, c.updated_at) DESC, c.runtime_conversation_id DESC
		`;
		const rows = await this.sqlite.all<Record<string, unknown>>(sql, ...params);
		return rows.map((row) => decodeChannel(row, options.busyChannels, options.waitingApprovalChannels));
	}

	async getChannel(id: string, executor: SqliteExecutor = this.sqlite): Promise<ChannelSummary | undefined> {
		const row = await executor.get<Record<string, unknown>>(`${channelQuery} WHERE c.id=?`, id);
		return row ? decodeChannel(row) : undefined;
	}

	async getChannelByRuntimeId(runtimeConversationId: number): Promise<ChannelSummary | undefined> {
		const row = await this.sqlite.get<Record<string, unknown>>(
			`${channelQuery} WHERE c.runtime_conversation_id = ?`,
			runtimeConversationId,
		);
		return row ? decodeChannel(row) : undefined;
	}

	async createChannel(input: {
		profileId?: string;
		uploads?: StoredAttachment[];
		tree?: Checkout;
		runtimeConversationId: number;
		agentId: string;
		name: string;
		summary?: string | null;
		opening?: string | null;
		startedBy?: ChannelStarter;
		a2aContextId?: string;
		parentChannelId?: string | null;
		parentAgentId?: string | null;
		subagentRole?: string | null;
		modelProvider?: string | null;
		modelId?: string | null;
		thinkingLevel?: ThinkingLevel | null;
		approvalMode?: ToolPolicyMode | null;
	}): Promise<ChannelSummary> {
		const id = `ch-${randomUUID().slice(0, 10)}`;
		const now = new Date().toISOString();
		const save = async (tx: SqliteExecutor) => {
			const inserted = await tx.runCounted(
				`INSERT INTO tome_app_channels (
				id, runtime_conversation_id, agent_id, profile_id, name, summary, opening,
				last_message, last_message_role, last_message_at, last_read_at,
				pinned, started_by, a2a_context_id, parent_channel_id, parent_agent_id, subagent_role,
				model_provider, model_id, thinking_level, approval_mode, created_at, updated_at, search_text
			) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(runtime_conversation_id) DO NOTHING`,
				id,
				input.runtimeConversationId,
				input.agentId,
				input.profileId ?? DEFAULT_AGENT_ID,
				input.name,
				input.summary ?? null,
				input.opening ?? null,
				now,
				input.startedBy ?? "user",
				input.a2aContextId ?? null,
				input.parentChannelId ?? null,
				input.parentAgentId ?? null,
				input.subagentRole ?? null,
				input.modelProvider ?? null,
				input.modelId ?? null,
				input.thinkingLevel ?? null,
				input.approvalMode ?? null,
				now,
				now,
				channelSearchText(input),
			);
			if (!inserted) return;
			for (const file of input.uploads ?? []) await this.#insertAttachment(tx, { ...file, channelId: id }, "upload");
			if (input.tree) {
				const { folder, branch } = input.tree;
				await tx.run(
					"INSERT OR IGNORE INTO tome_app_checkouts SELECT id,?,? FROM tome_app_channels WHERE id=?",
					folder,
					branch,
					id,
				);
			} else if (input.parentChannelId) {
				await tx.run(
					`INSERT OR IGNORE INTO tome_app_checkouts SELECT c.id,w.folder,w.branch FROM tome_app_channels c
 JOIN tome_app_channels p ON p.id=c.parent_channel_id AND p.agent_id=c.agent_id JOIN tome_app_checkouts w ON w.channel=p.id WHERE c.id=?`,
					id,
				);
			}
		};
		if (input.tree || input.parentChannelId || input.uploads?.length) await this.sqlite.transaction(save);
		else await save(this.sqlite);
		const saved = await this.getChannelByRuntimeId(input.runtimeConversationId);
		if (!saved) throw new Error("Conversation was not saved.");
		return saved;
	}

	async updateChannel(
		id: string,
		changes: Partial<{
			initialTitle: string;
			summary: string | null;
			opening: string | null;
			lastMessage: string | null;
			lastMessageRole: "user" | "assistant" | null;
			lastMessageAt: string | null;
			lastReadAt: string | null;
			pinned: boolean;
			modelProvider: string | null;
			modelId: string | null;
			thinkingLevel: ThinkingLevel | null;
			approvalMode: ToolPolicyMode | null;
		}>,
	): Promise<ChannelSummary | undefined> {
		const { initialTitle, ...patch } = changes;
		const columns = {
			summary: "summary",
			opening: "opening",
			lastMessage: "last_message",
			lastMessageRole: "last_message_role",
			lastMessageAt: "last_message_at",
			lastReadAt: "last_read_at",
			pinned: "pinned",
			modelProvider: "model_provider",
			modelId: "model_id",
			thinkingLevel: "thinking_level",
			approvalMode: "approval_mode",
		} satisfies Record<keyof typeof patch, string>;
		const assignments: string[] = [];
		const values: (string | number | null)[] = [];
		const fields: Record<string, (typeof patch)[keyof typeof patch]> = patch;
		for (const [key, column] of Object.entries(columns)) {
			const value = fields[key];
			if (value === undefined) continue;
			assignments.push(`${column} = ?`);
			values.push(typeof value === "boolean" ? Number(value) : value);
		}
		if (patch.lastMessage !== undefined || patch.lastMessageAt !== undefined) assignments.push("archived = 0");
		if (initialTitle !== undefined) {
			for (const column of ["summary", "opening"] as const) {
				if (patch[column] !== undefined) continue;
				assignments.push(`${column} = coalesce(nullif(${column}, ''), ?)`);
				values.push(initialTitle);
			}
		}
		if (!assignments.length) return this.getChannel(id);
		const reindex =
			initialTitle !== undefined ||
			patch.summary !== undefined ||
			patch.opening !== undefined ||
			patch.lastMessage !== undefined;
		const save = async (tx: SqliteExecutor) => {
			await tx.run(
				`UPDATE tome_app_channels SET ${assignments.join(", ")}, updated_at = ? WHERE id = ?`,
				...values,
				new Date().toISOString(),
				id,
			);
			const channel = await this.getChannel(id, tx);
			if (reindex && channel)
				await tx.run("UPDATE tome_app_channels SET search_text=? WHERE id=?", channelSearchText(channel), id);
			return channel;
		};
		return reindex ? this.sqlite.transaction(save) : save(this.sqlite);
	}

	async deleteChannel(id: string, authorize?: (tx: SqliteExecutor) => Promise<void>): Promise<boolean> {
		return this.sqlite.transaction(async (tx) => {
			await authorize?.(tx);
			const count = await tx.runCounted("DELETE FROM tome_app_channels WHERE id = ?", id);
			if (!count) return false;
			await detachChannels(tx, [{ id }]);
			return true;
		});
	}

	async a2aTaskInfo(channelId: string) {
		const row = await this.sqlite.get<{ a2a_canceled: number; a2a_context_id: string | null }>(
			"SELECT a2a_canceled, a2a_context_id FROM tome_app_channels WHERE id = ? AND started_by = 'a2a'",
			channelId,
		);
		return row && { canceled: Number(row.a2a_canceled) === 1, contextId: row.a2a_context_id ?? channelId };
	}

	async markChannelA2aCanceled(channelId: string): Promise<void> {
		await this.sqlite.run(
			"UPDATE tome_app_channels SET a2a_canceled = 1, updated_at = ? WHERE id = ?",
			new Date().toISOString(),
			channelId,
		);
	}

	async #insertAttachment(tx: SqliteExecutor, input: StoredAttachment, origin?: "artifact" | "upload") {
		const { id, createdAt: now } = input;
		await tx.run(
			`INSERT INTO tome_app_attachments (id, channel_id, filename, mime_type, size_bytes, modality, disk_path, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			id,
			input.channelId,
			input.filename,
			input.mimeType,
			input.sizeBytes,
			input.modality,
			input.diskPath,
			now,
		);
		if (origin) await tx.run("INSERT INTO tome_app_file_origins VALUES(?,?)", id, origin);
	}

	async createAttachment(
		input: {
			channelId: string | null;
			origin?: "artifact" | "upload";
			filename: string;
			mimeType: string;
			sizeBytes: number;
			modality: "image" | "document";
			diskPath: string;
		},
		tx?: SqliteExecutor,
	): Promise<StoredAttachment> {
		const id = `att-${randomUUID().slice(0, 12)}`;
		const now = new Date().toISOString();
		const file = {
			id,
			channelId: input.channelId,
			filename: input.filename,
			mimeType: input.mimeType,
			sizeBytes: input.sizeBytes,
			modality: input.modality,
			url: `/api/attachments/${id}`,
			diskPath: input.diskPath,
			createdAt: now,
		};
		if (tx) await this.#insertAttachment(tx, file, input.origin);
		else await this.sqlite.transaction((db) => this.#insertAttachment(db, file, input.origin));
		return file;
	}

	async linkUpload(id: string, channelId: string): Promise<void> {
		await this.sqlite.run(
			"UPDATE tome_app_attachments SET channel_id=? WHERE id=? AND channel_id IS NULL",
			channelId,
			id,
		);
	}

	async listChatFiles(search: string, origin?: string): Promise<ChatFile[]> {
		const rows = await this.sqlite.all(
			`SELECT coalesce(o.origin,'unknown') AS origin,${attachmentFields},${chatTitle} AS chatTitle
			FROM tome_app_attachments a JOIN tome_app_channels c ON c.id=a.channel_id LEFT JOIN tome_app_file_origins o ON o.attachment=a.id
			WHERE (? IS NULL OR o.origin=?) AND (instr(lower(a.filename),lower(?)) OR instr(lower(${chatTitle}),lower(?)))
			ORDER BY a.created_at DESC,a.rowid DESC LIMIT 100`,
			origin ?? null,
			origin ?? null,
			search,
			search,
		);
		return rows.flatMap((row) => trySchema(ChatFileSchema, row).data ?? []);
	}

	async getAttachment(id: string): Promise<StoredAttachment | undefined> {
		const row = await this.sqlite.get(
			`SELECT ${attachmentFields}, a.disk_path AS diskPath FROM tome_app_attachments a WHERE a.id = ?`,
			id,
		);
		return row && trySchema(StoredAttachmentSchema, row).data;
	}

	recordAudit(
		input: Omit<AuditEvent, "id" | "createdAt">,
		executor: SqliteExecutor = this.sqlite,
	): Promise<AuditEvent> {
		return recordAudit(executor, input);
	}

	listAuditEvents(options: { agentId?: string; limit?: number } = {}): Promise<AuditEvent[]> {
		return listAuditEvents(this.sqlite, options);
	}

	getMcpServer(id: string) {
		return connections.getMcpServer(this.sqlite, id);
	}

	listMcpServersRaw(): Promise<connections.StoredMcpServer[]> {
		return connections.listMcpServersRaw(this.sqlite);
	}

	createMcpServer(input: connections.NewMcpServerRecord): Promise<McpServerConfig> {
		return this.sqlite.transaction((tx) => connections.insertMcpServer(tx, input));
	}

	updateMcpServer(id: string, patch: connections.McpServerPatch): Promise<boolean> {
		return connections.updateMcpServer(this.sqlite, id, patch);
	}

	deleteMcpServer(id: string): Promise<boolean> {
		return connections.deleteMcpServer(this.sqlite, id);
	}

	createSubagent(input: Parameters<typeof subagentStore.createSubagent>[1]) {
		return subagentStore.createSubagent(this.sqlite, input);
	}
	getSubagent(id: string) {
		return subagentStore.getSubagent(this.sqlite, id);
	}
	updateSubagent(id: string, patch: Parameters<typeof subagentStore.updateSubagent>[2]) {
		return subagentStore.updateSubagent(this.sqlite, id, patch);
	}
	listSubagents(parentChannelId?: string) {
		return subagentStore.listSubagents(this.sqlite, parentChannelId);
	}
	listActiveSubagents(parentChannelId?: string) {
		return subagentStore.listActiveSubagents(this.sqlite, parentChannelId);
	}
	listA2aPeersRaw(): Promise<connections.StoredPeer[]> {
		return connections.listA2aPeersRaw(this.sqlite);
	}

	createA2aPeer(input: connections.NewA2aPeerRecord): Promise<A2aPeerConfig> {
		return this.sqlite.transaction((tx) => connections.insertA2aPeer(tx, input));
	}

	updateA2aPeer(id: string, patch: connections.PeerPatch): Promise<boolean> {
		return connections.updateA2aPeer(this.sqlite, id, patch);
	}

	deleteA2aPeer(id: string): Promise<boolean> {
		return connections.deleteA2aPeer(this.sqlite, id);
	}

	searchGlobal(query: string, limit = 15, profile?: string | null): Promise<GlobalSearchResult> {
		return searchWorkspace(this.sqlite, query, limit, profile ? { profile } : undefined);
	}

	sensitiveInternalPaths(): string[] {
		return [
			join(this.dataDir, "master.key"),
			join(this.dataDir, "recovery.json"),
			join(this.dataDir, "tunnel.json"),
			join(this.dataDir, "machines.json"),
			deviceAccessFile(this.dataDir),
			this.ssh.path,
			this.dbPath,
			`${this.dbPath}-wal`,
			`${this.dbPath}-shm`,
			join(this.dataDir, "server.lock"),
			join(this.dataDir, "terminal-service"),
			join(this.dataDir, "owner.sqlite"),
			join(this.dataDir, "diagnostics.sqlite"),
			join(this.dataDir, "diagnostics.sqlite-journal"),
			join(this.dataDir, "browsers"),
			join(this.dataDir, "desktop-webview"),
			this.attachmentsDir,
			this.backupsDir,
		];
	}

	async close(): Promise<void> {
		this.ssh.close();
		await this.sqlite.close();
	}
}
