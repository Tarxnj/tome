import { readMasterKey } from "../../../src/storage/workspace-key.js";
import { realpath, mkdtemp, mkdir, writeFile, readFile, readdir, rm, rename, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTomeServer, type TomeServerInstance } from "../../../src/http/http-server.js";
import { writeReplica } from "@tome/kit/backup/node";
import { openHostKey } from "../../../src/storage/credential-store.js";
import { DEFAULT_AGENT_ID, TomeDb } from "../../../src/storage/database.js";
import { fauxAssistantMessage, fauxToolCall, fauxProvider } from "@tome/ai";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { runCli } from "../../../cli.js";
import { continuousBackups } from "../server/continuous.js";

const mutation = vi.hoisted<{
	beforeResolve?: (path: string) => Promise<void>;
	afterListing?: (path: string) => Promise<void>;
}>(() => ({}));
vi.mock("node:fs/promises", async (load) => {
	const fs = await load<typeof import("node:fs/promises")>();
	return {
		...fs,
		async realpath(path: string) {
			await mutation.beforeResolve?.(path);
			return fs.realpath(path);
		},
		async readdir(...args: Parameters<typeof fs.readdir>) {
			const result = await fs.readdir(...args);
			await mutation.afterListing?.(String(args[0]));
			return result;
		},
	};
});

async function setup() {
	const root = await realpath(await mkdtemp(join(tmpdir(), "tome-replica-")));
	let current: TomeServerInstance | undefined;
	onTestFinished(async () => {
		await current?.close();
		await rm(root, { recursive: true, force: true });
	});
	const start = async (name: string) => {
		await current?.close();
		current = undefined;
		const host = await createTomeServer({ dataDir: join(root, name), port: 0, webDistDir: null });
		current = host;
		const request = (data?: unknown) =>
			fetch(`${host.url}/api/backups/continuous`, {
				method: data ? "POST" : "GET",
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: data ? JSON.stringify(data) : null,
			});
		return { host, request };
	};
	const volume = join(root, "volume");
	await mkdir(volume);
	return {
		root,
		start,
		volume,
		stop: async () => {
			await current?.close();
			current = undefined;
		},
	};
}
it("lets the new computer discard saved sign-ins without changing the original backup", async () => {
	const { start, stop, volume, root } = await setup();
	const { host, request } = await start("source");
	const chat = await host.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const keyFile = join(host.db.dataDir, "master.key");
	const original = readMasterKey(keyFile);
	const key = await fetch(`${host.url}/api/ai/api-key`, {
		method: "POST",
		headers: { "x-tome-token": host.token, "content-type": "application/json" },
		body: JSON.stringify({ provider: "anthropic", apiKey: "sk-ant-offline-example" }),
	});
	expect(key.status).toBe(200);
	expect((await request({ action: "enable", directory: volume })).ok).toBe(true);
	await stop();
	const args = ["--key-file", keyFile, "--source-stopped"];
	const target = join(root, "reset");
	await runCli(["recover", volume, target, ...args, "--reset-sign-ins"]);
	const { host: reset } = await start("reset");
	expect(readMasterKey(join(target, "master.key"))).not.toEqual(original);
	expect(await reset.db.sqlite.all("SELECT provider_id FROM tome_app_credentials")).toEqual([]);
	expect(await reset.db.getChannel(chat.id)).toBeDefined();
	await stop();
	await runCli(["recover", volume, join(root, "retained"), ...args]);
	const kept = await start("retained");
	expect(readMasterKey(join(root, "retained", "master.key"))).toEqual(original);
	expect(await kept.host.db.sqlite.all("SELECT provider_id FROM tome_app_credentials")).toEqual([
		{ provider_id: "anthropic" },
	]);
});

it("does not advertise an unrecoverable external project as a success", async () => {
	const { start, volume, root } = await setup();
	const { host, request } = await start("owner");
	await host.db.sqlite.run("UPDATE tome_app_agents SET workspace_dir=?", root);
	const response = await request({ action: "enable", directory: volume });
	expect(response.status).toBe(400);
	expect(await response.text()).toMatch(/external/);
	expect((await (await request()).json()).enabled).toBe(false);
});

