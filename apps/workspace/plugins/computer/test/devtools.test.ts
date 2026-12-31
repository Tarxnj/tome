import { killProcessGroup } from "../../../src/process-group.js";
import { Type } from "typebox";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { findBrowserBinary, launchChromiumPage } from "../server/chromium-page.js";
import { WebSocketServer, WebSocket } from "ws";
import { ChromiumDevTools } from "../server/chromium-devtools.js";

it("releases both pending commands and navigation when a stalled browser cannot acknowledge close", async () => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const endpoint = server.address();
	if (!endpoint || typeof endpoint === "string") throw new Error("No browser socket");
	try {
		const peer = once(server, "connection");
		const cdp = await ChromiumDevTools.connect(`ws://127.0.0.1:${endpoint.port}`);
		const ws = (await peer)[0];
		if (!(ws instanceof WebSocket)) throw new Error("Missing browser connection");
		ws.send(JSON.stringify({ id: 1, result: { exceptionDetails: { text: "Page closed" } } }));
		await expect(cdp.evaluate(Type.Boolean(), "document.hasFocus()")).rejects.toThrow("Browser evaluation failed");
		const navigation = cdp.navigate("https://example.org/");
		ws.send(JSON.stringify({ id: 2, result: { loaderId: "unfinished" } }));
		ws.send(JSON.stringify({ id: 3, result: "ready" }));
		await expect(cdp.send("probe")).resolves.toBe("ready");
		ws.pause();
		const pending = Promise.allSettled([navigation, cdp.send("read")]);
		cdp.close();
		cdp.close();
		await expect(Promise.race([pending, new Promise((resolve) => setImmediate(resolve))])).resolves.toEqual([
			{ status: "rejected", reason: expect.objectContaining({ message: expect.stringMatching(/closed/) }) },
			{ status: "rejected", reason: expect.objectContaining({ message: expect.stringMatching(/closed/) }) },
		]);
	} finally {
		for (const client of server.clients) client.terminate();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

it("isolates broken event handlers and closes pending commands and navigation waits on disconnect", async () => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const endpoint = server.address();
	if (!endpoint || typeof endpoint === "string") throw new Error("No browser socket");
	const url = `ws://127.0.0.1:${endpoint.port}`;
	async function connect() {
		const peer = once(server, "connection");
		const cdp = await ChromiumDevTools.connect(url);
		const ws = (await peer)[0];
		if (!(ws instanceof WebSocket)) throw new Error("Missing browser connection");
		return { cdp, ws };
	}
	try {
		const { cdp, ws } = await connect();
		const seen: unknown[] = [];
		const off = cdp.on("visible", () => {
			throw new Error("detached view");
		});
		cdp.on("visible", (p) => seen.push(p));
		ws.send("invalid");
		ws.send("{}");
		ws.send(JSON.stringify({ method: "visible", params: { tab: 4 } }));
		ws.send(JSON.stringify({ id: 1, result: { title: "loaded" } }));
		await expect(cdp.send("read")).resolves.toEqual({ title: "loaded" });
		off();
		expect(seen).toEqual([{ tab: 4 }]);
		ws.send(JSON.stringify({ id: 2, error: { message: "closed tab" } }));
		await expect(cdp.send("read")).rejects.toThrow("closed tab");
		await expect(cdp.send("wait", {}, 15)).rejects.toThrow("timed out");
		const wait = expect(cdp.navigate("https://example.org")).rejects.toThrow("closed");
		ws.send(JSON.stringify({ id: 4, result: { frameId: "top", loaderId: "waiting" } }));
		ws.send(JSON.stringify({ id: 5, result: "ok" }));
		await expect(cdp.send("read")).resolves.toBe("ok");
		const command = expect(cdp.send("go")).rejects.toThrow("closed");
		ws.terminate();
		await command;
		await expect(cdp.send("again")).rejects.toThrow("disconnected");
		await wait;
		const again = await connect();
		again.ws.send(JSON.stringify({ id: 1, result: "ok" }));
		await expect(again.cdp.send("read")).resolves.toBe("ok");
		again.ws.send(JSON.stringify({ id: 2, result: { result: { value: "false" } } }));
		await expect(again.cdp.evaluate(Type.Boolean(), "document.hasFocus()")).rejects.toThrow(/evaluation/i);
		again.ws.send(JSON.stringify({ id: 3, result: { data: 42 } }));
		await expect(again.cdp.screenshot(80)).rejects.toThrow(/image data/i);
		again.ws.send(JSON.stringify({ id: 4, result: { result: { value: false } } }));
		await expect(again.cdp.evaluate(Type.Boolean(), "document.hasFocus()")).resolves.toBe(false);
		again.ws.send(JSON.stringify({ method: "Page.lifecycleEvent", params: { name: "load", loaderId: "early" } }));
		again.ws.send(JSON.stringify({ id: 5, result: { frameId: "top", loaderId: "early" } }));
		await expect(again.cdp.navigate("https://example.org")).resolves.toBeUndefined();
		again.ws.send(JSON.stringify({ id: 6, result: { frameId: "top" } }));
		await expect(again.cdp.navigate("https://example.org#next")).resolves.toBeUndefined();
		again.ws.send(JSON.stringify({ id: 7, result: { loaderId: 15 } }));
		await expect(again.cdp.navigate("https://example.org")).rejects.toThrow("Unexpected browser navigation response");
		again.ws.send(JSON.stringify({ id: 8, result: { errorText: false } }));
		await expect(again.cdp.navigate("https://example.org")).rejects.toThrow("Unexpected browser navigation response");
		again.cdp.close();
	} finally {
		for (const client of server.clients) client.terminate();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	await expect(ChromiumDevTools.connect(url)).rejects.toThrow();
});

const announcingBrowser = [
	"-e",
	'console.error("DevTools listening on ws://127.0.0.1:9001/browser");setInterval(()=>{},1000)',
	"--",
];

it("releases every unfinished error response when browser discovery retries and finally fails", async () => {
	const profile = await mkdtemp(join(tmpdir(), "tome-unavailable-browser-"));
	const cancel = vi.fn();
	const failed = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () => new Response(new ReadableStream({ cancel }), { status: 503 }));
	try {
		await expect(launchChromiumPage(join(profile, "missing"), profile, 640, 480)).rejects.toMatchObject({
			code: "ENOENT",
		});
		await expect(launchChromiumPage(process.execPath, profile, 640, 480, announcingBrowser)).rejects.toMatchObject({
			message: "Could not find a Chromium page target.",
			cause: { message: "Chromium target discovery returned HTTP 503" },
		});
		expect(failed.mock.calls.length).toBeGreaterThan(1);
		expect(cancel).toHaveBeenCalledTimes(failed.mock.calls.length);
	} finally {
		failed.mockRestore();
		await rm(profile, { recursive: true, force: true });
	}
});

it("accepts only executable browser files and locates alternate Windows installations", async () => {
	const profile = await mkdtemp(join(tmpdir(), "tome-browser-locations-"));
	try {
		vi.stubEnv("TOME_BROWSER_PATH", profile);
		try {
			expect(findBrowserBinary()).toBeNull();
		} finally {
			vi.unstubAllEnvs();
		}
		if (process.platform !== "win32") {
			const disabled = join(profile, "disabled");
			await writeFile(disabled, "", { mode: 0o600 });
			expect(findBrowserBinary({ TOME_BROWSER_PATH: disabled })).toBeNull();
		}
		const dir = join(profile, "Google", "Chrome", "Application");
		await mkdir(dir, { recursive: true });
		const file = join(dir, "chrome.exe");
		await writeFile(file, "fixture", { mode: 0o700 });
		expect(findBrowserBinary({ LOCALAPPDATA: profile }, "win32")).toBe(file);
		expect(findBrowserBinary({ PATH: dir }, "win32")).toBe(file);
		expect(findBrowserBinary({ PATH: "" }, "win32")).toBeNull();
		expect(findBrowserBinary({ TOME_BROWSER_PATH: process.execPath })).toBe(process.execPath);
	} finally {
		await rm(profile, { recursive: true, force: true });
	}
});

it.skipIf(process.platform !== "linux")(
	"keeps short temporary paths and avoids oversized Chromium socket names",
	async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-chromium-"));
		const long = join(dir, "界".repeat(38));
		const probe = () =>
			launchChromiumPage(process.execPath, dir, 640, 480, [
				"-e",
				"console.error('FATAL: '+process.env.TMPDIR)",
				"--",
			]);
		try {
			await mkdir(long);
			vi.stubEnv("TMPDIR", long);
			await expect(probe()).rejects.toThrow(/FATAL: \/tmp$/);
			expect(process.env.TMPDIR).toBe(long);
			vi.stubEnv("TMPDIR", "/tmp/testing");
			await expect(probe()).rejects.toThrow(/FATAL: \/tmp\/testing$/);
		} finally {
			vi.unstubAllEnvs();
			await rm(dir, { recursive: true, force: true });
		}
	},
);

