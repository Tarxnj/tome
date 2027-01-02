import { Server } from "node:net";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import type { AppFrame } from "@tome/shared";
import { once } from "node:events";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { EventHub } from "../../../src/http/websocket-events.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import * as browser from "../../computer/server/chromium-page.js";
import { ChromiumDevTools } from "../../computer/server/chromium-devtools.js";
import { portForwards } from "../../execution/server/port-forwards.js";
import { appPreviews } from "../server/app-preview.js";
import * as assets from "../server/preview-assets.js";
import * as dev from "../server/dev-server.js";

afterEach(() => {
	vi.restoreAllMocks();
});

async function fixture() {
	const { server, api } = await startServer();
	const { db } = server;
	const agent = expectPresent(await db.getAgent("agent-tome"));
	const { id } = await server.runtime.createChannel({ agentId: agent.id });
	const path = `/api/channels/${id}/preview/app`;
	const entry = "page.html";
	await writeFile(join(agent.workspaceDir, entry), "<title>The draft</title><script>throw 'oops'</script>");
	const act = (data: unknown) => api(path, { method: "POST", body: JSON.stringify(data) });
	const frame = async (version = -1, wait = false) => {
		const reply = await api<AppFrame>(`${path}?version=${version}${wait ? "&wait=1" : ""}`);
		expect(reply.status).toBe(200);
		return reply.data;
	};
	// Starting, resuming and resizing can all return metadata before the first JPEG.
	const picture = async (version = -1) => {
		const next = await waitFor(async () => {
			const data = await frame(version, version >= 0);
			return data.image === "" ? undefined : data;
		});
		expect(next.image.length).toBeGreaterThan(100);
		return next;
	};
	return { db, agent, id, path, entry, act, api, frame, picture };
}

it("clears the saved draft and closes its browser when the whole project is removed", async () => {
	const { server, api, faux } = await startServer();
	const project = await server.db.createProject({ name: "Demo", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	const path = `/api/channels/${chat.id}/preview`;
	const entry = "page.html";
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: entry, content: "<h1>Demo</h1>" }, { id: "page" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Done"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Make a page" });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true), 6000);
	expect((await api(path)).data).toMatchObject({ filename: entry });
	const other = await server.db.createProject({
		name: "Neighbor",
		projectMachine: "",
		workspaceDir: project.workspaceDir,
	});
	const sibling = await server.runtime.createChannel({ agentId: other.id });
	const start = { method: "POST", body: JSON.stringify({ action: "start", entry }) };
	const neighbor = `/api/channels/${sibling.id}/preview/app`;
	expect((await api(`${path}/app`, start)).status).toBe(200);
	expect((await api(neighbor, start)).status).toBe(200);
	const close = vi.spyOn(ChromiumDevTools.prototype, "close");
	expect((await api(`/api/agents/${project.id}`, { method: "DELETE" })).status).toBe(200);
	expect((await api(path)).data).toBeNull();
	await vi.waitFor(() => expect(close).toHaveBeenCalled(), { timeout: 2000 });
	expect((await api(`${neighbor}?active`)).data).toEqual({ active: true });
	// Each of the two browsers has its own 30-second startup deadline.
}, 75_000);

it("stops reporting a live preview after the project's folder changes", async () => {
	const { db, agent, act, path, entry, api } = await fixture();
	expect((await act({ action: "start", entry })).status).toBe(200);
	vi.spyOn(db, "getAgent").mockResolvedValue({ ...agent, workspaceDir: join(agent.workspaceDir, "other") });
	expect((await api(`${path}?active`)).data).toEqual({ active: false });
	expect((await api(path)).status).toBe(404);
});

it.each(["reload", "frame", "midframe"])(
	"rejects a %s when the port now belongs to another forwarding session",
	async (action) => {
		const { db, agent, act, path, api } = await fixture();
		const machine = "studio";
		vi.spyOn(db, "getAgent").mockResolvedValue({ ...agent, projectMachine: machine });
		const listener = createServer((_, res) => res.end("<title>App</title>")).listen(0, "127.0.0.1");
		try {
			await once(listener, "listening");
			const address = listener.address();
			if (!address || typeof address === "string") throw Error("Missing preview address");
			const info = { machine, port: address.port, remote: 3000, name: "Demo", close: vi.fn() };
			const forward = vi.spyOn(expectPresent(portForwards(db)), "get").mockReturnValue(info);
			expect((await act({ action: "forward", port: address.port })).status).toBe(200);
			if (action === "midframe") {
				const send = ChromiumDevTools.prototype.send;
				vi.spyOn(ChromiumDevTools.prototype, "send").mockImplementation(function (this: ChromiumDevTools, ...args) {
					if (args[0] === "Runtime.evaluate") forward.mockReturnValue({ ...info });
					return send.apply(this, args);
				});
			} else forward.mockReturnValue({ ...info });
			expect((action !== "reload" ? await api(path) : await act({ action })).status).toBe(404);
			expect((await api(`${path}?active`)).data).toEqual({ active: false });
		} finally {
			listener.closeAllConnections();
			listener.close();
		}
	},
);