it("schedules revisions, fails closed on a missing drive and resumes when it comes back", async () => {
	const { start, volume, root } = await setup();
	const { host } = await start("scheduled");
	const draft = join("workspaces", "default", "scheduled.txt");
	await writeFile(join(host.db.dataDir, draft), "original");
	const job = await continuousBackups(host.db, 60);
	try {
		await job.change({ action: "enable", directory: volume });
		await writeFile(join(host.db.dataDir, draft), "auto");
		await expect.poll(() => job.status().revision).toBe(2);
		expect(await job.change({ action: "verify", revision: 2 })).toHaveProperty("verifiedAt");
		await rename(volume, join(root, "away"));
		await expect.poll(() => job.status().error).toMatch(/Reconnect/);
		expect(job.status()).not.toHaveProperty("verifiedAt");
		await expect(readdir(volume)).rejects.toMatchObject({ code: "ENOENT" });
		await rename(join(root, "away"), volume);
		await expect.poll(() => job.status().error).toBeUndefined();
		await job.change({ action: "disable" });
		expect(job.status().enabled).toBe(false);
	} finally {
		await job.close();
	}
	const { host: fresh } = await start("fresh");
	const source = { directory: volume, keyDirectory: host.db.dataDir, revision: 1 };
	const review = await restoreOn(fresh, { action: "review", ...source });
	const { receipt } = await review.json();
	const restore = await restoreOn(fresh, {
		action: "restore",
		...source,
		receipt,
		projects: {},
		parent: root,
		sourceStopped: true,
	});
	expect(restore.status).toBe(201);
	expect(await readFile(join(root, "tome-restored-1", draft), "utf8")).toBe("original");
	expect(await readFile(join(host.db.dataDir, draft), "utf8")).toBe("auto");
});

