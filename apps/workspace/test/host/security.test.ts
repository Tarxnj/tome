import { acquireServerLock } from "../../src/host-lock.js";
import { mkdtempSync, realpathSync, readFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	killProcessGroup,
	readBoundedResponseText,
	assertSafeWorkspaceDir,
	assertWithinWorkspace,
	hasShellMetacharacters,
	isBlockedHostOrUrl,
	RequestAuth,
	scrubbedChildEnv,
	SecretBox,
} from "../../src/security.js";

const tempDirs: string[] = [];
function makeTmp(): string {
	const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "tome-sec-")));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("SecretBox", () => {
	it("requires a private regular master key and leaves linked files alone", () => {
		const dir = makeTmp();
		const file = join(dir, "master.key");
		const other = join(dir, "other");
		writeFileSync(other, Buffer.alloc(32).toString("base64"));
		symlinkSync(other, file);
		expect(() => new SecretBox(dir)).toThrow(/master key/i);
		rmSync(file);
		writeFileSync(file, "invalid");
		expect(() => new SecretBox(dir)).toThrow(/length/);
	});
	it("encrypts and decrypts secrets and detects tampering", () => {
		const dir = makeTmp();
		const box = new SecretBox(dir);
		const ciphertext = box.encrypt("sk-ant-secret-value-123");
		expect(ciphertext).not.toContain("sk-ant");
		expect(box.decrypt(ciphertext)).toBe("sk-ant-secret-value-123");

		const reloaded = new SecretBox(dir);
		expect(reloaded.decrypt(ciphertext)).toBe("sk-ant-secret-value-123");

		const parts = ciphertext.split(":");
		parts[3] = Buffer.from("tampered").toString("base64");
		expect(() => reloaded.decrypt(parts.join(":"))).toThrow();
	});
});

describe("Workspace path jail", () => {
	it("allows paths inside workspace and blocks traversal, symlinks, dangling symlinks, and blocked roots", () => {
		const root = makeTmp();
		const workspace = join(root, "ws");
		const sibling = join(root, "ws-evil");
		const dataDir = join(root, ".tome-workspace");
		mkdirSync(workspace, { recursive: true });
		mkdirSync(sibling, { recursive: true });
		mkdirSync(dataDir, { recursive: true });
		writeFileSync(join(sibling, "secret.txt"), "nope");
		writeFileSync(join(dataDir, "master.key"), "key");
		symlinkSync(join(sibling, "secret.txt"), join(workspace, "escape-link.txt"));
		symlinkSync(join(sibling, "nonexistent.txt"), join(workspace, "dangling-link.txt"));

		expect(assertWithinWorkspace(workspace, "notes/todo.md", [dataDir])).toBe(join(workspace, "notes/todo.md"));
		expect(() => assertWithinWorkspace(workspace, "../ws-evil/secret.txt", [dataDir])).toThrow(/outside/i);
		expect(() => assertWithinWorkspace(workspace, join(sibling, "secret.txt"), [dataDir])).toThrow(/outside/i);
		expect(() => assertWithinWorkspace(workspace, "escape-link.txt", [dataDir])).toThrow(/outside/i);
		expect(() => assertWithinWorkspace(workspace, "dangling-link.txt", [dataDir])).toThrow(/outside/i);
		expect(() => assertWithinWorkspace(workspace, join(dataDir, "master.key"), [dataDir])).toThrow(/forbidden/i);

		symlinkSync("loop", join(workspace, "loop"));
		expect(() => assertWithinWorkspace(workspace, "loop/notes.txt", [dataDir])).toThrow(/too many symbolic links/);
		expect(() => assertWithinWorkspace(workspace, "@escape-link.txt", [dataDir])).toThrow(/outside/i);
		expect(() => assertWithinWorkspace(workspace, "@~", [dataDir])).toThrow(/outside/i);
		expect(assertWithinWorkspace(workspace, "@draft.md", [dataDir])).toBe(join(workspace, "@draft.md"));

		expect(() => assertWithinWorkspace(workspace, "file:///%ZZ", [dataDir])).toThrow(/Invalid file URL/);
		expect(() => assertSafeWorkspaceDir(sibling, dataDir, [sibling])).toThrow(/internal data directory/);
		const sensitive = [join(dataDir, "master.key"), join(dataDir, "browsers")];
		expect(() => assertSafeWorkspaceDir(dataDir, dataDir, sensitive)).toThrow(/internal data directory/i);
		expect(() => assertSafeWorkspaceDir(join(dataDir, "browsers/b1"), dataDir, sensitive)).toThrow(
			/internal data directory/i,
		);
		expect(assertSafeWorkspaceDir(join(dataDir, "workspaces/b1"), dataDir, sensitive)).toBe(
			join(dataDir, "workspaces/b1"),
		);
	});
});