it("rechecks guest preview ownership when a folder changes while a frame is being read", async () => {
	const { id, db, agent, entry } = await fixture();
	const events = new EventHub();
	const apps = appPreviews(db, { events });
	try {
		await expect(apps.open("unknown", entry)).rejects.toThrow("local chat");
		await apps.open(id, entry);
		await expect(apps.open(id, "other.html")).rejects.toThrow("Stop the running preview");
		const shareId = expectPresent(apps.shareId(id));
		let calls = 0;
		const result = apps.sharedView(id, shareId, -1, async () => {
			if (++calls === 2)
				vi.spyOn(db, "getAgent").mockResolvedValue({ ...agent, workspaceDir: join(agent.workspaceDir, "other") });
		});
		await expect(result).rejects.toThrow("has ended");
		expect(apps.shareId(id)).toBeUndefined();
	} finally {
		await apps.close();
		events.close();
	}
});

function withoutScreencast() {
	const send = ChromiumDevTools.prototype.send;
	vi.spyOn(ChromiumDevTools.prototype, "send").mockImplementation(function (this: ChromiumDevTools, ...args) {
		if (args[0] === "Page.startScreencast" || args[0] === "Page.screencastFrameAck") return Promise.resolve({});
		return send.apply(this, args);
	});
}

// Chromium can restore the old viewport just before a screenshot resolves.
function restoreDesktop(cdp: ChromiumDevTools, width: number, height: number) {
	return cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
}

it("ignores late desktop pictures labelled with the new phone viewport", async () => {
	const { entry, frame, picture, act } = await fixture();
	withoutScreencast();
	const on = vi.spyOn(ChromiumDevTools.prototype, "on");
	expect((await act({ action: "start", entry })).status).toBe(200);
	const desktop = await picture();
	expect((await act({ action: "phone" })).status).toBe(200);
	vi.spyOn(ChromiumDevTools.prototype, "screenshot").mockImplementationOnce(async function (this: ChromiumDevTools) {
		await restoreDesktop(this, desktop.width, desktop.height);
		return desktop.image;
	});
	expect((await frame()).image).toBe("");
	const phone = await picture();
	expect(phone.width).toBeLessThan(desktop.width);
	expect(phone.image).not.toBe(desktop.image);
	const receive = expectPresent(on.mock.calls.find(([name]) => name === "Page.screencastFrame"))[1];
	receive({ sessionId: 1, data: desktop.image, metadata: { deviceWidth: phone.width, deviceHeight: phone.height } });
	const after = await frame();
	expect(after.version).toBe(phone.version);
	expect(after.image === phone.image).toBe(true);
});

it.each(["evaluate", "screenshot"] as const)(
	"keeps the preview alive if a navigation interrupts one %s read",
	async (method) => {
		const { entry, frame, picture, act } = await fixture();
		withoutScreencast();
		expect((await act({ action: "start", entry })).status).toBe(200);
		const read = vi
			.spyOn(ChromiumDevTools.prototype, method)
			.mockRejectedValueOnce(new Error("Execution context was destroyed."));
		const first = await frame();
		expect(read).toHaveBeenCalledTimes(2);
		if (first.image) expect(first.image.length).toBeGreaterThan(100);
		else await picture(first.version);
		await expect.poll(async () => (await frame()).title).toBe("The draft");
	},
);

it("returns a screenshot and application error even before the first video frame", async () => {
	const { entry, frame, picture, act } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	await expect.poll(async () => (await frame()).error).toContain("Uncaught");
	const latest = await picture();
	expect(latest.title).toBe("The draft");
});

