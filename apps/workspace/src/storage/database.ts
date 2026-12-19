import { CustomProviderStore } from "../../plugins/providers/server/custom-provider-store.js";
import { SkillStore } from "../../plugins/skills/server/skill-store.js";
import { Type } from "typebox";
import { systemErrorCode } from "../system-error.js";
import * as subagentStore from "../../plugins/subagents/server/subagent-store.js";
import type { Checkout } from "../../plugins/git/server/checkout.js";
import { projectLineage, resolveProjects } from "../../plugins/projects/server/inheritance.js";
import { chatFolder } from "../workers/workspace-isolation.js";
import {
	applyToolChanges,
	builtins,
	type ToolChanges,
	type A2aPeerConfig,
	type ApprovalDecision,
	type ApprovalRequest,
	type ApprovalRule,
	type AttachmentSummary,
	type ChatFile,
	type AuditEvent,
	ChannelSummarySchema,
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
	requiresSingleApproval,
	readToolName,
	toolDetailSummary,
} from "@tome/shared";
import * as archive from "../../plugins/backups/server/archive-inserts.js";
import * as connections from "../../plugins/connections/server/connection-store.js";
import { decodeAgent, parseJsonStringArray, decodeChannel, decodeApproval } from "./database-records.js";
import { searchWorkspace } from "../../plugins/workspace/server/search.js";
import { bindProfile } from "../../plugins/agents/server/profile.js";
import type { CreateProfileInput } from "@tome/shared";
import { initializeWorkspaceSchema } from "./workspace-schema.js";
import { initializeMcpApprovals } from "../../plugins/approvals/server/mcp-approvals.js";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SqliteDatabase, SqliteExecutor } from "@tome/core/sqlite";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
const theme = Type.Enum(THEME_PREFERENCES);
const conversationView = Type.Enum(CONVERSATION_VIEWS);
const defaultThinking = Type.Enum(THINKING_LEVELS);
const auditOutcome = Type.Enum(["allowed", "refused", "did-not-happen"]);

export const DEFAULT_ROLE = "Answers questions, writes code, browses the web and runs commands.";
/** Stable ID of the first agent created for a workspace. */
export const DEFAULT_AGENT_ID = "agent-tome";

const MULTI_AGENT_TOOLS = [...builtins.delegation, ...builtins.connections];
/** Initial tool selection for the built-in agent. */
export const DEFAULT_AGENT_TOOLS = [
	"read",
	"write",
	"edit",
	...builtins.shell,
	"grep",
	"find",
	"ls",
	...builtins.web,
	...builtins.browser,
	...builtins.history,
	...builtins.skills,
	...builtins.tools,
	"send_file",
	...MULTI_AGENT_TOOLS,
	"codemode",
	...builtins.appearance,
];

interface StoredSettingsRow extends UserSettings {
	defaultProvider: string | null;
	defaultModel: string | null;
	defaultThinking: ThinkingLevel;
}

export interface StoredAttachment extends AttachmentSummary {
	diskPath: string;
}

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
const channelQuery = `SELECT c.*, (SELECT machine FROM tome_app_moves WHERE channel=c.id) AS moved_to,
	b.name AS agent_name, b.avatar_seed AS agent_avatar_seed
	FROM tome_app_channels c JOIN tome_app_agents b ON b.id = c.agent_id`;
const chatTitle = "coalesce(nullif(c.summary,''),nullif(c.opening,''),c.name)";

/** Owns the workspace SQLite connection and application records. */
export class TomeDb {
	readonly sqlite: SqliteDatabase;
	readonly skills: SkillStore;
	readonly customProviders: CustomProviderStore;
	readonly dataDir: string;
	readonly dbPath: string;
	readonly attachmentsDir: string;
	readonly workspacesDir: string;
	readonly backupsDir: string;