describe("SSRF URL guard", () => {
	it("blocks loopback, trailing-dot localhost, private IPs, IPv4-mapped IPv6, and allows public HTTPS", () => {
		expect(isBlockedHostOrUrl("file:///etc/passwd")).toMatch(/not allowed/i);
		expect(isBlockedHostOrUrl("http://127.0.0.1:4188/api/approvals")).toMatch(/private|loopback/i);
		expect(isBlockedHostOrUrl("http://localhost:4188/api/approvals")).toMatch(/localhost/i);
		expect(isBlockedHostOrUrl("http://localhost.:4188/api/approvals")).toMatch(/localhost/i);
		expect(isBlockedHostOrUrl("http://169.254.169.254/latest/meta-data/")).toMatch(/private|loopback/i);
		expect(isBlockedHostOrUrl("http://10.0.0.5/internal")).toMatch(/private|loopback/i);
		expect(isBlockedHostOrUrl("http://192.168.1.1/admin")).toMatch(/private|loopback/i);
		expect(isBlockedHostOrUrl("http://198.18.0.1/bench")).toMatch(/private|loopback/i);
		expect(isBlockedHostOrUrl("http://[::1]:4188/")).toMatch(/IPv6/i);
		expect(isBlockedHostOrUrl("http://[::ffff:127.0.0.1]:4188/")).toMatch(/IPv6/i);
		expect(isBlockedHostOrUrl("http://[::ffff:7f00:1]:4188/")).toMatch(/IPv6/i);
		expect(isBlockedHostOrUrl("http://[64:ff9b::127.0.0.1]/")).toMatch(/IPv6/i);
		expect(isBlockedHostOrUrl("http://[2002:7f00:1::]/")).toMatch(/IPv6/i);
		expect(isBlockedHostOrUrl("https://[2606:4700:4700::1111]/")).toBeNull();
		expect(isBlockedHostOrUrl("https://example.com/docs")).toBeNull();
	});
});

describe("RequestAuth, child env allowlist, and server lock", () => {
	it("enforces Host, Sec-Fetch-Site, Origin allowlist, and token verification", () => {
		const auth = new RequestAuth(["http://127.0.0.1:4188"]);

		const makeReq = (headers: Record<string, string>) => ({ headers }) as unknown as IncomingMessage;

		expect(auth.isHostAllowed(makeReq({ host: "[::1]:4188" }))).toBe(true);
		expect(auth.isHostAllowed(makeReq({ host: "outside.example" }))).toBe(false);
		auth.addAllowedHost("127.0.0.1:4188");
		expect(auth.isHostAllowed(makeReq({ host: "[::1]:4188" }))).toBe(false);
		expect(auth.isOriginAllowed(makeReq({ origin: "tauri://localhost" }))).toBe(true);
		expect(auth.isCrossSiteFetch(makeReq({ "sec-fetch-site": "same-site", origin: "http://127.0.0.1:4188" }))).toBe(
			false,
		);
		expect(auth.isHostAllowed(makeReq({ host: "127.0.0.1:4188" }))).toBe(true);
		expect(auth.isHostAllowed(makeReq({ host: "attacker.example:4188" }))).toBe(false);
		expect(auth.isCrossSiteFetch(makeReq({ "sec-fetch-site": "cross-site" }))).toBe(true);
		expect(auth.isCrossSiteFetch(makeReq({ "sec-fetch-site": "same-site" }))).toBe(true);
		expect(auth.isCrossSiteFetch(makeReq({ "sec-fetch-site": "same-origin" }))).toBe(false);
		expect(auth.isOriginAllowed(makeReq({ origin: "http://127.0.0.1:4188" }))).toBe(true);
		expect(auth.isOriginAllowed(makeReq({ origin: "https://evil.example" }))).toBe(false);
		expect(auth.hasValidToken(makeReq({}))).toBe(false);
		expect(auth.hasValidToken(makeReq({ "x-tome-token": auth.token }))).toBe(true);
		expect(auth.hasValidToken(makeReq({ authorization: `Bearer ${auth.token}` }))).toBe(true);
		expect(auth.hasValidToken(makeReq({ cookie: `foo=1; tome_app_session=${auth.token}` }))).toBe(true);
		expect(auth.hasValidToken(makeReq({ "sec-websocket-protocol": `tome-token.${auth.token}` }))).toBe(true);
	});

	it("scrubs non-allowlisted secrets from child process environments", () => {
		process.env.TOME_TEST_SECRET_TOKEN = "super-secret";
		process.env.DATABASE_URL = "postgres://secret";
		try {
			const env = scrubbedChildEnv({ CUSTOM_FLAG: "ok" });
			expect(env.TOME_TEST_SECRET_TOKEN).toBeUndefined();
			expect(env.DATABASE_URL).toBeUndefined();
			expect(env.CUSTOM_FLAG).toBe("ok");
			expect(env.PATH).toBe(process.env.PATH);
		} finally {
			delete process.env.TOME_TEST_SECRET_TOKEN;
			delete process.env.DATABASE_URL;
		}
	});

	it("acquires and releases PID lock cleanly", () => {
		const dir = makeTmp();
		const lock = acquireServerLock(dir, 4188);
		lock.release();
		const lock2 = acquireServerLock(dir, 4188);
		lock2.release();
	});

	it("detects shell metacharacters", () => {
		expect(hasShellMetacharacters("ls -la src")).toBe(false);
		expect(hasShellMetacharacters("ls && rm -rf /")).toBe(true);
		expect(hasShellMetacharacters("echo $(whoami)")).toBe(true);
	});
});