it("backs up live sessions incrementally and reopens on a second host with no inherited device access", async () => {
	const { root, volume, start, stop } = await setup();
	const { host, request } = await start("source");
	expect(await (await request()).json()).toMatchObject({ enabled: false });
	expect((await request({ action: "enable", directory: host.db.dataDir })).status).toBe(400);
	const folder = join(host.db.dataDir, "workspaces", "default");
	await writeFile(join(folder, "draft.txt"), "one");
	const channel = await host.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const first = await request({ action: "enable", directory: volume });
	expect(first.status).toBe(200);
	expect(await first.json()).toMatchObject({ enabled: true, revision: 1 });
	await writeFile(join(folder, "draft.txt"), "two");
	await host.db.sqlite.run("UPDATE tome_app_channels SET name=? WHERE id=?", "After edit", channel.id);
	await host.db.sqlite.run(
		"INSERT INTO tome_app_members(id,channel_id,name,role,invite_hash,expires) VALUES(?,?,?,?,?,?)",
		"m1",
		channel.id,
		"Viewer",
		"viewer",
		"invitation",
		Date.now() + 60000,
	);
	await host.db.sqlite.run(
		"INSERT INTO tome_app_invitation_tokens(id,token_hash,expires,max_uses) VALUES('team','hash',?,3)",
		Date.now() + 60000,
	);
	await host.db.sqlite.run(
		"INSERT INTO tome_app_invitations(id,channel,name,role,resource,session_lifetime,created_by) VALUES('team',?,'Team','viewer','workspace',60000,'owner')",
		channel.id,
	);
	await host.db.sqlite.run(
		"INSERT INTO tome_app_roles(id,workspace,resource,subject_kind,subject,source,role) VALUES('r1','workspace','workspace','member','m1','manual','admin')",
	);
	const next = await request({ action: "save" });
	expect(await next.json()).toMatchObject({ revision: 2 });
	await stop();
	expect(await readdir(volume)).not.toContain("master.key");
	const mounted = join(root, "mounted");
	await rename(volume, mounted);
	const target = join(root, "recovered");
	const cli = ["recover", mounted, target, "--key-file", join(root, "source", "master.key")];
	await expect(runCli(cli)).rejects.toThrow(/source-stopped/);
	await runCli([...cli, "--source-stopped"]);
	await expect(runCli([...cli, "--source-stopped"])).rejects.toThrow();
	const restored = await start("recovered");
	expect(await readFile(join(target, "workspaces", "default", "draft.txt"), "utf8")).toBe("two");
	expect(await restored.host.db.sqlite.get("SELECT name FROM tome_app_channels WHERE id=?", channel.id)).toEqual({
		name: "After edit",
	});
	for (const table of ["members", "invitations", "invitation_tokens", "roles"])
		expect(await restored.host.db.sqlite.all(`SELECT * FROM tome_app_${table}`)).toEqual([]);
	expect(await (await restored.request()).json()).toMatchObject({ enabled: false });
	// Restoring includes the key. It must never include permission to overwrite the source writer's revisions.
	await writeFile(join(target, "workspaces", "default", "draft.txt"), "different");
	const conflict = await restored.request({ action: "enable", directory: mounted });
	expect(conflict.status).toBe(400);
	expect(await conflict.text()).toMatch(/different writer/);
	const snapshots = await readdir(join(mounted, "tome-recovery"));
	expect(snapshots.sort()).toEqual(["rev-1", "rev-2"]);
});
it("persists the owner preference, rejects a second writer and stops scheduling on request", async () => {
	const { start, volume } = await setup();
	const a = await start("owner");
	expect((await a.request({ action: "enable", directory: volume })).status).toBe(200);
	const b = await start("owner");
	expect(await (await b.request()).json()).toMatchObject({ enabled: true });
	expect(await (await b.request({ action: "disable" })).json()).toMatchObject({ enabled: false });
	const c = await start("other");
	expect((await c.request({ action: "enable", directory: volume })).status).toBe(400);
	expect(await (await c.request()).json()).toMatchObject({ enabled: false });
});
it.each([
	["local", "relative", "allow"],
	["external", "relative", "allow"],
	["local", "absolute", "allow"],
	["external", "absolute", "allow"],
	["local", "absolute", "second move"],
	["external", "absolute", "decline"],
	["local", "absolute", "changed input"],
])(
	"recovers a parked approval in a relocated %s workspace using %s paths (%s)",
	async (location, given, action) => {
		const { root, start, stop, volume } = await setup();
		async function attach(host: TomeServerInstance) {
			const faux = fauxProvider({
				provider: "fixture",
				models: [{ id: "faux-1", name: "Faux 1", reasoning: false }],
			});
			host.auth.models.setProvider(faux.provider);
			await host.db.updateSettings({
				defaultProvider: "fixture",
				defaultModel: "faux-1",
				onboardingCompleted: true,
			});
			return faux;
		}
		const { host, request } = await start("before");
		const faux = await attach(host);
		const external = location === "external";
		const folder = (side: string) =>
			external ? join(root, `${side}-files`) : join(root, side, "workspaces", "default");
		const map = join(root, "paths.json");
		if (external) {
			await mkdir(folder("before"));
			await mkdir(folder("after"));
			await writeFile(map, JSON.stringify({ [folder("before")]: folder("after") }));
		}
		const agentId = external
			? (await host.db.createProject({ name: "Writing", workspaceDir: folder("before"), enabledTools: ["write"] }))
					.id
			: DEFAULT_AGENT_ID;
		const chat = await host.runtime.createChannel({ agentId, approvalMode: "ask_always" });
		faux.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"write",
						{
							path: given === "absolute" ? join(folder("before"), "approved.md") : "approved.md",
							content: "delivered",
						},
						{ id: "write-note" },
					),
				],
				{ stopReason: "toolUse" },
			),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Write this report" });
		const pending = (app: TomeServerInstance) => app.db.approvals.list({ channelId: chat.id, status: "pending" });
		const parked = await waitFor(async () => (await pending(host))[0]);
		const backup = await request({ action: "enable", directory: volume });
		const work = { kind: "execution", unfinishedRuns: 1, pendingApprovals: 1 };
		const saved = await backup.json();
		expect(saved).toMatchObject({ enabled: true, revision: 1 });
		expect(saved.work).toEqual(work);
		const { host: reviewer } = await start("reviewer");
		const review = await restoreOn(reviewer, {
			action: "review",
			directory: volume,
			keyDirectory: host.db.dataDir,
			revision: 1,
		});
		expect(await review.json()).toMatchObject({
			work: { ...work, pendingTools: ["write"] },
			projectFolders: external ? [folder("before")] : [],
		});
		expect(await pending(reviewer)).toEqual([]);
		expect(await reviewer.runtime.isChannelRunning(chat.id)).toBe(false);
		await stop();
		const target = join(root, "after");
		await runCli([
			"recover",
			volume,
			target,
			"--key-file",
			join(root, "before", "master.key"),
			"--source-stopped",
			...(external ? ["--projects", map] : []),
		]);
		const final = action === "second move" ? "last" : "after";
		if (final === "last") await runCli(["copy-workspace", join(root, final), "--data-dir", target]);
		const { host: recovered } = await start(final);
		const resumed = await attach(recovered);
		resumed.setResponses([fauxAssistantMessage("Delivered")]);
		const receipt = (side: string) => readFile(join(folder(side), "approved.md"), "utf8");
		const item = (await pending(recovered))[0];
		if (!item) throw new Error("No approval after recovery");
		expect(item.args.path).toBe(join(folder(final), "approved.md"));
		expect(item.id).not.toBe(parked.id);
		expect(await recovered.db.approvals.get(parked.id)).toBeUndefined();
		await expect(receipt(final)).rejects.toMatchObject({ code: "ENOENT" });
		if (action === "changed input")
			await recovered.db.sqlite.run(
				"UPDATE tome_app_recovered_approvals SET original_hash='changed' WHERE approval_id=?",
				item.id,
			);
		await recovered.runtime.decideApproval(item.id, action === "decline" ? "deny" : "allow_once");
		await expect.poll(() => recovered.runtime.isChannelRunning(chat.id), { timeout: 12000 }).toBe(false);
		expect(await pending(recovered)).toEqual([]);
		if (action === "decline" || action === "changed input")
			await expect(receipt(final)).rejects.toMatchObject({ code: "ENOENT" });
		else expect(await receipt(final)).toBe("delivered");
		await expect(receipt("before")).rejects.toMatchObject({ code: "ENOENT" });
		if (final === "last") await expect(receipt("after")).rejects.toMatchObject({ code: "ENOENT" });
		const { host: again } = await start(final);
		expect(await pending(again)).toEqual([]);
		expect(await again.runtime.isChannelRunning(chat.id)).toBe(false);
	},
	35000,
);