	private constructor(
		sqlite: SqliteDatabase,
		dataDir: string,
		dbPath: string,
		readonly isolateWorkspaces: boolean,
		workerId?: number,
	) {
		this.sqlite = sqlite;
		this.skills = new SkillStore(sqlite);
		this.customProviders = new CustomProviderStore(sqlite);
		this.dataDir = dataDir;
		this.dbPath = dbPath;
		this.attachmentsDir =
			isolateWorkspaces && workerId !== undefined
				? chatFolder(join(dataDir, "attachments"), workerId)
				: join(dataDir, "attachments");
		this.workspacesDir = join(dataDir, "workspaces");
		this.backupsDir = join(dataDir, "backups");
	}

	static async open(directory: string, isolateWorkspaces = false, workerId?: number): Promise<TomeDb> {
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		const dataDir = realpathSync.native(directory);
		chmodSync(dataDir, 0o700);
		mkdirSync(join(dataDir, "attachments"), { recursive: true, mode: 0o700 });
		mkdirSync(join(dataDir, "workspaces"), { recursive: true, mode: 0o700 });
		mkdirSync(join(dataDir, "backups"), { recursive: true, mode: 0o700 });
		const dbPath = join(dataDir, "tome.sqlite");
		const synchronous = process.env.TOME_SQLITE_SYNCHRONOUS ?? "NORMAL";
		if (synchronous !== "NORMAL" && synchronous !== "FULL")
			throw new Error("TOME_SQLITE_SYNCHRONOUS must be NORMAL or FULL");
		const sqlite = await openNodeSqliteDatabase(dbPath, { synchronous, groupCommit: { maxDelayMs: 0 } });
		try {
			await sqlite.exec(`
				PRAGMA busy_timeout = 5000;
				PRAGMA foreign_keys = ON;
			`);
			const db = new TomeDb(sqlite, dataDir, dbPath, isolateWorkspaces, workerId);
			await sqlite.transaction(async (tx) => {
				await initializeWorkspaceSchema(tx);
				await initializeMcpApprovals(tx);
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

	async getSettings(executor: SqliteExecutor = this.sqlite): Promise<StoredSettingsRow> {
		const row = await executor.get<{
			user_name: string;
			ask_first: number;
			default_workspace_dir: string;
			theme: string;
			conversation_view: string;
			onboarding_completed: number;
			default_provider: string | null;
			default_model: string | null;
			default_thinking: string;
		}>("SELECT * FROM tome_app_settings WHERE id = 1");
		if (!row) {
			return {
				userName: "You",
				askFirst: false,
				defaultWorkspaceDir: join(homedir(), ".tome-workspace", "workspaces", "default"),
				theme: "dark",
				conversationView: "detailed",
				onboardingCompleted: false,
				defaultProvider: null,
				defaultModel: null,
				defaultThinking: "medium",
			};
		}
		return {
			userName: row.user_name,
			askFirst: row.ask_first === 1,
			defaultWorkspaceDir: row.default_workspace_dir,
			theme: readSchema(theme, row.theme),
			conversationView: readSchema(conversationView, row.conversation_view),
			onboardingCompleted: row.onboarding_completed === 1,
			defaultProvider: row.default_provider,
			defaultModel: row.default_model,
			defaultThinking: readSchema(defaultThinking, row.default_thinking ?? "medium"),
		};
	}

	async updateSettings(patch: Partial<StoredSettingsRow>): Promise<StoredSettingsRow> {
		return this.sqlite.transaction(async (tx) => {
			const current = await this.getSettings(tx);
			const next: StoredSettingsRow = {
				...current,
				...patch,
			};
			if (patch.defaultWorkspaceDir) {
				mkdirSync(next.defaultWorkspaceDir, { recursive: true });
			}
			await tx.run(
				`UPDATE tome_app_settings SET
				user_name = ?,
				ask_first = ?,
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
				next.defaultWorkspaceDir,
				next.theme,
				next.conversationView,
				next.onboardingCompleted ? 1 : 0,
				next.defaultProvider,
				next.defaultModel,
				next.defaultThinking,
			);
			return next;
		});
	}

	async listAgents(includeHidden = false): Promise<Agent[]> {
		const rows = await this.sqlite.all<Record<string, unknown>>(
			"SELECT * FROM tome_app_agents ORDER BY pinned DESC, built_in DESC, created_at ASC",
		);
		return resolveProjects(rows.map(decodeAgent)).filter((agent) => includeHidden || !agent.hidden);
	}
	async getAgent(id: string, channelId?: string): Promise<Agent | undefined> {
		const rows = await this.sqlite.all<Record<string, unknown>>(
			`SELECT a.*, w.folder AS checkout,c.profile_id FROM (${projectLineage("single")}) l
			 JOIN tome_app_agents a ON a.id=l.ancestor
			 LEFT JOIN tome_app_channels c ON c.id=? AND c.agent_id=a.id
			 LEFT JOIN tome_app_checkouts w ON w.channel=c.id`,
			id,
			channelId ?? null,
		);
		const row = rows.find((item) => item.id === id);
		if (!row) return undefined;
		let agent = row.defaults_json
			? resolveProjects(rows.map(decodeAgent)).find((a) => a.id === id)
			: decodeAgent(row);
		if (!agent) return undefined;
		if (channelId === undefined) return agent;
		if (agent.kind === "project" && typeof row.profile_id === "string")
			agent = bindProfile(agent, await this.getAgent(row.profile_id));
		if (!this.isolateWorkspaces) {
			const folder = row.checkout;
			if (typeof folder !== "string") return agent;
			if (!folder || agent.projectMachine !== "" || !existsSync(join(folder, ".git")))
				throw new Error("The assigned worktree is unavailable.");
			return { ...agent, workspaceDir: folder };
		}
		const chat = await this.getChannel(channelId);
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
		const existing = await this.getAgent(id);
		if (!existing) return undefined;
		const link = existing.defaults;
		const { resumeDefaults, ...fields } = patch;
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
										(k) => patch[k] === undefined || patch[k] === existing[k],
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
		await this.sqlite.run(
			`UPDATE tome_app_agents SET
				name = ?, title = ?, role_description = ?, instructions = ?, avatar_seed = ?,
				provider = ?, model_id = ?, thinking_level = ?, workspace_dir = ?, tool_policy = ?,
				enabled_tools_json = COALESCE(?,enabled_tools_json), a2a_exposed = ?, allow_subagents = COALESCE(?,allow_subagents), allow_delegation = COALESCE(?,allow_delegation),
				pinned = ?, hidden = ?, paused = COALESCE(?,paused), updated_at = ?,defaults_json = ?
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
			id,
		);
		return next.defaults ? this.getAgent(id) : next;
	}

	async deleteAgent(id: string): Promise<boolean> {
		const count = await this.sqlite.runCounted("DELETE FROM tome_app_agents WHERE id = ? AND built_in = 0", id);
		return count > 0;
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
		if (options.search?.trim()) {
			const query = options.search.trim().toLowerCase();
			where.push(
				"(instr(lower(c.summary), ?) OR instr(lower(c.opening), ?) OR instr(lower(c.last_message), ?) OR instr(lower(c.name), ?))",
			);
			params.push(query, query, query, query);
		}
		const sql = `
			${channelQuery}
			${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
			ORDER BY c.pinned DESC, COALESCE(c.last_message_at, c.updated_at) DESC
		`;
		const rows = await this.sqlite.all<Record<string, unknown>>(sql, ...params);
		const busy = options.busyChannels ?? new Set<string>();
		const waiting = options.waitingApprovalChannels ?? new Set<string>();
		return rows.map((row) => decodeChannel(row, busy, waiting));
	}

	async getChannel(
		id: string,
		busyChannels: ReadonlySet<string> = new Set(),
		waitingApprovalChannels: ReadonlySet<string> = new Set(),
	): Promise<ChannelSummary | undefined> {
		const row = await this.sqlite.get<Record<string, unknown>>(`${channelQuery} WHERE c.id = ?`, id);
		return row ? decodeChannel(row, busyChannels, waitingApprovalChannels) : undefined;
	}

	async getChannelByRuntimeId(runtimeConversationId: number): Promise<ChannelSummary | undefined> {
		const row = await this.sqlite.get<Record<string, unknown>>(
			`${channelQuery} WHERE c.runtime_conversation_id = ?`,
			runtimeConversationId,
		);
		return row ? decodeChannel(row, new Set(), new Set()) : undefined;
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
			await tx.run(
				`INSERT INTO tome_app_channels (
				id, runtime_conversation_id, agent_id, profile_id, name, summary, opening,
				last_message, last_message_role, last_message_at, last_read_at,
				pinned, started_by, a2a_context_id, parent_channel_id, parent_agent_id, subagent_role,
				model_provider, model_id, thinking_level, approval_mode, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(runtime_conversation_id) DO NOTHING`,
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
			);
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
		patch: Partial<{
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
		for (const key of Object.keys(columns) as (keyof typeof columns)[]) {
			const value = patch[key];
			if (value === undefined) continue;
			assignments.push(`${columns[key]} = ?`);
			values.push(typeof value === "boolean" ? Number(value) : value);
		}
		if (assignments.length)
			await this.sqlite.run(
				`UPDATE tome_app_channels SET ${assignments.join(", ")}, updated_at = ? WHERE id = ?`,
				...values,
				new Date().toISOString(),
				id,
			);
		return this.getChannel(id);
	}

	async deleteChannel(id: string): Promise<boolean> {
		return this.sqlite.transaction(async (tx) => {
			await tx.run("UPDATE tome_app_channels SET parent_channel_id = NULL WHERE parent_channel_id = ?", id);
			await tx.run("DELETE FROM tome_app_approvals WHERE channel_id = ?", id);
			const count = await tx.runCounted("DELETE FROM tome_app_channels WHERE id = ?", id);
			return count > 0;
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

	async createAttachment(input: {
		channelId: string | null;
		origin?: "artifact" | "upload";
		filename: string;
		mimeType: string;
		sizeBytes: number;
		modality: "image" | "document";
		diskPath: string;
	}): Promise<StoredAttachment> {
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
		await this.sqlite.transaction((tx) => this.#insertAttachment(tx, file, input.origin));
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
		return this.sqlite.all<ChatFile>(
			`SELECT coalesce(o.origin,'unknown') AS origin,a.id,a.channel_id AS channelId,a.filename,a.mime_type AS mimeType,
				a.size_bytes AS sizeBytes,a.modality,('/api/attachments/' || a.id) AS url,
				a.created_at AS createdAt,${chatTitle} AS chatTitle
			FROM tome_app_attachments a JOIN tome_app_channels c ON c.id=a.channel_id LEFT JOIN tome_app_file_origins o ON o.attachment=a.id
			WHERE (? IS NULL OR o.origin=?) AND (instr(lower(a.filename),lower(?)) OR instr(lower(${chatTitle}),lower(?)))
			ORDER BY a.created_at DESC,a.rowid DESC LIMIT 100`,
			origin ?? null,
			origin ?? null,
			search,
			search,
		);
	}

	async getAttachment(id: string): Promise<StoredAttachment | undefined> {
		const row = await this.sqlite.get<Record<string, unknown>>("SELECT * FROM tome_app_attachments WHERE id = ?", id);
		if (!row) return undefined;
		return {
			id: String(row.id),
			channelId: row.channel_id ? String(row.channel_id) : null,
			filename: String(row.filename),
			mimeType: String(row.mime_type),
			sizeBytes: Number(row.size_bytes),
			modality: String(row.modality) as "image" | "document",
			url: `/api/attachments/${String(row.id)}`,
			diskPath: String(row.disk_path),
			createdAt: String(row.created_at),
		};
	}

	async listApprovalRules(): Promise<ApprovalRule[]> {
		const rows = await this.sqlite.all<Record<string, unknown>>(
			`SELECT r.*, b.name AS agent_name
			 FROM tome_app_approval_rules r
			 LEFT JOIN tome_app_agents b ON b.id = r.agent_id
			 ORDER BY r.created_at DESC`,
		);
		return rows.map(approvalRule);
	}

	async createApprovalRule(
		input: {
			agentId: string;
			toolName: string;
			scopePattern: string;
			scopeMatch?: "exact" | "pattern";
			decision: "allow" | "deny" | "ask";
		},
		executor: SqliteExecutor = this.sqlite,
	): Promise<ApprovalRule> {
		const id = `rule-${randomUUID().slice(0, 8)}`;
		const now = new Date().toISOString();
		await executor.run(
			`INSERT INTO tome_app_approval_rules (id, agent_id, tool_name, scope_pattern, scope_match, decision, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`,
			id,
			input.agentId,
			input.toolName,
			input.scopePattern || "*",
			input.scopeMatch ?? "pattern",
			input.decision,
			now,
		);
		const row = await executor.get<Record<string, unknown>>(
			`SELECT r.*, b.name AS agent_name
			 FROM tome_app_approval_rules r
			 LEFT JOIN tome_app_agents b ON b.id = r.agent_id
			 WHERE r.id = ?`,
			id,
		);
		if (!row) throw new Error("Approval rule was not saved.");
		return approvalRule(row);
	}

	async deleteApprovalRule(id: string): Promise<boolean> {
		return (await this.sqlite.runCounted("DELETE FROM tome_app_approval_rules WHERE id = ?", id)) > 0;
	}

	async getApprovalByRunCall(
		runId: string,
		toolCallId: string,
	): Promise<(ApprovalRequest & { argsHash: string }) | undefined> {
		const row = await this.sqlite.get<Record<string, unknown>>(
			`SELECT a.*, b.name AS agent_name
			 FROM tome_app_approvals a
			 LEFT JOIN tome_app_agents b ON b.id = a.agent_id
			 WHERE a.run_id = ? AND a.tool_call_id = ?`,
			runId,
			toolCallId,
		);
		if (!row) return undefined;
		const approval = decodeApproval(row);
		return {
			...approval,
			status: row.legacy_mcp === 1 ? "cancelled" : approval.status,
			argsHash: String(row.args_hash),
		};
	}

	async getApproval(id: string, executor: SqliteExecutor = this.sqlite): Promise<ApprovalRequest | undefined> {
		const row = await executor.get<Record<string, unknown>>(
			`SELECT a.*, b.name AS agent_name
			 FROM tome_app_approvals a
			 LEFT JOIN tome_app_agents b ON b.id = a.agent_id
			 WHERE a.id = ?`,
			id,
		);
		return row ? decodeApproval(row) : undefined;
	}

	async upsertPendingApproval(input: {
		runId: string;
		channelId: string;
		agentId: string;
		toolCallId: string;
		toolName: string;
		args: Record<string, unknown>;
		argsHash: string;
		scope: string;
		reason: string;
	}): Promise<{ approval: ApprovalRequest; inserted: boolean }> {
		const id = `apr-${randomUUID().slice(0, 10)}`;
		const now = new Date().toISOString();
		const inserted =
			(await this.sqlite.runCounted(
				`INSERT INTO tome_app_approvals (
					id, run_id, channel_id, agent_id, tool_call_id, tool_name,
					args_json, args_hash, scope, reason, status, created_at, decided_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL)
				ON CONFLICT(run_id, tool_call_id) DO NOTHING`,
				id,
				input.runId,
				input.channelId,
				input.agentId,
				input.toolCallId,
				input.toolName,
				JSON.stringify(input.args),
				input.argsHash,
				input.scope,
				input.reason,
				now,
			)) > 0;
		const row = await this.getApprovalByRunCall(input.runId, input.toolCallId);
		if (!row) throw new Error("Approval was not saved.");
		return { approval: row, inserted };
	}

	async decideApproval(
		id: string,
		decision: ApprovalDecision,
	): Promise<{ approval: ApprovalRequest; transitioned: boolean } | undefined> {
		return this.sqlite.transaction(async (tx) => {
			const changed = await tx.runCounted(
				"UPDATE tome_app_approvals SET status = ?, decided_at = ?, wake_pending = 1 WHERE id = ? AND status = 'pending'",
				decision,
				new Date().toISOString(),
				id,
			);
			const approval = await this.getApproval(id, tx);
			if (!approval) return undefined;
			if (!changed) return { approval, transitioned: false };
			if (requiresSingleApproval(approval.scope) && decision !== "allow_once" && decision !== "deny") {
				throw new Error("Choose Allow once or Decline for this specific request.");
			}
			if (decision === "allow_always") {
				await this.createApprovalRule(
					{
						agentId: approval.agentId,
						toolName: approval.toolName,
						scopePattern: approval.scope,
						scopeMatch: "exact",
						decision: "allow",
					},
					tx,
				);
			}
			const labels = {
				deny: "Denied by user",
				allow_always: "Approved (always)",
				allow_conversation: "Approved for conversation",
				allow_once: "Approved once",
			} satisfies Record<ApprovalDecision, string>;
			await this.recordAudit(
				{
					agentId: approval.agentId,
					agentName: approval.agentName,
					channelId: approval.channelId,
					startedBy: "user",
					action: readToolName(approval.toolName).label,
					toolName: approval.toolName,
					subject: toolDetailSummary(approval.toolName, approval.args) || approval.toolName,
					outcome: decision === "deny" ? "refused" : "allowed",
					decision: labels[decision],
				},
				tx,
			);
			return { approval, transitioned: true };
		});
	}

	async listApprovalWakes(): Promise<
		Array<{ id: string; runId: string; toolCallId: string; status: ApprovalDecision }>
	> {
		return this.sqlite.all(
			"SELECT id, run_id AS runId, tool_call_id AS toolCallId, status FROM tome_app_approvals WHERE wake_pending = 1",
		);
	}

	async acknowledgeApprovalWake(id: string): Promise<void> {
		await this.sqlite.run("UPDATE tome_app_approvals SET wake_pending = 0 WHERE id = ? AND wake_pending = 1", id);
	}

	async cancelPendingApprovalsForRun(runId: string): Promise<void> {
		await this.sqlite.run(
			`UPDATE tome_app_approvals SET status = 'cancelled', decided_at = ? WHERE run_id = ? AND status = 'pending'`,
			new Date().toISOString(),
			runId,
		);
	}

	async cancelPendingApprovalsForChannel(channelId: string): Promise<void> {
		await this.sqlite.run(
			`UPDATE tome_app_approvals SET status = 'cancelled', decided_at = ? WHERE channel_id = ? AND status = 'pending'`,
			new Date().toISOString(),
			channelId,
		);
	}

	async cancelPendingApprovalsForAgent(agentId: string): Promise<void> {
		await this.sqlite.run(
			`UPDATE tome_app_approvals SET status = 'cancelled', decided_at = ? WHERE agent_id = ? AND status = 'pending'`,
			new Date().toISOString(),
			agentId,
		);
	}

	async pendingApprovalIds(by: "channel" | "run", channelId?: string): Promise<Set<string>> {
		const column = by === "channel" ? "channel_id" : "run_id";
		const rows = await this.sqlite.all<{ id: string }>(
			`SELECT DISTINCT ${column} AS id FROM tome_app_approvals WHERE status = 'pending'${channelId ? " AND channel_id = ?" : ""}`,
			...(channelId ? [channelId] : []),
		);
		return new Set(rows.map((row) => row.id));
	}

	async listApprovals(options: { channelId?: string; status?: "pending" | "all" } = {}): Promise<ApprovalRequest[]> {
		const where: string[] = [];
		const params: string[] = [];
		if (options.channelId) {
			where.push("a.channel_id = ?");
			params.push(options.channelId);
		}
		if (options.status === "pending") {
			where.push("a.status = 'pending'");
		}
		const limitSql = options.channelId ? "" : " LIMIT 200";
		const rows = await this.sqlite.all<Record<string, unknown>>(
			`SELECT a.*, b.name AS agent_name
			 FROM tome_app_approvals a
			 LEFT JOIN tome_app_agents b ON b.id = a.agent_id
			 ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
			 ORDER BY a.created_at DESC${limitSql}`,
			...params,
		);
		return rows.map(decodeApproval);
	}

	async hasConversationAllowance(
		channelId: string,
		agentId: string,
		toolName: string,
		scope: string,
	): Promise<boolean> {
		const row = await this.sqlite.get<{ id: string }>(
			`SELECT id FROM tome_app_approvals
			 WHERE channel_id = ? AND agent_id = ? AND tool_name = ? AND status = 'allow_conversation'
			 AND scope = ? AND legacy_mcp = 0
			 LIMIT 1`,
			channelId,
			agentId,
			toolName,
			scope,
		);
		return row !== undefined;
	}

	async recordAudit(
		input: Omit<AuditEvent, "id" | "createdAt">,
		executor: SqliteExecutor = this.sqlite,
	): Promise<AuditEvent> {
		const id = `aud-${randomUUID().slice(0, 12)}`;
		const now = new Date().toISOString();
		await executor.run(
			`INSERT INTO tome_app_audit_events (
				id, agent_id, agent_name, channel_id, started_by, action, tool_name, subject, outcome, decision, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			id,
			input.agentId,
			input.agentName,
			input.channelId,
			input.startedBy,
			input.action,
			input.toolName,
			input.subject,
			input.outcome,
			input.decision,
			now,
		);
		return { id, ...input, createdAt: now };
	}

	async listAuditEvents(options: { agentId?: string; limit?: number } = {}): Promise<AuditEvent[]> {
		const rawLimit = options.limit !== undefined && Number.isFinite(options.limit) ? Math.floor(options.limit) : 200;
		const limit = Math.min(Math.max(rawLimit, 1), 1000);
		const rows = options.agentId
			? await this.sqlite.all<Record<string, unknown>>(
					"SELECT * FROM tome_app_audit_events WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?",
					options.agentId,
					limit,
				)
			: await this.sqlite.all<Record<string, unknown>>(
					"SELECT * FROM tome_app_audit_events ORDER BY created_at DESC LIMIT ?",
					limit,
				);
		return rows.map((row) => ({
			id: String(row.id),
			agentId: row.agent_id ? String(row.agent_id) : null,
			agentName: row.agent_name ? String(row.agent_name) : null,
			channelId: row.channel_id ? String(row.channel_id) : null,
			startedBy:
				row.started_by === "system"
					? "system"
					: readSchema(ChannelSummarySchema.properties.startedBy, row.started_by),
			action: String(row.action),
			toolName: row.tool_name ? String(row.tool_name) : null,
			subject: String(row.subject),
			outcome: readSchema(auditOutcome, row.outcome),
			decision: String(row.decision),
			createdAt: String(row.created_at),
		}));
	}

	listMcpServersRaw(): Promise<connections.StoredMcpServer[]> {
		return connections.listMcpServersRaw(this.sqlite);
	}

	createMcpServer(input: connections.NewMcpServerRecord): Promise<McpServerConfig> {
		return connections.createMcpServer(this.sqlite, input);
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
		return connections.createA2aPeer(this.sqlite, input);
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

	upsertAgentFromImport(input: archive.ImportedAgent): Promise<boolean> {
		return archive.insertAgent(this.sqlite, input);
	}

	upsertChannelFromImport(input: archive.ImportedChannel): Promise<boolean> {
		return archive.insertChannel(this.sqlite, input);
	}

	sensitiveInternalPaths(): string[] {
		return [
			join(this.dataDir, "master.key"),
			join(this.dataDir, "tunnel.json"),
			join(this.dataDir, "machines.json"),
			this.dbPath,
			`${this.dbPath}-wal`,
			`${this.dbPath}-shm`,
			join(this.dataDir, "server.lock"),
			join(this.dataDir, "owner.sqlite"),
			join(this.dataDir, "diagnostics.sqlite"),
			join(this.dataDir, "diagnostics.sqlite-journal"),
			join(this.dataDir, "browsers"),
			this.attachmentsDir,
			this.backupsDir,
		];
	}

	async close(): Promise<void> {
		await this.sqlite.close();
	}
}

function approvalRule(row: Record<string, unknown>): ApprovalRule {
	if (row.decision !== "allow" && row.decision !== "deny" && row.decision !== "ask")
		throw new Error("Invalid stored approval decision.");
	return {
		id: String(row.id),
		agentId: String(row.agent_id),
		agentName: row.agent_name ? String(row.agent_name) : null,
		toolName: String(row.tool_name),
		scopePattern: String(row.scope_pattern),
		scopeMatch: row.scope_match === "exact" ? "exact" : "pattern",
		...(row.legacy_mcp === 1 && { legacyMcp: true }),
		decision: row.decision,
		createdAt: String(row.created_at),
	};
}
