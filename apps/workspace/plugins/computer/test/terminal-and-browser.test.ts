import * as processes from "../../../src/process-group.js";
import { TerminalUpdateSchema, BrowserUpdateSchema } from "@tome/shared";
import { Type } from "typebox";
import { Check } from "typebox/value";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { createServer } from "node:http";
import * as security from "../../../src/security.js";
import * as chromium from "../server/chromium-page.js";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { createTomeServer } from "../../../src/http/http-server.js";

import { closeInOrder } from "../../../src/shutdown.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
	await closeInOrder(cleanups.splice(0).reverse());
});

async function terminalSnapshot(ws: WebSocket) {
	const [data] = await once(ws, "message", { signal: AbortSignal.timeout(3000) });
	const msg: unknown = JSON.parse(String(data));
	if (!Check(TerminalUpdateSchema, msg) || msg.type !== "snapshot") throw new Error("Expected terminal snapshot");
	return msg.data ?? "";
}

describe("ComputerManager live PTY terminal and headless Chromium CDP", () => {
	it("runs commands over a real terminal WebSocket, resizes cleanly, and replays scrollback on reconnect", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "tome-pty-"));
		const server = await createTomeServer({ port: 0, dataDir, webDistDir: null, useLock: false });
		cleanups.push(async () => {
			await server.close();
			rmSync(dataDir, { recursive: true, force: true, maxRetries: 6 });
		});

		const wsUrl = `${server.url.replace("http://", "ws://")}/ws/computers/agent-tome/terminal`;
		const ws = new WebSocket(wsUrl, [`tome-token.${server.token}`]);
		cleanups.push(async () => {
			ws.close();
		});

		let output = "";
		await new Promise<void>((resolve, reject) => {
			ws.on("message", (data, isBinary) => {
				if (isBinary) {
					output += data.toString();
				} else {
					const msg: unknown = JSON.parse(data.toString());
					if (Check(TerminalUpdateSchema, msg) && msg.type === "ready") resolve();
				}
			});
			ws.once("error", reject);
		});

		ws.send(JSON.stringify({ type: "resize", cols: 110, rows: 32 }));
		ws.send(JSON.stringify({ type: "input", data: "echo TOME_PTY_OK\n" }));

		const deadline = Date.now() + 5000;
		while (!output.includes("TOME_PTY_OK") && Date.now() < deadline) {
			await new Promise((r) => setTimeout(r, 50));
		}
		expect(output).toContain("TOME_PTY_OK");
		ws.close();

		const ws2 = new WebSocket(wsUrl, [`tome-token.${server.token}`]);
		cleanups.push(async () => {
			ws2.close();
		});
		const snapshot = await terminalSnapshot(ws2);
		expect(snapshot).toContain("TOME_PTY_OK");
		const invalid = once(ws2, "close", { signal: AbortSignal.timeout(3000) });
		ws2.send(JSON.stringify({ type: "input", data: [] }));
		expect((await invalid)[0]).toBe(1007);
	});

	it("keeps both clients on the same terminal when the shell exits and is reset", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "tome-reset-"));
		const server = await createTomeServer({ dataDir, port: 0, webDistDir: null });
		cleanups.push(async () => {
			await server.close();
			rmSync(dataDir, { recursive: true, force: true, maxRetries: 6 });
		});
		const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
		const url = `${server.url.replace("http://", "ws://")}/ws/computers/${id}/terminal`;
		const connect = async () => {
			const ws = new WebSocket(url, [`tome-token.${server.token}`]);
			cleanups.push(async () => {
				ws.close();
			});
			let transcript = "";
			ws.on("message", (raw) => {
				transcript += raw.toString();
			});
			await expect.poll(() => transcript, { timeout: 4000 }).toContain('"ready"');
			return { ws, output: () => transcript };
		};
		const owner = await connect(),
			other = await connect();
		const run = (data: string) => owner.ws.send(JSON.stringify({ type: "input", data: `${data}\n` }));
		run("exit");
		await expect.poll(other.output, { timeout: 4500 }).toContain("shell exited");
		await server.computer.resetTerminal(id, workspaceDir);
		await expect.poll(other.output, { timeout: 1500 }).toContain('"reset"');
		run('node -p "1523 + 3702"');
		for (const client of [owner, other]) await expect.poll(client.output, { timeout: 4000 }).toContain("5225");
		await server.computer.resetTerminal(id, workspaceDir);
		run('node -p "3001 + 4106"');
		await expect.poll(other.output, { timeout: 4000 }).toContain("7107");
		const gone = once(other.ws, "close", { signal: AbortSignal.timeout(3500) });
		await server.computer.closeAgent(id);
		await gone;
	}, 20000);

	it("does not advertise an untested or failed executable as a working browser", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "tome-browser-status-"));
		vi.stubEnv("TOME_BROWSER_PATH", process.execPath);
		try {
			const server = await createTomeServer({ port: 0, dataDir, webDistDir: null });
			try {
				const health = async () => (await fetch(`${server.url}/api/health`)).json();
				expect
					.soft(await health())
					.toMatchObject({ ok: true, browserAvailable: false, browserStatus: "unverified" });
				const agent = await server.db.getAgent("agent-tome");
				if (!agent) throw new Error("Missing test agent");
				await expect(server.computer.ensureBrowser(agent.id, agent.workspaceDir)).rejects.toThrow();
				expect.soft(await health()).toMatchObject({ ok: true, browserAvailable: false, browserStatus: "failed" });
				expect(server.computer.getStatus(agent.id, agent.workspaceDir)).toMatchObject({
					browserRunning: false,
					browserAvailable: false,
					browserStatus: "failed",
				});
			} finally {
				await server.close();
			}
		} finally {
			vi.unstubAllEnvs();
			rmSync(dataDir, { recursive: true, force: true, maxRetries: 6 });
		}
	});

	it("launches headless Chromium CDP, blocks localhost SSRF, captures screenshots, and respects Take Control", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "tome-cdp-"));
		const server = await createTomeServer({ port: 0, dataDir, webDistDir: null, useLock: false });
		cleanups.push(async () => {
			await server.close();
			rmSync(dataDir, { recursive: true, force: true, maxRetries: 6 });
		});

		if (server.computer.browserStatus === "missing") {
			return;
		}
		const agent = expectPresent(await server.db.getAgent("agent-tome"));

		await expect(server.computer.navigate(agent.id, agent.workspaceDir, `${server.url}/api/health`)).rejects.toThrow(
			/private|loopback|localhost/i,
		);

		const shot = await server.computer.captureScreenshotBase64(agent.id, agent.workspaceDir);
		expect(shot.length).toBeGreaterThan(500);
		expect(await (await fetch(`${server.url}/api/health`)).json()).toMatchObject({
			browserStatus: "ready",
			browserAvailable: true,
		});
		expect(server.computer.getStatus(agent.id, agent.workspaceDir)).toMatchObject({
			browserStatus: "ready",
			browserRunning: true,
		});

		server.computer.setControl(agent.id, agent.workspaceDir, "human");
		let resolved = false;
		const waitingRead = server.computer.readPage(agent.id, agent.workspaceDir).then((page) => {
			resolved = true;
			return page;
		});
		await new Promise((r) => setTimeout(r, 150));
		expect(resolved).toBe(false);

		server.computer.setControl(agent.id, agent.workspaceDir, "agent");
		const page = await waitingRead;
		expect(resolved).toBe(true);
		expect(page.url).toBe("about:blank");

		const { id, workspaceDir } = agent;
		const computer = server.computer;
		const session = await computer.ensureBrowser(id, workspaceDir);
		await session.cdp.send("Runtime.evaluate", {
			expression: `document.body.innerHTML='<label>Title <input id="title" placeholder="Enter a title"></label><button>Save</button><p></p>';document.querySelector('button').onclick=()=>document.querySelector('p').textContent=document.querySelector('input').value;`,
		});
		expect(await computer.snapshotPage(id, workspaceDir)).toContain("Save");
		await computer.typeText(id, workspaceDir, { selector: "#title", text: "Local note" });
		await computer.pressKey(id, workspaceDir, "Tab");
		await computer.click(id, workspaceDir, { selector: "button" });
		expect((await computer.readPage(id, workspaceDir)).text).toContain("Local note");
		await expect(computer.click(id, workspaceDir, { selector: "#absent" })).rejects.toThrow("Element not found");
		await computer.scroll(id, workspaceDir, 0, 90);
		await session.cdp.send("Runtime.evaluate", {
			expression: `document.body.innerHTML='<input id="other"><input id="requested"><button hidden>Hidden</button>';
				document.querySelector('#requested').onfocus = () => document.querySelector('#other').focus();`,
		});
		await expect(
			computer.typeText(id, workspaceDir, { selector: "#requested", text: "draft", submit: true }),
		).rejects.toThrow(/focus/i);
		const other = await session.cdp.evaluate(Type.String(), "document.querySelector('#other').value");
		expect(other).toBe("");
		await session.cdp.send("Runtime.evaluate", {
			expression: `const requested = document.querySelector('#requested');
				requested.onfocus = null;
				requested.oninput = () => document.querySelector('#other').focus();
				document.onkeydown = e => { if (e.key === 'Enter') document.title = 'submitted'; };`,
		});
		await expect(
			computer.typeText(id, workspaceDir, { selector: "#requested", text: "final", submit: true }),
		).rejects.toThrow(/focus/i);
		const title = await session.cdp.evaluate(Type.String(), "document.title");
		expect(title).not.toBe("submitted");
		await session.cdp.send("Runtime.evaluate", {
			expression: `document.body.insertAdjacentHTML('beforeend','<div style="position:fixed;inset:0"></div>')`,
		});
		await expect(computer.click(id, workspaceDir, { selector: "#requested" })).rejects.toThrow(/covered/);
		await expect(computer.click(id, workspaceDir, { selector: "button" })).rejects.toThrow(/visible|covered/);
		await expect(computer.click(id, workspaceDir, { x: 10 })).rejects.toThrow(/coordinates/);
		computer.setControl(id, workspaceDir, "human");
		const cancel = new AbortController();
		const screenshot = computer.captureScreenshotBase64(id, workspaceDir, { signal: cancel.signal });
		const input = computer.typeText(id, workspaceDir, { text: "Discard" }, { signal: cancel.signal });
		cancel.abort();
		await expect(input).rejects.toThrow(/abort/i);
		await expect(screenshot).rejects.toThrow(/abort/i);
		computer.setControl(id, workspaceDir, "agent");
		const activity = computer.getActivity(id);
		await expect(
			computer.typeText(id, workspaceDir, { selector: "#title", text: "Discard" }, { signal: cancel.signal }),
		).rejects.toThrow(/abort/i);
		expect(computer.getActivity(id)).toEqual(activity);
	}, 25_000);
	it("rejects every concurrent browser request when a computer closes during startup", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "tome-browser-start-"));
		const server = await createTomeServer({ port: 0, dataDir, webDistDir: null, useLock: false });
		cleanups.push(async () => {
			await server.close();
			rmSync(dataDir, { recursive: true, force: true, maxRetries: 6 });
		});
		const computer = server.computer;
		if (computer.browserStatus === "missing") return;
		const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
		const pending = Promise.allSettled([
			computer.ensureBrowser(id, workspaceDir),
			computer.ensureBrowser(id, workspaceDir),
		]);
		await computer.closeAgent(id);
		expect((await pending).map((x) => x.status)).toEqual(["rejected", "rejected"]);
		const [a, b] = await Promise.all([
			computer.ensureBrowser(id, workspaceDir),
			computer.ensureBrowser(id, workspaceDir),
		]);
		expect(a).toBe(b);
		expect((await computer.captureScreenshotBase64(id, workspaceDir)).length).toBeGreaterThan(500);
	}, 25000);
	it("keeps the browser profile reserved through shutdown and cancels a queued reconnect on close", async () => {
		const { server } = await startServer();
		const { computer } = server;
		if (computer.browserStatus === "missing") return;
		const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
		const session = await computer.ensureBrowser(id, workspaceDir);
		const release = Promise.withResolvers<void>();
		const kill = processes.killProcessGroup;
		const stopping = vi.spyOn(processes, "killProcessGroup").mockImplementationOnce(async (pid) => {
			await kill(pid);
			await release.promise;
		});
		const launch = vi.spyOn(chromium, "launchChromiumPage");
		try {
			session.cdp.close();
			const pending = Promise.allSettled([
				computer.ensureBrowser(id, workspaceDir),
				computer.ensureBrowser(id, workspaceDir),
			]);
			const closing = computer.closeAgent(id);
			await new Promise<void>((resolve) => setImmediate(resolve));
			release.resolve();
			await closing;
			expect((await pending).map((result) => result.status)).toEqual(["rejected", "rejected"]);
			expect(stopping).toHaveBeenCalledWith(session.child.pid);
			expect(launch).not.toHaveBeenCalled();
		} finally {
			release.resolve();
			launch.mockRestore();
			stopping.mockRestore();
		}
	}, 25000);
	it("releases paused work after a lost browser and reconnects without keeping stale screen clients", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "tome-screen-"));
		const server = await createTomeServer({ port: 0, dataDir, webDistDir: null });
		cleanups.push(async () => {
			await server.close();
			rmSync(dataDir, { recursive: true, force: true, maxRetries: 6 });
		});
		const { computer } = server;
		if (computer.browserStatus === "missing") return;
		const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
		const screen = async (ready: "status" | "frame" = "frame") => {
			const socket = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${id}/screen`, [
				`tome-token.${server.token}`,
			]);
			cleanups.push(async () => {
				socket.close();
			});
			await new Promise<void>((resolve, reject) => {
				socket.on("message", (raw) => {
					const msg = JSON.parse(String(raw));
					if (msg.type === ready) resolve();
					if (msg.type === "error") reject(new Error(msg.message));
				});
				socket.on("error", reject);
			});
			return socket;
		};
		computer.setControl(id, workspaceDir, "human");
		const first = await screen("status");
		const tryNavigation = async (socket: WebSocket) => {
			let error: string | undefined;
			socket.on("message", (raw) => {
				const msg = JSON.parse(String(raw));
				if (msg.type === "error") error = msg.message;
			});
			socket.send(JSON.stringify({ type: "navigate", url: "http://127.0.0.1/" }));
			// Keep the input queued during startup, then time the reply on a ready browser.
			const session = await computer.ensureBrowser(id, workspaceDir);
			await expect.poll(() => error, { timeout: 5000 }).toMatch(/private|loopback|localhost/i);
			return session;
		};
		await tryNavigation(first);
		const second = await screen();
		const left = once(first, "close");
		first.close();
		await left;
		expect(computer.getStatus(id, workspaceDir).holder).toBe("human");
		const session = await tryNavigation(second);
		const errors: string[] = [];
		second.on("message", (raw) => {
			const msg: unknown = JSON.parse(raw.toString());
			if (Check(BrowserUpdateSchema, msg) && msg.type === "error") errors.push(msg.message);
		});
		second.send(JSON.stringify({ type: "key", text: { value: "do not send" } }));
		await expect.poll(() => errors).toContain("Invalid browser input.");
		await session.cdp.send("Runtime.evaluate", {
			expression: "document.body.innerHTML='<input autofocus>'; document.querySelector('input').focus()",
		});
		second.send(JSON.stringify({ type: "key", action: "keyDown", key: "x", code: "KeyX", text: "x" }));
		second.send(JSON.stringify({ type: "key", action: "keyUp", key: "x", code: "KeyX" }));
		const field = () => session.cdp.evaluate(Type.String(), "document.querySelector('input').value");
		await expect.poll(field).toBe("x");
		second.send(JSON.stringify({ type: "key", action: "keyDown", key: "Backspace" }));
		second.send(JSON.stringify({ type: "key", action: "keyUp", key: "Backspace" }));
		await expect.poll(field).toBe("");
		const paused = computer.waitForAgentControl(id, workspaceDir, AbortSignal.timeout(4500));
		const lost = once(second, "close", { signal: AbortSignal.timeout(4500) });
		session.cdp.close();
		await Promise.all([paused, lost]);
		expect(computer.getStatus(id, workspaceDir)).toMatchObject({ holder: "agent", browserRunning: false });
		const reconnected = await screen();
		expect(computer.getStatus(id, workspaceDir).browserRunning).toBe(true);
		computer.setControl(id, workspaceDir, "human");
		const resumed = computer.waitForAgentControl(id, workspaceDir, AbortSignal.timeout(3500));
		reconnected.close();
		await resumed;
		computer.setControl(id, workspaceDir, "human");
		const waiting = computer.waitForAgentControl(id, workspaceDir);
		await Promise.all([expect(waiting).rejects.toThrow(/closed/), computer.closeAgent(id)]);
	}, 25000);
});

it("reports failed screen streaming instead of sending a stale screenshot as a live frame", async () => {
	const { server } = await startServer();
	if (server.computer.browserStatus === "missing") return;
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	const session = await server.computer.ensureBrowser(agent.id, agent.workspaceDir);
	const { cdp } = session;
	const original = cdp.send.bind(cdp);
	const start = Promise.withResolvers<never>();
	const send = vi
		.spyOn(cdp, "send")
		.mockImplementation((method, params, timeout) =>
			method === "Page.startScreencast" ? start.promise : original(method, params, timeout),
		);
	const connect = async (until?: Promise<void>) => {
		const socket = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${agent.id}/screen`, [
			`tome-token.${server.token}`,
		]);
		try {
			return await new Promise<{ type: string; message?: string; data?: string }>((resolve, reject) => {
				socket.on("message", (raw) => {
					const msg = JSON.parse(String(raw));
					if (msg.type === "frame" || msg.type === "error") resolve(msg);
				});
				socket.once("error", reject);
			});
		} finally {
			await until;
			socket.close();
		}
	};
	try {
		const first = connect();
		await expect.poll(() => send.mock.calls.some(([method]) => method === "Page.startScreencast")).toBe(true);
		const second = connect();
		await expect.poll(() => session.clients.size).toBe(2);
		start.reject(new Error("Cannot start screen stream"));
		const error = { type: "error", message: "Cannot start screen stream" };
		expect(await Promise.all([first, second])).toMatchObject([error, error]);
	} finally {
		send.mockRestore();
	}
	await expect.poll(() => session.clients.size).toBe(0);
	const live = new Promise<void>((resolve) => {
		const off = cdp.on("Page.screencastFrame", () => {
			off();
			resolve();
		});
	});
	expect((await connect(live)).type).toBe("frame");
	await expect.poll(() => session.clients.size).toBe(0);
	await cdp.send("Runtime.evaluate", { expression: "document.body.style.background = 'red'" });
	// Compare with the capture made for this connection. Consecutive paints can differ.
	const capture = vi.spyOn(cdp, "screenshot");
	const delayed = vi
		.spyOn(cdp, "send")
		.mockImplementation((method, params, timeout) =>
			method === "Page.startScreencast" ? Promise.resolve({}) : original(method, params, timeout),
		);
	try {
		const frame = await connect();
		expect(frame.type).toBe("frame");
		expect(capture).toHaveBeenCalledOnce();
		const current = await expectPresent(capture.mock.results[0]?.value);
		expect(frame.data === current).toBe(true);
	} finally {
		capture.mockRestore();
		delayed.mockRestore();
	}
});