it("closes a starting dev server without requesting a project page if the browser fails to open", async () => {
	const { id, agent, db } = await fixture();
	const events = new EventHub();
	const apps = appPreviews(db, { events });
	const root = agent.workspaceDir;
	await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { dev: "node dev.cjs" } }));
	await writeFile(
		join(root, "dev.cjs"),
		`require("node:http").createServer((req,res)=>{
  require("node:fs").writeFileSync("requested","yes");
  res.end("open");
 }).listen(+process.env.PORT,process.env.HOST)`,
	);
	vi.spyOn(browser, "launchChromiumPage").mockRejectedValueOnce(new Error("Browser unavailable"));
	try {
		await expect(apps.open(id, "package.json")).rejects.toThrow("Browser unavailable");
		expect(apps.shareId(id)).toBeUndefined();
		await expect(readFile(join(root, "requested"))).rejects.toMatchObject({ code: "ENOENT" });
	} finally {
		await apps.close();
		events.close();
	}
});
it("skips an occupied preview port before running the development script once", async () => {
	const { agent } = await fixture();
	const root = agent.workspaceDir;
	const busy = createServer((_, res) => res.end("different app")).listen(0, "127.0.0.1");
	try {
		await once(busy, "listening");
		const address = busy.address();
		if (!address || typeof address === "string") throw new Error("Missing preview port");
		await writeFile(join(root, "package.json"), JSON.stringify({ scripts: { dev: "node dev.cjs" } }));
		await writeFile(
			join(root, "dev.cjs"),
			`
			require("node:fs").appendFileSync("started", "once");
			require("node:http").createServer((req,res)=>res.end("mine")).listen(+process.env.PORT,process.env.HOST);
		`,
		);
		// Another local service holds the first candidate.
		vi.spyOn(Server.prototype, "listen").mockImplementationOnce(function (this: Server) {
			return this.listen(address.port, "127.0.0.1");
		});
		const proc = await dev.spawnDevServer(root, "node dev.cjs", false);
		try {
			await proc.waitUntilReady();
			expect(await (await fetch(proc.origin)).text()).toBe("mine");
			expect(await readFile(join(root, "started"), "utf8")).toBe("once");
		} finally {
			await proc.close();
		}
	} finally {
		busy.close();
	}
});

it("stops before spawning if the session ends while choosing a port", async () => {
	const { agent } = await fixture();
	const stopped = new Error("Preview canceled");
	await expect(
		dev.spawnDevServer(agent.workspaceDir, "node dev.cjs", false, () => {
			throw stopped;
		}),
	).rejects.toBe(stopped);
});

it.each(["EADDRINUSE", "EACCES"])("reports %s before a development script can run", async (code) => {
	const { agent } = await fixture();
	const error = Object.assign(new Error("Unable to bind"), { code });
	const listener = vi.spyOn(Server.prototype, "listen").mockImplementation(function (this: Server) {
		queueMicrotask(() => this.emit("error", error));
		return this;
	});
	const launch = dev.spawnDevServer(agent.workspaceDir, "node dev.cjs", false);
	if (code === "EADDRINUSE") {
		await expect(launch).rejects.toMatchObject({ status: 422, message: expect.stringContaining("No preview port") });
		expect(listener.mock.calls.length).toBeGreaterThan(1);
	} else {
		await expect(launch).rejects.toBe(error);
		expect(listener).toHaveBeenCalledOnce();
	}
});
it("reports a missing working folder when starting the application process", async () => {
	const { agent } = await fixture();
	const server = await dev.spawnDevServer(join(agent.workspaceDir, "missing"), "vite", false);
	try {
		await expect(server.waitUntilReady()).rejects.toThrow(/ENOENT/);
	} finally {
		await server.close();
	}
});

it.skipIf(process.platform === "win32")("stops the development server after its launcher exits", async () => {
	const { agent } = await fixture();
	await writeFile(join(agent.workspaceDir, "package.json"), JSON.stringify({ scripts: { dev: "node dev.cjs" } }));
	await writeFile(
		join(agent.workspaceDir, "dev.cjs"),
		`
		require("node:http").createServer((req,res)=>{
			res.end("open", () => { if (req.url === "/close") process.exit(0); });
		}).listen(+process.env.PORT, "127.0.0.1");
		setTimeout(() => process.exit(1), 15000);`,
	);
	const server = await dev.spawnDevServer(agent.workspaceDir, "node dev.cjs", false);
	const read = async (path = "/") => (await fetch(server.origin + path, { signal: AbortSignal.timeout(1000) })).text();
	try {
		await server.waitUntilReady();
		const exited = once(server.child, "exit");
		server.child.kill("SIGKILL");
		await exited;
		expect(await read()).toBe("open");
		await server.close();
		await expect(read()).rejects.toThrow();
	} finally {
		await read("/close").catch(() => {});
	}
});

