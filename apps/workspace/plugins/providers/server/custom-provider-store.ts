import type { SqliteDatabase } from "@tome/spine/sqlite";
import { EndpointModelsSchema, readSchema, type EndpointModels } from "@tome/shared";
// The timestamp is also the edit version. A rapid reconnect must invalidate an open editor.
const nextTick = "COALESCE(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'), '')";

export interface CustomProviderRecord {
	id: string;
	name: string;
	baseUrl: string;
	apiKeyEnc: string | null;
	defaultModel: string;
	models: EndpointModels;
	createdAt: string;
	updatedAt: string;
}

export class CustomProviderStore {
	readonly #sqlite: SqliteDatabase;
	constructor(sqlite: SqliteDatabase) {
		this.#sqlite = sqlite;
	}
	async list(): Promise<CustomProviderRecord[]> {
		const rows = await this.#sqlite.all<Record<string, unknown>>(
			"SELECT * FROM tome_app_custom_providers ORDER BY created_at ASC",
		);
		const records: CustomProviderRecord[] = [];
		for (const row of rows) {
			try {
				records.push({
					id: String(row.id),
					name: String(row.name),
					baseUrl: String(row.base_url),
					apiKeyEnc: row.api_key_enc ? String(row.api_key_enc) : null,
					defaultModel: String(row.default_model),
					models: readSchema(EndpointModelsSchema, JSON.parse(String(row.models_json))),
					createdAt: String(row.created_at),
					updatedAt: String(row.updated_at),
				});
			} catch {
				process.emitWarning("Ignored an unreadable model list for a custom endpoint.");
			}
		}
		return records;
	}

	async upsert(record: Omit<CustomProviderRecord, "createdAt" | "updatedAt">): Promise<CustomProviderRecord> {
		const now = new Date().toISOString();
		const row = await this.#sqlite.get<{ created_at: string; updated_at: string }>(
			`INSERT INTO tome_app_custom_providers (id, name, base_url, api_key_enc, default_model, models_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET
				name = excluded.name,
				base_url = excluded.base_url,
				api_key_enc = excluded.api_key_enc,
				default_model = excluded.default_model,
				models_json = excluded.models_json,
				updated_at = MAX(excluded.updated_at, ${nextTick}) RETURNING created_at,updated_at`,
			record.id,
			record.name,
			record.baseUrl,
			record.apiKeyEnc,
			record.defaultModel,
			JSON.stringify(record.models),
			now,
			now,
		);
		if (!row) throw new Error("Custom endpoint could not be saved.");
		return { ...record, createdAt: row.created_at, updatedAt: row.updated_at };
	}

	async updateModels(id: string, version: string, models: EndpointModels) {
		const stamp = new Date().toISOString();
		return (
			(await this.#sqlite.runCounted(
				`UPDATE tome_app_custom_providers SET models_json=?,updated_at=MAX(?,${nextTick}) WHERE id=? AND updated_at=?`,
				JSON.stringify(models),
				stamp,
				id,
				version,
			)) === 1
		);
	}

	async delete(id: string): Promise<boolean> {
		return (await this.#sqlite.runCounted("DELETE FROM tome_app_custom_providers WHERE id = ?", id)) > 0;
	}
}