it("does not allow two hosts in one process to own the same data, even on different ports", () => {
	const dir = makeTmp();
	const first = acquireServerLock(dir, 4188);
	try {
		expect(() => acquireServerLock(dir, 4190)).toThrow(/already running/);
	} finally {
		first.release();
		first.release();
	}
	const next = acquireServerLock(dir, 4190);
	next.release();
});

it("recovers a timestamped host marker when another process has reused the PID", () => {
	const dir = makeTmp();
	const path = join(dir, "server.lock");
	writeFileSync(path, JSON.stringify({ pid: process.ppid, port: 4188, startedAt: "2000-01-01T00:00:00.000Z" }));
	const lock = acquireServerLock(dir, 4190);
	try {
		expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ pid: process.pid, port: 4190 });
		expect(() => acquireServerLock(dir, 4191)).toThrow(/already running/);
	} finally {
		lock.release();
	}
});

it("recognizes a live legacy owner, recovers a stale file and leaves a replacement lock alone", () => {
	const dir = makeTmp();
	const path = join(dir, "server.lock");
	const live = JSON.stringify({ pid: process.ppid, port: 4188 });
	writeFileSync(path, live);
	expect(() => acquireServerLock(dir, 4190)).toThrow(/already running/);
	writeFileSync(path, "unreadable");
	const lock = acquireServerLock(dir, 4188);
	writeFileSync(path, live);
	lock.release();
	expect(readFileSync(path, "utf8")).toBe(live);
});
it("cancels a streamed response at the byte budget", async () => {
	let cancelled = false;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode("hi"));
			controller.enqueue(new TextEncoder().encode(" there"));
		},
		cancel() {
			cancelled = true;
		},
	});
	expect(await readBoundedResponseText(new Response(stream), 5)).toBe("hi th");
	expect(cancelled).toBe(true);
	expect(await readBoundedResponseText(new Response(null), 100)).toBe("");
});

it.skipIf(process.platform === "win32")(
	"does not switch from an exited group to an unrelated process on escalation",
	() => {
		vi.useFakeTimers();
		const kill = vi
			.spyOn(process, "kill")
			.mockReturnValueOnce(true)
			.mockImplementation(() => {
				throw Object.assign(new Error("already gone"), { code: "ESRCH" });
			});
		try {
			killProcessGroup(123);
			vi.advanceTimersByTime(1500);
			expect(kill.mock.calls).toEqual([
				[-123, "SIGTERM"],
				[-123, "SIGKILL"],
			]);
			killProcessGroup(456);
			vi.advanceTimersByTime(1500);
			expect(kill.mock.calls.slice(2)).toEqual([[-456, "SIGTERM"]]);
		} finally {
			kill.mockRestore();
			vi.useRealTimers();
		}
	},
);
