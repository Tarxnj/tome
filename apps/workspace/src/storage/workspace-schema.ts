import { initializeGuideProgress } from "../../plugins/home/server/guide-progress.js";
import { initializePromptHistory } from "../../plugins/chat/server/prompt-history.js";
import { initializeSettingPreferences } from "../../plugins/workspace/server/managed-policy.js";
import { initializePromptCache } from "../../plugins/providers/server/prompt-cache.js";
import { initializeWidgets } from "../../plugins/attachments/server/widgets.js";
import { initializeOwners, initializeOwnerSessions } from "../../plugins/devices/server/owner-schema.js";
import { initializeChatViewers, initializeSharingManagement } from "../../plugins/sharing/server/management-schema.js";
import { channelSearchText } from "../../plugins/workspace/server/search.js";
import { pairingSchema } from "@tome/kit/auth/node";
import { initializeHelperApprovals } from "../../plugins/subagents/server/subagent-store.js";
import { initializeActionGrants, initializeResourcePolicy } from "../../plugins/sharing/server/resource-policy.js";
import { initializeParticipants } from "../../plugins/sharing/server/participants.js";
import { initializeAccessScopes, initializeInheritedAccess } from "../../plugins/sharing/server/inherited-access.js";
import {
	initializeDiscussionAccess,
	initializeResourceAccess,
	initializeResourceBlocks,
	initializeTemporaryMembers,
} from "../../plugins/sharing/server/access-schema.js";
import {
	initializeBoards,
	initializeDocuments,
	initializeNoteGrants,
} from "../../plugins/notes/server/notes-schema.js";
import type { SqliteExecutor } from "@tome/kit/sqlite";

export async function initializeWorkspaceSchema(tx: SqliteExecutor): Promise<void> {
	await tx.exec(
		"CREATE TABLE IF NOT EXISTS tome_app_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)",
	);
	const current = await tx.get<{ id: number }>("SELECT id FROM tome_app_migrations ORDER BY id DESC LIMIT 1");
	if (current && (current.id < 1 || current.id > migrations.length))
		throw new Error("Unsupported workspace schema version.");
	for (const migrate of migrations.slice(current?.id ?? 0)) await migrate(tx);
	if (!(await tx.get("SELECT 1 FROM sqlite_schema WHERE name='tome_app_terminal_folders'"))) {
		// Older hosts kept no record of terminal opens. Remember the folders their chats can still reach.
		await tx.exec(`CREATE TABLE tome_app_terminal_folders (
			channel TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
			folder TEXT NOT NULL,
			PRIMARY KEY (channel, folder)
		) WITHOUT ROWID;
		INSERT INTO tome_app_terminal_folders
			SELECT c.id, a.workspace_dir FROM tome_app_channels c JOIN tome_app_agents a ON a.id=c.agent_id
			WHERE NOT EXISTS (SELECT 1 FROM tome_app_checkouts WHERE channel=c.id);`);
	}
}

