import { ChromiumDevTools } from "../server/chromium-devtools.js";
import { once } from "node:events";
import { WebSocket } from "ws";
import { afterEach, expect, it, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer } from "../../../test/host/fixtures/test-server.js";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

it("keeps a newly connected screen alive when an old frame fails to acknowledge", async () => {
	const { server } = await startServer();
	if (server.computer.browserStatus === "missing") return;
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const session = await server.computer.ensureBrowser(id, workspaceDir);
	const { cdp } = session;
	const send = cdp.send.bind(cdp);
	const old = Promise.withResolvers<never>();
	const fresh = Promise.withResolvers<never>();
	let frame = old;
	const seen = new Set();
	vi.spyOn(cdp, "send").mockImplementation((method, params, timeout) => {
		if (method === "Page.screencastFrameAck" && !seen.has(frame) && session.screencast) {
			seen.add(frame);
			return frame.promise;
		}
		return send(method, params, timeout);
	});
	const open = async () => {
		const ws = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${id}/screen`, [
			`tome-token.${server.token}`,
		]);
		await once(ws, "open");
		await expect.poll(() => seen.has(frame)).toBe(true);
		return ws;
	};
	const previous = await open();
	previous.close();
	await expect.poll(() => session.clients.size).toBe(0);
	frame = fresh;
	const current = await open();
	try {
		const socket = expectPresent([...session.clients][0]);
		old.reject(new Error("Late frame from the closed screen"));
		await new Promise((resolve) => setImmediate(resolve));
		expect(socket.readyState).toBe(WebSocket.OPEN);
		const closed = once(current, "close", { signal: AbortSignal.timeout(3000) });
		fresh.reject(new Error("Failed current stream"));
		const [code] = await closed;
		expect(code).toBe(1012);
	} finally {
		current.terminate();
	}
});

it.each(["new", "running"])(
	"releases a %s browser stream when its only viewer leaves during startup",
	async (browser) => {
		const { server } = await startServer();
		if (server.computer.browserStatus === "missing") return;
		const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
		if (browser === "running") await server.computer.ensureBrowser(id, workspaceDir);
		const send = ChromiumDevTools.prototype.send;
		const started = Promise.withResolvers<void>();
		const begin = vi.spyOn(ChromiumDevTools.prototype, "send").mockImplementation(function (
			this: ChromiumDevTools,
			...args
		) {
			return args[0] === "Page.startScreencast" ? started.promise : send.apply(this, args);
		});
		const client = new WebSocket(`${server.url.replace("http:", "ws:")}/ws/computers/${id}/screen`, [
			`tome-token.${server.token}`,
		]);
		try {
			await once(client, "open");
			await expect.poll(() => begin.mock.calls.some(([method]) => method === "Page.startScreencast")).toBe(true);
			server.computer.setControl(id, workspaceDir, "human");
			client.close();
			await server.computer.waitForAgentControl(id, workspaceDir, AbortSignal.timeout(2000));
			started.resolve();
			const session = await server.computer.ensureBrowser(id, workspaceDir);
			await new Promise((resolve) => setImmediate(resolve));
			expect(session.clients.size).toBe(0);
			expect(session.screencast).toBeNull();
			expect(begin.mock.calls.filter(([method]) => method === "Page.stopScreencast")).toHaveLength(1);
			expect(begin.mock.calls.some(([method]) => method === "Page.captureScreenshot")).toBe(false);
		} finally {
			started.resolve();
			client.terminate();
		}
	},
);

it("explains a missing browser before starting a session", async () => {
	vi.stubEnv("TOME_BROWSER_PATH", process.cwd());
	const { server } = await startServer();
	expect(server.computer.browserStatus).toBe("missing");
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	await expect(server.computer.ensureBrowser(id, workspaceDir)).rejects.toThrow(/Chromium/);
});

it("uses the requested address when navigation completes without a new frame event", async () => {
	const { server } = await startServer();
	if (server.computer.browserStatus === "missing") return;
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const session = await server.computer.ensureBrowser(id, workspaceDir);
	const go = vi.spyOn(session.cdp, "navigate").mockResolvedValue(undefined);
	const page = await server.computer.navigate(id, workspaceDir, "1.1.1.1/example");
	expect(page.url).toBe("https://1.1.1.1/example");
	expect(go).toHaveBeenCalledWith(page.url);
	expect(page.title).toBe(page.url);
	const target = "https://1.1.1.1/next";
	const redirected = { url: "https://1.1.1.1/redirect", title: "Redirected" };
	const metadata = vi.spyOn(session.cdp, "evaluate").mockResolvedValueOnce(redirected);
	expect(await server.computer.navigate(id, workspaceDir, target)).toEqual(redirected);
	metadata.mockRejectedValueOnce(new Error("Document replaced"));
	expect(await server.computer.navigate(id, workspaceDir, target)).toEqual({ url: target, title: target });
});

it("blocks an interrupted browser request and reports a failed block without disclosing its URL", async () => {
	const { server } = await startServer();
	if (server.computer.browserStatus === "missing") return;
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const registrations = vi.spyOn(ChromiumDevTools.prototype, "on");
	const { cdp } = await server.computer.ensureBrowser(id, workspaceDir);
	const paused = expectPresent(registrations.mock.calls.find(([name]) => name === "Fetch.requestPaused"))[1];
	const report = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const send = vi
		.spyOn(cdp, "send")
		.mockRejectedValueOnce(new Error("Lost continuation"))
		.mockResolvedValueOnce(undefined)
		.mockRejectedValueOnce(new Error("Lost response for private-url"));
	paused({ requestId: "pending", request: { url: "about:blank" } });
	await expect.poll(() => send.mock.calls.length).toBe(2);
	expect(send).toHaveBeenLastCalledWith("Fetch.failRequest", { requestId: "pending", errorReason: "BlockedByClient" });
	expect(report).not.toHaveBeenCalled();
	paused({ requestId: "private", request: { url: "file:///private-url" } });
	await expect.poll(() => report.mock.calls).toEqual([["Could not resolve a paused browser request."]]);
	expect(send).toHaveBeenLastCalledWith("Fetch.failRequest", { requestId: "private", errorReason: "BlockedByClient" });
	expect(send).not.toHaveBeenCalledWith("Fetch.continueRequest", { requestId: "private" });
});

it.each(["focus", "pointer"])("cancels stale input when control changes during %s checks", async (stage) => {
	const { server } = await startServer();
	const { computer } = server;
	if (computer.browserStatus === "missing") return;
	const { id, workspaceDir } = expectPresent(await server.db.getAgent("agent-tome"));
	const { cdp } = await computer.ensureBrowser(id, workspaceDir);
	await cdp.send("Runtime.evaluate", {
		expression: "document.body.innerHTML='<input id=entry><input id=other>'",
	});
	const send = cdp.send.bind(cdp);
	vi.spyOn(cdp, "send").mockImplementation(async (...args) => {
		const response = await send(...args);
		const pause =
			stage === "focus"
				? args[0] === "Runtime.evaluate" && String(args[1]?.expression).includes("activeElement")
				: args[0] === "Input.dispatchMouseEvent" && args[1]?.type === "mouseMoved";
		if (pause) {
			computer.setControl(id, workspaceDir, "human");
			await send("Runtime.evaluate", { expression: "document.querySelector('#other').focus()" });
			computer.setControl(id, workspaceDir, "agent");
		}
		return response;
	});
	await expect(computer.typeText(id, workspaceDir, { selector: "#entry", text: "draft" })).rejects.toThrow(
		/control changed/i,
	);
	const response = await send("Runtime.evaluate", {
		expression: "[document.activeElement.id, document.querySelector('#other').value]",
		returnByValue: true,
	});
	expect(response).toMatchObject({ result: { value: ["other", ""] } });
});
