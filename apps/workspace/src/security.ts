import { execFile } from "node:child_process";
import { systemErrorCode } from "./system-error.js";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const MASTER_KEY_BYTES = 32;
const MAX_SYMLINK_DEPTH = 40;

/** Encrypts and recovers secrets using the workspace key. */
export class SecretBox {
	readonly #key: Buffer;

	constructor(dataDir: string) {
		mkdirSync(dataDir, { recursive: true, mode: 0o700 });
		chmodSync(dataDir, 0o700);
		const keyPath = join(dataDir, "master.key");
		const info = lstatSync(keyPath, { throwIfNoEntry: false });
		if (!info) {
			this.#key = randomBytes(MASTER_KEY_BYTES);
			writeFileSync(keyPath, `${this.#key.toString("base64")}\n`, { flag: "wx", mode: 0o600 });
			return;
		}
		if (!info.isFile() || info.nlink !== 1) throw new Error(`Expected a private regular master key at ${keyPath}`);
		if ((info.mode & 0o077) !== 0) chmodSync(keyPath, 0o600);
		const raw = readFileSync(keyPath, "utf8").trim();
		this.#key = Buffer.from(raw, "base64");
		if (this.#key.length !== MASTER_KEY_BYTES) throw new Error(`Invalid master key length in ${keyPath}`);
	}

	encrypt(plaintext: string): string {
		const iv = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
		const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
		const tag = cipher.getAuthTag();
		return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
	}

	decrypt(ciphertext: string): string {
		const [version, nonce, auth, data, extra] = ciphertext.split(":");
		if (version !== "v1" || nonce === undefined || auth === undefined || data === undefined || extra !== undefined) {
			throw new Error("Unsupported encrypted secret format");
		}
		const iv = Buffer.from(nonce, "base64");
		const tag = Buffer.from(auth, "base64");
		const payload = Buffer.from(data, "base64");
		const decipher = createDecipheriv("aes-256-gcm", this.#key, iv);
		decipher.setAuthTag(tag);
		return Buffer.concat([decipher.update(payload), decipher.final()]).toString("utf8");
	}
}

/** Compute the SHA-256 digest of a string as hexadecimal text. */
export function sha256Hex(input: string): string {
	return createHash("sha256").update(input).digest("hex");
}

/** Compare credential strings using a timing-safe comparison for equal lengths. */
export function safeEqualStrings(a: string, b: string): boolean {
	const bufA = Buffer.from(a, "utf8");
	const bufB = Buffer.from(b, "utf8");
	if (bufA.length !== bufB.length) return false;
	return timingSafeEqual(bufA, bufB);
}

/** Resolve a filesystem path through existing ancestors and symbolic links. */
export function resolveCanonicalPath(targetPath: string, depth = 0): string {
	if (depth > MAX_SYMLINK_DEPTH) {
		throw new Error("Path contains too many symbolic links.");
	}
	const absolute = resolve(targetPath);
	const { root } = parse(absolute);
	const segments = absolute.slice(root.length).split(sep).filter(Boolean);

	let current = root;
	for (const [i, segment] of segments.entries()) {
		const next = join(current, segment);
		let stat: ReturnType<typeof lstatSync> | null = null;
		try {
			stat = lstatSync(next);
		} catch (err) {
			const code = systemErrorCode(err);
			if (code === "ENOENT" || code === "ENOTDIR") {
				return join(nativePath(current), ...segments.slice(i));
			}
			throw err;
		}
		if (stat.isSymbolicLink()) {
			const rawLink = readlinkSync(next);
			const linkTarget = isAbsolute(rawLink) ? rawLink : resolve(dirname(next), rawLink);
			const remainder = segments.slice(i + 1);
			const combined = remainder.length > 0 ? join(linkTarget, ...remainder) : linkTarget;
			return resolveCanonicalPath(combined, depth + 1);
		}
		current = next;
	}
	return nativePath(current);
}

// Expand Windows short names so Git, browser previews and workspace checks agree.
function nativePath(path: string): string {
	return process.platform === "win32" ? realpathSync.native(path) : path;
}

/** Check whether a candidate path belongs to a directory tree. */
export function isPathInside(candidate: string, root: string): boolean {
	return candidate === root || candidate.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);
}

function expandPathSyntax(rawPath: string): string {
	let candidate = rawPath;
	if (candidate.startsWith("file://")) {
		try {
			candidate = fileURLToPath(candidate);
		} catch {
			throw new Error(`Invalid file URL path "${rawPath}".`);
		}
	}
	if (candidate === "~") {
		return homedir();
	}
	if (candidate.startsWith("~/") || candidate.startsWith("~\\")) {
		return join(homedir(), candidate.slice(2));
	}
	return candidate;
}

/** Resolve a target and check that it stays inside the allowed workspace. */
export function assertWithinWorkspace(
	workspaceDir: string,
	requestedPath: string,
	blockedRoots: readonly string[] = [],
	internalScope?: { dataDir: string; workspacesDir: string },
): string {
	mkdirSync(workspaceDir, { recursive: true });
	const canonicalRoot = realpathSync.native(resolve(workspaceDir));
	const canonicalData = internalScope ? resolveCanonicalPath(internalScope.dataDir) : null;
	const canonicalWorkspaces = internalScope ? resolveCanonicalPath(internalScope.workspacesDir) : null;

	const validateCandidate = (rawInput: string): string => {
		const normalized = expandPathSyntax(rawInput);
		const rawTarget = isAbsolute(normalized) ? normalized : join(canonicalRoot, normalized);
		const canonicalTarget = resolveCanonicalPath(rawTarget);
		if (canonicalData && canonicalWorkspaces) {
			if (isPathInside(canonicalTarget, canonicalData) && !isPathInside(canonicalTarget, canonicalWorkspaces)) {
				throw new Error("Access to the internal data directory is forbidden.");
			}
		}
		for (const blocked of blockedRoots) {
			const canonicalBlocked = resolveCanonicalPath(blocked);
			if (isPathInside(canonicalTarget, canonicalBlocked)) {
				throw new Error("Access to the internal data directory is forbidden.");
			}
		}
		if (!isPathInside(canonicalTarget, canonicalRoot)) {
			throw new Error(`Path "${requestedPath}" is outside this agent's workspace (${canonicalRoot}).`);
		}
		return canonicalTarget;
	};

	if (requestedPath.startsWith("@")) {
		const stripped = requestedPath.slice(1);
		if (
			stripped.startsWith("/") ||
			stripped.startsWith("\\") ||
			stripped.startsWith("~") ||
			stripped.startsWith("file://") ||
			stripped.startsWith("..")
		) {
			return validateCandidate(stripped);
		}
		validateCandidate(stripped);
	}
	return validateCandidate(requestedPath);
}

/** Check a proposed project folder against the workspace directory rules. */
export function assertSafeWorkspaceDir(
	candidateDir: string,
	dataDir: string,
	blockedRoots: readonly string[],
	workspacesDir?: string,
): string {
	const canonical = resolveCanonicalPath(expandPathSyntax(candidateDir));
	const canonicalDataDir = resolveCanonicalPath(dataDir);
	const canonicalWorkspacesDir = resolveCanonicalPath(workspacesDir ?? join(dataDir, "workspaces"));
	if (canonical === canonicalDataDir) {
		throw new Error("Workspace directory cannot be the app's internal data directory.");
	}
	if (isPathInside(canonical, canonicalDataDir) && !isPathInside(canonical, canonicalWorkspacesDir)) {
		throw new Error("Workspace directory cannot be inside the app's internal data directory.");
	}
	for (const blocked of blockedRoots) {
		const canonicalBlocked = resolveCanonicalPath(blocked);
		if (isPathInside(canonical, canonicalBlocked)) {
			throw new Error("Workspace directory cannot be inside the app's internal data directory.");
		}
	}
	return canonical;
}

function isPrivateIpv4(ip: string): boolean {
	const octets = ip.split(".").map((part) => Number(part));
	if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
		return true;
	}
	const [a, b, c] = octets as [number, number, number, number];
	if (a === 0 || a === 10 || a === 127) return true;
	if (a === 169 && b === 254) return true;
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 168) return true;
	if (a === 100 && b >= 64 && b <= 127) return true;
	if (a === 198 && (b === 18 || b === 19)) return true;
	if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
	if (a === 198 && b === 51 && c === 100) return true;
	if (a === 203 && b === 0 && c === 113) return true;
	if (a >= 224) return true;
	return false;
}