it("requires an explicit folder map for external projects and never backs up their files", async () => {
	const { root, start, volume, stop } = await setup();
	const { host, request } = await start("owner");
	const from = join(root, "private project"),
		to = join(root, "clone");
	await mkdir(from);
	await mkdir(to);
	await writeFile(join(from, "private.txt"), "This file stays here");
	await host.db.updateSettings({ defaultWorkspaceDir: from });
	const chat = await host.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const first = await request({ action: "enable", directory: volume });
	expect(first.status).toBe(200);
	expect(await first.json()).toMatchObject({ revision: 1, projectFolders: [from] });
	await writeFile(join(from, "private.txt"), "Changed only outside the backup");
	expect(await (await request({ action: "save" })).json()).toMatchObject({ revision: 1, bytesSent: 0 });
	await stop();
	const destination = join(root, "destination");
	const cli = ["recover", volume, destination, "--key-file", join(root, "owner", "master.key"), "--source-stopped"];
	await expect(runCli(cli)).rejects.toThrow(/--projects/);
	await expect(readdir(destination)).rejects.toMatchObject({ code: "ENOENT" });
	const map = join(root, "projects.json");
	const keyFolder = join(root, "key-only");
	await mkdir(keyFolder);
	const keyFile = join(keyFolder, "master.key");
	await writeFile(keyFile, await readFile(join(root, "owner", "master.key")), { mode: 0o600 });
	await writeFile(map, JSON.stringify({ [from]: keyFolder }));
	await expect(
		runCli(["recover", volume, destination, "--key-file", keyFile, "--source-stopped", "--projects", map]),
	).rejects.toThrow(/project folders/);
	for (const invalid of [
		null,
		{},
		{ [from]: true },
		{ [from]: root },
		{ [from]: "relative" },
		{ [from]: volume },
		{ [from]: join(root, "owner") },
		{ [from]: to, extra: to },
	]) {
		await writeFile(map, JSON.stringify(invalid));
		await expect(runCli([...cli, "--projects", map])).rejects.toThrow();
		await expect(readdir(destination)).rejects.toMatchObject({ code: "ENOENT" });
	}
	await writeFile(map, JSON.stringify({ [from]: to }));
	await runCli([...cli, "--projects", map]);
	const restored = (await start("destination")).host;
	expect(await restored.db.getAgent(DEFAULT_AGENT_ID)).toMatchObject({ workspaceDir: to });
	expect(await restored.db.getSettings()).toMatchObject({ defaultWorkspaceDir: to });
	expect(await restored.db.sqlite.get("SELECT id FROM tome_app_channels WHERE id=?", chat.id)).toEqual({
		id: chat.id,
	});
	expect(await readdir(to)).toEqual([]);
	expect(await readFile(join(from, "private.txt"), "utf8")).toBe("Changed only outside the backup");
});

it("skips installed project dependencies but fails closed on an incomplete isolated worktree", async () => {
	const { start, volume, stop, root } = await setup();
	const { host, request } = await start("owner");
	const app = join(host.db.dataDir, "workspaces", "default", "project");
	await mkdir(join(app, "node_modules", ".bin"), { recursive: true });
	await writeFile(join(app, "node_modules", ".bin", "build"), "generated");
	await writeFile(join(app, "package-lock.json"), "locked");
	const docs = join(app, "docs");
	await mkdir(docs);
	await writeFile(join(docs, "node_modules"), "ordinary user file");
	expect(await (await request({ action: "enable", directory: volume })).json()).toMatchObject({ revision: 1 });
	await writeFile(join(app, ".git"), "gitdir: ../../../../unavailable\n");
	const result = await request({ action: "save" });
	expect(result.status).toBe(400);
	expect(await result.text()).toMatch(/worktree/i);
	await stop();
	const restored = join(root, "new");
	await runCli(["recover", volume, restored, "--key-file", join(root, "owner", "master.key"), "--source-stopped"]);
	const project = join(restored, "workspaces", "default", "project");
	expect((await readdir(project)).sort()).toEqual(["docs", "package-lock.json"]);
	expect(await readFile(join(project, "docs", "node_modules"), "utf8")).toBe("ordinary user file");
});

