import { appVersion } from "../../../src/app-paths.js";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import {
	RemoteActivitySchema,
	trySchema,
	type ChatHandoff,
	type RemoteTaskRequest,
	type RemoteTaskResult,
	type A2aPeerConfig,
	type Agent,
	type Skill,
} from "@tome/shared";
import type { TomeDb } from "../../../src/storage/database.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";
import {
	assertPublicHttpUrl,
	isBlockedHostOrUrl,
	readBoundedResponseText,
	type SecretBox,
} from "../../../src/security.js";

import { handleTask, MAX_A2A_HOP_DEPTH, messageText } from "./tasks.js";
import { isRecord } from "@tome/core/json";
import type { StoredPeer } from "../../connections/server/connection-store.js";

const MAX_A2A_RESPONSE_BYTES = 2 * 1024 * 1024;

interface A2aAgentCard {
	name: string;
	description: string;
	url: string;
	version: string;
	authentication: {
		schemes: string[];
	};
	capabilities: {
		streaming: boolean;
		pushNotifications: boolean;
		stateTransitionHistory: boolean;
	};
	defaultInputModes: string[];
	defaultOutputModes: string[];
	skills: Array<{
		id: string;
		name: string;
		description: string;
		tags: string[];
	}>;
	agents: Array<{
		id: string;
		name: string;
		title: string;
		description: string;
	}>;
}

function slugifyPeer(name: string): string {
	return (
		name
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "_")
			.replace(/^_+|_+$/g, "")
			.slice(0, 32) || "agent"
	);
}

function normalizeBaseUrl(raw: string): string {
	const parsed = new URL(raw.trim());
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		throw new Error("A2A agent URL must use http:// or https://.");
	}
	return parsed.toString().replace(/\/+$/, "");
}

function isValidRpcId(id: unknown): id is string | number | null | undefined {
	return id === undefined || id === null || typeof id === "string" || (typeof id === "number" && Number.isFinite(id));
}

async function resolveSafeRpcUrl(baseUrl: string, candidate: unknown): Promise<string | undefined> {
	if (typeof candidate !== "string" || !/^https?:\/\//i.test(candidate.trim())) {
		return undefined;
	}
	let baseParsed: URL;
	let candidateParsed: URL;
	try {
		baseParsed = new URL(baseUrl);
		candidateParsed = new URL(candidate.trim());
	} catch {
		return undefined;
	}
	if (candidateParsed.origin !== baseParsed.origin) {
		return undefined;
	}
	if (isBlockedHostOrUrl(baseUrl) === null) {
		await assertPublicHttpUrl(candidateParsed.toString(), { bypassCache: true });
	}
	return candidateParsed.toString().replace(/\/+$/, "");
}

/** Connects the workspace to remote agents and tracks their delegated tasks. */
export class A2aManager {
	readonly #db: TomeDb;
	readonly #secrets: SecretBox;

	constructor(options: { db: TomeDb; secrets: SecretBox }) {
		this.#db = options.db;
		this.#secrets = options.secrets;
	}

	buildAgentCard(baseUrl: string, agents: Agent[], skills: Skill[], current = false) {
		const exposedAgents = agents.filter((b) => b.a2aExposed && !b.hidden && !b.paused);
		const exposedAgentIds = new Set(exposedAgents.map((b) => b.id));
		const skillEntries: A2aAgentCard["skills"] = exposedAgents.map((agent) => ({
			id: agent.id,
			name: agent.name,
			description: agent.roleDescription || agent.title || `Delegate tasks to ${agent.name}.`,
			tags: [agent.title || "assistant"].filter(Boolean),
		}));
		if (exposedAgents.length > 0) {
			for (const skill of skills) {
				if (!skill.shareWithPeers) continue;
				if (skill.agentIds.length === 0 || skill.agentIds.some((id) => exposedAgentIds.has(id))) {
					skillEntries.push({
						id: `skill:${skill.slug}`,
						name: skill.title,
						description: skill.summary || skill.title,
						tags: ["skill"],
					});
				}
			}
		}

		const url = `${baseUrl.replace(/\/+$/, "")}/api/a2a`;
		const common = {
			name: "Agent",
			description: "Local AI workspace powered by tome.",
			version: appVersion,
			defaultInputModes: ["text/plain"],
			defaultOutputModes: ["text/plain"],
			skills: skillEntries,
		};
		if (current)
			return {
				...common,
				supportedInterfaces: [{ url, protocolVersion: "1.0", protocolBinding: "JSONRPC" }],
				securitySchemes: { bearer: { httpAuthSecurityScheme: { scheme: "Bearer" } } },
				securityRequirements: [{ schemes: { bearer: { list: [] } } }],
				capabilities: { streaming: false, pushNotifications: false },
			};
		return {
			...common,
			url,
			authentication: {
				schemes: ["Bearer"],
			},
			capabilities: {
				streaming: false,
				pushNotifications: false,
				stateTransitionHistory: true,
			},
			agents: exposedAgents.map((agent) => ({
				id: agent.id,
				name: agent.name,
				title: agent.title,
				description: agent.roleDescription || agent.title || agent.name,
			})),
		} satisfies A2aAgentCard;
	}

