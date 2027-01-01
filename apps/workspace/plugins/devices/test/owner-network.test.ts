import { once } from "node:events";
import { WebSocket } from "ws";
import { assertPresent, expectPresent } from "../../../../../test/expect-present.ts";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { expect, it, vi } from "vitest";
import { fauxProvider, fauxAssistantMessage, fauxText } from "@tome/ai";
import { AssistantEntry, conversationId, UserEntry } from "@tome/agent";
import { isRecord } from "@tome/kit/json";
import { copyWorkspace } from "../../backups/server/workspace-copy.js";
import { moveThread } from "../server/thread-transfer.js";
import { withPhoneHost } from "./phone-host.js";
import { machineRequest, ownerRequest } from "../server/owner-network.js";
import { inviteHost, machineNetwork, readGrant, grantHost, serveRelay, revokeHost } from "@tome/tunnel";
import { createTomeServer, type TomeServerInstance } from "../../../src/http/http-server.js";

async function machines(onTestFinished: (cleanup: () => Promise<void>) => void) {
	const dir = await mkdtemp(join(tmpdir(), "tome-machines-"));
	const cert = join(dir, "cert"),
		key = join(dir, "key");
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-days",
			"1",
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=DNS:localhost,DNS:*.tome.test",
			"-keyout",
			key,
			"-out",
			cert,
		],
		{ stdio: "ignore" },
	);
	const ca = await readFile(cert);
	const relay = await serveRelay({ dir, cert, key, port: 0, control: 0, bind: "127.0.0.1" });
	const hosts: TomeServerInstance[] = [];
	const origin = (name: string) => `https://${name}.tome.test:${relay.port}`;
	async function open(name: string, existing = false) {
		const file = join(dir, `${name}.json`);
		if (!existing)
			grantHost(dir, origin(name), file, relay.control, {
				gateway: `https://localhost:${relay.control}`,
				group: "home",
			});
		const app = await createTomeServer({
			dataDir: join(dir, name),
			port: 0,
			devMode: true,
			phone: { origin: origin(name), port: 0, tunnel: { file, ca } },
		});
		hosts.push(app);
		const model = fauxProvider({ provider: `faux-${name}`, models: [{ id: "local", name: "Test" }] });
		app.auth.models.setProvider(model.provider);
		model.setResponses([fauxAssistantMessage([fauxText(`Hello from ${name}`)])]);
		await app.db.updateSettings({
			defaultProvider: `faux-${name}`,
			defaultModel: "local",
			onboardingCompleted: true,
		});
		return app;
	}
	onTestFinished(async () => {
		await Promise.all(hosts.map((h) => h.close()));
		await relay.close();
		await rm(dir, { recursive: true, force: true });
	});
	return { open, dir, origin, hosts, ca, relay };
}
it("links only two confirmed phone sessions, refreshes access on reconnect and delivers sign-out after restart", async ({
	onTestFinished,
}) => {
	const { open, origin, dir, hosts } = await machines(onTestFinished);
	const desk = await open("desk"),
		mini = await open("mini");
	const path = "/api/devices/sign-outs";
	async function owner(app: TomeServerInstance, endpoint: string, body?: unknown, status = 200) {
		const reply = await fetch(app.url + endpoint, {
			headers: { "x-tome-token": app.token },
			method: body ? "POST" : "GET",
			body: JSON.stringify(body),
		});
		expect(reply.status, endpoint).toBe(status);
		return reply.json();
	}
	const phone = (app: TomeServerInstance) => `http://127.0.0.1:${app.phonePort}`;
	async function pair(app: TomeServerInstance, name: string) {
		const code = await owner(app, "/api/devices/pair", {}, 201);
		const response = await fetch(`${phone(app)}/pair`, {
			method: "POST",
			redirect: "manual",
			headers: { origin: origin(name) },
			body: new URLSearchParams({ code: code.code, name: "My phone" }),
		});
		expect(response.status).toBe(303);
		const cookie = response.headers.get("set-cookie")?.split(";")[0];
		assertPresent(cookie);
		const headers = { cookie, origin: origin(name) };
		const query = (target = app, method = "GET", route = "/api/device-session") =>
			fetch(phone(target) + route, { headers, method });
		const active = async (target = app) => (await query(target)).status;
		await query();
		const item = await app.db.sqlite.get<{ id: string }>(
			"SELECT id FROM tome_app_devices ORDER BY rowid DESC LIMIT 1",
		);
		assertPresent(item);
		return { id: item.id, headers, query, active };
	}
	const a = await pair(desk, "desk"),
		b = await pair(mini, "mini"),
		c = await pair(mini, "mini");
	expect((await b.query(mini, "GET", path)).status).toBe(403);
	const peer = async (app: TomeServerInstance) => {
		const machine = (await owner(app, "/api/devices/network")).machines[0];
		return { accessId: machine.accessId, machine: machine.id };
	};
	await expect.poll(async () => (await owner(desk, "/api/devices/network")).machines[0]?.online).toBe(true);
	const target = await peer(desk),
		source = await peer(mini);
	const discover = { action: "offers", ...source };
	const offer = { action: "offer", ...target, device: a.id };
	await owner(desk, path, { ...offer, accessId: "B".repeat(43) }, 409);
	expect((await owner(mini, path, discover)).offers).toEqual([]);
	const first = await owner(desk, path, offer);
	await owner(desk, path, { action: "cancel", id: first.id });
	expect((await owner(mini, path, discover)).offers).toEqual([]);
	const { id } = await owner(desk, path, offer);
	const result = await owner(mini, path, discover);
	expect(result.offers).toMatchObject([{ id, label: "My phone" }]);
	expect(JSON.stringify(result)).not.toContain(a.id);
	const accept = { action: "accept", ...source, id, device: b.id };
	await owner(mini, path, accept);
	await owner(mini, path, { ...accept, device: c.id }, 409);
	expect((await owner(desk, "/api/devices")).signOutLinks).toMatchObject([
		{ session: a.id, address: target.machine, state: "linked" },
	]);
	expect(await b.active()).toBe(200);
	const socket = new WebSocket(`${phone(desk).replace("http:", "ws:")}/ws/objects`, { headers: a.headers });
	await once(socket, "open", { signal: AbortSignal.timeout(5000) });
	const closed = once(socket, "close", { signal: AbortSignal.timeout(5000) });
	expect((await b.query(mini, "DELETE")).status).toBe(200);
	await closed;
	expect(await a.active()).toBe(401);
	expect(await b.active()).toBe(401);
	expect(await c.active()).toBe(200);
	const d = await pair(desk, "desk");
	const more = await owner(desk, path, { ...offer, device: d.id });
	await owner(mini, path, { ...accept, id: more.id, device: c.id });
	await desk.close();
	// A standalone launch has no machine directory. It must keep the link pending until the original peers reconnect.
	await withPhoneHost(
		dir,
		{ TOME_PHONE_ORIGIN: origin("desk") },
		async (url, headers) => {
			const devices = await fetch(`${url}/api/devices`, { headers });
			expect(await devices.json()).toMatchObject({
				signOutLinks: [{ session: d.id, state: "linked" }],
			});
			const retry = await fetch(url + path, {
				headers,
				method: "POST",
				body: JSON.stringify({ action: "retry" }),
			});
			expect(retry.status).toBe(200);
			expect(await retry.json()).toEqual({ pending: 1 });
		},
		desk.db.dataDir,
	);
	const dataDir = join(dir, "copy");
	copyWorkspace(desk.db.dataDir, dataDir);
	const copy = await createTomeServer({ dataDir, port: 0, phone: { origin: origin("copy"), port: 0 } });
	hosts.push(copy);
	const settings = await owner(copy, "/api/devices");
	expect(settings.devices).toEqual([]);
	expect(settings.signOutLinks).toBeUndefined();
	const paused = await c.query();
	expect(paused.status).toBe(503);
	expect(paused.headers.get("set-cookie")).toBeNull();
	expect((await c.query(mini, "DELETE")).status).toBe(200);
	const reopened = await open("desk", true);
	await expect.poll(() => d.active(reopened), { timeout: 8000 }).toBe(401);
	expect((await owner(reopened, "/api/devices")).devices).toEqual([]);
}, 30000);