it("respects the order of queued saves, shutdown and disabling the schedule", async () => {
	const { start, volume } = await setup();
	const { host } = await start("jobs");
	const job = await continuousBackups(host.db);
	try {
		await job.change({ action: "enable", directory: volume });
		const [a, b, off, after] = await Promise.allSettled([
			job.change({ action: "save" }),
			job.change({ action: "save" }),
			job.change({ action: "disable" }),
			job.change({ action: "save" }),
		]);
		expect(a).toMatchObject({ status: "fulfilled", value: { enabled: true } });
		expect(b).toEqual(a);
		expect(off).toMatchObject({ status: "fulfilled", value: { enabled: false } });
		expect(after).toMatchObject({
			status: "rejected",
			reason: expect.objectContaining({ message: expect.stringMatching(/Set up/) }),
		});
		expect(job.status().enabled).toBe(false);
	} finally {
		await job.close();
	}
	await expect(job.change({ action: "save" })).rejects.toThrow("shutting down");
});

it("keeps the recovered key off the backup drive and validates the requested revision", async () => {
	const { start, stop, volume, root } = await setup();
	const { request } = await start("origin");
	expect((await request({ action: "enable", directory: volume })).status).toBe(200);
	await stop();
	const args = ["--key-file", join(root, "origin", "master.key"), "--source-stopped"];
	const target = join(volume, "recovered");
	await expect(runCli(["recover", volume, target, ...args])).rejects.toThrow(/outside the backup/);
	expect(await readdir(volume)).toEqual(["tome-recovery"]);
	await expect(runCli(["recover", volume, join(root, "copy"), ...args, "--revision", "0"])).rejects.toThrow(
		/revision/,
	);
});

it("keeps a healthy host available with unreadable preferences and reports setup mistakes", async () => {
	const { root, start, volume } = await setup();
	const owner = join(root, "owner");
	await mkdir(owner);
	await writeFile(join(owner, "recovery.json"), "{invalid");
	const { request } = await start("owner");
	expect(await (await request()).json()).toMatchObject({
		enabled: false,
		error: expect.stringMatching(/recovery.json/),
	});
	expect((await request({ action: "save" })).status).toBe(400);
	expect((await request({ action: "enable", directory: volume })).status).toBe(200);
	expect((await request({ action: "enable", directory: volume })).status).toBe(400);
	await expect(runCli(["recover", "--source-stopped"])).rejects.toThrow(/Use tome recover/);
});

it("does not recursively back up a project or cross a link in a workspace", async () => {
	const { root, start, volume } = await setup();
	const { host, request } = await start("source");
	const project = join(root, "project");
	await mkdir(project);
	await host.db.updateSettings({ defaultWorkspaceDir: project });
	expect(await (await request({ action: "enable", directory: project })).text()).toMatch(/outside your projects/);
	const link = join(host.db.dataDir, "workspaces", "linked");
	await symlink(project, link, process.platform === "win32" ? "junction" : "dir");
	expect(await (await request({ action: "enable", directory: volume })).text()).toMatch(/links and special files/);
	expect(await readdir(join(volume, "tome-recovery"))).toEqual([]);
});

it.each(["remove", "add"])(
	"does not publish a torn directory snapshot when files change during enumeration (%s)",
	async (change) => {
		const { start, volume } = await setup();
		const { host, request } = await start("owner");
		const project = join(host.db.dataDir, "workspaces", "notes");
		await mkdir(project);
		const draft = join(project, "draft.md");
		await writeFile(draft, "first");
		expect((await request({ action: "enable", directory: volume })).status).toBe(200);
		onTestFinished(() => {
			delete mutation.afterListing;
		});
		mutation.afterListing = async (path) => {
			if (path !== project) return;
			delete mutation.afterListing;
			if (change === "remove") await rm(draft);
			else await writeFile(join(project, "other.md"), "second");
		};
		const result = await request({ action: "save" });
		expect(result.status).toBe(400);
		expect(await result.text()).toMatch(/changed/);
		expect(await readdir(join(volume, "tome-recovery"))).toEqual(["rev-1"]);
		expect(await (await request({ action: "save" })).json()).toMatchObject({ revision: 2 });
	},
);

