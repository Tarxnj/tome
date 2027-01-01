import { isRecord } from "@tome/kit/json";
import { Type } from "typebox";
import type { SqliteExecutor } from "@tome/kit/sqlite";
import { SkillStore } from "../../skills/server/skill-store.js";
import {
	insertAgent,
	insertChannel,
	ImportedChannelSchema,
	type ImportedAgent,
	type ImportedChannel,
} from "./archive-inserts.js";
import {
	AgentIdSchema,
	InstructionFilesSchema,
	ProjectDefaultsSchema,
	readSchema,
	trySchema,
	type TomeImportSummary,
	type BackupInfo,
	type Agent,
	type Skill,
	type SavedTool,
	SavedToolSchema,
	THINKING_LEVELS,
	TOOL_POLICY_MODES,
	type ThinkingLevel,
	type ToolPolicyMode,
} from "@tome/shared";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	realpathSync,
	rmdirSync,
	unlinkSync,
	type Stats,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { isPathInside, resolveCanonicalPath } from "../../../src/security.js";
import {
	TOME_STORE_ARCHIVE_FORMAT,
	type TomeStoreArchiveV1,
	exportConversationStore,
	importConversationStore,
	parseStoreArchive,
	parseStoreArchiveJsonl,
	type SqliteConversationStore,
} from "@tome/agent";
import { backupNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { type TomeDb, DEFAULT_AGENT_ID, DEFAULT_AGENT_TOOLS } from "../../../src/storage/database.js";
import { insertSavedTool, listSavedTools } from "../../authoring/server/saved-tools.js";

/** Identifies the portable JSON archive read by importTomeArchive. */
export const TOME_EXPORT_FORMAT = "tome-export-v1" as const;
const BACKUP_FILENAME_RE = /^tome-backup-[a-zA-Z0-9._-]+\.sqlite$/;

/** Portable agent, channel, skill and conversation data. Local workspace paths are excluded. */
export interface TomeExportV1 {
	format: typeof TOME_EXPORT_FORMAT;
	version: 1;
	exportedAt: string;
	storeArchive: TomeStoreArchiveV1;
	agents: Omit<ImportedAgent, "workspaceDir">[];
	savedTools?: SavedTool[];
	skills: Array<Pick<Skill, "slug" | "title" | "summary" | "instructions" | "agentIds">>;
	channels: ImportedChannel[];
}

function backupTimestampSlug(): string {
	return new Date().toISOString().replace(/[:.]/g, "-");
}

/** Write a SQLite backup and check its integrity by default. Existing files require explicit overwrite. */
export async function createVerifiedBackup(
	db: TomeDb,
	destPath?: string,
	options: { overwrite?: boolean; verify?: boolean } = {},
): Promise<BackupInfo & { path: string }> {
	mkdirSync(db.backupsDir, { recursive: true, mode: 0o700 });
	const target = destPath ? resolve(destPath) : join(db.backupsDir, `tome-backup-${backupTimestampSlug()}.sqlite`);
	if (destPath) {
		const path = resolveCanonicalPath(target);
		const reserved = [
			...db.sensitiveInternalPaths(),
			join(db.dataDir, ".tome-data"),
			join(db.dataDir, ".tome-copy-root"),
		];
		if (reserved.some((file) => file !== db.backupsDir && isPathInside(path, file)))
			throw new Error("Choose a backup destination outside protected workspace files.");
	}
	const result = await backupNodeSqliteDatabase(db.sqlite, target, {
		overwrite: options.overwrite ?? false,
		verifyIntegrity: options.verify ?? true,
	});
	return {
		filename: basename(result.path),
		path: result.path,
		bytes: result.bytes,
		createdAt: new Date().toISOString(),
		integrityOk: result.integrityOk,
	};
}

/** List the SQLite backups available in this workspace. */
export function listBackups(db: TomeDb): BackupInfo[] {
	if (!existsSync(db.backupsDir)) return [];
	const rootCanonical = realpathSync(resolve(db.backupsDir));
	const items: BackupInfo[] = [];
	for (const entry of readdirSync(rootCanonical, { withFileTypes: true })) {
		if (!BACKUP_FILENAME_RE.test(entry.name) || entry.isSymbolicLink()) continue;
		const full = join(rootCanonical, entry.name);
		const st = lstatSync(full, { throwIfNoEntry: false });
		if (!st?.isFile() || st.nlink !== 1) continue;
		items.push({
			filename: entry.name,
			bytes: st.size,
			createdAt: st.mtime.toISOString(),
		});
	}
	items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.filename.localeCompare(a.filename));
	return items;
}