function isPrivateIpv6(ip: string): boolean {
	const normalized = ip.toLowerCase().replace(/^\[|\]$/g, "");
	if (
		normalized === "::1" ||
		normalized === "::" ||
		normalized === "0:0:0:0:0:0:0:1" ||
		normalized === "0:0:0:0:0:0:0:0"
	) {
		return true;
	}
	if (normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("ff")) return true;
	if (
		normalized.startsWith("fe8") ||
		normalized.startsWith("fe9") ||
		normalized.startsWith("fea") ||
		normalized.startsWith("feb")
	) {
		return true;
	}
	if (normalized.startsWith("::ffff:") || normalized.startsWith("0:0:0:0:0:ffff:")) {
		const mapped = normalized.slice(normalized.lastIndexOf(":ffff:") + ":ffff:".length);
		if (mapped.includes(".")) return isPrivateIpv4(mapped);
		const hexParts = mapped.split(":");
		if (hexParts.length === 2 && hexParts[0] && hexParts[1]) {
			const hi = Number.parseInt(hexParts[0], 16);
			const lo = Number.parseInt(hexParts[1], 16);
			if (Number.isInteger(hi) && Number.isInteger(lo) && hi >= 0 && hi <= 0xffff && lo >= 0 && lo <= 0xffff) {
				const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
				return isPrivateIpv4(ipv4);
			}
		}
		return true;
	}
	if (
		normalized.startsWith("64:ff9b:") ||
		normalized.startsWith("2002:") ||
		normalized.startsWith("100:") ||
		normalized.startsWith("2001:0:") ||
		normalized.startsWith("2001::") ||
		normalized.startsWith("::ffff:0:") ||
		normalized.startsWith("0:0:0:0:0:ffff:0:")
	) {
		return true;
	}
	return false;
}