const migrations = [
	initializeWorkspace,
	initializeDiscussionAccess,
	initializeNoteGrants,
	initializeResourceAccess,
	initializeInheritedAccess,
	initializeOrigins,
	initializeMoves,
	initializeSkillVisibility,
	initializeParticipants,
	initializeProjectSkills,
	initializeWork,
	initializeResourceBlocks,
	initializeResourcePolicy,
	async (tx: SqliteExecutor) => {
		await tx.run("INSERT INTO tome_app_migrations VALUES(14,'agent-memory',?)", new Date().toISOString());
	},
	initializeActionGrants,
	initializeTemporaryMembers,
	initializeMachineAccess,
	initializeAccessScopes,
	initializeProfiles,
	initializeWithdrawals,
	initializeDocuments,
	initializeMcpFolders,
	initializeHelperApprovals,
	initializeAccountModels,
	initializeChannelSearch,
	initializeDeviceConfirmation,
	initializeWidgets,
	initializePromptCache,
	initializeSettingPreferences,
	initializePromptHistory,
	initializeSharingManagement,
	initializeOwners,
	initializeDeviceAdministration,
	initializeScriptLimits,
	initializePluginPreferences,
	initializeSshPermissions,
	initializeChatViewers,
	initializeChatArchive,
	initializeInstructionFiles,
	initializeOwnerSessions,
	initializeGuideProgress,
	initializeBoards,
	async (tx: SqliteExecutor) => {
		await tx.exec("DROP TABLE IF EXISTS tome_app_agent_memory");
		await tx.run("INSERT INTO tome_app_migrations VALUES(43,'retire-agent-memory',?)", new Date().toISOString());
	},
	async (tx: SqliteExecutor) => {
		await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_preferences (
			owner TEXT REFERENCES tome_app_workspace_owners(id) ON DELETE CASCADE,
			revision INTEGER NOT NULL, settings TEXT NOT NULL CHECK(json_valid(settings)),
			photo BLOB, photo_type TEXT, photo_id TEXT, photo_hash TEXT
		);
		CREATE UNIQUE INDEX IF NOT EXISTS tome_app_preferences_owner ON tome_app_preferences(coalesce(owner,''));`);
		await tx.run("INSERT INTO tome_app_migrations VALUES(44,'interface-preferences',?)", new Date().toISOString());
	},
];

async function initializeInstructionFiles(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_agents') WHERE name='instruction_files'")))
		await tx.exec(
			"ALTER TABLE tome_app_agents ADD COLUMN instruction_files TEXT CHECK(instruction_files IN ('off','root','workspace','parents'))",
		);
	await tx.run("INSERT INTO tome_app_migrations VALUES(39,'instruction-files',?)", new Date().toISOString());
}

async function initializeChatArchive(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_channels') WHERE name='archived'")))
		await tx.exec(
			"ALTER TABLE tome_app_channels ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1))",
		);
	await tx.run("INSERT INTO tome_app_migrations VALUES(38,'chat-archive',?)", new Date().toISOString());
}

async function initializeSshPermissions(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_ssh_work') WHERE name='access'")))
		await tx.exec("ALTER TABLE tome_app_ssh_work ADD COLUMN access TEXT CHECK(access IS NULL OR json_valid(access))");
	await tx.run("INSERT INTO tome_app_migrations VALUES(36,'ssh-permissions',?)", new Date().toISOString());
}

async function initializePluginPreferences(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_plugin_preferences(
		plugin TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)),
		PRIMARY KEY(plugin,field))`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(35,'plugin-preferences',?)", new Date().toISOString());
}

async function initializeScriptLimits(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_settings') WHERE name='code_seconds'")))
		await tx.exec(
			"ALTER TABLE tome_app_settings ADD COLUMN code_seconds INTEGER NOT NULL DEFAULT 30 CHECK(code_seconds BETWEEN 1 AND 600)",
		);
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_settings') WHERE name='code_memory_mib'")))
		await tx.exec(
			"ALTER TABLE tome_app_settings ADD COLUMN code_memory_mib INTEGER NOT NULL DEFAULT 64 CHECK(code_memory_mib BETWEEN 8 AND 256)",
		);
	await tx.run("INSERT INTO tome_app_migrations VALUES(34,'script-limits',?)", new Date().toISOString());
}

async function initializeDeviceAdministration(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_devices') WHERE name='administration'")))
		await tx.exec(
			"ALTER TABLE tome_app_devices ADD COLUMN administration INTEGER NOT NULL DEFAULT 0 CHECK(administration IN (0,1))",
		);
	await tx.run("INSERT INTO tome_app_migrations VALUES(33,'device-administration',?)", new Date().toISOString());
}

async function initializeDeviceConfirmation(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_devices') WHERE name='pending_until'")))
		await tx.exec("ALTER TABLE tome_app_devices ADD COLUMN pending_until INTEGER");
	await tx.run("INSERT INTO tome_app_migrations VALUES(26,'device-confirmation',?)", new Date().toISOString());
}

async function initializeChannelSearch(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_channels') WHERE name='search_text'"))) {
		await tx.exec("ALTER TABLE tome_app_channels ADD COLUMN search_text TEXT");
		let cursor = 0;
		for (;;) {
			const chats = await tx.all<Parameters<typeof channelSearchText>[0] & { rowid: number }>(
				"SELECT rowid,name,summary,opening,last_message AS lastMessage FROM tome_app_channels WHERE rowid>? ORDER BY rowid LIMIT 512",
				cursor,
			);
			if (!chats.length) break;
			for (const chat of chats) {
				await tx.run(
					"UPDATE tome_app_channels SET search_text=? WHERE rowid=?",
					channelSearchText(chat),
					chat.rowid,
				);
				cursor = chat.rowid;
			}
		}
	}
	await tx.exec(
		"CREATE INDEX IF NOT EXISTS tome_app_files_recent ON tome_app_attachments(created_at) WHERE channel_id IS NOT NULL",
	);
	await tx.run("INSERT INTO tome_app_migrations VALUES(25,'channel-search',?)", new Date().toISOString());
}

