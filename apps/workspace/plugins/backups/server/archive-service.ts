import { isRecord } from "@tome/core/json";
import { Type } from "typebox";
import { ImportedChannelSchema, type ImportedAgent, type ImportedChannel } from "./archive-inserts.js";
import {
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
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
	TOME_STORE_ARCHIVE_FORMAT,
	type TomeStoreArchiveV1,
	computeArchiveChecksum,
	exportConversationStore,
	importConversationStore,
	parseStoreArchive,
	parseStoreArchiveJsonl,
	type SqliteConversationStore,
} from "@tome/agent";
import { backupNodeSqliteDatabase } from "@tome/core/sqlite/node";
import { type TomeDb, DEFAULT_AGENT_ID, DEFAULT_AGENT_TOOLS } from "../../../src/storage/database.js";
import { insertSavedTool, listSavedTools } from "../../authoring/server/saved-tools.js";
import { isPathInside, resolveCanonicalPath } from "../../../src/security.js";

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
		if (!st?.isFile()) continue;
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
	const rootCanonical = realpathSync(resolve(db.backupsDir));
	const candidate = resolveCanonicalPath(join(rootCanonical, filename));
	if (!isPathInside(candidate, rootCanonical) || candidate === rootCanonical) {
		throw new Error("Backup path escapes backups directory.");
	}
	return candidate;
}

/** Remove a named workspace backup. Return whether a file was removed. */
export function deleteBackupFile(db: TomeDb, filename: string): boolean {
	const filePath = resolveSafeBackupPath(db, filename);
	if (!existsSync(filePath)) return false;
	const st = lstatSync(filePath);
	if (!st.isFile() || st.isSymbolicLink()) return false;
	unlinkSync(filePath);
	return true;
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

const channelFields = Type.Partial(ImportedChannelSchema);

function records(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.filter(isRecord) : [];
}

function workspaceRecords(input: Record<string, unknown>) {
	if (!isRecord(input.storeArchive)) throw new Error("Agent export archive is missing storeArchive.");
	const storeArchive = parseStoreArchive(JSON.stringify(input.storeArchive));
	const channels = new Map<number, Partial<ImportedChannel>>();
	for (const item of records(input.channels)) {
		const id = item.runtimeConversationId;
		if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0)
			throw new Error("Invalid channel conversation ID.");
		const metadata = trySchema(channelFields, item);
		if (!metadata.success)
			throw new Error(`Invalid channel metadata for conversation ${id}.`, { cause: metadata.error });
		channels.set(id, metadata.data);
	}
	return {
		storeArchive,
		channels,
		agents: records(input.agents),
		skills: records(input.skills),
		savedTools: records(input.savedTools),
	};
}

function parseRawPayload(
	raw: unknown,
): { kind: "workspace"; data: ReturnType<typeof workspaceRecords> } | { kind: "store"; archive: TomeStoreArchiveV1 } {
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!trimmed) throw new Error("Archive payload is empty.");
		let parsed: unknown;
		try {
			parsed = JSON.parse(trimmed);
		} catch {
			return { kind: "store", archive: parseStoreArchiveJsonl(trimmed) };
		}
		return parseRawPayload(parsed);
	}
	if (!isRecord(raw)) throw new Error("Unsupported archive payload.");
	if (raw.format === TOME_EXPORT_FORMAT && raw.version === 1) {
		return { kind: "workspace", data: workspaceRecords(raw) };
	}
	if (raw.format === TOME_STORE_ARCHIVE_FORMAT && raw.version === 1) {
		return { kind: "store", archive: parseStoreArchive(JSON.stringify(raw)) };
	}
	throw new Error("Unrecognized archive format. Expected tome-export-v1 or tome-store-archive-v1.");
}