it.skipIf(process.platform === "win32")(
	"stops a nested preview process if its host vanishes",
	async () => {
		const { agent } = await fixture();
		const dir = agent.workspaceDir;
		const script = "node preview.cjs && echo done";
		await writeFile(join(dir, "package.json"), JSON.stringify({ scripts: { dev: script } }));
		await writeFile(
			join(dir, "preview.cjs"),
			`
		process.on("SIGTERM", () => {});
		require("node:http").createServer((_req, res) => res.end("preview"))
			.listen(+process.env.PORT, "127.0.0.1");
		setTimeout(() => process.exit(1), 15000);`,
		);
		const server = await dev.spawnDevServer(dir, script, false);
		const read = () => fetch(server.origin, { signal: AbortSignal.timeout(1000) }).then((res) => res.text());
		try {
			await server.waitUntilReady();
			expect(await read()).toBe("preview");
			for (const pipe of server.child.stdio) pipe?.destroy();
			await expect.poll(() => read().catch(() => "closed"), { timeout: 5_000 }).toBe("closed");
		} finally {
			await server.close();
		}
	},
	20_000,
);

it("does not execute a project after the preview is stopped while checking the entry", async () => {
	const { id, db, agent } = await fixture();
	const events = new EventHub();
	const apps = appPreviews(db, { events });
	const entry = "package.json";
	await writeFile(join(agent.workspaceDir, entry), JSON.stringify({ scripts: { dev: "node dev.cjs" } }));
	const checking = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const resolve = assets.resolvePreviewEntry;
	vi.spyOn(assets, "resolvePreviewEntry").mockImplementationOnce(async (...args) => {
		const project = await resolve(...args);
		checking.resolve();
		await release.promise;
		return project;
	});
	const start = vi.spyOn(dev, "spawnDevServer").mockRejectedValue(new Error("Unexpected launch"));
	try {
		const opening = apps.open(id, entry);
		await checking.promise;
		const stopping = apps.stop(id);
		const closing = apps.close();
		const drained = vi.fn();
		void closing.then(drained);
		await delay(0);
		const stoppedEarly = drained.mock.calls.length;
		release.resolve();
		await expect(opening).rejects.toThrow("has ended");
		await Promise.all([stopping, closing]);
		expect(stoppedEarly).toBe(0);
		expect(start).not.toHaveBeenCalled();
	} finally {
		release.resolve();
		await apps.close();
		events.close();
	}
});

it.each(["stop", "close"])("cannot launch a preview after %s races an outstanding chat lookup", async (action) => {
	const { id, db, entry } = await fixture();
	const events = new EventHub();
	const apps = appPreviews(db, { events });
	try {
		const opening = apps.open(id, entry);
		if (action === "stop") await apps.stop(id);
		else await apps.close();
		await expect(opening).rejects.toThrow("has ended");
		expect(apps.shareId(id)).toBeUndefined();
		await apps.open(id, entry);
		expect(apps.shareId(id)).toBeTruthy();
	} finally {
		await apps.close();
		events.close();
	}
});

it("refuses delayed keyboard and pointer input from an earlier preview without stopping the running page", async () => {
	const { entry, act, picture, frame, agent } = await fixture();
	await writeFile(
		join(agent.workspaceDir, entry),
		'<title>Ready</title><input autofocus oninput="document.title=this.value">',
	);
	expect((await act({ action: "start", entry })).status).toBe(200);
	const old = await picture();
	expect((await act({ action: "stop" })).status).toBe(200);
	expect((await act({ action: "start", entry })).status).toBe(200);
	const fresh = await picture();
	expect(fresh.viewportId).not.toBe(old.viewportId);
	for (const input of [
		{ action: "text", text: "old" },
		{ action: "key", key: "Enter" },
		{ action: "click", x: 4, y: 4 },
		{ action: "scroll", x: 5, y: 5, delta: 100 },
	]) {
		expect((await act({ ...input, viewportId: old.viewportId })).status).toBe(409);
	}
	expect((await act({ action: "text", text: "fresh", viewportId: fresh.viewportId })).status).toBe(200);
	await expect.poll(async () => (await frame()).title).toBe("fresh");
});