it("lets the host check the revision it sees and clears stale success after loss or another save", async () => {
	const { start, volume } = await setup();
	const { host, request } = await start("primary");
	await request({ action: "enable", directory: volume });
	const check = () => request({ action: "verify", revision: 1 });
	const verified = await check();
	expect(verified.status).toBe(200);
	expect(await verified.json()).toMatchObject({ revision: 1, verifiedAt: expect.any(Number) });
	const directory = join(volume, "tome-recovery", "rev-1");
	const disconnected = join(volume, "offline");
	await rename(directory, disconnected);
	expect((await request({ action: "save" })).status).toBe(400);
	await rename(disconnected, directory);
	expect(await (await check()).json()).toMatchObject({
		revision: 1,
		verifiedAt: expect.any(Number),
		error: expect.stringContaining("last save failed"),
	});
	const saved = await (await request({ action: "save" })).json();
	expect(saved).not.toHaveProperty("error");
	const block = (await readdir(directory)).find((name) => name !== "index");
	if (!block) throw Error("No file data");
	await rm(join(directory, block));
	const failed = await check();
	expect(await readdir(directory)).not.toContain(block);
	expect(failed.status).toBe(400);
	expect(await failed.text()).toContain("Check the backup drive");
	const status = await (await request()).json();
	expect(status).not.toHaveProperty("verifiedAt");
	expect(status).toMatchObject({ enabled: true, running: false, revision: 1 });
	const next = await request({ action: "save" });
	expect(await next.json()).toMatchObject({ revision: 2 });
	const advanced = await check();
	expect(advanced.status).toBe(400);
	expect(await advanced.text()).toContain("revision changed");
	expect((await request({ action: "verify", revision: 2 })).status).toBe(200);
	const repeated = await (await request({ action: "save" })).json();
	expect(repeated).toMatchObject({ revision: 2, verifiedAt: expect.any(Number) });
	await writeFile(join(host.db.dataDir, "workspaces", "default", "fresh.md"), "later");
	const newer = await (await request({ action: "save" })).json();
	expect(newer.revision).toBe(3);
	expect(newer).not.toHaveProperty("verifiedAt");
});

it("checks a backup from the CLI without stopping or restoring the live host", async () => {
	const { start, volume, root } = await setup();
	const { host, request } = await start("source");
	await request({ action: "enable", directory: volume });
	const check = ["recover", volume, "--key-file", join(host.db.dataDir, "master.key"), "--check"];
	const before = await readdir(root);
	const output = vi.spyOn(console, "log").mockImplementation(() => {});
	try {
		await runCli(check);
		expect(output).toHaveBeenCalledWith(expect.stringContaining("Verified revision 1"));
		await runCli([...check, "--revision", "1"]);
		await expect(runCli([...check, join(root, "should-not-exist")])).rejects.toThrow(/--check/);
		await expect(runCli([...check, "--projects", "map.json"])).rejects.toThrow(/--check/);
		await expect(runCli([...check, "--reset-sign-ins"])).rejects.toThrow(/--check/);
		await expect(runCli([...check, "--revision", "2"])).rejects.toThrow();
	} finally {
		output.mockRestore();
	}
	expect(await readdir(root)).toEqual(before);
});

it("refuses to mark a different drive as verified even if the same key can open it", async () => {
	const { root, start, volume } = await setup();
	const { host, request } = await start("host");
	const elsewhere = join(root, "other");
	await mkdir(elsewhere);
	await request({ action: "enable", directory: volume });
	// A second writer with the same key owns a distinct backup folder.
	const saveDirectory = join(elsewhere, "tome-recovery");
	await mkdir(saveDirectory);
	await writeReplica({
		directory: saveDirectory,
		key: readMasterKey(join(host.db.dataDir, "master.key")),
		writer: "another",
		origin: "a different host",
		files: [],
	});
	await rename(volume, join(root, "saved"));
	await rename(elsewhere, volume);
	expect((await request({ action: "verify", revision: 1 })).status).toBe(400);
	await rename(volume, elsewhere);
	await symlink(elsewhere, volume, process.platform === "win32" ? "junction" : "dir");
	const switched = await request({ action: "verify", revision: 1 });
	expect(switched.status).toBe(400);
});

function restoreOn(host: TomeServerInstance, body: unknown, signal?: AbortSignal) {
	return fetch(`${host.url}/api/backups/restore`, {
		method: "POST",
		headers: { "x-tome-token": host.token, "content-type": "application/json" },
		body: JSON.stringify(body),
		...(signal && { signal }),
	});
}

it("reports unknown work for a pre-engine workspace and still restores its files", async () => {
	const { root, volume, start } = await setup();
	const old = await TomeDb.open(join(root, "legacy"));
	const draft = "workspaces/default/saved.md";
	try {
		await openHostKey(old.sqlite, old.dataDir);
		await writeFile(join(old.dataDir, draft), "Legacy notes");
	} finally {
		await old.close();
	}
	const directory = join(volume, "tome-recovery");
	await mkdir(directory);
	await writeReplica({
		directory,
		key: readMasterKey(join(old.dataDir, "master.key")),
		writer: "fixture",
		origin: old.dataDir,
		files: ["tome.sqlite", draft].map((path) => ({ path, source: join(old.dataDir, path) })),
	});
	const { host } = await start("fresh");
	const source = { directory: volume, keyDirectory: old.dataDir, revision: 1 };
	const review = await restoreOn(host, { action: "review", ...source });
	expect(review.status).toBe(200);
	const item = await review.json();
	expect(item.work).toEqual({ kind: "unknown" });
	const install = await restoreOn(host, {
		action: "restore",
		...source,
		receipt: item.receipt,
		projects: {},
		parent: root,
		sourceStopped: true,
	});
	expect(install.status).toBe(201);
	const { host: restored } = await start("tome-restored-1");
	expect(await readFile(join(restored.db.dataDir, draft), "utf8")).toBe("Legacy notes");
	expect(await restored.db.approvals.list({ status: "pending" })).toEqual([]);
});