/** Resolve a recognized backup filename inside the workspace backup directory. */
export function resolveSafeBackupPath(db: TomeDb, filename: string): string {
	if (!BACKUP_FILENAME_RE.test(filename)) {
		throw new Error("Invalid backup filename.");
	}
	// Canonicalize the directory only. Following the leaf could delete a different snapshot.
	const candidate = join(realpathSync(db.backupsDir), filename);
	const info = lstatSync(candidate, { throwIfNoEntry: false });
	if (info && (info.isSymbolicLink() || (info.isFile() && info.nlink !== 1))) {
		throw new Error("Invalid backup filename.");
	}
	return candidate;
}

/** Remove a named workspace backup. Return whether a file was removed. */
export function deleteBackupFile(db: TomeDb, filename: string): boolean {
	const filePath = resolveSafeBackupPath(db, filename);
	if (!lstatSync(filePath, { throwIfNoEntry: false })?.isFile()) return false;
	unlinkSync(filePath);
	return true;
}

function checkWorkspaceHistory(
	archive: TomeStoreArchiveV1,
	channels: readonly Pick<ImportedChannel, "runtimeConversationId">[],
) {
	const ids = new Set<number>();
	for (const { conversation, entries } of archive.conversations) {
		if (
			Number.isNaN(new Date(conversation.createdAt).getTime()) ||
			entries.some((entry) => Number.isNaN(new Date(entry.timestamp).getTime()))
		)
			throw new Error(`Invalid timestamp in archive conversation ${conversation.id}.`);
		ids.add(conversation.id);
	}
	for (const { runtimeConversationId: id } of channels) {
		if (!ids.has(id)) throw new Error(`Missing archive conversation ${id} for chat.`);
	}
}

/** Collect portable workspace records and conversation history into a versioned object. */
export async function exportTomeArchive(db: TomeDb, store: SqliteConversationStore): Promise<TomeExportV1> {
	const [storeArchive, agents, skills, channels, savedTools] = await Promise.all([
		exportConversationStore(store, { stateNamespaces: ["workspace.context"] }),
		db.listAgents(true),
		db.skills.list(),
		db.listChannels(),
		listSavedTools(db.sqlite),
	]);
	checkWorkspaceHistory(storeArchive, channels);

	return {
		format: TOME_EXPORT_FORMAT,
		version: 1,
		exportedAt: new Date().toISOString(),
		storeArchive,
		agents: agents.map((b: Agent) => ({
			id: b.id,
			kind: b.kind,
			...(b.ownerProfileId && { ownerProfileId: b.ownerProfileId }),
			name: b.name,
			title: b.title,
			roleDescription: b.roleDescription,
			instructions: b.instructions,
			...(b.instructionFiles && { instructionFiles: b.instructionFiles }),
			avatarSeed: b.avatarSeed,
			provider: b.provider,
			modelId: b.modelId,
			thinkingLevel: b.thinkingLevel,
			toolPolicy: b.toolPolicy,
			enabledTools: b.enabledTools,
			...(b.defaults !== undefined && { defaults: b.defaults }),
			...(b.projectMachine !== undefined && { projectMachine: b.projectMachine }),
			a2aExposed: b.a2aExposed,
			allowSubagents: b.allowSubagents,
			allowDelegation: b.allowDelegation,
			pinned: b.pinned,
			hidden: b.hidden,
			paused: b.paused,
			builtIn: b.builtIn,
		})),
		savedTools,
		skills: skills.map((s) => ({
			slug: s.slug,
			title: s.title,
			summary: s.summary,
			instructions: s.instructions,
			agentIds: s.agentIds,
		})),
		channels: channels.map((c) => ({
			id: c.id,
			runtimeConversationId: c.runtimeConversationId,
			agentId: c.agentId,
			profileId: c.profileId,
			name: c.name,
			summary: c.summary,
			opening: c.opening,
			lastMessage: c.lastMessage,
			lastMessageRole: c.lastMessageRole,
			lastMessageAt: c.lastMessageAt,
			pinned: c.pinned,
			...(c.archived && { archived: true }),
			startedBy: c.startedBy,
			modelProvider: c.modelProvider,
			modelId: c.modelId,
			thinkingLevel: c.thinkingLevel,
			approvalMode: c.approvalMode,
		})),
	};
}

