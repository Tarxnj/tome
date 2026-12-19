import type { SqliteDatabase } from "@tome/core/sqlite";
import type { Skill, CreateSkillInput } from "@tome/shared";
import { decodeSkill } from "../../../src/storage/database-records.js";
export class SkillStore {
	readonly #sqlite: SqliteDatabase;
	constructor(sqlite: SqliteDatabase) {
		this.#sqlite = sqlite;
	}
	async list(): Promise<Skill[]> {
		const rows = await this.#sqlite.all<Record<string, unknown>>("SELECT * FROM tome_app_skills ORDER BY title ASC");
		return rows.map(decodeSkill);
	}

	async hasDiscoverable(agentId: string) {
		return Boolean(
			await this.#sqlite.get(
				`SELECT 1 FROM tome_app_project_skills WHERE agent=?
 UNION ALL SELECT 1 FROM tome_app_skills WHERE discoverable=1
 AND (json_array_length(agent_ids_json)=0 OR EXISTS (SELECT 1 FROM json_each(agent_ids_json) WHERE value=?)) LIMIT 1`,
				agentId,
				agentId,
			),
		);
	}
	async discoverable(agentId: string) {
		return this.#sqlite.all<Pick<Skill, "slug" | "title" | "summary">>(
			`SELECT slug,title,summary FROM tome_app_skills WHERE discoverable=1
			 AND (json_array_length(agent_ids_json)=0 OR EXISTS (SELECT 1 FROM json_each(agent_ids_json) WHERE value=?))
			 ORDER BY slug`,
			agentId,
		);
	}

	async get(slug: string): Promise<Skill | undefined> {
		const row = await this.#sqlite.get<Record<string, unknown>>("SELECT * FROM tome_app_skills WHERE slug = ?", slug);
		return row && decodeSkill(row);
	}

	async upsert(input: CreateSkillInput, ownerAgentId?: string): Promise<Skill> {
		const now = new Date().toISOString();
		const agentIds = JSON.stringify(ownerAgentId === undefined ? input.agentIds : [ownerAgentId]);
		const row = await this.#sqlite.get<Record<string, unknown>>(
			`INSERT INTO tome_app_skills (slug, title, summary, instructions, agent_ids_json, discoverable, share_with_peers, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(slug) DO UPDATE SET title = excluded.title, summary = excluded.summary,
				instructions = excluded.instructions, agent_ids_json = excluded.agent_ids_json, updated_at = excluded.updated_at,
			 discoverable = excluded.discoverable, share_with_peers = excluded.share_with_peers
			 WHERE ? IS NULL OR (tome_app_skills.agent_ids_json = excluded.agent_ids_json
			 AND tome_app_skills.discoverable=0 AND tome_app_skills.share_with_peers=0) RETURNING *`,
			input.slug,
			input.title,
			input.summary,
			input.instructions,
			agentIds,
			Number(ownerAgentId === undefined && input.discoverable === true),
			Number(ownerAgentId === undefined && input.shareWithPeers === true),
			now,
			now,
			ownerAgentId ?? null,
		);
		if (!row) throw new Error("This skill name is in use. Choose a different name.");
		return decodeSkill(row);
	}

	async delete(slug: string): Promise<boolean> {
		return (await this.#sqlite.runCounted("DELETE FROM tome_app_skills WHERE slug = ?", slug)) > 0;
	}
}