it("does not claim an approval can resume when the snapshot has lost its run", async () => {
	const { start, volume } = await setup();
	const { host, request } = await start("original");
	const chat = await host.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	await host.db.approvals.request({
		runId: "missing",
		channelId: chat.id,
		agentId: DEFAULT_AGENT_ID,
		toolCallId: "request",
		toolName: "write",
		args: { path: "private.txt" },
		argsHash: "missing",
		scope: "write",
		reason: "draft",
	});
	expect((await request({ action: "enable", directory: volume })).status).toBe(200);
	const { host: fresh } = await start("fresh");
	const review = await restoreOn(fresh, {
		action: "review",
		directory: volume,
		keyDirectory: host.db.dataDir,
		revision: 1,
	});
	expect(review.status).toBe(200);
	expect((await review.json()).work).toEqual({ kind: "unknown" });
	expect(await fresh.db.approvals.list({ status: "pending" })).toEqual([]);
	expect(await fresh.db.listChannels()).toEqual([]);
});

it("reports unknown work when a run is still waiting on a missing approval", async () => {
	const { volume, start } = await setup();
	const { server, faux, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID, approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "note.md", content: "pending" })], { stopReason: "toolUse" }),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Write a note" });
	await waitFor(() => server.db.sqlite.get("SELECT 1 FROM tome_engine_runs WHERE status='suspended'"));
	await server.db.sqlite.run("DELETE FROM tome_app_approvals WHERE status='pending'");
	const saved = await api("/api/backups/continuous", {
		method: "POST",
		body: JSON.stringify({ action: "enable", directory: volume }),
	});
	expect(saved.status).toBe(200);
	const { host } = await start("reviewer");
	const review = await restoreOn(host, {
		action: "review",
		directory: volume,
		keyDirectory: server.db.dataDir,
		revision: 1,
	});
	expect((await review.json()).work).toEqual({ kind: "unknown" });
	expect(await host.db.approvals.list()).toEqual([]);
});

it("reviews the chosen backup on a new host, reconnects projects and restores without changing the active host", async () => {
	const { root, volume, start } = await setup();
	const { request, host } = await start("original");
	const original = join(root, "outside");
	const moved = join(root, "moved");
	await mkdir(moved);
	await host.db.updateSettings({ defaultWorkspaceDir: original });
	const chat = await host.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	const draft = join("workspaces", "default", "design.txt");
	await writeFile(join(host.db.dataDir, draft), "first");
	expect((await request({ action: "enable", directory: volume })).status).toBe(200);
	await writeFile(join(host.db.dataDir, draft), "second");
	expect(await (await request({ action: "save" })).json()).toHaveProperty("revision", 2);
	const location = { directory: volume, keyDirectory: host.db.dataDir, revision: 1 };
	const review = { action: "review", ...location };
	const sameHost = await restoreOn(host, review);
	expect(sameHost.status).toBe(400);
	expect(await sameHost.text()).toContain("running host");
	const fresh = (await start("fresh")).host;
	await rm(original, { recursive: true });
	await writeFile(join(volume, "tome-recovery", "rev-2", "index"), "broken");
	const history = await restoreOn(fresh, { action: "list", directory: volume });
	expect(history.status).toBe(200);
	expect(await history.json()).toEqual({ revisions: [2, 1] });
	expect((await restoreOn(fresh, { ...review, revision: 2 })).status).toBe(400);
	const info = await restoreOn(fresh, review);
	expect(info.status).toBe(200);
	const selected = await info.json();
	expect(selected).toEqual({
		createdAt: expect.any(Number),
		projectFolders: [original],
		receipt: expect.any(String),
		work: { kind: "execution", unfinishedRuns: 0, pendingApprovals: 0 },
	});
	const restore = {
		action: "restore",
		...location,
		receipt: selected.receipt,
		sourceStopped: true,
		parent: root,
		projects: { [original]: moved },
	};
	const target = join(root, "tome-restored-1");
	for (const attempt of [
		{ sourceStopped: false },
		{ receipt: "0".repeat(64) },
		{ parent: volume },
		{ parent: fresh.db.dataDir },
		{ projects: {} },
		{ projects: { [original]: fresh.db.dataDir } },
	]) {
		expect((await restoreOn(fresh, { ...restore, ...attempt })).status).toBe(400);
		await expect(readdir(target)).rejects.toMatchObject({ code: "ENOENT" });
	}
	const result = await restoreOn(fresh, restore);
	expect(result.status).toBe(201);
	expect(await result.json()).toEqual({ directory: target });
	expect((await restoreOn(fresh, restore)).status).toBe(400);
	expect(await readFile(join(target, draft), "utf8")).toBe("first");
	expect(await fresh.db.sqlite.get("SELECT id FROM tome_app_channels WHERE id=?", chat.id)).toBeUndefined();
	const { host: restored } = await start("tome-restored-1");
	expect(await restored.db.getSettings()).toMatchObject({ defaultWorkspaceDir: moved });
	expect(await restored.db.sqlite.get("SELECT id FROM tome_app_channels WHERE id=?", chat.id)).toEqual({
		id: chat.id,
	});
});