	async handleJsonRpc(raw: unknown, runtime: WorkspaceRuntime, version?: string | string[] | null): Promise<unknown> {
		if (Array.isArray(raw)) {
			if (raw.length === 0) {
				return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request." } };
			}
			const responses: Record<string, unknown>[] = [];
			for (const entry of raw.slice(0, 20)) {
				responses.push(await this.#handleSingleRpc(entry, runtime, version));
			}
			return responses;
		}
		return this.#handleSingleRpc(raw, runtime, version);
	}

	async #handleSingleRpc(
		raw: unknown,
		runtime: WorkspaceRuntime,
		version?: string | string[] | null,
	): Promise<Record<string, unknown>> {
		if (!isRecord(raw)) {
			return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request." } };
		}
		const req = raw;
		if (!isValidRpcId(req.id) || req.jsonrpc !== "2.0" || typeof req.method !== "string" || !req.method.trim()) {
			return {
				jsonrpc: "2.0",
				id: isValidRpcId(req.id) ? (req.id ?? null) : null,
				error: { code: -32600, message: "Invalid Request." },
			};
		}
		const id = req.id ?? null;
		const method = req.method.trim();
		if (version != null && version !== "1.0" && version !== "0.3") {
			return { jsonrpc: "2.0", id, error: { code: -32009, message: "Unsupported A2A version." } };
		}
		if (req.params !== undefined && !isRecord(req.params)) {
			return { jsonrpc: "2.0", id, error: { code: -32602, message: "Invalid params: object expected." } };
		}
		const params = req.params ?? {};

		try {
			if (method === "agents/list" || method === "tome/threads/targets") {
				const agents = await this.#db.listAgents(false);
				const exposed = agents.filter((b) => b.a2aExposed && !b.paused && !b.hidden);
				if (method === "tome/threads/targets")
					return { jsonrpc: "2.0", id, result: { targets: exposed.map((a) => a.id) } };
				return {
					jsonrpc: "2.0",
					id,
					result: {
						agents: exposed.map((b) => ({
							id: b.id,
							name: b.name,
							title: b.title,
							description: b.roleDescription,
						})),
					},
				};
			}

			return { jsonrpc: "2.0", id, ...(await handleTask(this.#db, runtime, method, params)) };
		} catch (error) {
			return {
				jsonrpc: "2.0",
				id,
				error: { code: -32000, message: error instanceof Error ? error.message : String(error) },
			};
		}
	}

	async listPeers(): Promise<A2aPeerConfig[]> {
		const raw = await this.#db.listA2aPeersRaw();
		return raw.map(({ authTokenEnc: _enc, rpcUrl: _rpc, protocolVersion: _version, ...peer }) => peer);
	}

	async #probeAgentCard(
		baseUrl: string,
		authToken?: string,
	): Promise<{
		description: string;
		skills: A2aPeerConfig["skills"];
		rpcUrl: string;
		protocolVersion: StoredPeer["protocolVersion"];
	}> {
		const headers: Record<string, string> = { accept: "application/json" };
		if (authToken) headers.authorization = `Bearer ${authToken}`;
		const origin = new URL(baseUrl).origin;
		const candidates = /\/\.well-known\/agent(?:-card)?\.json$/.test(baseUrl)
			? [baseUrl]
			: [...new Set([baseUrl, origin])].flatMap((root) =>
					["agent-card.json", "agent.json"].map((name) => `${root}/.well-known/${name}`),
				);
		let lastErr = "Could not fetch the agent card.";
		for (const cardUrl of candidates) {
			try {
				if (isBlockedHostOrUrl(baseUrl) === null) {
					await assertPublicHttpUrl(cardUrl, { bypassCache: true });
				}
				const res = await fetch(cardUrl, {
					headers,
					redirect: "error",
					signal: AbortSignal.timeout(8_000),
				});
				if (!res.ok) {
					lastErr = `Agent card returned HTTP ${res.status}`;
					continue;
				}
				const rawText = await readBoundedResponseText(res, MAX_A2A_RESPONSE_BYTES);
				const card: unknown = JSON.parse(rawText);
				if (!isRecord(card)) throw new Error("Expected an agent card object.");
				const skills = (Array.isArray(card.skills) ? card.skills : [])
					.filter(isRecord)
					.filter((s) => Boolean(s?.name || s?.id))
					.map((s) => ({
						id: String(s.id ?? s.name),
						name: String(s.name ?? s.id),
						description: String(s.description ?? ""),
					}));
				const interfaces = Array.isArray(card.supportedInterfaces) ? card.supportedInterfaces.filter(isRecord) : [];
				const endpoint = interfaces.find(
					(i) => i.protocolBinding === "JSONRPC" && i.protocolVersion === "1.0" && !i.tenant,
				);
				const rpcUrl = await resolveSafeRpcUrl(baseUrl, interfaces.length ? endpoint?.url : card.url);
				if (!rpcUrl && (interfaces.length || card.url || !cardUrl.endsWith("/agent.json")))
					throw new Error("Agent card has no supported same-origin JSON-RPC interface.");
				return {
					description: String(card.description ?? ""),
					skills,
					rpcUrl: rpcUrl ?? baseUrl,
					protocolVersion: endpoint ? "1.0" : null,
				};
			} catch (err) {
				lastErr = err instanceof Error ? err.message : String(err);
			}
		}
		throw new Error(lastErr);
	}

	async addPeer(input: { name: string; url: string; authToken?: string }): Promise<A2aPeerConfig> {
		const cleanUrl = normalizeBaseUrl(input.url);
		const existing = await this.#db.listA2aPeersRaw();
		const baseSlug = slugifyPeer(input.name);
		let slug = baseSlug;
		let counter = 2;
		while (existing.some((p) => p.slug === slug)) {
			slug = `${baseSlug}_${counter++}`;
		}

		let description = "";
		let skills: A2aPeerConfig["skills"] = [];
		let status: A2aPeerConfig["status"] = "connected";
		let lastError: string | null = null;
		let rpcUrl = cleanUrl;
		let protocolVersion: StoredPeer["protocolVersion"] = null;

		try {
			const probed = await this.#probeAgentCard(cleanUrl, input.authToken?.trim());
			description = probed.description;
			skills = probed.skills;
			rpcUrl = probed.rpcUrl;
			protocolVersion = probed.protocolVersion;
		} catch (error) {
			status = "error";
			lastError = error instanceof Error ? error.message : String(error);
		}

		const authTokenEnc = input.authToken?.trim() ? this.#secrets.encrypt(input.authToken.trim()) : null;
		return this.#db.createA2aPeer({
			slug,
			name: input.name.trim(),
			url: cleanUrl,
			rpcUrl,
			protocolVersion,
			description,
			authTokenEnc,
			skills,
			status,
			lastError,
		});
	}