it("keeps agent navigation, human history controls and activity in sync", async () => {
	const { server, api } = await startServer();
	const { computer } = server;
	if (computer.browserStatus === "missing") return;
	const agent = await server.db.getAgent("agent-tome");
	assert(agent);
	const { id, workspaceDir } = agent;
	const requests: string[] = [];
	const site = createServer((req, res) => {
		requests.push(req.url ?? "");
		if (req.url === "/offline") {
			req.socket.destroy();
			return;
		}
		res.setHeader("content-type", "text/html");
		if (req.url === "/slow") {
			res.write(`<!doctype html><head>${" ".repeat(2048)}`);
			setTimeout(() => res.end("<title>Ready</title></head>"), 300);
			return;
		}
		res.end(
			"<title>" +
				(req.url === "/one" ? "First" : "Second") +
				'</title><input id="field"><script>onkeydown=e=>{if(e.key==="Enter")document.body.innerText=e.target.value}</script>',
		);
	});
	site.listen(0, "127.0.0.1");
	await once(site, "listening");
	const address = site.address();
	if (!address || typeof address === "string") throw new Error("Missing test port");
	const origin = `http://127.0.0.1:${address.port}`;
	const check = security.assertPublicHttpUrl;
	const policy = vi
		.spyOn(security, "assertPublicHttpUrl")
		.mockImplementation((url, options) =>
			new URL(url).origin === origin ? Promise.resolve(new URL(url)) : check(url, options),
		);
	const socket = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${id}/screen`, [
		`tome-token.${server.token}`,
	]);
	try {
		await once(socket, "open");
		const go = (path: string) => computer.navigate(id, workspaceDir, origin + path);
		const apiRoot = `/api/computers/${id}`;
		const page = await api(`${apiRoot}/browser/navigate`, {
			method: "POST",
			body: JSON.stringify({ url: `${origin}/one` }),
		});
		expect(page.data).toEqual({ url: `${origin}/one`, title: "First" });
		const screen = await api<{ mimeType: string; data: string }>(`${apiRoot}/screenshot`);
		expect(screen.data.mimeType).toBe("image/jpeg");
		expect(Buffer.from(screen.data.data, "base64").subarray(0, 2)).toEqual(Buffer.from([255, 216]));
		expect(await go("/two")).toEqual({ url: `${origin}/two`, title: "Second" });
		await computer.typeText(id, workspaceDir, { selector: "#field", text: "Submitted", submit: true });
		expect((await computer.readPage(id, workspaceDir)).text).toContain("Submitted");
		const activity = computer.getActivity(id);
		expect(activity.filter((item) => item.step === "Opened page").map((item) => item.output)).toEqual(["Second"]);
		computer.setControl(id, workspaceDir, "human");
		for (const [type, title] of [
			["back", "First"],
			["forward", "Second"],
		]) {
			socket.send(JSON.stringify({ type }));
			await expect.poll(() => computer.getStatus(id, workspaceDir).currentTitle).toBe(title);
		}
		const views = () => requests.filter((path) => path === "/two").length;
		const before = views();
		socket.send(JSON.stringify({ type: "reload" }));
		await expect.poll(views).toBeGreaterThan(before);
		expect(computer.getActivity(id)).toEqual(activity);
		computer.setControl(id, workspaceDir, "agent");
		await expect(go("/offline")).rejects.toThrow(/Navigation failed/);
		expect(computer.getActivity(id)).toEqual(activity);
		expect(await go("/one")).toEqual({ url: `${origin}/one`, title: "First" });
		const { cdp } = await computer.ensureBrowser(id, workspaceDir);
		const send = cdp.send.bind(cdp);
		const overlap = vi.spyOn(cdp, "send").mockImplementation(async (method, params, timeout) => {
			if (method === "Page.navigate") {
				const previous = Promise.withResolvers<void>();
				const off = cdp.on("Page.loadEventFired", () => previous.resolve());
				try {
					await send("Page.reload");
					await previous.promise;
				} finally {
					off();
				}
			}
			return send(method, params, timeout);
		});
		try {
			expect(await go("/slow")).toEqual({ url: `${origin}/slow`, title: "Ready" });
		} finally {
			overlap.mockRestore();
		}
	} finally {
		socket.terminate();
		policy.mockRestore();
		site.closeAllConnections();
		site.close();
	}
});

it("reconnects after a large terminal burst without a broken first character", async () => {
	const { server } = await startServer();
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const session = server.computer.ensureTerminal(id, workspaceDir, 100, 28, undefined, [
		process.execPath,
		"-e",
		"setInterval(() => {}, 1000)",
	]);
	const output = expectPresent(session.child.stdout);
	const limit = 128 * 1024;
	output.emit("data", Buffer.alloc(limit * 2, 65));
	const chunks = Array.from({ length: 5 }, (_, i) => Buffer.alloc(32000, 66 + i));
	for (const chunk of chunks) output.emit("data", chunk);
	expect(session.output.read().bytes.equals(Buffer.concat(chunks).subarray(-limit))).toBe(true);
	const text = "x".repeat(limit - 2);
	output.emit("data", Buffer.from(`🪐${text}`));
	const ws = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${id}/terminal`, [
		`tome-token.${server.token}`,
	]);
	try {
		const snapshot = await terminalSnapshot(ws);
		expect(snapshot.length).toBe(text.length);
		expect(snapshot === text).toBe(true);
	} finally {
		ws.close();
	}
});