it("shuts down a live browser when its host disappears without sending a stop command", async () => {
	const binary = findBrowserBinary();
	if (!binary) return;
	const profile = await mkdtemp(join(tmpdir(), "tome-browser-disconnect-"));
	try {
		const { cdp, child } = await launchChromiumPage(binary, profile, 640, 480);
		try {
			expect((await cdp.screenshot(40)).length).toBeGreaterThan(500);
			const exited = once(child, "exit", { signal: AbortSignal.timeout(5_000) });
			cdp.close();
			for (const pipe of child.stdio) pipe?.destroy();
			await exited;
		} finally {
			cdp.close();
			if (child.exitCode === null && child.signalCode === null) await killProcessGroup(child.pid);
		}
	} finally {
		await rm(profile, { recursive: true, force: true, maxRetries: 6 });
	}
}, 30_000);

it.each([false, true])("shares the cold browser startup deadline with tab discovery (late tab: %s)", async (late) => {
	const profile = await mkdtemp(join(tmpdir(), "tome-cold-browser-"));
	const page = "ws://127.0.0.1:9001/page";
	const discover = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
		if (late) vi.advanceTimersByTime(5_001);
		return Response.json([{ type: "page", webSocketDebuggerUrl: page }]);
	});
	const connect = vi.spyOn(ChromiumDevTools, "connect").mockRejectedValue(new Error("Handshake attempted"));
	try {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
		const pending = launchChromiumPage(process.execPath, profile, 640, 480, announcingBrowser);
		// Advance before the child's first output can reach the parent.
		vi.advanceTimersByTime(25_000);
		await expect(pending).rejects.toThrow(late ? "Timed out starting Chromium" : "Handshake attempted");
		expect(discover).toHaveBeenCalledOnce();
		if (late) expect(connect).not.toHaveBeenCalled();
		else expect(connect).toHaveBeenCalledWith(page, 5_000);
	} finally {
		vi.useRealTimers();
		connect.mockRestore();
		discover.mockRestore();
		await rm(profile, { recursive: true, force: true });
	}
});