it("will not start an interrupted install or replace existing data when a host starts during recovery", async () => {
	const { root, start } = await setup();
	const dir = join(root, "interrupted");
	await mkdir(dir);
	await writeFile(join(dir, ".tome-restoring"), "incomplete");
	await expect(start("interrupted")).rejects.toThrow(/incomplete/i);
	expect(await readdir(dir)).toEqual([".tome-restoring"]);
});

it("keeps backup inspection local, refuses concurrent checks and recovers from a disconnected request", async () => {
	const { volume, start, root } = await setup();
	const { host } = await start("here");
	const dir = join(volume, "tome-recovery");
	const list = { action: "list", directory: volume };
	await mkdir(dir);
	expect((await restoreOn(host, list)).status).toBe(400);
	expect((await restoreOn(host, { ...list, directory: "." })).status).toBe(400);
	expect(
		(await restoreOn(host, { action: "review", directory: volume, keyDirectory: volume, revision: 1 })).status,
	).toBe(400);
	expect(
		(await restoreOn(host, { action: "review", directory: volume, keyDirectory: root, revision: 1 })).status,
	).toBe(400);
	const headers = { "x-tome-token": host.token };
	expect((await fetch(`${host.url}/api/backups/restore`, { headers })).status).toBe(405);
	const controller = new AbortController();
	const started = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	mutation.beforeResolve = async (path) => {
		if (path === volume) {
			started.resolve();
			await release.promise;
		}
	};
	try {
		const check = restoreOn(host, list, controller.signal);
		await Promise.race([
			started.promise,
			check.then((result) => {
				throw new Error(`Request returned before inspection: ${result.status}`);
			}),
		]);
		expect((await restoreOn(host, list)).status).toBe(409);
		controller.abort();
		await expect(check).rejects.toThrow();
	} finally {
		delete mutation.beforeResolve;
		release.resolve();
	}
	await expect.poll(async () => (await restoreOn(host, list)).status).toBe(400);
});

it.each(["missing project", "mismatched key"])(
	"rejects an incomplete review before choosing a destination (%s)",
	async (reason) => {
		const { start, volume, stop } = await setup();
		const original = (await start("original")).host.db.dataDir;
		const alternate = (await start("alternate")).host.db.dataDir;
		await stop();
		const directory = join(volume, "tome-recovery");
		const keyDirectory = reason === "missing project" ? original : alternate;
		await mkdir(directory);
		await writeReplica({
			directory,
			key: readMasterKey(join(keyDirectory, "master.key")),
			writer: "fixture",
			origin: original,
			files: [{ path: "tome.sqlite", source: join(original, "tome.sqlite") }],
		});
		const { host } = await start("fresh");
		const review = await restoreOn(host, { action: "review", directory: volume, keyDirectory, revision: 1 });
		expect(review.status).toBe(400);
		expect(await review.text()).toMatch(
			reason === "missing project" ? /Missing workspace/ : /master.key does not match/,
		);
		expect(await readdir(host.db.backupsDir)).toEqual([]);
	},
);

it("rejects an unexpected entry even if a replica opens with the right key", async () => {
	const { root, volume, start, stop } = await setup();
	const original = (await start("original")).host.db.dataDir;
	await stop();
	const keyFile = join(original, "master.key");
	const unexpected = join(root, "log");
	await writeFile(unexpected, "private");
	const directory = join(volume, "tome-recovery");
	await mkdir(directory);
	await writeReplica({
		directory,
		key: readMasterKey(keyFile),
		writer: "first",
		origin: original,
		files: [
			{ path: "tome.sqlite", source: join(original, "tome.sqlite") },
			{ path: "debug.log", source: unexpected },
		],
	});
	const dest = join(root, "rejected");
	await expect(runCli(["recover", volume, dest, "--key-file", keyFile, "--source-stopped"])).rejects.toThrow(
		"Unexpected file",
	);
	await expect(readdir(dest)).rejects.toMatchObject({ code: "ENOENT" });
	const { host } = await start("fresh");
	const review = await restoreOn(host, { action: "review", directory: volume, revision: 1, keyDirectory: original });
	expect(review.status).toBe(400);
	expect(await review.text()).toContain("Unexpected file");
	expect((await readdir(root)).some((file) => file.startsWith(".tome-restore-"))).toBe(false);
	expect((await readdir(host.db.backupsDir)).some((file) => file.startsWith(".review-"))).toBe(false);
});
