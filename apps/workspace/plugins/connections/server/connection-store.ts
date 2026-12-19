import { randomUUID } from "node:crypto";
import type { SqliteExecutor } from "@tome/core/sqlite";
import { type A2aPeerConfig, type McpServerConfig, type McpEndpoint, McpEndpointSchema, trySchema } from "@tome/shared";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parseJsonStringArray } from "../../../src/storage/database-records.js";

export type NewMcpServerRecord = McpEndpoint &
	Pick<McpServerConfig, "slug" | "name" | "args" | "agentIds"> & { envEnc: string | null };
export type StoredMcpServer = NewMcpServerRecord & Pick<McpServerConfig, "id" | "enabled" | "createdAt" | "updatedAt">;
export type StoredPeer = A2aPeerConfig & { protocolVersion: "1.0" | null; rpcUrl: string; authTokenEnc: string | null };

const peerSkills = Type.Array(Type.Object({ id: Type.String(), name: Type.String(), description: Type.String() }));
const peerStatus = Type.Enum(["connected", "disconnected", "error"]);
function readEndpoint({ transport, url, command }: Record<string, unknown>): McpEndpoint {
	const parsed = trySchema(McpEndpointSchema, { transport, url, command });
	if (!parsed.success) throw new Error("Invalid connection endpoint.", { cause: parsed.error });
	return parsed.data;
}
export async function listMcpServersRaw(sqlite: SqliteExecutor): Promise<StoredMcpServer[]> {
	const rows = await sqlite.all<Record<string, unknown>>("SELECT * FROM tome_app_mcp_servers ORDER BY created_at ASC");
	return rows.map((row) => ({
		id: String(row.id),
		slug: String(row.slug),
		name: String(row.name),
		// Existing connections can retain an unused column. Only the saved transport selects the endpoint.
		...readEndpoint({
			transport: row.transport,
			command: row.transport === "stdio" ? row.command : null,
			url: row.transport === "http" ? row.url : null,
		}),
		args: parseJsonStringArray(row.args_json),
		envEnc: row.env_enc ? String(row.env_enc) : null,
		enabled: Number(row.enabled) === 1,
		agentIds: parseJsonStringArray(row.agent_ids_json),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	}));
}

