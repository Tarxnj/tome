import { accessSync, constants, lstatSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { request } from "node:https";
import { connect } from "node:net";
import { WebSocket } from "ws";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { bridge, heartbeatMs, hostname } from "./transport.ts";

const Grant = Type.Object(
	{
		origin: Type.String(),
		gateway: Type.Optional(Type.String()),
		machine: Type.Optional(Type.String()),
		control: Type.Integer({ minimum: 1, maximum: 65535 }),
		token: Type.String({ pattern: "^[A-Za-z0-9_-]{43}$" }),
	},
	{ additionalProperties: false },
);
export type RelayGrant = Static<typeof Grant>;

export function validateGrant(value: unknown): RelayGrant {
	if (!Check(Grant, value)) throw new Error("Invalid relay grant.");
	hostname(value.origin);
	if (value.machine !== undefined) {
		hostname(value.machine);
		if (value.gateway || Number(new URL(value.machine).port || 443) !== value.control)
			throw new Error("Invalid machine gateway.");
	}
	if (value.gateway !== undefined) {
		hostname(value.gateway);
		if (Number(new URL(value.gateway).port || 443) !== value.control)
			throw new Error("The gateway and relay control ports must match.");
	}
	return value;
}

export function readGrant(file: string): RelayGrant {
	const info = statSync(file);
	if (!info.isFile() || info.size > 4096 || (process.platform !== "win32" && (info.mode & 0o077) !== 0))
		throw new Error("Use a private relay file readable only by its owner.");
	const contents = readFileSync(file, "utf8");
	let value: unknown;
	try {
		value = JSON.parse(contents);
	} catch {
		throw new Error("Invalid relay grant.");
	}
	return validateGrant(value);
}

export async function enrollHost(invitation: string, file: string, ca?: Buffer, machine = false) {
	if (lstatSync(file, { throwIfNoEntry: false })) throw new Error("Choose a new private relay file.");
	const url = new URL(invitation);
	hostname(url.origin);
	const info = new URLSearchParams(url.hash.slice(1));
	const code = info.get("code"),
		origin = info.get("origin");
	if (
		!origin ||
		!code ||
		!/^[A-Za-z0-9_-]{43}$/.test(code) ||
		url.pathname !== (machine ? "/join" : "/enroll") ||
		url.username ||
		url.password
	)
		throw new Error("Invalid relay invitation.");
	hostname(origin);
	// Check the folder before redeeming a single-use invitation. The write still requires a new file.
	accessSync(dirname(file), constants.W_OK | constants.X_OK);
	const token = await new Promise<string>((resolve, reject) => {
		const req = request(
			`${url.origin}${url.pathname}`,
			{
				method: "POST",
				ca,
				agent: false,
				signal: AbortSignal.timeout(10000),
				headers: { authorization: `Bearer ${code}`, "x-tome-origin": origin },
			},
			(res) => {
				let result = "";
				res.setEncoding("utf8");
				res.on("data", (chunk) => {
					result += chunk;
					if (result.length > 43) res.destroy(new Error("Invalid enrollment response."));
				});
				res.once("error", reject);
				res.once("end", () => {
					if (res.statusCode !== 200 || !/^[A-Za-z0-9_-]{43}$/.test(result))
						reject(new Error("Relay invitation invalid, expired or already used."));
					else resolve(result);
				});
			},
		);
		req.on("error", reject);
		req.end();
	});
	writeFileSync(
		file,
		JSON.stringify({
			origin,
			token,
			...(machine ? { machine: url.origin } : { gateway: url.origin }),
			control: Number(url.port || 443),
		}),
		{
			flag: "wx",
			mode: 0o600,
		},
	);
}

export interface RelayConnectionOptions {
	grant: RelayGrant;
	/** Port of the application listener on 127.0.0.1. */
	port: number;
	/** Certificate authority for the relay control channel. */
	ca?: Buffer;
}

export interface RelayConnection {
	readonly status: "connecting" | "connected" | "reconnecting" | "closed";
	/** The gateway confirmed a second connection to this address. */
	readonly addressInUse?: boolean;
	close(): void;
}

function retryAfterMs(value: string | undefined) {
	if (!value) return 0;
	if (/^\d+$/.test(value)) return Number(value) * 1000;
	const time = Date.parse(value);
	return Number.isFinite(time) ? Math.max(0, time - Date.now()) : 0;
}

export function connectRelay({ grant, port, ca }: RelayConnectionOptions): RelayConnection {
	validateGrant(grant);
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid local service port.");
	const endpoint = `wss://${hostname(grant.gateway ?? grant.machine ?? grant.origin)}:${grant.control}`;
	const options = {
		ca,
		perMessageDeflate: false,
		handshakeTimeout: 10000,
		headers: {
			...(grant.gateway ? { "x-tome-tls": "host" } : {}),
			authorization: `Bearer ${grant.token}`,
			"x-tome-origin": grant.origin,
		},
	};
	const sockets = new Set<WebSocket>();
	let status: RelayConnection["status"] = "connecting";
	let retry: NodeJS.Timeout | undefined;
	let addressInUse = false;
	let backoff = 0;
	function open(path: string) {
		const ws = new WebSocket(endpoint + path, { ...options, maxPayload: path === "/host" ? 1024 : 1024 * 1024 });
		sockets.add(ws);
		ws.once("close", () => sockets.delete(ws));
		ws.on("error", () => ws.terminate());
		return ws;
	}
	function register() {
		const control = open("/host");
		let heartbeat: NodeJS.Timeout | undefined;
		let connectedAt: number | undefined;
		let conflict = false;
		let requestedDelay = 0;
		control.once("unexpected-response", (_, response) => {
			conflict = response.statusCode === 409;
			requestedDelay = retryAfterMs(response.headers["retry-after"]);
			// End the handshake immediately. A gateway can leave its response body open.
			control.terminate();
		});
		function pulse() {
			clearTimeout(heartbeat);
			heartbeat = setTimeout(() => control.terminate(), 3 * heartbeatMs);
		}
		control.once("open", () => {
			if (status === "closed") return;
			status = "connected";
			addressInUse = false;
			connectedAt = performance.now();
			pulse();
		});
		control.on("ping", pulse);
		control.on("message", (raw) => {
			const id = raw.toString();
			if (status !== "connected" || !/^[a-f0-9-]{36}$/.test(id) || sockets.size >= 65) return;
			const link = open(`/stream/${id}`);
			link.once("open", () => bridge(connect(port, "127.0.0.1"), link));
		});
		control.once("close", () => {
			clearTimeout(heartbeat);
			for (const ws of sockets) ws.terminate();
			if (status === "closed") return;
			status = "reconnecting";
			addressInUse = conflict;
			// A short-lived socket should not send the next attempt back to the shortest delay.
			if (connectedAt !== undefined && performance.now() - connectedAt >= 2 * heartbeatMs) backoff = 0;
			// Reserve a quarter for jitter within the 30 second and five minute limits.
			const ceiling = conflict ? 300_000 : 30_000;
			backoff = Math.min(ceiling / 1.25, Math.max(conflict ? heartbeatMs : 1000, backoff * 2));
			const delay = Math.max(requestedDelay, backoff) * (1 + Math.random() / 4);
			retry = setTimeout(register, Math.min(3_600_000, delay));
		});
	}
	register();
	return {
		get status() {
			return status;
		},
		get addressInUse() {
			return status === "reconnecting" && addressInUse;
		},
		close() {
			if (status === "closed") return;
			status = "closed";
			clearTimeout(retry);
			for (const socket of sockets) socket.terminate();
		},
	};
}
