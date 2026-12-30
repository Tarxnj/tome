import { createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { request } from "node:https";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { digest, record, registeredHosts } from "./grants.ts";
import { type RelayGrant, validateGrant } from "./host.ts";
import { hostname } from "./transport.ts";

// A new enrollment on either side creates a different identity for this direction.
function peerId(local: Buffer, remote: Buffer) {
	return createHmac("sha256", local).update("tome-peer-v1:").update(remote).digest("base64url");
}
function proof(key: Buffer, id: string) {
	const mac = createHmac("sha256", key).update(`tome-request-v2:${id}`).digest("base64url");
	return `Bearer ${id}.${mac}`;
}
const limit = 16 * 1024 * 1024;
const Member = Type.Object({
	id: Type.String(),
	online: Type.Boolean(),
	accessId: Type.String({ pattern: "^[a-zA-Z0-9_-]{43}$" }),
});
const Members = Type.Array(Member);
/** A group member. Store grants under accessId, never under the reusable host name. */
export type NetworkMember = Static<typeof Member>;
export interface MachineNetwork {
	list(): Promise<NetworkMember[]>;
	/** Pass the access ID from list() to reject a destination that has since re-enrolled. */
	call(id: string, input: unknown, expectedAccessId?: string, signal?: AbortSignal): Promise<unknown>;
	/** Verify a gateway request and return the calling enrollment's local access ID. */
	caller(header: string | undefined): string | undefined;
	authorizes(header: string | undefined): boolean;
}

function membership(dir: string, id: string) {
	try {
		const path = record(dir, `https://${id}`);
		const { origin, group, hash } = JSON.parse(readFileSync(`${path}.group`, "utf8"));
		const key = readFileSync(path);
		if (
			typeof group === "string" &&
			group &&
			key.length === 32 &&
			key.toString("hex") === hash &&
			hostname(origin) === id
		)
			return { origin, group, key };
	} catch {
		return;
	}
	return undefined;
}

// Only issue server-to-server requests to a live member on this gateway's own listener.
export function routeMachines(
	req: IncomingMessage,
	res: ServerResponse,
	dir: string,
	online: (id: string) => boolean,
	listener: { port: number; host: string; ca: Buffer },
) {
	const origin = req.headers["x-tome-origin"];
	const token = req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
	if (!token || typeof origin !== "string" || !listener.port) return res.writeHead(403).end();
	let id: string;
	try {
		id = hostname(origin);
	} catch {
		return res.writeHead(403).end();
	}
	const source = membership(dir, id);
	if (!source || source.origin !== origin || !timingSafeEqual(source.key, digest(origin, token)))
		return res.writeHead(403).end();
	res.setHeader("cache-control", "no-store");
	if (req.method === "GET" && req.url === "/network") {
		const members: NetworkMember[] = [];
		for (const name of registeredHosts(dir)) {
			if (name === id) continue;
			const member = membership(dir, name);
			if (member?.group === source.group)
				members.push({ id: name, online: online(name), accessId: peerId(source.key, member.key) });
		}
		return res.end(JSON.stringify(members));
	}
	const name = req.url?.match(/^\/network\/([a-z0-9.-]{1,253})$/)?.[1];
	if (req.method !== "POST" || !name || name === id) return res.writeHead(404).end();
	const target = membership(dir, name);
	if (target?.group !== source.group || !online(name)) return res.writeHead(403).end();
	const expected = req.headers["x-tome-destination"];
	if (expected !== undefined && expected !== peerId(source.key, target.key)) return res.writeHead(409).end();
	const size = Number(req.headers["content-length"]);
	if (!Number.isSafeInteger(size) || size < 1 || size > limit) return res.writeHead(413).end();
	const proxy = request(
		{
			...listener,
			agent: false,
			allowPartialTrustChain: true,
			servername: name,
			method: "POST",
			path: "/api/network/incoming",
			signal: AbortSignal.timeout(30000),
			headers: {
				host: new URL(target.origin).host,
				authorization: proof(target.key, peerId(target.key, source.key)),
				"content-type": "application/json",
				"content-length": size,
			},
		},
		(upstream) => {
			res.writeHead(upstream.statusCode ?? 502, { "content-type": "application/json" });
			upstream.on("error", () => res.destroy());
			upstream.pipe(res);
		},
	);
	proxy.on("error", () => {
		if (!res.headersSent) res.writeHead(502).end();
		else res.destroy();
	});
	res.on("close", () => proxy.destroy());
	req.pipe(proxy);
	return undefined;
}

export function machineNetwork(grant: RelayGrant, ca?: Buffer): MachineNetwork {
	validateGrant(grant);
	if (!grant.machine) throw new Error("Use a machine grant.");
	const base = `${grant.machine}/network`;
	const key = digest(grant.origin, grant.token);
	function caller(header: string | undefined) {
		const id = header?.match(/^Bearer ([A-Za-z0-9_-]{43})\.[A-Za-z0-9_-]{43}$/)?.[1];
		if (!header || !id) return;
		return timingSafeEqual(Buffer.from(header), Buffer.from(proof(key, id))) ? id : undefined;
	}
	function send(path: string, body?: string, expectedAccessId?: string, signal?: AbortSignal): Promise<unknown> {
		return new Promise((resolve, reject) => {
			const headers: Record<string, string> = {
				authorization: `Bearer ${grant.token}`,
				"x-tome-origin": grant.origin,
			};
			if (expectedAccessId !== undefined) headers["x-tome-destination"] = expectedAccessId;
			if (body) headers["content-length"] = String(Buffer.byteLength(body));
			const req = request(
				base + path,
				{
					ca,
					method: body ? "POST" : "GET",
					headers,
					signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(32000)]) : AbortSignal.timeout(32000),
				},
				(res) => {
					const chunks: Buffer[] = [];
					let bytes = 0;
					res.on("data", (chunk: Buffer) => {
						bytes += chunk.length;
						if (bytes > limit) res.destroy(new Error("Machine response too large."));
						else chunks.push(chunk);
					});
					res.on("error", reject);
					res.on("end", () => {
						if (res.statusCode !== 200) return reject(new Error("Check machine availability and access."));
						try {
							resolve(JSON.parse(Buffer.concat(chunks).toString()));
						} catch {
							reject(new Error("Invalid machine response."));
						}
					});
				},
			);
			req.on("error", reject);
			req.end(body);
		});
	}
	return {
		async list() {
			const items = await send("");
			if (!Check(Members, items)) throw new Error("Invalid machine directory.");
			return items;
		},
		async call(id, input, expectedAccessId, signal) {
			if (!/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(id)) throw new Error("Invalid machine.");
			return send(`/${id}`, JSON.stringify(input), expectedAccessId, signal);
		},
		caller,
		authorizes: (header) => caller(header) !== undefined,
	};
}