it("does not reuse a previous viewer's input target when the preview service restarts", async () => {
	const { id, db, entry, act, picture } = await fixture();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const { viewportId } = await picture();
	expect((await act({ action: "stop" })).status).toBe(200);
	const events = new EventHub();
	const apps = appPreviews(db, { events });
	try {
		await apps.open(id, entry);
		const shared = expectPresent(apps.shareId(id));
		const stale = apps.sharedView(id, shared, -1, async () => {}, { action: "text", text: "old", viewportId });
		await expect(stale).rejects.toMatchObject({ status: 409 });
	} finally {
		await apps.close();
		events.close();
	}
});

it("sends a fresh image to an existing viewer after replacing an app", async () => {
	const { agent, act, frame, picture, entry } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const previous = await picture();
	expect((await frame(previous.version)).image).toBe("");
	expect((await act({ action: "stop" })).status).toBe(200);
	await writeFile(join(agent.workspaceDir, "new.html"), "<title>Replacement</title><h1>New page</h1>");
	expect((await act({ action: "start", entry: "new.html" })).status).toBe(200);
	const replacement = await picture(previous.version);
	expect(replacement.version).toBeGreaterThan(previous.version);
	expect(replacement.viewportId).not.toBe(previous.viewportId);
});

it("follows an asset folder when a build swaps in a new directory", async () => {
	const { agent, act, api, path, entry } = await fixture();
	const assets = join(agent.workspaceDir, "assets");
	await mkdir(assets);
	await writeFile(join(assets, "title.js"), 'document.title = "First"');
	await writeFile(join(agent.workspaceDir, entry), '<script src="assets/title.js"></script>');
	expect((await act({ action: "start", entry })).status).toBe(200);
	const title = async () => (await api<{ title: string }>(path)).data.title;
	await expect.poll(title).toBe("First");
	await rename(assets, join(agent.workspaceDir, "old"));
	await mkdir(assets);
	await writeFile(join(assets, "title.js"), 'document.title = "Second"');
	await expect.poll(title, { timeout: 3000 }).toBe("Second");
	await writeFile(join(assets, "title.js"), 'document.title = "Third"');
	await expect.poll(title, { timeout: 3000 }).toBe("Third");
});

it("ignores edits to scripts no longer used by the live page", async () => {
	const { agent, act, api, path, entry } = await fixture();
	const script = join(agent.workspaceDir, "old.js");
	const page = join(agent.workspaceDir, entry);
	await writeFile(script, 'document.title = "Initial"');
	await writeFile(page, '<script src="old.js"></script>');
	expect((await act({ action: "start", entry })).status).toBe(200);
	const title = async () => (await api<{ title: string }>(path)).data.title;
	await expect.poll(title).toBe("Initial");
	await writeFile(page, '<title>Next</title><script>onclick=()=>document.title="Edited"</script>');
	await expect.poll(title, { timeout: 3000 }).toBe("Next");
	expect((await act({ action: "click", x: 25, y: 25 })).status).toBe(200);
	await expect.poll(title).toBe("Edited");
	await writeFile(script, 'document.title = "Unused"');
	await delay(450);
	expect(await title()).toBe("Edited");
});

it("stays stopped when the folder lookup completes in the same turn", async () => {
	const { id, db, entry, agent } = await fixture();
	const events = new EventHub();
	const apps = appPreviews(db, { events });
	const available = Promise.withResolvers<typeof agent>();
	const started = Promise.withResolvers<void>();
	vi.spyOn(db, "getAgent").mockImplementationOnce(() => {
		started.resolve();
		return available.promise;
	});
	try {
		const opening = apps.open(id, entry);
		await started.promise;
		available.resolve(agent);
		await Promise.resolve();
		await apps.stop(id);
		await expect(opening).rejects.toThrow("has ended");
	} finally {
		await apps.close();
		events.close();
	}
});

it("rejects malformed input without interrupting the active preview", async () => {
	const { act, entry, api, path } = await fixture();
	expect((await act({ action: "start", entry })).status).toBe(200);
	expect((await api(path, { method: "POST", body: "{" })).status).toBe(400);
	expect((await act({ action: "unknown" })).status).toBe(400);
	expect((await api(`${path}?active`)).data).toEqual({ active: true });
	expect((await act({ action: "stop" })).status).toBe(200);
	expect((await api(`${path}?active`)).data).toEqual({ active: false });
});