function normalizeHost(hostname: string): string {
	return hostname
		.toLowerCase()
		.replace(/^\[|\]$/g, "")
		.replace(/\.+$/, "");
}

/** Return a rejection reason for a disallowed address or null if the initial check passes. */
export function isBlockedHostOrUrl(rawUrl: string): string | null {
	let parsed: URL;
	try {
		parsed = new URL(rawUrl);
	} catch {
		return "Invalid URL.";
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return `Protocol "${parsed.protocol}" is not allowed. Only http and https are permitted.`;
	}
	const host = normalizeHost(parsed.hostname);
	if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
		return "Access to localhost or local network hosts is blocked.";
	}
	if (/^\d+\.\d+\.\d+\.\d+$/.test(host) && isPrivateIpv4(host)) {
		return "Access to private or loopback IP addresses is blocked.";
	}
	if (host.includes(":") && isPrivateIpv6(host)) {
		return "Access to private or loopback IPv6 addresses is blocked.";
	}
	return null;
}

const dnsCheckCache = new Map<string, { allowed: boolean; reason?: string; expiresAt: number }>();

/** Check an HTTP or HTTPS destination and its resolved addresses before connecting. */
export async function assertPublicHttpUrl(rawUrl: string, options?: { bypassCache?: boolean }): Promise<URL> {
	const staticReason = isBlockedHostOrUrl(rawUrl);
	if (staticReason) throw new Error(staticReason);
	const parsed = new URL(rawUrl);
	const host = normalizeHost(parsed.hostname);

	const now = Date.now();
	if (!options?.bypassCache) {
		const cached = dnsCheckCache.get(host);
		if (cached && cached.expiresAt > now) {
			if (!cached.allowed) throw new Error(cached.reason || "Host is blocked.");
			return parsed;
		}
	}

	let records: Array<{ address: string; family: number }>;
	try {
		records = await lookup(host, { all: true });
	} catch {
		throw new Error(`Could not resolve hostname "${host}".`);
	}
	if (records.length === 0) {
		throw new Error(`Hostname "${host}" resolved to no IP addresses.`);
	}
	for (const record of records) {
		if (record.family === 4 && isPrivateIpv4(record.address)) {
			const reason = "URL resolves to a private or loopback IP address.";
			dnsCheckCache.set(host, { allowed: false, reason, expiresAt: now + 30_000 });
			throw new Error(reason);
		}
		if (record.family === 6 && isPrivateIpv6(record.address)) {
			const reason = "URL resolves to a private or loopback IPv6 address.";
			dnsCheckCache.set(host, { allowed: false, reason, expiresAt: now + 30_000 });
			throw new Error(reason);
		}
	}
	dnsCheckCache.set(host, { allowed: true, expiresAt: now + 30_000 });
	if (dnsCheckCache.size > 512) {
		const oldest = dnsCheckCache.keys().next().value;
		if (oldest) dnsCheckCache.delete(oldest);
	}
	return parsed;
}