it("stops a launcher that never reports the browser address", async () => {
	const profile = await mkdtemp(join(tmpdir(), "tome-stalled-launch-"));
	try {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const pending = launchChromiumPage(process.execPath, profile, 300, 600, ["-e", "setInterval(()=>{},5000)", "--"]);
		const check = expect(pending).rejects.toThrow("Timed out starting Chromium");
		vi.advanceTimersByTime(30_001);
		vi.useRealTimers();
		await check;
	} finally {
		vi.useRealTimers();
		await rm(profile, { recursive: true, force: true });
	}
});

it.each([2_000, 25_000])("releases a stalled handshake with %i ms left in startup", async (remaining) => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const pending = expect(ChromiumDevTools.connect("ws://127.0.0.1:1", remaining)).rejects.toThrow(
			"Timed out connecting",
		);
		vi.advanceTimersByTime(Math.min(10_000, remaining) + 1);
		await pending;
	} finally {
		vi.useRealTimers();
	}
});

it("clears the response timer when a browser socket rejects or throws during send", async () => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const endpoint = server.address();
	if (!endpoint || typeof endpoint === "string") throw new Error("No browser socket");
	try {
		const cdp = await ChromiumDevTools.connect(`ws://127.0.0.1:${endpoint.port}`);
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const socket = vi.spyOn(WebSocket.prototype, "send");
		socket.mockImplementationOnce((_request, handler: unknown) => {
			if (typeof handler !== "function") throw new Error("Expected a completion callback.");
			handler(new Error("Write rejected"));
		});
		await expect(cdp.send("read")).rejects.toThrow("Write rejected");
		expect(vi.getTimerCount()).toBe(0);
		socket.mockImplementationOnce(() => {
			throw new Error("Cannot send");
		});
		await expect(cdp.send("read")).rejects.toThrow("Cannot send");
		expect(vi.getTimerCount()).toBe(0);
		cdp.close();
	} finally {
		vi.useRealTimers();
		vi.restoreAllMocks();
		for (const ws of server.clients) ws.terminate();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});