async function initializeAccountModels(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_credentials') WHERE name='catalog_enc'")))
		await tx.exec("ALTER TABLE tome_app_credentials ADD COLUMN catalog_enc TEXT");
	await tx.run("INSERT INTO tome_app_migrations VALUES(24,'account-models',?)", new Date().toISOString());
}

async function initializeMcpFolders(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_mcp_servers') WHERE name='cwd'")))
		await tx.exec("ALTER TABLE tome_app_mcp_servers ADD COLUMN cwd TEXT");
	await tx.run("INSERT INTO tome_app_migrations VALUES(22,'app-working-folders',?)", new Date().toISOString());
}

async function initializeWithdrawals(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_withdrawals (
		channel_id TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
		submission_id INTEGER NOT NULL,
		PRIMARY KEY (channel_id, submission_id)
	) WITHOUT ROWID`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(20,'withdrawals',?)", new Date().toISOString());
}

async function initializeWorkspace(tx: SqliteExecutor) {
	await tx.exec(`
		CREATE TABLE tome_app_credentials (
			provider_id TEXT PRIMARY KEY,
			credential_type TEXT NOT NULL,
			payload_enc TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE tome_app_custom_providers (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			base_url TEXT NOT NULL,
			api_key_enc TEXT,
			default_model TEXT NOT NULL,
			models_json TEXT NOT NULL,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE tome_app_settings (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			user_name TEXT NOT NULL,
			ask_first INTEGER NOT NULL DEFAULT 0,
			default_workspace_dir TEXT NOT NULL,
			theme TEXT NOT NULL DEFAULT 'dark',
			conversation_view TEXT NOT NULL DEFAULT 'detailed',
			onboarding_completed INTEGER NOT NULL DEFAULT 0,
			default_provider TEXT,
			default_model TEXT,
			default_thinking TEXT NOT NULL DEFAULT 'medium'
		);

		CREATE TABLE tome_app_agents (
			id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			title TEXT NOT NULL DEFAULT '',
			role_description TEXT NOT NULL DEFAULT '',
			instructions TEXT NOT NULL DEFAULT '',
			avatar_seed TEXT NOT NULL,
			provider TEXT,
			model_id TEXT,
			thinking_level TEXT,
			workspace_dir TEXT NOT NULL,
			tool_policy TEXT NOT NULL DEFAULT 'ask_destructive',
			enabled_tools_json TEXT NOT NULL,
			pinned INTEGER NOT NULL DEFAULT 0,
			hidden INTEGER NOT NULL DEFAULT 0,
			paused INTEGER NOT NULL DEFAULT 0,
			built_in INTEGER NOT NULL DEFAULT 0,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			a2a_exposed INTEGER NOT NULL DEFAULT 1,
			allow_subagents INTEGER NOT NULL DEFAULT 1,
			allow_delegation INTEGER NOT NULL DEFAULT 1,
			project_machine TEXT,
			defaults_json TEXT
		);

		CREATE TABLE tome_app_channels (
			id TEXT PRIMARY KEY,
			runtime_conversation_id INTEGER NOT NULL UNIQUE,
			agent_id TEXT NOT NULL REFERENCES tome_app_agents(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			summary TEXT,
			opening TEXT,
			last_message TEXT,
			last_message_role TEXT,
			last_message_at TEXT,
			last_read_at TEXT,
			pinned INTEGER NOT NULL DEFAULT 0,
			started_by TEXT NOT NULL DEFAULT 'user',
			model_provider TEXT,
			model_id TEXT,
			thinking_level TEXT,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			parent_channel_id TEXT,
			parent_agent_id TEXT,
			subagent_role TEXT, a2a_canceled INTEGER NOT NULL DEFAULT 0,
			approval_mode TEXT CHECK (approval_mode IN ('ask_destructive', 'ask_always', 'auto_approve')), a2a_context_id TEXT
		);

		CREATE INDEX idx_tome_app_channels_agent_id ON tome_app_channels(agent_id);

		CREATE INDEX idx_tome_app_channels_updated ON tome_app_channels(pinned DESC, updated_at DESC);

		CREATE TABLE tome_app_attachments (
			id TEXT PRIMARY KEY,
			channel_id TEXT REFERENCES tome_app_channels(id) ON DELETE SET NULL,
			filename TEXT NOT NULL,
			mime_type TEXT NOT NULL,
			size_bytes INTEGER NOT NULL,
			modality TEXT NOT NULL,
			disk_path TEXT NOT NULL,
			created_at TEXT NOT NULL
		);

		CREATE TABLE tome_app_skills (
			slug TEXT PRIMARY KEY,
			title TEXT NOT NULL,
			summary TEXT NOT NULL DEFAULT '',
			instructions TEXT NOT NULL,
			agent_ids_json TEXT NOT NULL DEFAULT '[]',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE tome_app_approval_rules (
			id TEXT PRIMARY KEY,
			agent_id TEXT NOT NULL,
			tool_name TEXT NOT NULL,
			scope_pattern TEXT NOT NULL DEFAULT '*',
			decision TEXT NOT NULL,
			created_at TEXT NOT NULL,
			scope_match TEXT NOT NULL DEFAULT 'pattern'
		);

		CREATE TABLE tome_app_approvals (
			id TEXT PRIMARY KEY,
			run_id TEXT NOT NULL,
			channel_id TEXT NOT NULL,
			agent_id TEXT NOT NULL,
			tool_call_id TEXT NOT NULL,
			tool_name TEXT NOT NULL,
			args_json TEXT NOT NULL,
			args_hash TEXT NOT NULL,
			scope TEXT NOT NULL,
			reason TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'pending',
			created_at TEXT NOT NULL,
			decided_at TEXT,
			wake_pending INTEGER NOT NULL DEFAULT 0,
			UNIQUE(run_id, tool_call_id)
		);

		CREATE INDEX idx_tome_app_approvals_status ON tome_app_approvals(status, created_at DESC);

		CREATE TABLE tome_app_audit_events (
			id TEXT PRIMARY KEY,
			agent_id TEXT,
			agent_name TEXT,
			channel_id TEXT,
			started_by TEXT NOT NULL,
			action TEXT NOT NULL,
			tool_name TEXT,
			subject TEXT NOT NULL,
			outcome TEXT NOT NULL,
			decision TEXT NOT NULL,
			created_at TEXT NOT NULL
		);

		CREATE INDEX idx_tome_app_audit_created ON tome_app_audit_events(created_at DESC);

		CREATE TABLE tome_app_mcp_servers (
			id TEXT PRIMARY KEY,
			slug TEXT NOT NULL UNIQUE,
			name TEXT NOT NULL,
			transport TEXT NOT NULL,
			command TEXT,
			args_json TEXT NOT NULL DEFAULT '[]',
			url TEXT,
			env_enc TEXT,
			enabled INTEGER NOT NULL DEFAULT 1,
			agent_ids_json TEXT NOT NULL DEFAULT '[]',
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);

		CREATE TABLE tome_app_subagents (
			id TEXT PRIMARY KEY,
			parent_channel_id TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
			child_channel_id TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
			parent_agent_id TEXT NOT NULL,
			target_agent_id TEXT NOT NULL,
			kind TEXT NOT NULL,
			role TEXT NOT NULL,
			task TEXT NOT NULL,
			read_only INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'running',
			summary TEXT,
			error TEXT,
			created_at TEXT NOT NULL,
			finished_at TEXT
		);

		CREATE INDEX idx_tome_app_subagents_parent ON tome_app_subagents(parent_channel_id, created_at DESC);

		CREATE TABLE tome_app_a2a_peers (
			id TEXT PRIMARY KEY,
			slug TEXT NOT NULL UNIQUE,
			name TEXT NOT NULL,
			url TEXT NOT NULL,
			rpc_url TEXT,
			description TEXT NOT NULL DEFAULT '',
			auth_token_enc TEXT,
			enabled INTEGER NOT NULL DEFAULT 1,
			skills_json TEXT NOT NULL DEFAULT '[]',
			status TEXT NOT NULL DEFAULT 'disconnected',
			last_error TEXT,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL,
			protocol_version TEXT
		);

		CREATE INDEX idx_tome_app_subagents_child ON tome_app_subagents(child_channel_id);

		CREATE INDEX idx_tome_app_approvals_channel ON tome_app_approvals(channel_id, status);

		CREATE INDEX idx_tome_app_approval_wakes ON tome_app_approvals (id) WHERE wake_pending = 1;

		CREATE TABLE tome_app_saved_tools (name TEXT PRIMARY KEY,
			agent_id TEXT NOT NULL REFERENCES tome_app_agents(id) ON DELETE CASCADE,
			description TEXT NOT NULL,
			code TEXT NOT NULL
		);

		${pairingSchema("tome_app_pairing")}

		CREATE TABLE tome_app_devices (id TEXT PRIMARY KEY,
			name TEXT NOT NULL,
			session_hash TEXT UNIQUE NOT NULL,
			expires INTEGER NOT NULL,
			created_at TEXT NOT NULL,
			subscription TEXT
		);

		CREATE TABLE tome_app_push_keys (id INTEGER PRIMARY KEY CHECK(id = 1),
			public_key TEXT NOT NULL,
			private_key TEXT NOT NULL
		);

		CREATE TABLE tome_app_notifications (device_id TEXT NOT NULL REFERENCES tome_app_devices(id) ON DELETE CASCADE,
			event_id TEXT NOT NULL,
			channel_id TEXT NOT NULL,
			kind TEXT NOT NULL,
			attempts INTEGER NOT NULL DEFAULT 0,
			next_attempt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(device_id, event_id)
		);

		CREATE TRIGGER tome_app_notify_approval AFTER INSERT ON tome_app_approvals WHEN NEW.status = 'pending' BEGIN
			INSERT INTO tome_app_notifications(device_id,event_id,channel_id,kind)
			SELECT id, NEW.id, NEW.channel_id, 'approval' FROM tome_app_devices WHERE subscription IS NOT NULL;
		END;

		CREATE TRIGGER tome_app_stop_approval_alert AFTER UPDATE OF status ON tome_app_approvals WHEN NEW.status != 'pending' BEGIN
			DELETE FROM tome_app_notifications WHERE event_id = NEW.id;
		END;

		CREATE TABLE tome_app_members (
			id TEXT PRIMARY KEY,
			channel_id TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
			name TEXT NOT NULL COLLATE NOCASE,
			role TEXT NOT NULL CHECK(role IN ('viewer','collaborator')),
			invite_hash TEXT UNIQUE,
			session_hash TEXT UNIQUE,
			expires INTEGER NOT NULL,
			control TEXT NOT NULL DEFAULT 'none' CHECK(control IN ('none','status','stop')),
			history TEXT NOT NULL DEFAULT 'none' CHECK(history IN ('none','answers','conversation')),
			UNIQUE(channel_id, name)
		);

		CREATE TABLE tome_app_posts (
			id INTEGER PRIMARY KEY,
			channel_id TEXT NOT NULL REFERENCES tome_app_channels(id) ON DELETE CASCADE,
			author_id TEXT NOT NULL,
			author TEXT NOT NULL,
			nonce TEXT NOT NULL,
			body TEXT NOT NULL,
			created_at TEXT NOT NULL,
			UNIQUE(channel_id, author_id, nonce)
		);

		CREATE INDEX tome_app_posts_by_channel ON tome_app_posts(channel_id, id);

		CREATE TABLE tome_app_file_grants(
			member_id TEXT NOT NULL REFERENCES tome_app_members(id) ON DELETE CASCADE,
			attachment_id TEXT NOT NULL REFERENCES tome_app_attachments(id) ON DELETE CASCADE,
			PRIMARY KEY(member_id,attachment_id)
		);

		CREATE TABLE tome_app_sharing_limits (
			project TEXT PRIMARY KEY REFERENCES tome_app_agents(id) ON DELETE CASCADE,
			posting INTEGER NOT NULL,
			history INTEGER NOT NULL,
			downloads INTEGER NOT NULL,
			stop INTEGER NOT NULL
		);

	`);
	await tx.run(
		"INSERT INTO tome_app_migrations (id,name,applied_at) VALUES (1,'workspace',?)",
		new Date().toISOString(),
	);
}

async function initializeProfiles(tx: SqliteExecutor) {
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_agents') WHERE name='kind'"))) {
		await tx.exec(`ALTER TABLE tome_app_agents ADD COLUMN kind TEXT NOT NULL DEFAULT 'project' CHECK(kind IN ('profile','project'));
 UPDATE tome_app_agents SET kind='profile' WHERE built_in=1;
 ALTER TABLE tome_app_agents ADD COLUMN owner_profile TEXT REFERENCES tome_app_agents(id) ON DELETE SET NULL;
ALTER TABLE tome_app_channels ADD COLUMN profile_id TEXT REFERENCES tome_app_agents(id);
 UPDATE tome_app_channels SET profile_id='agent-tome';
 CREATE INDEX tome_app_channels_profile ON tome_app_channels(profile_id,agent_id);`);
	}
	await tx.run("INSERT INTO tome_app_migrations VALUES(19,'profiles',?)", new Date().toISOString());
}

async function initializeMachineAccess(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_machine_access(
 access_id TEXT PRIMARY KEY, grants TEXT NOT NULL, revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tome_app_machine_chats(
 channel TEXT PRIMARY KEY REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 access_id TEXT NOT NULL REFERENCES tome_app_machine_access(access_id) ON DELETE CASCADE,
 origin TEXT NOT NULL CHECK(origin IN ('run','import')));
CREATE INDEX IF NOT EXISTS tome_app_machine_chats_owner ON tome_app_machine_chats(access_id);
CREATE TABLE IF NOT EXISTS tome_app_ssh_work(
 machine TEXT PRIMARY KEY, agents TEXT NOT NULL, revision INTEGER NOT NULL);`);
	if (!(await tx.get("SELECT 1 FROM pragma_table_info('tome_app_moves') WHERE name='destination'")))
		await tx.exec("ALTER TABLE tome_app_moves ADD COLUMN destination TEXT");
	await tx.run("INSERT INTO tome_app_migrations VALUES(17,'machine-access',?)", new Date().toISOString());
}
async function initializeWork(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_checkouts(
 channel TEXT PRIMARY KEY REFERENCES tome_app_channels(id) ON DELETE CASCADE,
 folder TEXT NOT NULL, branch TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS tome_app_verification(
 folder TEXT PRIMARY KEY, reviewed TEXT, check_id TEXT, label TEXT, revision TEXT, exit_code INTEGER, checked TEXT);`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(11,'workspace-tasks',?)", new Date().toISOString());
}
async function initializeProjectSkills(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE tome_app_project_skills(
 agent TEXT NOT NULL REFERENCES tome_app_agents(id) ON DELETE CASCADE,
 slug TEXT NOT NULL,revision TEXT NOT NULL,PRIMARY KEY(agent,slug))`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(10,'project-skills',?)", new Date().toISOString());
}

async function initializeSkillVisibility(tx: SqliteExecutor) {
	await tx.exec(`ALTER TABLE tome_app_skills ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 0;
 ALTER TABLE tome_app_skills ADD COLUMN share_with_peers INTEGER NOT NULL DEFAULT 0;
 UPDATE tome_app_agents SET enabled_tools_json=json_insert(enabled_tools_json,'$[#]','load_skill')
 WHERE EXISTS (SELECT 1 FROM json_each(enabled_tools_json) WHERE value='save_skill')
 AND NOT EXISTS (SELECT 1 FROM json_each(enabled_tools_json) WHERE value='load_skill');`);
	await tx.run("INSERT INTO tome_app_migrations VALUES(8,'skill-visibility',?)", new Date().toISOString());
}

async function initializeMoves(tx: SqliteExecutor) {
	await tx.exec(`CREATE TABLE IF NOT EXISTS tome_app_moves (
channel TEXT PRIMARY KEY REFERENCES tome_app_channels(id) ON DELETE CASCADE,
machine TEXT NOT NULL, digest TEXT NOT NULL, receipt TEXT, pending TEXT
)`);
	await tx.run(
		"INSERT INTO tome_app_migrations (id,name,applied_at) VALUES (7,'machine-transfers',?)",
		new Date().toISOString(),
	);
}

async function initializeOrigins(tx: SqliteExecutor) {
	await tx.exec(
		"CREATE TABLE IF NOT EXISTS tome_app_file_origins(attachment TEXT PRIMARY KEY REFERENCES tome_app_attachments(id) ON DELETE CASCADE, origin TEXT NOT NULL CHECK(origin IN ('artifact','upload')))",
	);
	await tx.run("INSERT INTO tome_app_migrations VALUES(6,'file-origins',?)", new Date().toISOString());
}
