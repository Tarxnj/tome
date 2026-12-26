import type { SqliteDatabase } from "@tome/spine/sqlite";
import { parseJsonStringArray } from "../../../src/storage/database-records.js";
export interface CustomProviderRecord {
	id: string;
	name: string;
	baseUrl: string;
	apiKeyEnc: string | null;
	defaultModel: string;
	models: string[];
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
		return rows.map((row) => ({
			id: String(row.id),
			name: String(row.name),
			baseUrl: String(row.base_url),
			apiKeyEnc: row.api_key_enc ? String(row.api_key_enc) : null,
			defaultModel: String(row.default_model),
			models: parseJsonStringArray(row.models_json),
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		}));
	}

	async upsert(record: Omit<CustomProviderRecord, "createdAt" | "updatedAt">): Promise<CustomProviderRecord> {
		const now = new Date().toISOString();
		const row = await this.#sqlite.get<{ created_at: string }>(
			`INSERT INTO tome_app_custom_providers (id, name, base_url, api_key_enc, default_model, models_json, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(id) DO UPDATE SET
				name = excluded.name,
				base_url = excluded.base_url,
				api_key_enc = excluded.api_key_enc,
				default_model = excluded.default_model,
				models_json = excluded.models_json,
				updated_at = excluded.updated_at RETURNING created_at`,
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
		return { ...record, createdAt: row.created_at, updatedAt: now };
	}

	async delete(id: string): Promise<boolean> {
		return (await this.#sqlite.runCounted("DELETE FROM tome_app_custom_providers WHERE id = ?", id)) > 0;
	}
}