function asThinkingLevel(value: unknown): ThinkingLevel | null {
	return THINKING_LEVELS.find((level) => level === value) ?? null;
}

function asToolPolicy(value: unknown): ToolPolicyMode {
	return TOOL_POLICY_MODES.find((mode) => mode === value) ?? "ask_destructive";
}

const archivedChannels = Type.Array(
	Type.Object({
		...Type.Partial(ImportedChannelSchema).properties,
		runtimeConversationId: Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	}),
);

function records(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.filter(isRecord) : [];
}

function archiveRecords(storeArchive: TomeStoreArchiveV1, input?: Record<string, unknown>) {
	const metadata = trySchema(archivedChannels, input?.channels === undefined ? [] : input.channels);
	if (!metadata.success) throw new Error("Invalid channel metadata in archive.", { cause: metadata.error });
	checkWorkspaceHistory(storeArchive, metadata.data);
	const channels = new Map<number, Partial<ImportedChannel>>();
	for (const item of metadata.data) {
		const id = item.runtimeConversationId;
		if (channels.has(id)) throw new Error(`Duplicate chat assignment for conversation ${id}.`);
		channels.set(id, item);
	}
	return {
		storeArchive,
		standalone: !input,
		channels,
		agents: records(input?.agents),
		skills: records(input?.skills),
		savedTools: records(input?.savedTools),
	};
}

function parseRawPayload(raw: unknown): ReturnType<typeof archiveRecords> {
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed) throw new Error("Archive payload is empty.");
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			return archiveRecords(parseStoreArchiveJsonl(trimmed));
		}
		return parseRawPayload(parsed);
	}
	if (!isRecord(raw)) throw new Error("Unsupported archive payload.");
	if (raw.format === TOME_EXPORT_FORMAT && raw.version === 1) {
		if (!isRecord(raw.storeArchive)) throw new Error("Agent export archive is missing storeArchive.");
		return archiveRecords(parseStoreArchive(JSON.stringify(raw.storeArchive)), raw);
	}
	if (raw.format === TOME_STORE_ARCHIVE_FORMAT && raw.version === 1) {
		return archiveRecords(parseStoreArchive(JSON.stringify(raw)));
	}
	throw new Error("Unrecognized archive format. Expected tome-export-v1 or tome-store-archive-v1.");
}

