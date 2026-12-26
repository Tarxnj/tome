import * as fs from "node:fs";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { checkout } from "../../git/server/checkout.js";
import { copyWorkspace } from "../server/workspace-copy.js";
import {
	chmodSync,
	existsSync,
	linkSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	unlinkSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { runCli } from "../../../cli.js";
import { createTomeServer } from "../../../src/http/http-server.js";
import { SecretBox } from "../../../src/security.js";
import { SqliteCredentialStore } from "../../../src/storage/credential-store.js";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";

vi.mock("node:fs", async (original) => ({ ...(await original<typeof fs>()) }));

it("copies a stopped owner workspace through a remounted volume and reopens it independently", async () => {
	const root = realpathSync.native(mkdtempSync(join(tmpdir(), "tome-copy-")));
	const source = join(root, "original"),
		volume = join(root, "volume"),
		mounted = join(root, "mounted"),
		target = join(root, "restored");
	const copy = (from: string, to: string) => runCli(["copy-workspace", to, "--data-dir", from]);
	const start = (dataDir: string) => createTomeServer({ dataDir, port: 0 });
	const alias = join(root, "linked-parent");
	symlinkSync(root, alias, "dir");
	let host = await start(join(alias, "original"));
	try {
		const chat = await host.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
		const path = join(source, "attachments", "a.txt");
		writeFileSync(path, "draft");
		const file = await host.db.createAttachment({
			filename: "a.txt",
			channelId: chat.id,
			mimeType: "text/plain",
			modality: "document",
			sizeBytes: 5,
			diskPath: path,
		});
		const workspace = join(source, "workspaces", "default");
		writeFileSync(join(workspace, "app.js"), "hello");
		const saved = { type: "api_key", key: "fixture-only" } as const;
		await new SqliteCredentialStore(host.db.sqlite, new SecretBox(source)).modify("fixture", async () => saved);
		await host.db.sqlite.run(
			"INSERT INTO tome_app_devices(id,name,session_hash,expires,created_at) VALUES('phone','Phone','hash',99999,'today')",
		);
		await expect(copy(source, volume)).rejects.toThrow("already running");
		expect(host.db.sensitiveInternalPaths()).toContain(join(source, "tunnel.json"));
		const desktop = join(source, "desktop-webview");
		expect(host.db.sensitiveInternalPaths()).toContain(desktop);
		mkdirSync(desktop);
		writeFileSync(join(desktop, "cookies"), "local");
		await host.close();
		const failure = Object.assign(new Error("lost drive"), { code: "EIO" });
		const check = vi.spyOn(fs, "accessSync").mockImplementationOnce(() => {
			throw failure;
		});
		try {
			expect(() => copyWorkspace(source, volume)).toThrow(failure);
			expect(existsSync(volume)).toBe(false);
		} finally {
			check.mockRestore();
		}
		await expect(copy(source, join(workspace, "nested"))).rejects.toThrow("outside");
		writeFileSync(join(source, "tunnel.json"), "machine specific");
		expect(host.db.sensitiveInternalPaths()).toContain(join(source, "machines.json"));
		writeFileSync(join(source, "machines.json"), "local only");
		const extraKey = join(root, "key-copy");
		linkSync(join(source, "master.key"), extraKey);
		await expect(copy(source, volume)).rejects.toThrow("master key");
		expect(existsSync(volume)).toBe(false);
		unlinkSync(extraKey);
		const link = join(workspace, "outside");
		symlinkSync(join(source, "master.key"), link);
		await expect(copy(source, volume)).rejects.toThrow("link");
		expect(existsSync(volume)).toBe(false);
		rmSync(link);
		await copy(source, volume);
		await expect(copy(source, volume)).rejects.toThrow("exist");
		renameSync(volume, mounted);
		rmSync(source, { recursive: true });
		await copy(mounted, target);
		expect(statSync(target).isDirectory()).toBe(true);
		if (process.platform !== "win32") expect(statSync(target).mode & 0o077).toBe(0);
		expect(existsSync(join(target, "tunnel.json"))).toBe(false);
		expect(existsSync(join(target, "machines.json"))).toBe(false);
		expect(existsSync(join(target, "desktop-webview"))).toBe(false);
		host = await start(target);
		expect(await host.db.getChannel(chat.id)).toBeTruthy();
		const agent = await host.db.getAgent(DEFAULT_AGENT_ID);
		expect(agent?.workspaceDir).toBe(join(target, "workspaces", "default"));
		expect(readFileSync(join(expectPresent(agent).workspaceDir, "app.js"), "utf8")).toBe("hello");
		expect((await host.db.getAttachment(file.id))?.diskPath).toBe(join(target, "attachments", "a.txt"));
		expect(readFileSync(join(target, "attachments", "a.txt"), "utf8")).toBe("draft");
		expect(await new SqliteCredentialStore(host.db.sqlite, new SecretBox(target)).read("fixture")).toEqual(saved);
		expect(await host.db.sqlite.all("SELECT id FROM tome_app_devices")).toEqual([]);
	} finally {
		await host.close();
		rmSync(root, { recursive: true, force: true });
	}
});

it("rejects an incomplete workspace and external project paths without leaving a partial copy", async () => {
	const root = mkdtempSync(join(tmpdir(), "tome-external-"));
	const source = join(root, "source");
	const target = join(root, "copy");
	const copy = () => runCli(["copy-workspace", target, "--data-dir", source]);
	try {
		await expect(runCli(["copy-workspace", "--overwrite", target])).rejects.toThrow("Use tome copy-workspace");
		const host = await createTomeServer({ dataDir: source, port: 0 });
		try {
			await host.db.sqlite.run("UPDATE tome_app_agents SET workspace_dir=?", root);
		} finally {
			await host.close();
		}
		await expect(copy()).rejects.toThrow("external");
		expect(existsSync(target)).toBe(false);
		const marker = join(source, ".tome-copy-root");
		symlinkSync(join(source, "master.key"), marker);
		await expect(copy()).rejects.toThrow("Invalid workspace marker");
		expect(existsSync(target)).toBe(false);
		unlinkSync(marker);
		mkdirSync(marker);
		await expect.soft(copy()).rejects.toThrow("Invalid workspace marker");
		rmSync(marker, { recursive: true });
		writeFileSync(join(source, "master.key"), "wrong");
		await expect(copy()).rejects.toThrow("master key");
		expect(existsSync(target)).toBe(false);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it("removes a failed copy when the source contains a broken foreign key", async () => {
	const root = mkdtempSync(join(tmpdir(), "tome-inconsistent-copy-"));
	const source = join(root, "source");
	const target = join(root, "copy");
	try {
		const host = await createTomeServer({ dataDir: source, port: 0 });
		await host.close();
		const db = new DatabaseSync(join(source, "tome.sqlite"));
		try {
			db.exec(
				"PRAGMA foreign_keys=OFF; CREATE TABLE references_to_agents(agent TEXT REFERENCES tome_app_agents(id)); INSERT INTO references_to_agents VALUES('missing')",
			);
		} finally {
			db.close();
		}
		expect(() => copyWorkspace(source, target)).toThrow("failed database verification");
		expect(existsSync(target)).toBe(false);
		expect(existsSync(join(source, "tome.sqlite"))).toBe(true);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

it.each(["offline", "encrypted"])(
	"restores %s linked worktrees, including the index, after remounting with no source",
	async (format) => {
		const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "tome-copy-tree-")));
		const source = join(dir, "source");
		const volume = join(dir, "copy");
		const mounted = join(dir, "other drive");
		const target = join(dir, "restored");
		const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
		try {
			const host = await createTomeServer({ dataDir: source, port: 0 });
			const project = await host.db.createProject({ name: "Draft", projectMachine: "" });
			const chat = await host.runtime.createChannel({ agentId: project.id });
			const root = project.workspaceDir;
			const key = join(dir, "original.key");
			try {
				git(root, "init", "-b", "main");
				git(
					root,
					"-c",
					"user.name=Local",
					"-c",
					"user.email=t@example.invalid",
					"commit",
					"--allow-empty",
					"-qm",
					"initial",
				);
				const tree = expectPresent(await checkout(host.db, root, "sub-test", true));
				await host.db.sqlite.run("INSERT INTO tome_app_checkouts VALUES(?,?,?)", chat.id, tree.folder, tree.branch);
				writeFileSync(join(tree.folder, "note"), "one");
				git(tree.folder, "add", "note");
				writeFileSync(join(tree.folder, "note"), "two");
				writeFileSync(join(tree.folder, "new"), "three");
				if (format === "encrypted") {
					mkdirSync(volume);
					fs.copyFileSync(join(source, "master.key"), key);
					const response = await fetch(`${host.url}/api/backups/continuous`, {
						method: "POST",
						headers: { "x-tome-token": host.token, "content-type": "application/json" },
						body: JSON.stringify({ action: "enable", directory: volume }),
					});
					expect(response.status).toBe(200);
				}
			} finally {
				await host.close();
			}
			if (format === "offline") {
				const marker = join(source, "workspaces/tree-sub-test/.git");
				const saved = readFileSync(marker, "utf8");
				unlinkSync(marker);
				writeFileSync(marker, "gitdir: /unrelated/.git/worktrees/other");
				expect(() => copyWorkspace(source, volume)).toThrow(/worktree/i);
				expect(existsSync(volume)).toBe(false);
				writeFileSync(marker, saved);
				const admin = saved.slice("gitdir: ".length).trimEnd();
				const reverse = join(admin, "gitdir");
				const originalReverse = readFileSync(reverse, "utf8");
				writeFileSync(reverse, join(dir, "outside", ".git"));
				expect(() => copyWorkspace(source, volume)).toThrow(/worktree/i);
				expect(existsSync(volume)).toBe(false);
				writeFileSync(reverse, originalReverse);
				renameSync(join(root, ".git"), join(dir, "hidden-admin"));
				renameSync(marker, join(dir, "hidden-marker"));
				expect(() => copyWorkspace(source, volume)).toThrow(/worktree/i);
				expect(existsSync(volume)).toBe(false);
				renameSync(join(dir, "hidden-marker"), marker);
				renameSync(join(dir, "hidden-admin"), join(root, ".git"));
				copyWorkspace(source, volume);
				expect(readFileSync(marker, "utf8")).toBe(saved);
			}
			renameSync(volume, mounted);
			rmSync(source, { recursive: true });
			if (format === "offline") copyWorkspace(mounted, target);
			else await runCli(["recover", mounted, target, "--key-file", key, "--source-stopped"]);
			rmSync(mounted, { recursive: true });
			const restored = await createTomeServer({ dataDir: target, port: 0 });
			try {
				const tree = expectPresent(await restored.db.getAgent(project.id, chat.id)).workspaceDir;
				expect(tree).toBe(join(target, "workspaces/tree-sub-test"));
				expect(git(tree, "status", "--porcelain")).toBe("AM note\n?? new");
				expect(git(tree, "show", ":note")).toBe("one");
				expect(readFileSync(join(tree, "note"), "utf8")).toBe("two");
				expect(git(tree, "worktree", "list")).toContain(tree.replaceAll("\\", "/"));
				expect(git(tree, "worktree", "list")).not.toContain(source.replaceAll("\\", "/"));
			} finally {
				await restored.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	},
);

it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)(
	"restores a read-only export without a lock file and refuses a live directory",
	async () => {
		const root = mkdtempSync(join(tmpdir(), "tome-read-only-"));
		const source = join(root, "live"),
			volume = join(root, "snapshot"),
			target = join(root, "restored");
		try {
			const server = await createTomeServer({ dataDir: source, port: 0 });
			await server.close();
			copyWorkspace(source, volume);
			chmodSync(volume, 0o500);
			try {
				copyWorkspace(volume, target);
				expect(readFileSync(join(target, "master.key"))).toEqual(readFileSync(join(source, "master.key")));
				expect(existsSync(join(volume, "owner.sqlite"))).toBe(false);
			} finally {
				chmodSync(volume, 0o700);
			}
			for (const marker of [
				"owner.sqlite",
				"server.lock",
				"tome.sqlite-wal",
				"tome.sqlite-shm",
				"tome.sqlite-journal",
			]) {
				const file = join(volume, marker);
				writeFileSync(file, "");
				chmodSync(volume, 0o500);
				try {
					expect(() => copyWorkspace(volume, join(root, "refused"))).toThrow("offline");
				} finally {
					chmodSync(volume, 0o700);
					rmSync(file);
				}
			}
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	},
);
