import { systemErrorCode } from "./system-error.js";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { chmodSync, lstatSync, mkdirSync, readlinkSync, realpathSync } from "node:fs";
import { RequestCredentials } from "@tome/kit/auth/node";
export { credentialHash as sha256Hex } from "@tome/kit/auth/node";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, parse, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { openWorkspaceKey } from "./storage/workspace-key.js";
const MAX_SYMLINK_DEPTH = 40;

/** Encrypts and recovers secrets using the workspace key. */
export class SecretBox {
	readonly #key: Buffer;

	constructor(source: string | Buffer) {
		this.#key = typeof source === "string" ? openWorkspaceKey(prepareDataDirectory(source)) : source;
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

// Reuse only the parent resolved in this check. An entry may become a link
// between two results of the same file search, so inspect the leaf each time.
function resolveDataEntry(path: string, canonicalData: string | null) {
	const absolute = resolve(path);
	if (dirname(absolute) === canonicalData) {
		const entry = lstatSync(absolute, { throwIfNoEntry: false });
		if (!entry) return absolute;
		if (!entry.isSymbolicLink()) return nativePath(absolute);
	}
	return resolveCanonicalPath(absolute);
}

// Lock files, the database and the key can all be opened independently.
export function resolveDataDirectory(directory: string): string {
	const path = resolveCanonicalPath(directory);
	if (
		!directory.trim() ||
		path === parse(path).root ||
		path === resolveCanonicalPath(homedir()) ||
		path === resolveCanonicalPath(tmpdir())
	) {
		throw new Error(
			"Choose a dedicated data directory. A home folder, drive root or temporary root cannot store workspace data directly.",
		);
	}
	return path;
}

export const recoveryMarker = ".tome-restoring";

export function prepareDataDirectory(directory: string): string {
	const path = resolveDataDirectory(directory);
	mkdirSync(path, { recursive: true, mode: 0o700 });
	const info = lstatSync(path);
	if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid())) {
		throw new Error("Choose a dedicated data directory owned by your account.");
	}
	if (lstatSync(join(path, recoveryMarker), { throwIfNoEntry: false }))
		throw new Error("This workspace recovery is incomplete. Restore the backup into a new folder.");
	if ((info.mode & 0o7777) !== 0o700) chmodSync(path, 0o700);
	return path;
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
			if (isPathInside(canonicalTarget, resolveDataEntry(blocked, canonicalData))) {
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
		if (isPathInside(canonical, resolveDataEntry(blocked, canonicalDataDir))) {
			throw new Error("Workspace directory cannot be inside the app's internal data directory.");
		}
	}
	return canonical;
}

function validOctets(parts: number[]): parts is [number, number, number, number] {
	return parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255);
}

function isPrivateIpv4(ip: string): boolean {
	const octets = ip.split(".").map(Number);
	if (!validOctets(octets)) return true;
	const [a, b, c] = octets;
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
		normalized.startsWith("2001::")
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

const dnsCheckCache = new Map<string, { reason: string | null; expiresAt: number }>();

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
			if (cached.reason) throw new Error(cached.reason);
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
	let reason: string | null = null;
	for (const record of records) {
		if (record.family === 4 && isPrivateIpv4(record.address))
			reason = "URL resolves to a private or loopback IP address.";
		if (record.family === 6 && isPrivateIpv6(record.address))
			reason = "URL resolves to a private or loopback IPv6 address.";
		if (reason) break;
	}
	dnsCheckCache.set(host, { reason, expiresAt: now + 30_000 });
	if (dnsCheckCache.size > 512) {
		const oldest = dnsCheckCache.keys().next().value;
		if (oldest !== undefined) dnsCheckCache.delete(oldest);
	}
	if (reason) throw new Error(reason);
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

/** Desktop origins and credential names belong to the workspace. */
export class RequestAuth extends RequestCredentials {
	constructor(allowedOrigins: readonly string[] = []) {
		super({
			header: "x-tome-token",
			cookie: "tome_app_session",
			protocol: "tome-token",
			origins: [...allowedOrigins, "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"],
		});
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