it("holds an unchanged video frame until a new image arrives, and releases readers on stop", async () => {
	const { entry, act, api, path, picture } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const first = await picture();
	const wait = (version: number) =>
		api<{ version: number; image: string; width: number }>(`${path}?version=${version}&wait=1`);
	const awaiting = wait(first.version);
	await delay(90);
	expect((await act({ action: "phone" })).status).toBe(200);
	const resized = await awaiting;
	expect(resized.status).toBe(200);
	expect(resized.data.width).toBe(390);
	const next = resized.data.image ? resized.data : await picture(first.version);
	expect(next.image.length).toBeGreaterThan(100);
	expect(next.width).toBe(390);
	expect(next.version).toBeGreaterThan(first.version);
	const unchanged = await wait(next.version);
	expect(unchanged.data).toMatchObject({ version: next.version, image: "" });
	const stopping = wait(next.version);
	await delay(90);
	await act({ action: "stop" });
	expect((await stopping).status).toBe(404);
});

it("keeps an active viewer after a reader cancels and fences a changed workspace before the next image", async () => {
	const { entry, act, api, path, db, agent, picture } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const { version } = await picture();
	const url = `${path}?version=${version}&wait=1`;
	const controller = new AbortController();
	const reading = api(url, { signal: controller.signal });
	await delay(90);
	controller.abort();
	await expect(reading).rejects.toMatchObject({ name: "AbortError" });
	expect((await api(`${path}?active`)).data).toEqual({ active: true });
	const second = api(url);
	await delay(90);
	vi.spyOn(db, "getAgent").mockResolvedValue({ ...agent, workspaceDir: join(agent.workspaceDir, "other") });
	expect((await second).status).toBe(404);
	expect((await api(`${path}?active`)).data).toEqual({ active: false });
});

it("suspends capture when nobody watches an animated project and resumes with a fresh frame", async () => {
	const { agent, entry, act, frame, picture } = await fixture();
	await writeFile(
		join(agent.workspaceDir, entry),
		`<title>Playing</title>
		<style>body{animation:spin .4s linear infinite alternate}@keyframes spin{to{background:black}}</style>
		<input autofocus oninput="document.title=this.value">`,
	);
	const send = vi.spyOn(ChromiumDevTools.prototype, "send");
	expect((await act({ action: "start", entry })).status).toBe(200);
	await expect.poll(async () => (await frame()).title).toBe("Playing");
	const current = await picture();
	await expect
		.poll(() => send.mock.calls.some(([method]) => method === "Page.stopScreencast"), { timeout: 5000 })
		.toBe(true);
	expect((await act({ action: "text", text: "Still running" })).status).toBe(200);
	const next = await picture(current.version);
	expect(next.version).toBeGreaterThan(current.version);
	await expect.poll(async () => (await frame()).title).toBe("Still running");
	expect((await picture(next.version)).version).toBeGreaterThan(next.version);
});

it("fits the real page without reloading, confusing a narrow desktop with a phone or overriding another view", async () => {
	const { agent, frame: read, picture, act, entry } = await fixture();
	await writeFile(
		join(agent.workspaceDir, entry),
		`<!doctype html><meta name="viewport" content="width=device-width">
<script>
let clicks = 0;
function describe(){document.title = innerWidth + "x" + innerHeight + "/" + clicks;}
addEventListener("resize",describe);
addEventListener("click",()=>{clicks++; describe()});
describe();
</script>`,
	);
	expect((await act({ action: "start", entry })).status).toBe(200);
	const first = await read();
	const small = { action: "fit", viewportId: first.viewportId, width: 390, height: 710 };
	expect((await act(small)).status).toBe(200);
	await expect.poll(async () => (await read()).title).toBe("390x710/0");
	expect(await read()).toMatchObject({ viewport: "desktop", width: 390, height: 710 });
	expect((await act({ action: "click", x: 379, y: 700 })).status).toBe(200);
	await expect.poll(async () => (await read()).title).toBe("390x710/1");
	expect((await act({ ...small, width: 1215, height: 901 })).status).toBe(200);
	await expect.poll(async () => (await read()).title).toBe("1215x901/1");
	expect(await picture()).toMatchObject({ width: 1215, height: 901, viewport: "desktop" });
	expect((await act({ action: "phone" })).status).toBe(200);
	expect((await act(small)).status).toBe(200);
	const phone = await read();
	expect(phone).toMatchObject({ width: 390, height: 844, viewport: "phone" });
	expect((await act({ ...small, viewportId: phone.viewportId })).status).toBe(200);
	expect((await read()).height).toBe(844);
	expect((await act({ action: "desktop" })).status).toBe(200);
	expect((await act(small)).status).toBe(200);
	expect(await read()).toMatchObject({ width: 1215, height: 901, viewport: "desktop" });
	expect((await act({ ...small, width: 9000 })).status).toBe(400);
	expect((await act({ action: "stop" })).status).toBe(200);
	expect((await act({ action: "start", entry })).status).toBe(200);
	expect((await act(small)).status).toBe(200);
	expect((await read()).width).toBe(first.width);
});

