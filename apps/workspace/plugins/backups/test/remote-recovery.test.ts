import { randomBytes } from "node:crypto";
import { readFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { expect, it, onTestFinished, vi } from "vitest";
import { webdavFixture } from "../../../../../packages/kit/test/fixtures/webdav.js";
import { createTomeServer, type TomeServerInstance } from "../../../src/http/http-server.js";
import { SecretBox } from "../../../src/security.js";
import { prepareDiscord } from "../../discord/server/archive.js";

async function setup() {
	const directory = await realpath(await mkdtemp(join(tmpdir(), "tome-recovery-")));
	const service = await webdavFixture();
	const trusted = getCACertificates();
	setDefaultCACertificates([service.ca]);
	const opened = new Set<TomeServerInstance>();
	const stop = async (host: TomeServerInstance) => {
		await host.close();
		opened.delete(host);
	};
	onTestFinished(async () => {
		setDefaultCACertificates(trusted);
		await Promise.all(Array.from(opened, stop));
		await service.close();
		await rm(directory, { recursive: true, force: true });
	});
	const start = async (dataDir: string) => {
		const app = await createTomeServer({ dataDir, port: 0, webDistDir: null });
		opened.add(app);
		const request = (path: string, value?: unknown) =>
			fetch(`${app.url}/api/${path}`, {
				...(value !== undefined && { method: "POST", body: JSON.stringify(value) }),
				headers: { "x-tome-token": app.token, "content-type": "application/json" },
			});
		return {
			app,
			request,
			remote: (action?: unknown) => request("backups/remote", action),
			recover: (action: unknown) => request("backups/restore/remote", action),
		};
	};
	const connection = {
		destination: { kind: "webdav", url: service.url, username: "fixture" },
		password: "local-password",
	};
	const passphrase = "kept separately from both hosts";
	const enable = { action: "enable", connection, passphrase, schedule: { intervalMinutes: 15, keep: 2 } };
	return { directory, start, stop, service, enable, connection, passphrase };
}

async function projectAndAttachment(app: TomeServerInstance, directory: string, channelId: string) {
	const external = join(directory, "outside");
	const mapped = join(directory, "reconnected");
	await mkdir(mapped);
	await app.db.updateSettings({ defaultWorkspaceDir: external });
	const media = Buffer.alloc(400000, 87);
	const path = join(app.db.attachmentsDir, "book.bin");
	await writeFile(path, media);
	const file = await app.db.createAttachment({
		channelId,
		filename: "book.bin",
		mimeType: "application/octet-stream",
		sizeBytes: media.length,
		modality: "document",
		diskPath: path,
	});
	return { media, file, external, mapped };
}

it.each(["original", "reset"])(
	"recovers encrypted media, chat history and credential mode %s with the original machine offline",
	async (mode) => {
		const { service, directory, start, stop, enable, connection, passphrase } = await setup();
		const origin = join(directory, "source");
		const { app, request, remote } = await start(origin);
		const chat = await app.runtime.createChannel({ agentId: "agent-tome" });
		await app.db.sqlite.run("UPDATE tome_app_channels SET name=? WHERE id=?", "A private draft", chat.id);
		const { media, file, external, mapped } = await projectAndAttachment(app, directory, chat.id);
		expect((await request("ai/api-key", { provider: "anthropic", apiKey: "sk-ant-offline-example" })).ok).toBe(true);
		const master = await readFile(join(origin, "master.key"));
		const box = new SecretBox(origin);
		await prepareDiscord(app.db.sqlite);
		await app.db.sqlite.run(
			"INSERT INTO tome_app_discord_bots VALUES('bot','Test',?,0)",
			box.encrypt("test-service"),
		);
		await app.db.sqlite.run("INSERT INTO tome_app_discord_links VALUES('workspace','bot','{}')");
		await app.db.sqlite.run(
			"INSERT INTO tome_app_discord_exchanges VALUES('work','workspace','room','member','model',1,'done',?,?)",
			box.encrypt("hello"),
			box.encrypt("hi"),
		);
		expect(await (await remote(enable)).json()).toMatchObject({ enabled: true, revision: 1 });
		const saved = await readFile(join(origin, "remote-recovery.json"), "utf8");
		for (const entry of [passphrase, connection.password, "sk-ant-offline-example"])
			expect(saved).not.toContain(entry);
		expect(JSON.stringify(await (await remote()).json())).not.toContain(connection.password);
		for (const body of service.objects.values()) {
			expect(body.includes("A private draft")).toBe(false);
			expect(body.includes(master)).toBe(false);
		}
		const contents = join(origin, "workspaces", "default", "note.md");
		await writeFile(contents, "morning");
		service.failNext("PUT", "-index");
		expect((await remote({ action: "save" })).status).toBe(400);
		expect((await (await remote()).json()).error).toBeTruthy();
		expect(await (await remote({ action: "save" })).json()).toMatchObject({ revision: 2, running: false });
		await writeFile(contents, "evening");
		expect(await (await remote({ action: "save" })).json()).toMatchObject({ revision: 3 });
		expect((await remote({ action: "verify", revision: 2 })).status).toBe(400);
		expect(await (await remote({ action: "verify", revision: 3 })).json()).toMatchObject({
			verifiedAt: expect.any(Number),
		});
		await stop(app);
		await rm(origin, { recursive: true });
		const { recover } = await start(mode === "reset" ? origin : join(directory, "empty"));
		expect(await (await recover({ action: "list", connection })).json()).toEqual({ revisions: [3, 2] });
		const review = { connection, passphrase, revision: 3, action: "review" };
		expect((await recover({ ...review, passphrase: `${passphrase} wrong` })).status).toBe(400);
		const item = await (await recover(review)).json();
		expect(item).toMatchObject({
			receipt: expect.stringMatching(/^[0-9a-f]{64}$/),
			projectFolders: [external],
			work: { kind: "execution", unfinishedRuns: 0, pendingApprovals: 0 },
		});
		const keyDirectory = join(directory, "keys");
		await mkdir(keyDirectory);
		const credentials = mode === "reset" ? { mode } : { mode, keyDirectory };
		const body = {
			...review,
			action: "restore",
			parent: directory,
			credentials,
			sourceStopped: true,
			projects: { [external]: mapped },
			receipt: item.receipt,
		};
		expect((await recover({ ...body, receipt: "0".repeat(64) })).status).toBe(400);
		expect((await recover({ ...body, sourceStopped: false })).status).toBe(400);
		if (mode === "original") {
			await writeFile(join(keyDirectory, "master.key"), randomBytes(32).toString("base64"), { mode: 0o600 });
			expect((await recover(body)).status).toBe(400);
			await writeFile(join(keyDirectory, "master.key"), master);
		}
		const restored = await recover(body);
		expect(restored.status).toBe(201);
		const target = join(directory, "tome-restored-3");
		expect(await restored.json()).toEqual({ directory: target });
		expect((await recover(body)).status).toBe(400);
		const { app: copy, request: read } = await start(target);
		expect((await copy.db.getSettings()).defaultWorkspaceDir).toBe(mapped);
		expect((await copy.db.getChannel(chat.id))?.name).toBe("A private draft");
		const bots = await copy.db.sqlite.all("SELECT name,paused FROM tome_app_discord_bots");
		expect(bots).toEqual(mode === "original" ? [{ name: "Test", paused: 1 }] : []);
		const retained = mode === "original" ? 1 : 0;
		expect(
			await copy.db.sqlite.get(
				"SELECT (SELECT count(*) FROM tome_app_discord_links) AS links, (SELECT count(*) FROM tome_app_discord_exchanges) AS exchanges",
			),
		).toEqual({ links: retained, exchanges: retained });
		expect(Buffer.from(await (await read(`attachments/${file.id}`)).arrayBuffer()).equals(media)).toBe(true);
		expect(await readFile(join(target, "workspaces", "default", "note.md"), "utf8")).toEqual("evening");
		const catalogue = (await (await read("bootstrap")).json()).catalogue;
		expect(!!catalogue.connections.find((c: { id: string }) => c.id === "anthropic")?.ready).toBe(
			mode === "original",
		);
		expect((await readFile(join(target, "master.key"))).equals(master)).toBe(mode === "original");
		expect(await (await read("backups/remote")).json()).toMatchObject({ enabled: false });
		if (mode === "original") {
			await copy.auth.removeConnection("anthropic");
			await stop(copy);
			const reopened = await start(target);
			const signedOut = (await (await reopened.request("bootstrap")).json()).catalogue;
			expect(
				signedOut.connections.some((c: { id: string; ready: boolean }) => c.id === "anthropic" && c.ready),
			).toBe(false);
		}
	},
	60000,
);

function replacementSettings() {
	return Buffer.from(JSON.stringify({ version: 1, salt: randomBytes(16).toString("base64") }));
}

it("declines setup if the remote folder stores different recovery settings", async () => {
	const { directory, start, enable, service } = await setup();
	const host = await start(join(directory, "source"));
	const put = service.objects.set.bind(service.objects);
	const changed = vi
		.spyOn(service.objects, "set")
		.mockImplementation((name, value) => put(name, name === "recovery-key" ? replacementSettings() : value));
	try {
		expect((await host.remote(enable)).status).toBe(400);
		expect(await (await host.remote()).json()).toMatchObject({ enabled: false, error: expect.any(String) });
		expect([...service.objects.keys()].some((name) => name.endsWith("-index"))).toBe(false);
	} finally {
		changed.mockRestore();
	}
}, 30000);

it.each(["missing", "replaced"])(
	"reports %s remote key settings before verifying, publishing or retiring a revision",
	async (state) => {
		const { directory, start, stop, enable, service, connection, passphrase } = await setup();
		const root = join(directory, "scheduled");
		const first = await start(root);
		expect((await first.remote({ ...enable, schedule: { intervalMinutes: 15, keep: 1 } })).status).toBe(200);
		await stop(first.app);
		if (state === "replaced") {
			const path = join(root, "remote-recovery.json");
			const saved = JSON.parse(await readFile(path, "utf8"));
			const secrets = new SecretBox(root);
			const { key, password } = JSON.parse(secrets.decrypt(saved.setup.secrets));
			saved.setup.secrets = secrets.encrypt(JSON.stringify({ key, password }));
			await writeFile(path, JSON.stringify(saved));
		}
		const host = await start(root);
		await expect
			.poll(async () => await (await host.remote()).json(), { timeout: 10000 })
			.toMatchObject({ running: false, revision: expect.any(Number) });
		const revision = (await (await host.remote()).json()).revision;
		const verified = await host.remote({ action: "verify", revision });
		expect(await verified.json()).toHaveProperty("verifiedAt");
		const original = service.objects.get("recovery-key");
		if (!original) throw new Error("The fixture needs remote key settings");
		if (state === "missing") service.objects.delete("recovery-key");
		else service.objects.set("recovery-key", replacementSettings());
		await writeFile(join(root, "workspaces", "default", "note.md"), "after backup");
		const other = await start(join(directory, "other"));
		const review = { action: "review", connection, passphrase, revision };
		expect((await other.recover(review)).status).toBe(400);
		service.events.length = 0;
		const verify = await host.remote({ action: "verify", revision });
		const save = await host.remote({ action: "save" });
		expect([verify.status, save.status]).toEqual([400, 400]);
		const current = await (await host.remote()).json();
		expect(current).toMatchObject({ revision, error: expect.any(String), running: false });
		expect(current).not.toHaveProperty("verifiedAt");
		await stop(host.app);
		const resumed = await start(root);
		await expect
			.poll(async () => await (await resumed.remote()).json(), { timeout: 10000 })
			.toMatchObject({ enabled: true, running: false, error: expect.any(String) });
		expect(service.events.filter(({ method }) => ["PUT", "COPY", "DELETE"].includes(method))).toEqual([]);
		service.objects.set("recovery-key", original);
		expect((await other.recover(review)).status).toBe(200);
		expect(await (await resumed.remote({ action: "save" })).json()).toMatchObject({ revision: revision + 1 });
	},
	30000,
);

it("retains earlier revisions if remote key settings disappear during an upload", async () => {
	const { directory, start, stop, enable, service, connection, passphrase } = await setup();
	const root = join(directory, "source");
	const host = await start(root);
	expect((await host.remote({ ...enable, schedule: { intervalMinutes: 15, keep: 1 } })).status).toBe(200);
	const original = service.objects.get("recovery-key");
	if (!original) throw new Error("The fixture needs remote key settings");
	await writeFile(join(root, "workspaces", "default", "note.md"), "next");
	const put = service.objects.set.bind(service.objects);
	const published = vi.spyOn(service.objects, "set").mockImplementation((name, value) => {
		const result = put(name, value);
		if (name.endsWith("-index")) service.objects.delete("recovery-key");
		return result;
	});
	try {
		expect((await host.remote({ action: "save" })).status).toBe(400);
	} finally {
		published.mockRestore();
	}
	await stop(host.app);
	service.objects.set("recovery-key", original);
	const other = await start(join(directory, "other"));
	expect((await other.recover({ action: "review", connection, passphrase, revision: 1 })).status).toBe(200);
}, 30000);

it("refuses to restore the running host's remote backup even when resetting sign-ins", async () => {
	const { directory, start, enable, connection, passphrase } = await setup();
	const source = await start(join(directory, "source"));
	const other = await start(join(directory, "other"));
	expect((await source.remote(enable)).status).toBe(200);
	const review = { connection, passphrase, revision: 1, action: "review" };
	const { receipt } = await (await other.recover(review)).json();
	expect(receipt).toMatch(/^[a-f0-9]{64}$/);
	const restore = await source.recover({
		...review,
		action: "restore",
		receipt,
		sourceStopped: true,
		parent: directory,
		projects: {},
		credentials: { mode: "reset" },
	});
	expect(restore.status).toBe(400);
	expect(await restore.text()).toContain("running host");
	await expect(readFile(join(directory, "tome-restored-1", "tome.sqlite"))).rejects.toMatchObject({ code: "ENOENT" });
	expect((await source.recover(review)).status).toBe(400);
}, 30000);

it("resumes the schedule after restart and keeps off-site writes disabled after removal", async () => {
	const { directory, start, stop, enable, service } = await setup();
	const root = join(directory, "scheduled");
	const first = await start(root);
	expect((await first.remote(enable)).status).toBe(200);
	expect((await first.remote(enable)).status).toBe(400);
	expect((await first.remote({ action: "schedule", schedule: { keep: 1, intervalMinutes: 1 } })).status).toBe(200);
	await stop(first.app);
	const second = await start(root);
	await expect
		.poll(async () => await (await second.remote()).json(), { timeout: 10000 })
		.toMatchObject({
			enabled: true,
			running: false,
			revision: expect.any(Number),
			schedule: { keep: 1, intervalMinutes: 1 },
		});
	expect(await (await second.remote({ action: "disable" })).json()).toMatchObject({ enabled: false });
	await stop(second.app);
	service.events.length = 0;
	const third = await start(root);
	expect(await (await third.remote()).json()).toMatchObject({ enabled: false });
	expect(service.events).toHaveLength(0);
}, 30000);

it.skipIf(process.platform === "win32")(
	"targets only an enrolled SSH machine and restores with the original computer removed",
	async () => {
		const { directory, start, stop, enable, passphrase } = await setup();
		const remoteFolder = join(directory, "Remote folder");
		const binaries = join(directory, "bin");
		await mkdir(remoteFolder);
		await mkdir(binaries);
		await writeFile(join(binaries, "ssh"), '#!/bin/sh\nfor arg do :; done\nexec /bin/sh -c "$arg"\n', {
			mode: 0o700,
		});
		vi.stubEnv("PATH", binaries + delimiter + process.env.PATH);
		vi.stubEnv("TOME_MACHINES", "registered-host");
		onTestFinished(() => {
			vi.unstubAllEnvs();
		});
		const origin = join(directory, "source");
		const first = await start(origin);
		const connection = { destination: { kind: "ssh", directory: remoteFolder, machine: "unknown" } };
		expect((await first.remote({ ...enable, connection })).status).toBe(400);
		connection.destination.machine = "registered-host";
		const chat = await first.app.runtime.createChannel({ agentId: "agent-tome" });
		const { media, file, external, mapped } = await projectAndAttachment(first.app, directory, chat.id);
		await writeFile(join(origin, "workspaces", "default", "document.md"), "# Overview");
		expect(await (await first.remote({ ...enable, connection })).json()).toMatchObject({
			enabled: true,
			revision: 1,
		});
		await stop(first.app);
		await rm(origin, { recursive: true });
		const second = await start(join(directory, "empty"));
		const source = { connection, passphrase, revision: 1 };
		const { receipt, projectFolders, work } = await (await second.recover({ ...source, action: "review" })).json();
		expect(receipt).toMatch(/^[a-f0-9]{64}$/);
		expect(projectFolders).toEqual([external]);
		expect(work).toEqual({ kind: "execution", unfinishedRuns: 0, pendingApprovals: 0 });
		const result = await second.recover({
			...source,
			action: "restore",
			receipt,
			sourceStopped: true,
			parent: directory,
			projects: { [external]: mapped },
			credentials: { mode: "reset" },
		});
		expect(result.status).toBe(201);
		const copy = await start(join(directory, "tome-restored-1"));
		expect((await copy.app.db.getSettings()).defaultWorkspaceDir).toBe(mapped);
		expect(Buffer.from(await (await copy.request(`attachments/${file.id}`)).arrayBuffer()).equals(media)).toBe(true);
		expect(await readFile(join(directory, "tome-restored-1", "workspaces", "default", "document.md"), "utf8")).toBe(
			"# Overview",
		);
	},
	30000,
);

it("keeps a damaged backup setup visible without uploading to the destination", async () => {
	const { directory, start, stop, service, enable } = await setup();
	const root = join(directory, "damaged");
	const original = await start(root);
	const path = join(root, "remote-recovery.json");
	expect((await original.remote(enable)).ok).toBe(true);
	await stop(original.app);
	const settings = JSON.parse(await readFile(path, "utf8"));
	const box = new SecretBox(root);
	const invalid = box.encrypt(JSON.stringify({ key: "dG9vLXNob3J0" }));
	settings.setup.secrets = invalid;
	await writeFile(path, JSON.stringify(settings));
	service.events.length = 0;
	const damaged = await start(root);
	await expect
		.poll(async () => await (await damaged.remote()).json())
		.toMatchObject({ running: false, enabled: true, error: "The saved remote backup key is invalid." });
	await stop(damaged.app);
	await writeFile(path, "{");
	const unreadable = await start(root);
	expect(await (await unreadable.remote()).json()).toMatchObject({
		enabled: false,
		error: expect.stringContaining("remote-recovery.json"),
	});
	expect(service.events).toHaveLength(0);
	expect(await readFile(path, "utf8")).toBe("{");
}, 30000);

it("declines a valid revision from a different host even with the same backup key", async () => {
	const { directory, start, service, enable } = await setup();
	const a = await start(join(directory, "first"));
	const b = await start(join(directory, "second"));
	const verify = { action: "verify", revision: 1 };
	expect((await a.remote(enable)).ok).toBe(true);
	expect((await a.remote(verify)).ok).toBe(true);
	for (const name of service.objects.keys()) if (name !== "recovery-key") service.objects.delete(name);
	expect((await b.remote(enable)).ok).toBe(true);
	expect((await b.remote(verify)).ok).toBe(true);
	const response = await a.remote(verify);
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({ error: expect.stringContaining("Unexpected remote backup source") });
	expect(await (await a.remote()).json()).not.toHaveProperty("verifiedAt");
}, 30000);
