import * as fs from "node:fs";
import { killProcessGroup } from "../../src/process-group.js";
import { acquireServerLock } from "../../src/host-lock.js";
import {
	linkSync,
	mkdtempSync,
	realpathSync,
	readFileSync,
	mkdirSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	readBoundedResponseText,
	assertSafeWorkspaceDir,
	assertWithinWorkspace,
	hasShellMetacharacters,
	isBlockedHostOrUrl,
	RequestAuth,
	resolveDataDirectory,
	scrubbedChildEnv,
	SecretBox,
} from "../../src/security.js";

vi.mock("node:fs", async (original) => ({ ...(await original<typeof fs>()) }));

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

it("requires a dedicated folder for locks and credentials", () => {
	const parent = makeTmp();
	for (const path of ["", "  ", tmpdir(), parse(parent).root])
		expect(() => resolveDataDirectory(path)).toThrow(/dedicated data directory/);
	const nested = join(parent, "data");
	mkdirSync(nested, { mode: 0o755 });
	if (process.getuid) {
		const uid = process.getuid();
		const other = vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
		try {
			expect(() => acquireServerLock(nested, 0)).toThrow(/owned by your account/);
			expect(() => new SecretBox(nested)).toThrow(/owned by your account/);
			expect(fs.readdirSync(nested)).toEqual([]);
		} finally {
			other.mockRestore();
		}
	}
	const link = join(parent, "link");
	symlinkSync(nested, link, "junction");
	const secrets = new SecretBox(link);
	const message = secrets.encrypt("example");
	expect(new SecretBox(nested).decrypt(message)).toBe("example");
	if (process.platform !== "win32") expect(fs.statSync(nested).mode & 0o777).toBe(0o700);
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
	it("rechecks protected entries when a directory link appears during a search", () => {
		const dataDir = makeTmp();
		const workspacesDir = join(dataDir, "workspaces");
		const project = join(workspacesDir, "project");
		const downloads = join(project, "downloads");
		const blocked = join(dataDir, "backups");
		mkdirSync(downloads, { recursive: true });
		const file = () => assertWithinWorkspace(project, "downloads/file", [blocked], { dataDir, workspacesDir });
		expect(file()).toBe(join(downloads, "file"));
		symlinkSync(downloads, blocked, "junction");
		expect(file).toThrow(/forbidden/);
		expect(() => assertSafeWorkspaceDir(downloads, dataDir, [blocked])).toThrow(/internal data directory/);
		fs.unlinkSync(blocked);
		mkdirSync(blocked);
		expect(file()).toBe(join(downloads, "file"));
	});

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

		const makeReq = (headers: Record<string, string>) =>
			Object.assign(new IncomingMessage(new Socket()), { headers });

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

it.each(["owner.sqlite", "server.lock"])("refuses linked %s files without changing their target", (name) => {
	const dir = makeTmp();
	const file = join(dir, name);
	const target = join(dir, "existing-file");
	writeFileSync(target, "");
	for (const link of [symlinkSync, linkSync]) {
		link(target, file);
		expect(() => acquireServerLock(dir, 4188).release()).toThrow(/private regular/);
		expect(readFileSync(target, "utf8")).toBe("");
		rmSync(file);
	}
	acquireServerLock(dir, 4188).release();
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

it.skipIf(process.platform === "win32")("stops checking an exited process group before escalation", async () => {
	vi.useFakeTimers();
	const kill = vi
		.spyOn(process, "kill")
		.mockReturnValueOnce(true)
		.mockImplementation(() => {
			throw Object.assign(new Error("already gone"), { code: "ESRCH" });
		});
	try {
		const drain = killProcessGroup(123);
		await vi.advanceTimersByTimeAsync(1500);
		await drain;
		expect(kill.mock.calls).toEqual([
			[-123, "SIGTERM"],
			[-123, 0],
		]);
		await killProcessGroup(456);
		await vi.advanceTimersByTimeAsync(1500);
		expect(kill.mock.calls.slice(2)).toEqual([[-456, "SIGTERM"]]);
	} finally {
		kill.mockRestore();
		vi.useRealTimers();
	}
});

it("keeps ownership when a prior owner's process cannot be inspected", () => {
	const dir = makeTmp();
	const path = join(dir, "server.lock");
	const live = JSON.stringify({ pid: process.ppid, port: 4131 });
	writeFileSync(path, live);
	const probe = vi.spyOn(process, "kill").mockImplementationOnce(() => {
		throw Object.assign(new Error("Not allowed"), { code: "EPERM" });
	});
	try {
		expect(() => acquireServerLock(dir, 4188)).toThrow("already running");
		expect(probe).toHaveBeenCalledWith(process.ppid, 0);
		expect(readFileSync(path, "utf8")).toBe(live);
	} finally {
		probe.mockRestore();
	}
});

it("never claims a legacy marker when parsing failed for a reason other than corrupt JSON", () => {
	const dir = makeTmp();
	const marker = join(dir, "server.lock");
	const owner = JSON.stringify({ pid: process.ppid, port: 4190 });
	writeFileSync(marker, owner);
	const failure = new RangeError("Could not allocate the marker");
	const parse = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
		throw failure;
	});
	try {
		expect(() => acquireServerLock(dir, 4188)).toThrow(failure);
	} finally {
		parse.mockRestore();
	}
	expect(readFileSync(marker, "utf8")).toBe(owner);
	rmSync(marker);
	acquireServerLock(dir, 4188).release();
});

it("cleans up a partially written marker and lets the next start claim the directory", () => {
	const dir = makeTmp();
	const write = fs.writeFileSync;
	const failure = Object.assign(new Error("The volume is full"), { code: "ENOSPC" });
	const disk = vi.spyOn(fs, "writeFileSync").mockImplementationOnce((target, _marker, options) => {
		write(target, "{", options);
		throw failure;
	});
	try {
		expect(() => acquireServerLock(dir, 4188)).toThrow(failure);
	} finally {
		disk.mockRestore();
	}
	expect(fs.readdirSync(dir)).toEqual(["owner.sqlite"]);
	acquireServerLock(dir, 4188).release();
});

it("reports an unreadable marker and still releases the ownership database", () => {
	const dir = makeTmp();
	const path = join(dir, "server.lock");
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		const lock = acquireServerLock(dir, 4188);
		rmSync(path);
		mkdirSync(path);
		lock.release();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("server.lock"));
		expect(() => acquireServerLock(dir, 4188)).toThrow();
		rmSync(path, { recursive: true });
		acquireServerLock(dir, 4188).release();
	} finally {
		warning.mockRestore();
	}
});

it("propagates filesystem errors when checking the workspace path", () => {
	const dir = makeTmp();
	expect(() => assertWithinWorkspace(dir, "invalid\0segment", [])).toThrow(/null bytes|invalid|nul/i);
});