it("keeps streaming new pictures while the page is busy reading its title", async () => {
	const { path, entry, api, act, picture, frame } = await fixture();
	withoutScreencast();
	const on = vi.spyOn(ChromiumDevTools.prototype, "on");
	expect((await act({ action: "start", entry })).status).toBe(200);
	const read = async (version = -1) => (await api<AppFrame>(`${path}?version=${version}&wait=1`)).data;
	await expect.poll(async () => (await read()).title).toBe("The draft");
	const first = await picture();
	const receive = expectPresent(on.mock.calls.find(([name]) => name === "Page.screencastFrame"))[1];
	const paint = (data: string) => receive({ sessionId: 1, data, metadata: { deviceWidth: 1100, deviceHeight: 760 } });
	paint(first.image);
	const duplicate = await frame(first.version);
	expect(duplicate.version).toBe(first.version);
	expect(duplicate.image).toBe("");
	const page = expectPresent(on.mock.contexts.find((context) => context instanceof ChromiumDevTools));
	await page.send("Runtime.evaluate", { expression: 'document.body.style.background = "red"' });
	const second = await page.screenshot(82);
	expect(second === first.image).toBe(false);
	const blocked = Promise.withResolvers<[string, string]>();
	const probe = vi.spyOn(ChromiumDevTools.prototype, "evaluate").mockReturnValueOnce(blocked.promise);
	try {
		await delay(300);
		let previous = first;
		for (const image of [second, first.image, second]) {
			paint(image);
			const next = await Promise.race([read(previous.version), delay(1000)]);
			if (!next) throw new Error("Video stalled behind a metadata read.");
			expect(next.version).toBeGreaterThan(previous.version);
			expect(next.image.length).toBeGreaterThan(100);
			expect(next.image === image).toBe(true);
			previous = next;
		}
		expect(probe).toHaveBeenCalledTimes(1);
		expect((await act({ action: "text", text: "hello" })).status).toBe(200);
		paint(first.image);
		expect((await read(previous.version)).title).toBe("The draft");
		blocked.resolve(["Old title", ""]);
		paint(second);
		expect((await read(previous.version)).title).toBe("The draft");
	} finally {
		blocked.resolve(["", ""]);
	}
});

it("keeps a visible app open when the page times out reading its title after input", async () => {
	const { path, entry, api, act, agent } = await fixture();
	await writeFile(
		join(agent.workspaceDir, entry),
		'<title>Ready</title><input autofocus oninput="document.title=this.value">',
	);
	expect((await act({ action: "start", entry })).status).toBe(200);
	const read = (version = -1) => api<{ title: string; version: number }>(`${path}?version=${version}`);
	await expect.poll(async () => (await read()).data.title).toBe("Ready");
	const previous = (await read()).data;
	const timeout = new Error("Runtime.evaluate timed out");
	vi.spyOn(ChromiumDevTools.prototype, "evaluate").mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout);
	expect((await act({ action: "text", text: "Edited" })).status).toBe(200);
	const current = await read(previous.version);
	expect(current.status).toBe(200);
	expect(current.data.title).toBe("Ready");
	expect((await api(`${path}?active=1`)).data).toEqual({ active: true });
	await expect.poll(async () => (await read()).data.title).toBe("Edited");
});

it("can show a new preview before Chromium can read the page title", async () => {
	const { act, path, api, entry, picture, frame } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const timeout = new Error("Runtime.evaluate timed out");
	const evaluate = vi.spyOn(ChromiumDevTools.prototype, "evaluate").mockRejectedValue(timeout);
	expect((await picture()).title).toBe("");
	expect((await api(`${path}?active=1`)).data).toEqual({ active: true });
	evaluate.mockRestore();
	await expect.poll(async () => (await frame()).title).toBe("The draft");
});

