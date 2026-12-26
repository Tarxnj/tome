import { HttpError } from "@tome/spine/http";
import { sameAppEndpoint } from "@tome/shared";
import { randomUUID } from "node:crypto";
import { retireMcpAccess } from "../../approvals/server/mcp-approvals.js";
import type { SqliteDatabase, SqliteExecutor } from "@tome/spine/sqlite";
import { type A2aPeerConfig, type McpServerConfig, type McpEndpoint, McpEndpointSchema, trySchema } from "@tome/shared";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { parseJsonStringArray } from "../../../src/storage/database-records.js";

export type NewMcpServerRecord = McpEndpoint &
	Pick<McpServerConfig, "name" | "args" | "agentIds"> & { slug?: string; envEnc: string | null };
export type StoredMcpServer = NewMcpServerRecord &
	Pick<McpServerConfig, "id" | "slug" | "enabled" | "createdAt" | "updatedAt">;
export type StoredPeer = A2aPeerConfig & { protocolVersion: "1.0" | null; rpcUrl: string; authTokenEnc: string | null };

const peerSkills = Type.Array(Type.Object({ id: Type.String(), name: Type.String(), description: Type.String() }));
const peerStatus = Type.Enum(["connected", "disconnected", "error"]);
/** Run inside the same write transaction as the insert. */
async function nextSlug(tx: SqliteExecutor, kind: "app" | "agent", input: { name: string; slug?: string }) {
	const base =
		input.slug ??
		(input.name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "_")
			.slice(0, 32)
			.replace(/^_+|_+$/g, "") ||
			kind);
	const table = kind === "app" ? "tome_app_mcp_servers" : "tome_app_a2a_peers";
	const rows = await tx.all<{ slug: string }>(`SELECT slug FROM ${table} WHERE instr(slug, ?) = 1`, base);
	const taken = new Set(rows.map((row) => row.slug));
	let slug = base;
	for (let n = 2; taken.has(slug); n++) slug = `${base}_${n}`;
	return slug;
}

function readEndpoint({ transport, url, command, cwd }: Record<string, unknown>): McpEndpoint {
	const parsed = trySchema(McpEndpointSchema, {
		transport,
		url,
		command,
		...(transport === "stdio" && cwd != null && { cwd }),
	});
	if (!parsed.success) throw new Error("Invalid connection endpoint.", { cause: parsed.error });
	return parsed.data;
}
function readServer(row: Record<string, unknown>): StoredMcpServer {
	return {
		id: String(row.id),
		slug: String(row.slug),
		name: String(row.name),
		// Existing connections can retain an unused column. Only the saved transport selects the endpoint.
		...readEndpoint({
			transport: row.transport,
			cwd: row.cwd,
			command: row.transport === "stdio" ? row.command : null,
			url: row.transport === "http" ? row.url : null,
		}),
		args: parseJsonStringArray(row.args_json),
		envEnc: row.env_enc ? String(row.env_enc) : null,
		enabled: Number(row.enabled) === 1,
		agentIds: parseJsonStringArray(row.agent_ids_json),
		createdAt: String(row.created_at),
		updatedAt: String(row.updated_at),
	};
}

export async function listMcpServersRaw(sqlite: SqliteExecutor): Promise<StoredMcpServer[]> {
	const rows = await sqlite.all<Record<string, unknown>>("SELECT * FROM tome_app_mcp_servers ORDER BY created_at ASC");
	return rows.map(readServer);
}

export async function getMcpServer(sqlite: SqliteExecutor, id: string): Promise<StoredMcpServer | undefined> {
	const row = await sqlite.get<Record<string, unknown>>("SELECT * FROM tome_app_mcp_servers WHERE id = ?", id);
	return row && readServer(row);
}

function appId() {
	return `mcp-${randomUUID()}`;
}