export async function createMcpServer(sqlite: SqliteExecutor, input: NewMcpServerRecord): Promise<McpServerConfig> {
	const endpoint = readEndpoint(input);
	const id = `mcp-${randomUUID().slice(0, 8)}`;
	const now = new Date().toISOString();
	await sqlite.run(
		`INSERT INTO tome_app_mcp_servers (
				id, slug, name, transport, command, args_json, url, env_enc, enabled, agent_ids_json, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
		id,
		input.slug,
		input.name,
		endpoint.transport,
		endpoint.command,
		JSON.stringify(input.args),
		endpoint.url,
		input.envEnc,
		JSON.stringify(input.agentIds),
		now,
		now,
	);
	return {
		id,
		slug: input.slug,
		name: input.name,
		...endpoint,
		args: input.args,
		env: {},
		enabled: true,
		agentIds: input.agentIds,
		tools: [],
		status: "disconnected",
		lastError: null,
		createdAt: now,
		updatedAt: now,
	};
}

export type McpServerPatch = Partial<{ enabled: boolean; agentIds: string[] }>;
export async function updateMcpServer(sqlite: SqliteExecutor, id: string, patch: McpServerPatch): Promise<boolean> {
	const existing = await sqlite.get<{ enabled: number; agent_ids_json: string }>(
		"SELECT enabled, agent_ids_json FROM tome_app_mcp_servers WHERE id = ?",
		id,
	);
	if (!existing) return false;
	await sqlite.run(
		`UPDATE tome_app_mcp_servers SET enabled = ?, agent_ids_json = ?, updated_at = ? WHERE id = ?`,
		patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled,
		patch.agentIds !== undefined ? JSON.stringify(patch.agentIds) : existing.agent_ids_json,
		new Date().toISOString(),
		id,
	);
	return true;
}

export async function deleteMcpServer(sqlite: SqliteExecutor, id: string): Promise<boolean> {
	return (await sqlite.runCounted("DELETE FROM tome_app_mcp_servers WHERE id = ?", id)) > 0;
}

export async function listA2aPeersRaw(sqlite: SqliteExecutor): Promise<StoredPeer[]> {
	const rows = await sqlite.all<Record<string, unknown>>("SELECT * FROM tome_app_a2a_peers ORDER BY created_at ASC");
	return rows.map((row) => {
		let parsed: unknown;
		try {
			parsed = JSON.parse(String(row.skills_json ?? "[]"));
		} catch {
			parsed = null;
		}
		const skills = Value.Check(peerSkills, parsed) ? parsed : null;
		return {
			id: String(row.id),
			slug: String(row.slug),
			name: String(row.name),
			url: String(row.url),
			protocolVersion: row.protocol_version === "1.0" ? "1.0" : null,
			rpcUrl: row.rpc_url ? String(row.rpc_url) : String(row.url),
			description: String(row.description ?? ""),
			hasAuthToken: Boolean(row.auth_token_enc),
			authTokenEnc: row.auth_token_enc ? String(row.auth_token_enc) : null,
			enabled: Number(row.enabled) === 1,
			skills: skills ?? [],
			status: !Value.Check(peerStatus, row.status) ? "disconnected" : skills ? row.status : "error",
			lastError: !skills
				? "Saved skills are invalid. Reconnect this agent."
				: row.last_error
					? String(row.last_error)
					: null,
			createdAt: String(row.created_at),
			updatedAt: String(row.updated_at),
		};
	});
}

export type NewA2aPeerRecord = Pick<
	StoredPeer,
	"slug" | "name" | "url" | "description" | "authTokenEnc" | "skills" | "status" | "lastError"
> &
	Partial<Pick<StoredPeer, "rpcUrl" | "protocolVersion">>;
export async function createA2aPeer(sqlite: SqliteExecutor, input: NewA2aPeerRecord): Promise<A2aPeerConfig> {
	const id = `a2a-${randomUUID().slice(0, 8)}`;
	const now = new Date().toISOString();
	await sqlite.run(
		`INSERT INTO tome_app_a2a_peers (
				id, slug, name, url, rpc_url, protocol_version, description, auth_token_enc, enabled, skills_json, status, last_error, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
		id,
		input.slug,
		input.name,
		input.url,
		input.rpcUrl ?? input.url,
		input.protocolVersion ?? null,
		input.description,
		input.authTokenEnc,
		JSON.stringify(input.skills),
		input.status,
		input.lastError,
		now,
		now,
	);
	return {
		id,
		slug: input.slug,
		name: input.name,
		url: input.url,
		description: input.description,
		hasAuthToken: Boolean(input.authTokenEnc),
		enabled: true,
		skills: input.skills,
		status: input.status,
		lastError: input.lastError,
		createdAt: now,
		updatedAt: now,
	};
}

export type PeerPatch = Partial<{
	enabled: boolean;
	rpcUrl: string;
	protocolVersion: StoredPeer["protocolVersion"];
	description: string;
	skills: A2aPeerConfig["skills"];
	status: A2aPeerConfig["status"];
	lastError: string | null;
}>;
export async function updateA2aPeer(sqlite: SqliteExecutor, id: string, patch: PeerPatch): Promise<boolean> {
	const row = await sqlite.get<Record<string, unknown>>("SELECT * FROM tome_app_a2a_peers WHERE id = ?", id);
	if (!row) return false;
	await sqlite.run(
		`UPDATE tome_app_a2a_peers SET enabled = ?, rpc_url = ?, protocol_version = ?, description = ?, skills_json = ?, status = ?, last_error = ?, updated_at = ? WHERE id = ?`,
		patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : Number(row.enabled),
		patch.rpcUrl !== undefined ? patch.rpcUrl : row.rpc_url ? String(row.rpc_url) : String(row.url),
		patch.protocolVersion === undefined ? (row.protocol_version === "1.0" ? "1.0" : null) : patch.protocolVersion,
		patch.description !== undefined ? patch.description : String(row.description ?? ""),
		patch.skills !== undefined ? JSON.stringify(patch.skills) : String(row.skills_json ?? "[]"),
		patch.status !== undefined ? patch.status : String(row.status ?? "disconnected"),
		patch.lastError !== undefined ? patch.lastError : row.last_error ? String(row.last_error) : null,
		new Date().toISOString(),
		id,
	);
	return true;
}

export async function deleteA2aPeer(sqlite: SqliteExecutor, id: string): Promise<boolean> {
	return (await sqlite.runCounted("DELETE FROM tome_app_a2a_peers WHERE id = ?", id)) > 0;
}