it("browses private threads, places work once and continues a reviewed Git thread across two hosts", async ({
	onTestFinished,
}) => {
	const { open, dir, origin, hosts, ca, relay } = await machines(onTestFinished);
	const desk = await open("desk");
	const gateway = `https://localhost:${relay.control}`;
	const guestOrigin = origin("mini");
	const invitation = inviteHost(dir, guestOrigin, gateway, Date.now(), "home");
	const linkHost = await createTomeServer({
		port: 0,
		dataDir: join(dir, "mini"),
		devMode: true,
		phone: { origin: guestOrigin, port: 0, tunnel: { file: join(dir, "mini.json"), machineGateway: gateway, ca } },
	});
	hosts.push(linkHost);
	const settings = () =>
		fetch(`${linkHost.url}/api/devices`, { headers: { "x-tome-token": linkHost.token } }).then((r) => r.json());
	const joinMachine = (link: string) =>
		fetch(`${linkHost.url}/api/devices/tunnel`, {
			method: "POST",
			headers: { "x-tome-token": linkHost.token },
			body: JSON.stringify({ action: "enroll", invitation: link }),
		});
	expect((await settings()).tunnel).toMatchObject({ machineInvitation: true, status: "invitation" });
	expect((await joinMachine(invitation.replace("/join", "/enroll"))).status).toBe(400);
	expect((await joinMachine(invitation.replace("localhost", "not.localhost"))).status).toBe(400);
	expect((await joinMachine(invitation)).ok).toBe(true);
	expect((await settings()).tunnel.machines).toBe(true);
	await linkHost.close();
	hosts.pop();
	const mini = await open("mini", true);
	const machine = "mini.tome.test";
	const api = async (body?: unknown, status = 200) => {
		const response = await fetch(`${desk.url}/api/devices/network`, {
			method: body ? "POST" : "GET",
			headers: { "x-tome-token": desk.token, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
		const result = await response.json();
		expect(response.status, JSON.stringify(result)).toBe(status);
		return result;
	};
	expect((await fetch(`${desk.url}/api/devices/network`)).status).toBe(401);
	expect((await fetch(`http://127.0.0.1:${mini.phonePort}/api/network/incoming`, { method: "POST" })).status).toBe(
		403,
	);
	await expect.poll(async () => (await api()).machines[0]?.online).toBe(true);
	expect((await api()).machines[0].available).toBe(false);
	await api({ action: "run", machine: "auto", content: "Not authorized" }, 409);
	const network = machineNetwork(readGrant(join(dir, "desk.json")), ca);
	const inbound = (action: string, extra: object = {}) => network.call(machine, { action, ...extra });
	await expect(inbound("browse")).rejects.toThrow();
	await expect(inbound("run", { content: "blocked" })).rejects.toThrow();
	const local = await mini.runtime.createChannel({ agentId: "agent-tome", opening: "Host only" });
	const manage = async (body?: unknown) => {
		const response = await fetch(`${mini.url}/api/devices/network`, {
			method: body ? "POST" : "GET",
			headers: { "x-tome-token": mini.token },
			body: JSON.stringify(body),
		});
		return { status: response.status, data: await response.json() };
	};
	const peer = (await manage()).data.machines[0];
	const access = { action: "access", machine: peer.id, accessId: peer.accessId, revision: 0 };
	const grants = { chats: [], run: true, reply: false, imports: false };
	expect((await manage({ ...access, accessId: "a".repeat(43), grants })).status).toBe(409);
	expect((await manage({ ...access, grants: { ...grants, run: "yes" } })).status).toBe(400);
	await expect(inbound("access", { ...access, grants })).rejects.toThrow();
	expect((await manage({ ...access, grants })).status).toBe(200);
	expect((await manage({ ...access, grants: { ...grants, chats: "all" } })).status).toBe(409);
	access.revision++;
	expect((await api()).machines[0]).toMatchObject({ available: true, imports: false, reply: false });
	await expect(inbound("read", { id: local.id })).rejects.toThrow();
	await expect(inbound("reply", { id: local.id, content: "blocked" })).rejects.toThrow();
	expect((await api({ action: "browse", machine })).threads).toEqual([]);
	await api({ action: "import", machine }, 400);
	await api({ action: "browse", machine, accessId: "a".repeat(43) }, 502);
	const remote = await api({ action: "run", machine: "auto", content: "Check the plan" });
	expect(remote.machine).toBe(machine);
	await expect
		.poll(async () => (await api({ action: "read", machine, id: remote.id })).messages.at(-1)?.content)
		.toBe("Hello from mini");
	expect((await api({ action: "browse", machine })).threads[0].id).toBe(remote.id);
	const past = { action: "read", machine, id: remote.id };
	const latest = await api(past);
	expect((await api({ ...past, before: latest.messages.at(-1).id })).messages).toHaveLength(1);
	const remoteChat = expectPresent(await mini.db.getChannel(remote.id));
	const updates = Array.from({ length: 510 }, (_, i) => `Change ${i}`);
	await mini.runtime.store.appendEntries(conversationId(remoteChat.runtimeConversationId), [
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Partial answer", { stopReason: "aborted" })] },
		...updates.map((displayText) => ({ kind: UserEntry.kind, data: { displayText } })),
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Retrying", { stopReason: "error" })] },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Retrying", { errorMessage: "Interrupted" })] },
	]);
	const history: string[] = [];
	let before: string | undefined;
	do {
		const page = await api({ ...past, before });
		expect(page.messages.length).toBeGreaterThan(0);
		expect(page.messages.length).toBeLessThanOrEqual(100);
		history.unshift(...page.messages.map((m: { content: string }) => m.content));
		before = page.before;
	} while (before && history.length <= updates.length + latest.messages.length);
	expect(before).toBeUndefined();
	expect(history).toEqual(["Check the plan", "Hello from mini", ...updates]);
	expect((await api({ ...past, before: latest.messages.at(-1).id })).messages).toHaveLength(1);
	await api({ ...past, before: "missing" }, 502);
	await api({ action: "reply", machine, id: "missing", content: "hello" }, 502);
	await api({ action: "run", machine, content: " " }, 400);
	const chat = await desk.runtime.createChannel({ agentId: "agent-tome" });
	await api({ action: "review", machine, id: chat.id }, 409);
	const diskPath = join(desk.db.attachmentsDir, "report");
	await writeFile(diskPath, "notes");
	const upload = await desk.db.createAttachment({
		channelId: chat.id,
		filename: "brief.txt",
		diskPath,
		origin: "upload",
		modality: "document",
		mimeType: "text/plain",
		sizeBytes: 5,
	});
	await desk.runtime.sendMessage(chat.id, { content: "Draft a report", attachmentIds: [upload.id] });
	await expect
		.poll(async () => {
			const detail = await desk.runtime.getChannelDetail(chat.id);
			return { busy: detail?.channel.busy, lastMessage: detail?.messages.at(-1)?.content };
		})
		.toEqual({ busy: false, lastMessage: "Hello from desk" });
	const cwd = expectPresent(await desk.db.getAgent(chat.agentId)).workspaceDir;
	const git = (...args: string[]) => execFileSync("git", args, { cwd });
	git("init", "-q", "-b", "main");
	await writeFile(join(cwd, "plan.txt"), "v1");
	git("add", "plan.txt");
	git("-c", "user.name=Local", "-c", "user.email=test@example.invalid", "commit", "-qm", "plan");
	await desk.runtime.store.appendEntries(
		conversationId(chat.runtimeConversationId),
		Array.from({ length: 510 }, (_, i) => ({
			kind: UserEntry.kind,
			timestamp: Date.now() + i,
			data: { displayText: `${i} ${"x".repeat(150)}` },
		})),
	);
	const request = { id: chat.id, machine };
	const old = await api({ action: "review", ...request });
	expect(old.text.startsWith("User · Draft a report")).toBe(true);
	expect(old).toMatchObject({ messages: 512, staged: [], unstaged: [] });
	expect(old.attachments).toEqual([{ filename: "brief.txt", sizeBytes: 5 }]);
	await writeFile(diskPath, "edits");
	await api({ action: "move", ...request, digest: old.digest }, 409);
	await writeFile(diskPath, "notes");
	await writeFile(join(cwd, "plan.txt"), "v2");
	await api({ action: "move", ...request, digest: old.digest }, 409);
	const review = await api({ action: "review", ...request });
	expect(review).toMatchObject({ messages: 512, staged: [], unstaged: ["plan.txt"] });
	const move = { action: "move", ...request, digest: review.digest };
	await expect(inbound("reply", { id: remote.id, content: "blocked" })).rejects.toThrow();
	await api(move, 409);
	expect((await manage({ ...access, grants: { ...grants, chats: [local.id], run: false } })).status).toBe(200);
	expect((await api({ action: "browse", machine })).threads.map((t: { id: string }) => t.id)).toEqual([local.id]);
	await expect(inbound("read", { id: remote.id })).rejects.toThrow();
	access.revision++;
	expect((await manage({ ...access, grants: { ...grants, run: false, reply: true } })).status).toBe(400);
	const group = await mini.db.createProject({ name: "Team" });
	const inherited = { ...grants, run: false, reply: true, projects: { [group.id]: "allow" } };
	expect((await manage({ ...access, grants: inherited })).status).toBe(200);
	access.revision++;
	const child = await mini.db.createProject({
		name: "Linked project",
		defaults: { parentId: group.id, model: false, instructions: false },
	});
	const future = await mini.runtime.createChannel({ agentId: child.id });
	expect((await api({ action: "browse", machine })).threads.map((t: { id: string }) => t.id)).toEqual([future.id]);
	await expect(inbound("read", { id: future.id })).resolves.toMatchObject({ messages: [] });
	await expect(inbound("read", { id: local.id })).rejects.toThrow();
	const blocked = { ...inherited, chats: "all", projects: { [group.id]: "allow", [child.id]: "block" } };
	expect((await manage({ ...access, grants: blocked })).status).toBe(200);
	access.revision++;
	await expect(inbound("read", { id: future.id })).rejects.toThrow();
	await expect(inbound("reply", { id: future.id, content: "No access" })).rejects.toThrow();
	expect((await api({ action: "browse", machine })).threads.map((t: { id: string }) => t.id)).not.toContain(future.id);
	expect((await manage({ ...access, grants: { ...grants, imports: true } })).status).toBe(200);
	await expect(inbound("read", { id: local.id })).rejects.toThrow();
	await api({ ...move, accessId: "a".repeat(43) }, 409);
	expect((await api()).pending).toEqual([]);
	const dropReceipt = {
		...network,
		async call(name: string, input: unknown) {
			await network.call(name, input);
			throw new Error("lost receipt");
		},
	};
	await expect(moveThread(desk.db, desk.runtime, dropReceipt, chat.id, machine, review.digest)).rejects.toThrow(
		"lost receipt",
	);
	expect((await api()).pending).toEqual([{ machine, id: chat.id, digest: review.digest }]);
	await expect(desk.runtime.compactChannel(chat.id)).rejects.toThrow(/check delivery/);
	await api({ ...move, digest: old.digest }, 409);
	const replaced = {
		...network,
		async list() {
			return [{ id: machine, accessId: "x".repeat(43), online: true }];
		},
		async call() {
			throw Error("should not send");
		},
	};
	await expect(moveThread(desk.db, desk.runtime, replaced, chat.id, machine, review.digest)).rejects.toThrow(
		/enrollment/,
	);
	const moved = await api(move);
	expect((await api()).pending).toEqual([]);
	expect(await api(move)).toEqual(moved);
	const copy = await mini.runtime.getChannelDetail(moved.id);
	const imported = { action: "read", machine, id: moved.id };
	const first = await api(imported);
	const older = await api({ ...imported, before: first.before });
	expect(older.messages.at(-1).content).toMatch(/^409 /);
	expect(copy?.messages).toHaveLength(512);
	expect(copy?.messages.at(-1)?.content).toMatch(/^509 /);
	assertPresent(copy);
	const received = expectPresent(expectPresent(expectPresent(copy.messages[0]).attachments)[0]);
	expect(received.channelId).toBe(moved.id);
	expect(received.id).not.toBe(upload.id);
	expect(received.createdAt).toBe(upload.createdAt);
	expect(received.id).toMatch(/^att-[a-f0-9-]{12}$/);
	const download = await fetch(mini.url + received.url, { headers: { "x-tome-token": mini.token } });
	expect(await download.text()).toBe("notes");
	expect((await mini.db.listChatFiles("brief.txt", "upload")).map((f) => f.id)).toEqual([received.id]);
	expect(await readFile(expectPresent(await mini.db.getAttachment(received.id)).diskPath, "utf8")).toBe("notes");
	expect(copy?.messages.slice(0, 2).map((m) => [m.role, m.content])).toEqual([
		["user", "Draft a report"],
		["assistant", "Hello from desk"],
	]);
	expect(await readFile(join(copy.agent.workspaceDir, "plan.txt"), "utf8")).toBe("v2");
	expect(await readFile(join(cwd, "plan.txt"), "utf8")).toBe("v2");
	await expect(desk.runtime.sendMessage(chat.id, { content: "again" })).rejects.toThrow(/moved|transfer/i);
	expect((await mini.runtime.listChannels()).map((c) => c.id).sort()).toEqual(
		[local.id, remote.id, future.id, moved.id].sort(),
	);
	const destinations: { name: string; accessId?: string }[] = [];
	let enrolled = peer.accessId;
	const pool = {
		...network,
		async list() {
			return ["busy", "unavailable", "idle", "gone"].map((id) => ({ id, accessId: enrolled, online: true }));
		},
		async call(name: string, body: unknown, accessId?: string) {
			if (name === "gone") throw Error("offline");
			if (isRecord(body) && body.action === "status")
				return {
					busy: name === "busy" ? 2 : destinations.length ? 3 : 0,
					available: name !== "unavailable",
					imports: true,
					read: true,
					reply: true,
				};
			if (accessId !== enrolled) throw Error("enrollment changed");
			destinations.push({ name, ...(accessId !== undefined && { accessId }) });
			if (destinations.length === 1) throw Error("no receipt");
			return { id: "thread", machine: "other" };
		},
	};
	const task = { action: "run", machine: "auto", content: "Pick a host", requestId: "retry" };
	const send = (body: object) => ownerRequest(desk.db, desk.runtime, pool, body);
	await expect(send(task)).rejects.toThrow("did not confirm");
	expect(destinations).toEqual([{ name: "idle", accessId: peer.accessId }]);
	expect(await send(task)).toEqual({ machine: "idle", id: "thread" });
	expect(destinations[1]).toEqual(destinations[0]);
	enrolled = "z".repeat(43);
	await expect(send(task)).rejects.toThrow("did not confirm");
	await expect(send({ ...task, content: "Changed" })).rejects.toMatchObject({ status: 409 });
	await expect(send({ ...task, machine: "unknown", requestId: "new" })).rejects.toMatchObject({ status: 409 });
	expect(destinations).toHaveLength(2);
	revokeHost(dir, origin("mini"));
	expect((await api()).machines).toEqual([]);
	await api({ action: "run", machine: "auto", content: "no host" }, 409);
	await desk.close();
	hosts.shift();
	const reopened = await open("desk", true);
	await expect(reopened.runtime.sendMessage(chat.id, { content: "again" })).rejects.toThrow(/moved|transfer/i);
}, 30000);