function bindArchive(data: ReturnType<typeof archiveRecords>, current: Agent[], workspacesDir: string) {
	const agents = new Map<string, ImportedAgent>(current.map((agent) => [agent.id, agent]));
	const knownIds = new Map([...agents.keys()].map((id) => [id.toLowerCase(), id]));
	const occupied = new Set([...agents.values()].map((agent) => resolve(agent.workspaceDir).toLowerCase()));
	const assigned = new Set<string>();
	const resolveImportedAgentId = (id: unknown) => (typeof id === "string" && agents.has(id) ? id : null);
	const pending: ImportedAgent[] = [];
	for (const agent of data.agents.toSorted((a, b) => Number(b.kind === "profile") - Number(a.kind === "profile"))) {
		if (typeof agent.id !== "string" || !agent.id.trim() || typeof agent.name !== "string" || !agent.name.trim()) {
			continue;
		}
		const id = agent.id;
		if (id === "." || id === "..") continue;
		const folder = id.toLowerCase();
		if (
			id.length > 64 ||
			!trySchema(AgentIdSchema, id).success ||
			assigned.has(folder) ||
			(knownIds.has(folder) && knownIds.get(folder) !== id)
		)
			throw new Error("Invalid or duplicate agent ID in archive.");
		assigned.add(folder);
		const kind = id === DEFAULT_AGENT_ID || agent.kind === "profile" ? "profile" : "project";
		const ownerProfileId = agent.ownerProfileId;
		if (
			ownerProfileId != null &&
			(kind !== "project" || typeof ownerProfileId !== "string" || agents.get(ownerProfileId)?.kind !== "profile")
		)
			throw new Error("Missing owner profile for imported project.");
		const existing = agents.get(id);
		if (existing) {
			if (existing.kind !== kind || (ownerProfileId != null && existing.ownerProfileId !== ownerProfileId))
				throw new Error("Agent assignment differs from the current workspace.");
			continue;
		}
		const workspaceDir = join(workspacesDir, id);
		if (occupied.has(workspaceDir.toLowerCase()))
			throw new Error("The imported agent needs a separate workspace folder.");
		const imported: ImportedAgent = {
			id,
			name: agent.name.slice(0, 80),
			title: typeof agent.title === "string" ? agent.title.slice(0, 160) : "",
			roleDescription: typeof agent.roleDescription === "string" ? agent.roleDescription.slice(0, 500) : "",
			instructions: typeof agent.instructions === "string" ? agent.instructions.slice(0, 12_000) : "",
			avatarSeed:
				typeof agent.avatarSeed === "string" && agent.avatarSeed.trim() ? agent.avatarSeed.slice(0, 80) : id,
			provider: typeof agent.provider === "string" ? agent.provider : null,
			modelId: typeof agent.modelId === "string" ? agent.modelId : null,
			thinkingLevel: asThinkingLevel(agent.thinkingLevel),
			workspaceDir,
			toolPolicy: asToolPolicy(agent.toolPolicy),
			...(agent.defaults != null && { defaults: readSchema(ProjectDefaultsSchema, agent.defaults) }),
			...(agent.instructionFiles != null && {
				instructionFiles:
					agent.instructionFiles === "parents"
						? "workspace"
						: readSchema(InstructionFilesSchema, agent.instructionFiles),
			}),
			...(typeof agent.projectMachine === "string" && { projectMachine: agent.projectMachine }),
			enabledTools: Array.isArray(agent.enabledTools)
				? agent.enabledTools.filter((t): t is string => typeof t === "string")
				: DEFAULT_AGENT_TOOLS,
			a2aExposed: agent.a2aExposed !== false,
			allowSubagents: agent.allowSubagents !== false,
			allowDelegation: agent.allowDelegation !== false,
			pinned: Boolean(agent.pinned),
			hidden: Boolean(agent.hidden),
			paused: Boolean(agent.paused),
			...(ownerProfileId != null && { ownerProfileId }),
			builtIn: id === DEFAULT_AGENT_ID,
			kind,
		};
		agents.set(id, imported);
		pending.push(imported);
	}

	// Resolve every chat binding before inserting a project, a saved tool or any history.
	const channels = data.storeArchive.conversations.map(({ conversation }) => {
		const meta = data.channels.get(conversation.id);
		const agent = agents.get(meta?.agentId ?? DEFAULT_AGENT_ID);
		if (!agent) throw new Error("Missing agent for imported conversation.");
		const profileId = resolveImportedAgentId(
			meta?.profileId ?? (agent.kind === "profile" ? agent.id : DEFAULT_AGENT_ID),
		);
		if (
			!profileId ||
			agents.get(profileId)?.kind !== "profile" ||
			(agent.kind === "profile" && agent.id !== profileId)
		)
			throw new Error("Missing profile for imported conversation.");
		const lastMessageAt = meta?.lastMessageAt ?? new Date(conversation.createdAt).toISOString();
		return { conversation, meta, agent, profileId, lastMessageAt };
	});

	return { pending, channels, resolveImportedAgentId };
}