export async function insertMcpServer(
	tx: SqliteExecutor,
	input: NewMcpServerRecord,
	id: string = appId(),
): Promise<McpServerConfig> {
	const endpoint = readEndpoint(input);
	const now = new Date().toISOString();
	const slug = await nextSlug(tx, "app", input);
	await tx.run(
		`INSERT INTO tome_app_mcp_servers (
				id, slug, name, transport, command,cwd, args_json, url, env_enc, enabled, agent_ids_json, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
		id,
		slug,
		input.name,
		endpoint.transport,
		endpoint.command,
		endpoint.transport === "stdio" ? (endpoint.cwd ?? null) : null,
		JSON.stringify(input.args),
		endpoint.url,
		input.envEnc,
		JSON.stringify(input.agentIds),
		now,
		now,
	);
	return {
		id,
		slug,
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

// Edit forms use this timestamp as their revision, including on a repeated or backwards clock tick.
const nextMcpRevision = "max(?, coalesce(strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds'), ''))";

export type McpServerPatch = Partial<{ enabled: boolean; agentIds: string[] }>;
export async function updateMcpServer(sqlite: SqliteExecutor, id: string, patch: McpServerPatch): Promise<boolean> {
	return (
		(await sqlite.runCounted(
			`UPDATE tome_app_mcp_servers SET enabled = COALESCE(?, enabled), agent_ids_json = COALESCE(?, agent_ids_json), updated_at = ${nextMcpRevision} WHERE id = ?`,
			patch.enabled === undefined ? null : Number(patch.enabled),
			patch.agentIds === undefined ? null : JSON.stringify(patch.agentIds),
			new Date().toISOString(),
			id,
		)) > 0
	);
}

/** An old refresh, callback or settings form must not replace newer credentials. */
export async function replaceMcpCredentials(
	sqlite: SqliteDatabase,
	id: string,
	previous: string | null,
	next: string | null,
	change: "replace" | "renew",
) {
	await sqlite.transaction(async (tx) => {
		const row = await tx.get<{ slug: string }>(
			`UPDATE tome_app_mcp_servers SET env_enc=?, updated_at=${nextMcpRevision} WHERE id=? AND enabled=1 AND env_enc IS ? RETURNING slug`,
			next,
			new Date().toISOString(),
			id,
			previous,
		);
		if (!row) throw new Error("The app connection changed. Reconnect it from Apps.");
		if (change === "replace") await retireMcpAccess(tx, row.slug);
	});
}

export async function configureMcpServer(
	sqlite: SqliteDatabase,
	id: string,
	updatedAt: string,
	next: NewMcpServerRecord,
) {
	return sqlite.transaction(async (tx) => {
		const current = await getMcpServer(tx, id);
		if (!current) throw new HttpError(404, "App not found.");
		if (current.updatedAt !== updatedAt || JSON.stringify(current.agentIds) !== JSON.stringify(next.agentIds))
			throw new HttpError(409, "The connection changed. Reopen its settings and try again.");
		const now = new Date().toISOString();
		if (sameAppEndpoint(current, next)) {
			if (current.name !== next.name)
				await tx.run(
					`UPDATE tome_app_mcp_servers SET name=?, updated_at=${nextMcpRevision} WHERE id=?`,
					next.name,
					now,
					id,
				);
			return { id, enabled: current.enabled };
		}
		// A callback or token refresh for the old destination must never match the replacement.
		const replacement = appId();
		await tx.run(
			`UPDATE tome_app_mcp_servers SET id=?,name=?,transport=?,url=?,command=?,cwd=?,args_json=?,env_enc=?,updated_at=${nextMcpRevision}
			WHERE id=?`,
			replacement,
			next.name,
			next.transport,
			next.url,
			next.command,
			next.transport === "stdio" ? (next.cwd ?? null) : null,
			JSON.stringify(next.args),
			next.envEnc,
			now,
			id,
		);
		await retireMcpAccess(tx, current.slug, id);
		return { id: replacement, enabled: current.enabled };
	});
}

export async function deleteMcpServer(sqlite: SqliteDatabase, id: string): Promise<boolean> {
	return sqlite.transaction(async (tx) => {
		const row = await tx.get<{ slug: string }>("DELETE FROM tome_app_mcp_servers WHERE id = ? RETURNING slug", id);
		if (!row) return false;
		await retireMcpAccess(tx, row.slug, id);
		return true;
	});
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
	"name" | "url" | "description" | "authTokenEnc" | "skills" | "status" | "lastError"
> &
	Partial<Pick<StoredPeer, "slug" | "rpcUrl" | "protocolVersion">>;
export async function insertA2aPeer(tx: SqliteExecutor, input: NewA2aPeerRecord): Promise<A2aPeerConfig> {
	const id = `a2a-${randomUUID().slice(0, 8)}`;
	const now = new Date().toISOString();
	const slug = await nextSlug(tx, "agent", input);
	await tx.run(
		`INSERT INTO tome_app_a2a_peers (
				id, slug, name, url, rpc_url, protocol_version, description, auth_token_enc, enabled, skills_json, status, last_error, created_at, updated_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`,
		id,
		slug,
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
		slug,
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
	return (
		(await sqlite.runCounted(
			`UPDATE tome_app_a2a_peers SET enabled = COALESCE(?, enabled), rpc_url = COALESCE(?, rpc_url),
			protocol_version = CASE WHEN ? THEN ? ELSE protocol_version END, description = COALESCE(?, description),
			skills_json = COALESCE(?, skills_json), status = COALESCE(?, status),
			last_error = CASE WHEN ? THEN ? ELSE last_error END, updated_at = ? WHERE id = ?`,
			patch.enabled === undefined ? null : Number(patch.enabled),
			patch.rpcUrl ?? null,
			Number(patch.protocolVersion !== undefined),
			patch.protocolVersion ?? null,
			patch.description ?? null,
			patch.skills === undefined ? null : JSON.stringify(patch.skills),
			patch.status ?? null,
			Number(patch.lastError !== undefined),
			patch.lastError ?? null,
			new Date().toISOString(),
			id,
		)) > 0
	);
}

export async function deleteA2aPeer(sqlite: SqliteExecutor, id: string): Promise<boolean> {
	return (await sqlite.runCounted("DELETE FROM tome_app_a2a_peers WHERE id = ?", id)) > 0;
}