it("restricts transfer uploads to the reviewed conversation and rejects invalid payloads", async () => {
	const { captureUploads, restoreUploads } = await import("../server/transfer-uploads.js");
	const { createTestHost } = await import("../../../src/extensions/testing.js");
	const { host, dispose } = await createTestHost();
	try {
		const { db, runtime } = host;
		const chat = await runtime.createChannel({ agentId: "agent-tome" });
		const diskPath = join(db.attachmentsDir, "file");
		await writeFile(diskPath, "data");
		const file = await db.createAttachment({
			channelId: chat.id,
			filename: "/external/path.png",
			mimeType: "image/png",
			modality: "image",
			sizeBytes: 4,
			diskPath,
		});
		const captured = await captureUploads(db, chat.id, [file]);
		await expect(captureUploads(db, "another", [file])).rejects.toMatchObject({ status: 409 });
		const packet = captured[0];
		if (!packet) throw new Error("Missing upload");
		await expect(restoreUploads(db, "test", [{ ...packet, data: "invalid!" }])).rejects.toMatchObject({
			status: 400,
		});
		const received = await restoreUploads(db, "test", captured);
		expect(received.summaries[0]?.modality).toBe("image");
		const local = received.uploads[0];
		if (!local) throw new Error("Missing local upload");
		expect(dirname(local.diskPath)).toBe(db.attachmentsDir);
		expect(basename(local.diskPath)).toMatch(/^transfer-/);
		expect(await readFile(local.diskPath, "utf8")).toBe("data");
		await writeFile(diskPath, "changed");
		await expect(captureUploads(db, chat.id, [file])).rejects.toMatchObject({ status: 409 });
		const huge = await db.createAttachment({ ...file, sizeBytes: 11 * 1024 * 1024 });
		await expect(captureUploads(db, chat.id, [huge])).rejects.toMatchObject({ status: 413 });
	} finally {
		await dispose();
	}
});