/** Import into the workspace's own conversation store. Custom tool writers must use the supplied transaction. */
export async function importTomeArchive(
	db: TomeDb,
	store: SqliteConversationStore,
	raw: unknown,
	options: { verifyChecksum?: boolean; importTool?: (tool: SavedTool, sql: SqliteExecutor) => Promise<boolean> } = {},
): Promise<TomeImportSummary> {
	const data = parseRawPayload(raw);
	const created = new Map<string, Stats>();
	try {
		return await store.transaction(async ({ store, sql }) => {
			const source = await sql.get<{ file: string }>("SELECT file FROM pragma_database_list WHERE name='main'");
			if (source?.file !== db.dbPath) throw new Error("Choose the workspace's own conversation store.");
			const { pending, channels, resolveImportedAgentId } = bindArchive(
				data,
				await db.listAgents(true, sql),
				db.workspacesDir,
			);
			let agentsImported = 0;
			let skillsImported = 0;
			let savedToolsImported = 0;
			let channelsImported = 0;
			const res = await importConversationStore(store, data.storeArchive, {
				verifyChecksum: options.verifyChecksum ?? true,
			});
			for (const agent of pending) {
				if (await insertAgent(sql, agent)) agentsImported++;
			}

			const importTool = options.importTool ?? ((tool: SavedTool) => insertSavedTool(sql, tool));
			for (const item of data.savedTools) {
				const parsedTool = trySchema(SavedToolSchema, item);
				if (!parsedTool.success) continue;
				const owner = resolveImportedAgentId(parsedTool.data.agentId);
				if (owner && (await importTool(parsedTool.data, sql))) savedToolsImported++;
			}
			const skills = new SkillStore(sql);
			for (const skill of data.skills) {
				if (
					typeof skill.slug !== "string" ||
					!/^[a-z0-9][a-z0-9-]{1,39}$/.test(skill.slug) ||
					typeof skill.title !== "string" ||
					!skill.title.trim() ||
					typeof skill.instructions !== "string" ||
					!skill.instructions.trim()
				) {
					continue;
				}
				if (!Array.isArray(skill.agentIds)) continue;
				const agentIds = skill.agentIds.map(resolveImportedAgentId).filter((id): id is string => id !== null);
				if (skill.agentIds.length && !agentIds.length) continue;
				if (!(await skills.get(skill.slug))) {
					await skills.upsert({
						slug: skill.slug,
						title: skill.title.slice(0, 80),
						summary: typeof skill.summary === "string" ? skill.summary.slice(0, 240) : "",
						instructions: skill.instructions.slice(0, 16_000),
						agentIds,
					});
					skillsImported++;
				}
			}

			for (const { conversation, meta, agent, profileId, lastMessageAt } of channels) {
				const mapped = res.idMap[String(conversation.id)];
				if (!mapped) continue;
				const inserted = await insertChannel(sql, {
					profileId,
					id: meta?.id || `ch-imp-${mapped}`,
					runtimeConversationId: mapped,
					agentId: agent.id,
					name: meta?.name || agent.name,
					summary: data.standalone ? `Imported conversation #${conversation.id}` : (meta?.summary ?? null),
					opening: meta?.opening ?? null,
					lastMessage: meta?.lastMessage ?? null,
					lastMessageRole: meta?.lastMessageRole ?? null,
					lastMessageAt,
					pinned: Boolean(meta?.pinned),
					archived: Boolean(meta?.archived),
					startedBy: meta?.startedBy ?? "user",
					modelProvider: meta?.modelProvider ?? null,
					modelId: meta?.modelId ?? null,
					thinkingLevel: meta?.thinkingLevel ?? null,
					approvalMode: meta?.approvalMode ?? null,
				});
				if (inserted) channelsImported++;
			}

			// Only prepare new folders after all the rows have been written.
			for (const { workspaceDir } of pending) {
				const existing = lstatSync(workspaceDir, { throwIfNoEntry: false });
				if (!existing) {
					mkdirSync(workspaceDir, { mode: 0o700 });
					created.set(workspaceDir, lstatSync(workspaceDir));
				} else if (!existing.isDirectory())
					throw new Error("The imported agent needs a separate workspace folder.");
			}

			return {
				conversationsImported: res.importedConversations,
				entriesImported: res.importedEntries,
				agentsImported,
				skillsImported,
				savedToolsImported,
				channelsImported,
			};
		});
	} catch (error) {
		for (const [dir, prior] of created) {
			try {
				// A concurrent import in the same SQLite batch may have committed this directory.
				if (await db.sqlite.get("SELECT 1 FROM tome_app_agents WHERE workspace_dir = ?", dir)) continue;
				const current = lstatSync(dir, { throwIfNoEntry: false });
				if (current?.dev === prior.dev && current.ino === prior.ino) rmdirSync(dir);
			} catch (cleanup) {
				process.emitWarning(`Could not remove the empty import folder: ${String(cleanup)}`);
			}
		}
		throw error;
	}
}