const SAFE_CHILD_ENV_KEYS = new Set([
	"PATH",
	"HOME",
	"USER",
	"LOGNAME",
	"SHELL",
	"LANG",
	"TERM",
	"COLORTERM",
	"TMPDIR",
	"TEMP",
	"TMP",
	"DISPLAY",
	"WAYLAND_DISPLAY",
	"SYSTEMROOT",
	"SYSTEMDRIVE",
	"WINDIR",
	"PATHEXT",
	"USERPROFILE",
	"COMSPEC",
	"NODE_ENV",
	"TZ",
	"EDITOR",
	"VISUAL",
]);

const SAFE_CHILD_ENV_PREFIXES = ["LC_", "XDG_"];

/** Build an environment for a child process with optional caller overrides. */
export function scrubbedChildEnv(extra?: Record<string, string>): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (value === undefined) continue;
		const upper = key.toUpperCase();
		if (SAFE_CHILD_ENV_KEYS.has(upper) || SAFE_CHILD_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))) {
			env[key] = value;
		}
	}
	if (extra) {
		for (const [key, value] of Object.entries(extra)) {
			env[key] = value;
		}
	}
	return env;
}

/** Stop a process group started for a workspace command. */
export function killProcessGroup(pid: number | undefined): void | Promise<void> {
	if (!pid || pid <= 1) return;
	if (process.platform === "win32") {
		// The launcher can own several shells. Wait until their children release the workspace.
		const command = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
		return new Promise<void>((done) => {
			execFile(command, ["/F", "/T", "/PID", String(pid)], { windowsHide: true, timeout: 5000 }, (error) => {
				if (error && error.code !== 128) process.emitWarning("Could not stop a workspace process tree.");
				done();
			});
		});
	}
	// Never retry against a standalone PID after a detached group exits.
	const target = -pid;
	function send(signal: NodeJS.Signals) {
		try {
			return process.kill(target, signal);
		} catch (error) {
			if (systemErrorCode(error) !== "ESRCH") process.emitWarning("Could not stop a workspace process.");
			return false;
		}
	}
	if (send("SIGTERM")) setTimeout(() => send("SIGKILL"), 1200).unref();
}