it("deduplicates a linked host's tasks and replies across lost confirmations and restart", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-machine-delivery-"));
	const open = async () => {
		const app = await createTomeServer({ dataDir, port: 0, webDistDir: null });
		const model = fauxProvider({ provider: "local", models: [{ id: "test", name: "Test" }] });
		app.auth.models.setProvider(model.provider);
		model.setResponses(Array.from({ length: 4 }, () => fauxAssistantMessage("Delivered")));
		await app.db.updateSettings({ defaultProvider: "local", defaultModel: "test" });
		return app;
	};
	let app = await open();
	const peer = "a".repeat(43);
	const machine = "desk";
	const other = "b".repeat(43);
	const receive = (body: unknown, caller = peer) => machineRequest(app.db, app.runtime, app.auth, caller, body);
	let lose = false;
	const network = {
		list: async () => [
			{ id: machine, accessId: peer, online: true },
			{ id: "other", accessId: other, online: true },
		],
		call: async (_id: string, body: unknown) => {
			const result = await receive(body);
			if (lose) throw new Error("Confirmation lost");
			return result;
		},
		caller: () => undefined,
		authorizes: () => false,
	};
	const send = (request: object) =>
		ownerRequest(app.db, app.runtime, network, { machine, accessId: peer, ...request });
	const grant = (revision: number, enabled: boolean, accessId = peer) =>
		send({
			machine: accessId === peer ? machine : "other",
			accessId,
			action: "access",
			revision,
			grants: { run: enabled, imports: false, reply: enabled, chats: [] },
		});
	const run = { action: "run", content: "Check the plan", requestId: "same" };
	try {
		await grant(0, true);
		lose = true;
		await expect(send(run)).rejects.toThrow(/confirm/);
		const task = expectPresent((await app.runtime.listChannels())[0]);
		await expect.poll(() => app.runtime.isChannelRunning(task.id)).toBe(false);
		const reply = { action: "reply", id: task.id, content: "Review the notes", requestId: "reply" };
		await expect(send(reply)).rejects.toThrow(/confirm/);
		await expect.poll(() => app.runtime.isChannelRunning(task.id)).toBe(false);
		await app.close();
		app = await open();
		lose = false;
		await expect(receive(run, other)).rejects.toMatchObject({ status: 403 });
		await grant(1, false);
		await expect(receive(run)).rejects.toMatchObject({ status: 403 });
		await expect(receive(reply)).rejects.toMatchObject({ status: 403 });
		await grant(2, true);
		expect(await send(run)).toEqual({ machine, id: task.id });
		expect(await send(reply)).toEqual({ machine, id: task.id });
		await expect.poll(() => app.runtime.isChannelRunning(task.id)).toBe(false);
		expect(await app.runtime.listChannels()).toHaveLength(1);
		expect(
			(await app.runtime.getChannelDetail(task.id))?.messages.filter((m) => m.role === "user").map((m) => m.content),
		).toEqual([run.content, reply.content]);
		await expect(receive({ ...run, content: "Changed" })).rejects.toMatchObject({ status: 409 });
		await expect(receive({ ...reply, content: "Changed" })).rejects.toMatchObject({ status: 409 });
		await expect(send({ ...run, requestId: "" })).rejects.toMatchObject({ status: 400 });
		await grant(0, true, other);
		const blocked = vi.spyOn(app.runtime, "sendMessage").mockRejectedValueOnce(new Error("Before admission"));
		try {
			await expect(receive(run, other)).rejects.toThrow("Before admission");
		} finally {
			blocked.mockRestore();
		}
		const interrupted = expectPresent((await app.runtime.listChannels()).find((c) => c.id !== task.id));
		await app.runtime.deleteChannel(interrupted.id);
		await expect(receive(run, other)).rejects.toMatchObject({ status: 410 });
	} finally {
		await app.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});