	async refreshPeer(id: string): Promise<A2aPeerConfig | undefined> {
		const rows = await this.#db.listA2aPeersRaw();
		const peer = rows.find((p) => p.id === id);
		if (!peer) return undefined;
		const token = peer.authTokenEnc ? this.#secrets.decrypt(peer.authTokenEnc) : undefined;
		try {
			const probed = await this.#probeAgentCard(peer.url, token);
			await this.#db.updateA2aPeer(id, {
				rpcUrl: probed.rpcUrl,
				protocolVersion: probed.protocolVersion,
				description: probed.description,
				skills: probed.skills,
				status: "connected",
				lastError: null,
			});
		} catch (error) {
			await this.#db.updateA2aPeer(id, {
				status: "error",
				lastError: error instanceof Error ? error.message : String(error),
			});
		}
		const fresh = await this.listPeers();
		return fresh.find((p) => p.id === id);
	}

	async updatePeer(id: string, patch: { enabled?: boolean }): Promise<A2aPeerConfig | undefined> {
		const ok = await this.#db.updateA2aPeer(id, patch);
		if (!ok) return undefined;
		const fresh = await this.listPeers();
		return fresh.find((p) => p.id === id);
	}

	async removePeer(id: string): Promise<boolean> {
		return this.#db.deleteA2aPeer(id);
	}

	async #postRpc(
		targetUrl: string,
		baseUrl: string,
		headers: Record<string, string>,
		body: Record<string, unknown>,
		signal: AbortSignal,
	): Promise<unknown> {
		if (isBlockedHostOrUrl(baseUrl) === null) {
			await assertPublicHttpUrl(targetUrl, { bypassCache: true });
		}
		const res = await fetch(targetUrl, {
			method: "POST",
			headers,
			redirect: "error",
			body: JSON.stringify(body),
			signal,
		});
		if (!res.ok) {
			throw new Error(`A2A agent returned HTTP ${res.status}`);
		}
		const rawText = await readBoundedResponseText(res, MAX_A2A_RESPONSE_BYTES);
		return JSON.parse(rawText);
	}

	async callPeer(peerQuery: string, task: string, signal?: AbortSignal, hopDepth = 0): Promise<RemoteTaskResult> {
		return this.#exchange(peerQuery, { action: "send", task }, signal, hopDepth, false);
	}

	remoteTask(
		id: string,
		input: RemoteTaskRequest,
		signal: AbortSignal,
		history?: ChatHandoff,
	): Promise<RemoteTaskResult> {
		return this.#exchange(id, input, signal, 0, true, history);
	}

	async #exchange(
		peerQuery: string,
		input: RemoteTaskRequest,
		signal: AbortSignal | undefined,
		hopDepth: number,
		byId: boolean,
		history?: ChatHandoff,
	): Promise<RemoteTaskResult> {
		if (hopDepth >= MAX_A2A_HOP_DEPTH) {
			throw new Error(`Maximum A2A delegation depth (${MAX_A2A_HOP_DEPTH}) reached.`);
		}
		const rows = await this.#db.listA2aPeersRaw();
		const needle = peerQuery.trim().toLowerCase();
		const peer = rows.find(
			(p) =>
				p.enabled &&
				(byId
					? p.id === peerQuery
					: p.id.toLowerCase() === needle || p.slug.toLowerCase() === needle || p.name.toLowerCase() === needle),
		);
		if (!peer) {
			throw new Error(`No enabled A2A agent matched "${peerQuery}". Connect one in Apps -> A2A Agents.`);
		}

		if (peer.status === "error") throw new Error(`Refresh the connection to "${peer.name}" before sending a task.`);
		const targetUrl = await resolveSafeRpcUrl(peer.url, peer.rpcUrl);
		if (!targetUrl) throw new Error("Refresh the connection to resolve the A2A endpoint.");
		const headers: Record<string, string> = {
			"content-type": "application/json",
			accept: "application/json",
		};
		if (peer.authTokenEnc && new URL(targetUrl).origin === new URL(peer.url).origin) {
			headers.authorization = `Bearer ${this.#secrets.decrypt(peer.authTokenEnc)}`;
		}

		const version = peer.protocolVersion;
		if (version) headers["A2A-Version"] = version;
		const timeout = AbortSignal.timeout(45_000);
		const mergedSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
		const call = async (method: string, params: Record<string, unknown>) => {
			const id = randomUUID();
			const payload = await this.#postRpc(
				targetUrl,
				peer.url,
				headers,
				{ jsonrpc: "2.0", id, method, params },
				mergedSignal,
			);
			if (!isRecord(payload) || (version && (payload.id !== id || payload.jsonrpc !== "2.0")))
				throw new Error("Invalid A2A agent response.");
			if (isRecord(payload.error))
				throw new Error(typeof payload.error.message === "string" ? payload.error.message : "A2A request failed.");
			if (!isRecord(payload.result)) throw new Error("Missing A2A result.");
			return payload.result;
		};
		if (input.action === "copy") {
			if (!history || history.digest !== input.digest) throw new Error("Review this conversation before copying.");
			const { targets } = await call("tome/threads/targets", {});
			if (!Array.isArray(targets) || !(input.agentId ? targets.includes(input.agentId) : targets.length === 1))
				throw new Error("Refresh the connection and choose a receiving agent.");
			const copy = await call("tome/threads/copy", { ...history, agentId: input.agentId });
			if (copy.digest !== history.digest || typeof copy.id !== "string" || !copy.id)
				throw new Error("The destination did not confirm the copy.");
			return {
				peerName: peer.name,
				state: "copied",
				taskId: copy.id,
				output: `Open the shared chat on ${peer.name} to continue. The original remains here.`,
			};
		}
		let remote: unknown;
		if (input.action !== "send") {
			const method =
				input.action === "cancel" ? (version ? "CancelTask" : "tasks/cancel") : version ? "GetTask" : "tasks/get";
			remote = await call(method, {
				id: input.taskId,
				...(input.action === "status" ? { metadata: { tomeActivity: true } } : {}),
			});
			if (!isRecord(remote) || remote.id !== input.taskId) throw new Error("Unexpected task ID.");
		} else {
			const task = input.task;
			const metadata = { hopDepth: hopDepth + 1 };
			const result = version
				? await call("SendMessage", {
						message: { messageId: randomUUID(), role: "ROLE_USER", parts: [{ text: task }] },
						configuration: { returnImmediately: true },
						metadata,
					})
				: await call("tasks/send", {
						id: `task-${randomUUID().slice(0, 10)}`,
						message: { role: "user", parts: [{ type: "text", text: task }] },
						metadata,
					});
			if (version && result.message) {
				const output = messageText(result.message);
				if (!output) throw new Error("A2A reply did not contain text.");
				return { peerName: peer.name, state: "completed", output };
			}
			remote = version ? result.task : result;
		}
		const taskId = isRecord(remote) && typeof remote.id === "string" ? remote.id : undefined;
		let pollDelay = 300;
		const pollDeadline = input.action === "send" && !input.watch ? Date.now() + 20_000 : 0;
		while (true) {
			if (
				!isRecord(remote) ||
				!isRecord(remote.status) ||
				typeof remote.status.state !== "string" ||
				(version && (!taskId || remote.id !== taskId))
			)
				throw new Error("Invalid A2A task response.");
			const state = remote.status.state
				.replace(/^TASK_STATE_/, "")
				.toLowerCase()
				.replaceAll("_", "-");
			if ((state === "working" || state === "submitted") && taskId && Date.now() < pollDeadline) {
				await delay(pollDelay, undefined, { signal: mergedSignal });
				pollDelay = Math.min(2000, Math.round(pollDelay * 1.5));
				remote = await call(version ? "GetTask" : "tasks/get", { id: taskId });
				continue;
			}
			const statusText = messageText(remote.status.message);
			if (!byId && ["failed", "canceled", "rejected"].includes(state))
				throw new Error(statusText || `A2A agent "${peer.name}" task ${state}.`);
			const artifacts = Array.isArray(remote.artifacts) ? remote.artifacts.map(messageText).filter(Boolean) : [];
			const output = artifacts.join("\n\n") || statusText || `Task state: ${state}`;
			const activity = trySchema(
				RemoteActivitySchema,
				isRecord(remote.metadata) ? remote.metadata.tomeActivity : undefined,
			);
			return {
				peerName: peer.name,
				state,
				...(taskId ? { taskId } : {}),
				output,
				...(byId && activity.success ? { activity: activity.data } : {}),
			};
		}
	}
}