/** Read cookie name and value pairs from an HTTP Cookie header. */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
	const out: Record<string, string> = {};
	if (!header) return out;
	for (const chunk of header.split(";")) {
		const idx = chunk.indexOf("=");
		if (idx <= 0) continue;
		const name = chunk.slice(0, idx).trim();
		const value = chunk.slice(idx + 1).trim();
		if (name) out[name] = value;
	}
	return out;
}

/** Identifies requests carrying host or paired device credentials. */
export class RequestAuth {
	readonly token: string;
	readonly #allowedOrigins = new Set<string>();
	readonly #allowedHosts = new Set<string>();

	constructor(allowedOrigins: readonly string[] = []) {
		this.token = randomBytes(32).toString("hex");
		for (const origin of allowedOrigins) {
			this.#allowedOrigins.add(origin);
		}
	}

	addAllowedOrigin(origin: string): void {
		this.#allowedOrigins.add(origin);
	}

	addAllowedHost(host: string): void {
		this.#allowedHosts.add(host.toLowerCase());
	}

	isHostAllowed(req: IncomingMessage): boolean {
		const raw = req.headers.host;
		if (!raw) return false;
		const normalized = raw.trim().toLowerCase();
		if (this.#allowedHosts.size === 0) {
			return (
				normalized === "127.0.0.1" ||
				normalized.startsWith("127.0.0.1:") ||
				normalized === "localhost" ||
				normalized.startsWith("localhost:") ||
				normalized === "[::1]" ||
				normalized.startsWith("[::1]:")
			);
		}
		return this.#allowedHosts.has(normalized);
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

	isOriginAllowed(req: IncomingMessage): boolean {
		const origin = req.headers.origin;
		if (!origin) return true;
		if (this.#allowedOrigins.has(origin)) return true;
		if (
			origin === "tauri://localhost" ||
			origin === "http://tauri.localhost" ||
			origin === "https://tauri.localhost"
		) {
			return true;
		}
		return false;
	}

	hasValidToken(req: IncomingMessage): boolean {
		const headerToken = req.headers["x-tome-token"];
		if (typeof headerToken === "string" && safeEqualStrings(headerToken, this.token)) return true;
		const authHeader = req.headers.authorization;
		if (typeof authHeader === "string" && authHeader.toLowerCase().startsWith("bearer ")) {
			const bearerToken = authHeader.slice(7).trim();
			if (bearerToken && safeEqualStrings(bearerToken, this.token)) return true;
		}
		const cookies = parseCookieHeader(req.headers.cookie);
		if (cookies.tome_app_session && safeEqualStrings(cookies.tome_app_session, this.token)) return true;
		const protocolHeader = req.headers["sec-websocket-protocol"];
		if (typeof protocolHeader === "string") {
			const expected = `tome-token.${this.token}`;
			for (const entry of protocolHeader.split(",").map((s) => s.trim())) {
				if (safeEqualStrings(entry, expected)) return true;
			}
		}
		return false;
	}

	cookieHeader(): string {
		return `tome_app_session=${this.token}; Path=/; HttpOnly; SameSite=Strict`;
	}
}

/** Check a command string for shell syntax that requires closer inspection. */
export function hasShellMetacharacters(command: string): boolean {
	return /[;&|`$<>()\n\r]/.test(command);
}

/** Read response text up to the supplied byte limit. */
export async function readBoundedResponseText(res: Response, maxBytes: number): Promise<string> {
	const reader = res.body?.getReader();
	if (!reader) {
		const fallback = await res.text();
		return fallback.length > maxBytes ? fallback.slice(0, maxBytes) : fallback;
	}
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			const remaining = maxBytes - total;
			if (value.byteLength >= remaining) {
				chunks.push(value.subarray(0, remaining));
				total += remaining;
				await reader.cancel().catch(() => {});
				break;
			}
			chunks.push(value);
			total += value.byteLength;
		}
	} finally {
		reader.releaseLock();
	}
	return Buffer.concat(chunks, total).toString("utf8");
}
