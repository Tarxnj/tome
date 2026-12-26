import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

/** Compute the SHA-256 digest of a string as hexadecimal text. */
export function credentialHash(input: string): string {
	return createHash("sha256").update(input).digest("hex");
}

/** Compare credential strings using a timing-safe comparison for equal lengths. */
export function safeEqualStrings(a: string, b: string): boolean {
	const bufA = Buffer.from(a, "utf8");
	const bufB = Buffer.from(b, "utf8");
	if (bufA.length !== bufB.length) return false;
	return timingSafeEqual(bufA, bufB);
}

/** Duplicate cookie names are ambiguous at the server. Treat them as absent. */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
	const out: Record<string, string> = Object.create(null);
	const seen = new Set<string>();
	for (const entry of header?.split(";") ?? []) {
		const split = entry.indexOf("=");
		if (split <= 0) continue;
		const name = entry.slice(0, split).trim();
		if (!name) continue;
		if (seen.has(name)) delete out[name];
		else out[name] = entry.slice(split + 1).trim();
		seen.add(name);
	}
	return out;
}

export interface CredentialOptions {
	readonly origins?: readonly string[];
	readonly cookie?: string;
	readonly header?: string;
	readonly protocol?: string;
}

/** Per-launch host authentication. Set allowed hosts and origins before serving any requests. */
export class RequestCredentials {
	readonly token = randomBytes(32).toString("hex");
	readonly #allowedOrigins = new Set<string>();
	readonly #allowedHosts = new Set<string>();
	readonly #options: CredentialOptions;
	constructor(options: CredentialOptions = {}) {
		for (const label of [options.cookie, options.header, options.protocol])
			if (label !== undefined && !/^[a-z0-9_-]+$/i.test(label)) throw new Error("Invalid credential name");
		this.#options = { ...options };
		for (const value of options.origins ?? []) this.addAllowedOrigin(value);
	}
	addAllowedOrigin(value: string) {
		this.#allowedOrigins.add(value);
	}
	addAllowedHost(host: string) {
		this.#allowedHosts.add(host.toLowerCase());
	}
	isHostAllowed(req: IncomingMessage) {
		const host = req.headers.host?.trim().toLowerCase();
		if (!host) return false;
		if (this.#allowedHosts.size) return this.#allowedHosts.has(host);
		const match = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?$/.exec(host);
		return !!match && (!match[1] || Number(match[1]) <= 65535);
	}
	isCrossSiteFetch(req: IncomingMessage): boolean {
		const secFetchSite = req.headers["sec-fetch-site"];
		if (typeof secFetchSite !== "string") return false;
		const normalized = secFetchSite.toLowerCase();
		if (normalized === "cross-site") return true;
		if (normalized === "same-site") {
			const origin = req.headers.origin;
			if (!origin) return true;
			return !this.isOriginAllowed(req);
		}
		return false;
	}

	isOriginAllowed(req: IncomingMessage) {
		const origin = req.headers.origin;
		return origin === undefined || this.#allowedOrigins.has(origin);
	}
	hasValidToken(req: IncomingMessage) {
		const { header, cookie, protocol } = this.#options;
		const same = (value: unknown) => typeof value === "string" && safeEqualStrings(value, this.token);
		if (header && same(req.headers[header.toLowerCase()])) return true;
		const auth = req.headers.authorization;
		if (auth?.toLowerCase().startsWith("bearer ") && same(auth.slice(7).trim())) return true;
		if (cookie && same(parseCookieHeader(req.headers.cookie)[cookie])) return true;
		const protocols = req.headers["sec-websocket-protocol"];
		return (
			!!protocol &&
			typeof protocols === "string" &&
			protocols.split(",").some((p) => safeEqualStrings(p.trim(), `${protocol}.${this.token}`))
		);
	}
	cookieHeader() {
		if (!this.#options.cookie) throw new Error("Set a cookie name before using cookie authentication.");
		return `${this.#options.cookie}=${this.token}; Path=/; HttpOnly; SameSite=Strict`;
	}
}

export function remoteOriginAllowed(req: IncomingMessage, expected: string): boolean {
	const origin = req.headers.origin;
	if (origin) return origin === expected;
	return (
		(req.method === "GET" || req.method === "HEAD") &&
		req.headers["sec-fetch-site"] !== "cross-site" &&
		!req.headers.upgrade
	);
}