it("keeps a bounded activity history and rejects invalid terminal messages", async () => {
	const { server } = await startServer();
	const agentId = "agent-tome";
	for (let i = 0; i < 121; i++)
		server.computer.recordActivity({
			agentId,
			channelId: null,
			kind: "browser",
			step: String(i),
			subject: "",
			output: "",
		});
	const activity = server.computer.getActivity(agentId);
	expect(activity).toHaveLength(120);
	expect(activity[0]?.step).toBe("1");
	expect(activity.at(-1)?.step).toBe("120");
	const socket = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${agentId}/terminal`, [
		`tome-token.${server.token}`,
	]);
	await once(socket, "open");
	const closed = once(socket, "close");
	socket.send("{");
	expect((await closed)[0]).toBe(1007);
	const agent = expectPresent(await server.db.getAgent(agentId));
	const { child } = server.computer.ensureTerminal(agentId, agent.workspaceDir);
	await server.computer.closeAgent(agentId);
	expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
});

it("prepares the actual workspace after early activity and retries a failed change of directory", async () => {
	const { server, dataDir } = await startServer();
	const agentId = "fresh";
	const computer = server.computer;
	const workspace = join(dataDir, "workspaces", agentId);
	computer.recordActivity({ agentId, channelId: null, kind: "browser", step: "opening", subject: "", output: "" });
	expect(existsSync(workspace)).toBe(false);
	computer.getStatus(agentId, workspace);
	expect(existsSync(workspace)).toBe(true);
	const next = join(dataDir, "changed");
	writeFileSync(next, "unavailable");
	expect(() => computer.getStatus(agentId, next)).toThrow();
	rmSync(next);
	computer.setControl(agentId, next, "human");
	expect(existsSync(next)).toBe(true);
	const controller = new AbortController();
	const interrupted = computer.waitForAgentControl(agentId, next, controller.signal);
	const other = computer.waitForAgentControl(agentId, next);
	controller.abort();
	await expect(interrupted).rejects.toThrow(/aborted/i);
	computer.setControl(agentId, next, "agent");
	await expect(other).resolves.toBeUndefined();
	expect(computer.getActivity(agentId)).toHaveLength(1);
});

it("finds visible controls after scrolling and returns clickable points inside the viewport", async () => {
	const { server } = await startServer();
	const { computer } = server;
	if (computer.browserStatus === "missing") return;
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const { cdp } = await computer.ensureBrowser(id, workspaceDir);
	await cdp.send("Runtime.evaluate", {
		expression: `document.body.innerHTML = '<button>Top</button>'.repeat(90) +
			'<div style="height:1200px"></div><button style="visibility:hidden">Hidden</button>' +
			'<div style="opacity:0"><button>Transparent</button></div>' +
			'<div style="position:relative"><button>Covered</button><span style="position:absolute;inset:0"></span></div>' +
			'<span id="remove">Remove</span><span id="item">item</span><button aria-labelledby="remove item">–</button>' +
			'<label for="code">Product code</label><input id="code"><button id="add">Add item</button>';
			document.querySelector('#add').onclick = () => document.title = "Added";
			scrollTo(0, document.body.scrollHeight);`,
	});
	const snapshot = await computer.snapshotPage(id, workspaceDir);
	expect(snapshot).toContain("Product code");
	expect(snapshot).toContain("Remove item");
	expect(snapshot).not.toMatch(/Top|Hidden|Covered|Transparent/);
	const point = expectPresent(/"Add item" @\((\d+),(\d+)\)/.exec(snapshot));
	await computer.click(id, workspaceDir, { x: Number(point[1]), y: Number(point[2]) });
	expect(await cdp.evaluate(Type.String(), "document.title")).toBe("Added");
});

it("edits a field with the keyboard, tabs to the next control and submits with Enter", async () => {
	const { server } = await startServer();
	const { computer } = server;
	if (computer.browserStatus === "missing") return;
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const { cdp } = await computer.ensureBrowser(id, workspaceDir);
	await cdp.send("Runtime.evaluate", {
		expression: `document.body.innerHTML = '<input><button>Save</button>';
			document.querySelector('button').onclick = () => document.title = document.querySelector('input').value;`,
	});
	await computer.typeText(id, workspaceDir, { selector: "input", text: "AB" });
	const press = (key: string) => computer.pressKey(id, workspaceDir, key);
	await press("ArrowLeft");
	await press("Backspace");
	expect.soft(await cdp.evaluate(Type.String(), "document.querySelector('input').value")).toBe("B");
	await press("Tab");
	expect.soft(await cdp.evaluate(Type.String(), "document.activeElement.tagName")).toBe("BUTTON");
	await press("Enter");
	expect(await cdp.evaluate(Type.String(), "document.title")).toBe("B");
});