it("sends the current picture to a new viewer during a slow page script", async () => {
	const { act, frame: read, entry, picture } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	await expect.poll(async () => (await read()).title).toBe("The draft");
	const current = await picture();
	const blocked = Promise.withResolvers<[string, string]>();
	const readTitle = vi.spyOn(ChromiumDevTools.prototype, "evaluate").mockReturnValue(blocked.promise);
	const expectCurrentFrame = async () => {
		const received = await Promise.race([read(), delay(500, undefined, { ref: false })]);
		expect(received?.image === current.image).toBe(true);
	};
	try {
		// The picture can arrive while an earlier title read is still in flight.
		await waitFor(async () => {
			await expectCurrentFrame();
			return readTitle.mock.calls.length ? true : undefined;
		});
		await expectCurrentFrame();
		expect(readTitle).toHaveBeenCalledOnce();
	} finally {
		blocked.resolve(["The draft", ""]);
	}
});

it("recovers without restarting when snapshots fail during a page transition", async () => {
	const { act, path, api, entry, agent } = await fixture();
	await writeFile(join(agent.workspaceDir, entry), "<title>Ready</title>");
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const capture = vi.spyOn(ChromiumDevTools.prototype, "screenshot");
	const error = new Error("Page is navigating");
	capture.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
	const read = () => api<{ image: string; viewportId: number; error: string }>(path);
	const initial = await read();
	expect(initial.status).toBe(200);
	expect(initial.data.image).toBe("");
	expect(initial.data.error).toBe("");
	expect((await api(`${path}?active=1`)).data).toEqual({ active: true });
	await expect.poll(async () => (await read()).data.image.length).toBeGreaterThan(100);
	capture.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
	expect((await act({ action: "phone" })).status).toBe(200);
	await expect.poll(async () => (await read()).data.image.length).toBeGreaterThan(100);
	const latest = await read();
	expect(latest.data.viewportId).toBeGreaterThan(initial.data.viewportId);
});

it("fits the desktop panel even when a capture for the old layout is still pending", async () => {
	const { entry, frame, picture, act } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const original = await picture();
	const fit = (width: number) => act({ action: "fit", viewportId: original.viewportId, width, height: 600 });
	const started = Promise.withResolvers<ChromiumDevTools>();
	const previous = Promise.withResolvers<string>();
	vi.spyOn(ChromiumDevTools.prototype, "screenshot").mockImplementationOnce(function (this: ChromiumDevTools) {
		started.resolve(this);
		return previous.promise;
	});
	try {
		expect((await fit(680)).status).toBe(200);
		const pending = frame();
		const cdp = await started.promise;
		expect((await fit(760)).status).toBe(200);
		expect((await pending).image).toBe("");
		const latest = await picture(original.version);
		expect(latest.width).toBe(760);

		await restoreDesktop(cdp, 680, 600);
		previous.resolve(original.image);
		await expect
			.poll(() => cdp.send("Page.getLayoutMetrics"))
			.toMatchObject({
				cssLayoutViewport: { clientWidth: 760, clientHeight: 600 },
			});
	} finally {
		previous.resolve(original.image);
	}
});

it("discards an old picture even if the preview returns to the same dimensions", async () => {
	const { entry, frame, picture, act } = await fixture();
	withoutScreencast();
	expect((await act({ action: "start", entry })).status).toBe(200);
	const desktop = await picture();
	const pending = Promise.withResolvers<string>();
	const current = Promise.withResolvers<string>();
	const capture = vi
		.spyOn(ChromiumDevTools.prototype, "screenshot")
		.mockImplementationOnce(() => pending.promise)
		.mockImplementationOnce(() => current.promise);
	try {
		await act({ action: "phone" });
		await act({ action: "desktop" });
		const first = frame();
		await expect.poll(() => capture.mock.calls.length).toBe(1);
		await act({ action: "phone" });
		await act({ action: "desktop" });
		const second = frame();
		await expect.poll(() => capture.mock.calls.length, { timeout: 1000 }).toBe(2);
		pending.resolve(desktop.image);
		await first;
		const checking = await frame();
		expect(checking.version).toBe(desktop.version);
		expect(checking.image).toBe("");
		expect(capture.mock.calls).toHaveLength(2);
		current.resolve(desktop.image);
		await second;
		await expect.poll(async () => (await frame()).version).toBeGreaterThan(desktop.version);
	} finally {
		pending.resolve(desktop.image);
		current.resolve(desktop.image);
	}
});
