import { Type } from "typebox";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import { launchChromiumPage } from "../server/chromium-page.js";
import { WebSocketServer, type WebSocket } from "ws";
import { ChromiumDevTools } from "../server/chromium-devtools.js";

it("isolates broken event handlers and closes pending commands and navigation waits on disconnect", async () => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const endpoint = server.address();
	if (!endpoint || typeof endpoint === "string") throw new Error("No browser socket");
	const url = `ws://127.0.0.1:${endpoint.port}`;
	async function connect() {
		const peer = once(server, "connection");
		const cdp = await ChromiumDevTools.connect(url);
		return { cdp, ws: (await peer)[0] as WebSocket };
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
		const child = 'console.error("DevTools listening on ws://127.0.0.1:9001/browser");setInterval(()=>{},1000)';
		await expect(launchChromiumPage(process.execPath, profile, 640, 480, ["-e", child, "--"])).rejects.toMatchObject({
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