/** Import a portable archive into the workspace and its conversation store. */
export async function importTomeArchive(
	db: TomeDb,
	store: SqliteConversationStore,
	raw: unknown,
	options: { verifyChecksum?: boolean; importTool?: (tool: SavedTool) => Promise<boolean> } = {},
): Promise<TomeImportSummary> {
	const parsed = parseRawPayload(raw);
	let agentsImported = 0;
	let skillsImported = 0;
	let savedToolsImported = 0;
	let channelsImported = 0;

	if (parsed.kind === "store") {
		const res = await importConversationStore(store, parsed.archive, {
			verifyChecksum: options.verifyChecksum ?? true,
		});
		const defaultAgent = await db.getAgent(DEFAULT_AGENT_ID);
		const agentName = defaultAgent?.name ?? "Agent";
		for (const archived of parsed.archive.conversations) {
			const mapped = res.idMap[String(archived.conversation.id)];
			if (!mapped) continue;
			const created = await db.upsertChannelFromImport({
				id: `ch-imp-${Number(mapped)}`,
				runtimeConversationId: Number(mapped),
				agentId: DEFAULT_AGENT_ID,
				name: agentName,
				summary: `Imported conversation #${Number(archived.conversation.id)}`,
				opening: null,
				lastMessage: null,
				lastMessageRole: null,
				lastMessageAt: new Date(archived.conversation.createdAt).toISOString(),
				pinned: false,
				startedBy: "user",
				modelProvider: null,
				modelId: null,
				thinkingLevel: null,
			});
			if (created) channelsImported++;
		}
		return {
			conversationsImported: res.importedConversations,
			entriesImported: res.importedEntries,
			agentsImported,
			skillsImported,
			savedToolsImported,
			channelsImported,
		};
	}

	const data = parsed.data;
	const { storeArchive } = data;
	if (options.verifyChecksum !== false) {
		const expected = await computeArchiveChecksum(storeArchive.conversations);
		if (storeArchive.checksum !== expected) {
			throw new Error(`Archive checksum mismatch (expected ${expected}, got ${storeArchive.checksum}).`);
		}
	}

	const validAgentIds = new Set((await db.listAgents(true)).map((b) => b.id));
	const agentIdMap = new Map<string, string>();
	for (const id of validAgentIds) agentIdMap.set(id, id);

	for (const agent of data.agents.toSorted((a, b) => Number(b.kind === "profile") - Number(a.kind === "profile"))) {
		if (typeof agent.id !== "string" || !agent.id.trim() || typeof agent.name !== "string" || !agent.name.trim()) {
			continue;
		}
		const safeId = agent.id.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
		if (!safeId || safeId === "." || safeId === "..") continue;
		const workspaceDir = join(db.workspacesDir, safeId);
		const inserted = await db.upsertAgentFromImport({
			id: safeId,
			name: agent.name.slice(0, 80),
			title: typeof agent.title === "string" ? agent.title.slice(0, 160) : "",
			roleDescription: typeof agent.roleDescription === "string" ? agent.roleDescription.slice(0, 500) : "",
			instructions: typeof agent.instructions === "string" ? agent.instructions.slice(0, 12_000) : "",
			avatarSeed:
				typeof agent.avatarSeed === "string" && agent.avatarSeed.trim() ? agent.avatarSeed.slice(0, 80) : safeId,
			provider: typeof agent.provider === "string" ? agent.provider : null,
			modelId: typeof agent.modelId === "string" ? agent.modelId : null,
			thinkingLevel: asThinkingLevel(agent.thinkingLevel),
			workspaceDir,
			toolPolicy: asToolPolicy(agent.toolPolicy),
			...(agent.defaults != null && { defaults: readSchema(ProjectDefaultsSchema, agent.defaults) }),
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
			...(typeof agent.ownerProfileId === "string" &&
				agentIdMap.has(agent.ownerProfileId) && {
					ownerProfileId: agentIdMap.get(agent.ownerProfileId) ?? DEFAULT_AGENT_ID,
				}),
			builtIn: safeId === DEFAULT_AGENT_ID,
			kind: safeId === DEFAULT_AGENT_ID || agent.kind === "profile" ? "profile" : "project",
		});
		validAgentIds.add(safeId);
		agentIdMap.set(agent.id, safeId);
		if (inserted) agentsImported++;
	}

	const resolveImportedAgentId = (rawId: unknown): string | null => {
		if (typeof rawId !== "string") return null;
		const mapped = agentIdMap.get(rawId);
		return mapped && validAgentIds.has(mapped) ? mapped : null;
	};

	const importTool = options.importTool ?? ((tool: SavedTool) => insertSavedTool(db.sqlite, tool));
	for (const item of data.savedTools) {
		const parsedTool = trySchema(SavedToolSchema, item);
		if (!parsedTool.success) continue;
		const owner = resolveImportedAgentId(parsedTool.data.agentId);
		if (owner && (await importTool({ ...parsedTool.data, agentId: owner }))) savedToolsImported++;
	}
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
		if (!(await db.skills.get(skill.slug))) {
			await db.skills.upsert({
				slug: skill.slug,
				title: skill.title.slice(0, 80),
				summary: typeof skill.summary === "string" ? skill.summary.slice(0, 240) : "",
				instructions: skill.instructions.slice(0, 16_000),
				agentIds,
			});
			skillsImported++;
		}
	}

	const res = await importConversationStore(store, storeArchive, {
		verifyChecksum: options.verifyChecksum ?? true,
	});

	for (const archived of storeArchive.conversations) {
		const mapped = res.idMap[String(archived.conversation.id)];
		if (!mapped) continue;
		const meta = data.channels.get(Number(archived.conversation.id));
		const agentId = (meta ? resolveImportedAgentId(meta.agentId) : null) ?? DEFAULT_AGENT_ID;
		const agent = await db.getAgent(agentId);
		const profileId =
			agent?.kind === "profile"
				? agent.id
				: meta?.profileId
					? resolveImportedAgentId(meta.profileId)
					: DEFAULT_AGENT_ID;
		if (!profileId || (await db.getAgent(profileId))?.kind !== "profile")
			throw new Error("Missing profile for imported conversation.");
		const created = await db.upsertChannelFromImport({
			profileId,
			id: meta?.id || `ch-imp-${Number(mapped)}`,
			runtimeConversationId: Number(mapped),
			agentId,
			name: meta?.name || agent?.name || "Agent",
			summary: meta?.summary ?? null,
			opening: meta?.opening ?? null,
			lastMessage: meta?.lastMessage ?? null,
			lastMessageRole: meta?.lastMessageRole ?? null,
			lastMessageAt: meta?.lastMessageAt ?? new Date(archived.conversation.createdAt).toISOString(),
			pinned: Boolean(meta?.pinned),
			startedBy: meta?.startedBy ?? "user",
			modelProvider: meta?.modelProvider ?? null,
			modelId: meta?.modelId ?? null,
			thinkingLevel: asThinkingLevel(meta?.thinkingLevel),
			approvalMode: meta?.approvalMode ? asToolPolicy(meta.approvalMode) : null,
		});
		if (created) channelsImported++;
	}

	return {
		conversationsImported: res.importedConversations,
		entriesImported: res.importedEntries,
		agentsImported,
		skillsImported,
		savedToolsImported,
		channelsImported,
	};
}