it.for(["desk", "mini"])(
	"keeps both offline chat edits when %s reconnects first, then syncs one continuation",
	{ timeout: 45000 },
	async (first, { onTestFinished }) => {
		const { open, hosts } = await machines(onTestFinished);
		let desk = await open("desk"),
			mini = await open("mini");
		const api = async (host: TomeServerInstance, body?: object, status = 200) => {
			const response = await fetch(`${host.url}/api/devices/network`, {
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				method: body ? "POST" : "GET",
				body: JSON.stringify(body),
			});
			const result = await response.json();
			expect(response.status, JSON.stringify(result)).toBe(status);
			return result;
		};
		await expect.poll(async () => (await api(desk)).machines[0]?.online).toBe(true);
		const peer = async (host: TomeServerInstance) => {
			const member = (await api(host)).machines[0];
			return { machine: member.id, accessId: member.accessId };
		};
		const right = await peer(desk),
			left = await peer(mini);
		const grants = { chats: "all", reply: true, run: false, imports: false };
		const a = await desk.runtime.createChannel({ agentId: "agent-tome", opening: "Local notes" });
		const b = await mini.runtime.createChannel({ agentId: "agent-tome", opening: "Remote notes" });
		const append = async (host: TomeServerInstance, chat: typeof a, content: string) => {
			await host.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
				{ kind: UserEntry.kind, data: { displayText: content, renderedPrompt: "do not share this" } },
			]);
		};
		const texts = async (host: TomeServerInstance, chat: typeof a) =>
			(await host.runtime.getChannelDetail(chat.id))?.messages.map((m) => m.content);
		const history = (host: TomeServerInstance, op: object, status = 200) =>
			api(host, { action: "history", ...(host === desk ? right : left), op }, status);
		const offer = { kind: "offer", id: a.id };
		await append(desk, a, "first");
		await history(desk, offer, 403);
		await api(desk, { action: "access", ...right, revision: 0, grants: { ...grants, chats: [a.id] } });
		await api(mini, { action: "access", ...left, revision: 0, grants: { ...grants, chats: [b.id] } });
		const source = await history(desk, offer);
		const browse = await api(mini, { action: "browse", ...left });
		expect(browse.threads[0].historyOffer).toBe(source.id);
		const link = { kind: "link", id: b.id, remote: a.id, offer: source.id };
		const copy = await history(mini, link);
		expect(await texts(mini, b)).toEqual(["first"]);
		const check = async (host: TomeServerInstance) => (await api(host)).history[0];
		const inspect = (host: TomeServerInstance) =>
			history(host, { kind: "inspect", id: host === desk ? source.id : copy.id });
		expect(JSON.stringify(await inspect(mini))).not.toContain("do not share");
		const sync = (host: TomeServerInstance, status = 200) =>
			history(host, { kind: "sync", id: host === desk ? source.id : copy.id }, status);
		const active = conversationId(a.runtimeConversationId);
		await desk.runtime.store.admitSubmission(
			active,
			{ type: "input", content: "still active" },
			{ now: Date.now(), runIdFactory: () => "live" },
		);
		await sync(desk, 409);
		await sync(mini, 502);
		expect(await texts(mini, b)).toEqual(["first"]);
		await desk.runtime.store.clearActiveRun(active, "live");
		await sync(mini);
		expect(await texts(mini, b)).toEqual(["first", "still active"]);
		await append(mini, b, "from mini");
		await sync(desk);
		expect(await texts(desk, a)).toEqual(["first", "still active", "from mini"]);
		await append(desk, a, "from desk");
		await sync(mini);
		expect(await texts(mini, b)).toEqual(["first", "still active", "from mini", "from desk"]);
		const offline = async (host: TomeServerInstance, chat: typeof a, message: string) => {
			await host.close();
			const disconnected = await createTomeServer({ dataDir: host.db.dataDir, port: 0, webDistDir: null });
			try {
				await append(disconnected, chat, message);
			} finally {
				await disconnected.close();
			}
		};
		await Promise.all([offline(desk, a, "desk edit"), offline(mini, b, "mini edit")]);
		hosts.splice(0);
		if (first === "desk") {
			desk = await open("desk", true);
			mini = await open("mini", true);
		} else {
			mini = await open("mini", true);
			desk = await open("desk", true);
		}
		await expect.poll(async () => (await check(mini))?.conflict, { timeout: 22500 }).toBe(true);
		await expect.poll(async () => (await check(desk))?.conflict).toBe(true);
		const chooser = first === "desk" ? desk : mini;
		const versions = (await inspect(chooser)).versions;
		expect(versions.map((v: { turns: { content: string }[] }) => v.turns.at(-1)?.content).sort()).toEqual([
			"desk edit",
			"mini edit",
		]);
		const keep = versions.find(
			(v: { turns: { content: string }[] }) => v.turns.at(-1)?.content === `${first} edit`,
		).id;
		await history(chooser, {
			kind: "choose",
			id: chooser === desk ? source.id : copy.id,
			expected: versions.map((v: { id: string }) => v.id),
			keep,
		});
		const wanted = ["first", "still active", "from mini", "from desk", `${first} edit`];
		expect(await texts(desk, a)).toEqual(wanted);
		expect(await texts(mini, b)).toEqual(wanted);
		await mini.close();
		hosts.splice(hosts.indexOf(mini), 1);
		mini = await open("mini", true);
		await expect.poll(async () => (await api(desk)).machines[0]?.online).toBe(true);
		await sync(mini);
		await sync(desk);
		expect(await texts(desk, a)).toEqual(wanted);
		expect(await texts(mini, b)).toEqual(wanted);
		const overview = (await inspect(mini)).versions;
		expect(overview).toHaveLength(2);
		const archived = overview.find((v: { current: boolean }) => !v.current);
		expect(archived).not.toHaveProperty("turns");
		const full = await history(mini, { kind: "inspect", id: copy.id, earlier: archived.id });
		const other = full.versions.find((v: { id: string }) => v.id === archived.id);
		expect(other.turns.map((turn: { content: string }) => turn.content)).toEqual([
			...wanted.slice(0, -1),
			first === "desk" ? "mini edit" : "desk edit",
		]);
		await api(desk, { action: "access", ...right, revision: 1, grants: { ...grants, reply: false } });
		await append(mini, b, "not authorized");
		await sync(mini, 502);
		await sync(desk, 403);
		expect(await texts(desk, a)).toEqual(wanted);
		expect(await desk.runtime.currentRunId(a.id)).toBeUndefined();
		expect(await mini.runtime.currentRunId(b.id)).toBeUndefined();
		await history(mini, { kind: "stop", id: copy.id });
		expect((await api(mini)).history).toEqual([]);
	},
);
