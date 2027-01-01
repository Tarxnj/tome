import { expect, it, onTestFinished, vi } from "vitest";

const origin = "https://home.example";

async function loadWorker(self: object) {
	const handlers = new Map<string, (event: object) => void>();
	vi.stubGlobal("self", { ...self, addEventListener: handlers.set.bind(handlers), location: { origin } });
	onTestFinished(() => {
		vi.unstubAllGlobals();
	});
	vi.resetModules();
	const url = new URL("../../../web/public/phone-worker.js", import.meta.url);
	await import(url.href);
	return async (type: string, event: object = {}) => {
		const handler = handlers.get(type);
		if (!handler) throw new Error(`Missing ${type} handler`);
		const pending: Promise<unknown>[] = [];
		handler({ ...event, waitUntil: (promise: Promise<unknown>) => pending.push(promise) });
		await Promise.all(pending);
	};
}

it("opens a notification in the matching chat window and ignores damaged payloads", async () => {
	const path = "/channel/chat-1";
	const focus = vi.fn();
	const openWindow = vi.fn();
	const showNotification = vi.fn();
	const close = vi.fn();
	const windows = [{ url: `${origin}/channel/other`, focus }];
	const dispatch = await loadWorker({
		registration: { showNotification },
		clients: { matchAll: async () => windows, openWindow },
	});
	const push = (text: string) => dispatch("push", { data: { json: () => JSON.parse(text) } });
	const click = (data: string) => dispatch("notificationclick", { notification: { data, close } });
	const notice = { title: "Your task is ready", tag: "task-1", path };
	await dispatch("push", {});
	await push("{");
	for (const invalid of ["//outside.example", [path], null, "/channel/../other"]) {
		await push(JSON.stringify({ ...notice, path: invalid }));
	}
	expect(showNotification).not.toHaveBeenCalled();
	await push(JSON.stringify(notice));
	expect(showNotification).toHaveBeenCalledWith(notice.title, { tag: notice.tag, icon: "/tome-icon.png", data: path });
	await click("https://outside.example");
	expect(openWindow).not.toHaveBeenCalled();
	await click(path);
	expect(openWindow).toHaveBeenCalledWith(origin + path);
	expect(focus).not.toHaveBeenCalled();
	windows.push({ url: origin + path, focus });
	await click(path);
	expect(focus).toHaveBeenCalledOnce();
	expect(openWindow).toHaveBeenCalledOnce();
	expect(close).toHaveBeenCalledTimes(3);
});

async function shell() {
	const claim = vi.fn();
	const activate = vi.fn();
	const dispatch = await loadWorker({ clients: { claim }, skipWaiting: activate });
	const previous = "tome-phone-shell-prior";
	const keys = new Set([previous, "unrelated"]);
	const assets = new Map<string, Response>();
	vi.stubGlobal("caches", {
		open: async (name: string) => {
			keys.add(name);
			return { put: assets.set.bind(assets), match: assets.get.bind(assets) };
		},
		keys: async () => [...keys],
		delete: (name: string) => keys.delete(name),
	});
	const mime = new Map([
		["/offline.html", "text/html; charset=utf-8"],
		["/offline.css", "text/css"],
		["/offline.js", "text/javascript"],
		["/tome-icon.png", "image/png"],
	]);
	const network = vi.fn(async (request: Request) => {
		const path = new URL(request.url).pathname;
		return new Response(path, { headers: { "content-type": mime.get(path) ?? "text/html", "x-tome-offline": "1" } });
	});
	vi.stubGlobal("fetch", network);
	const visit = async (path: string, extra: object = {}) => {
		const request = {
			method: "GET",
			url: new URL(path, origin).href,
			mode: "navigate",
			headers: new Headers(),
			...extra,
		};
		const respondWith = vi.fn<(response: Promise<Response>) => void>();
		await dispatch("fetch", { request, respondWith });
		return respondWith.mock.calls[0]?.[0];
	};
	return { dispatch, visit, network, activate, keys, claim, assets, previous, mime };
}

it("warms only immutable public startup files from this build and falls back to the network", async () => {
	const { dispatch, visit, network, assets } = await shell();
	const script = "/assets/start-12345678.js";
	const style = "/assets/start-12345678.css";
	const load = () => dispatch("message", { data: "cache-startup" });
	const response = (type: string, cache: string) =>
		new Response("", { headers: { "content-type": type, "cache-control": cache } });
	network.mockImplementation(async (request) =>
		request.url.endsWith(".js")
			? response("text/javascript", "public, immutable")
			: response("text/css", 'public, immutable, private="cache"'),
	);
	await Promise.all([load(), load()]);
	expect(network).toHaveBeenCalledTimes(2);
	for (const [request] of network.mock.calls) {
		expect(request.integrity).toMatch(/^sha256-/);
		expect(request.mode).toBe("same-origin");
		expect(request.redirect).toBe("error");
	}
	expect([...assets.keys()]).toEqual([script]);
	expect(await visit(script, { mode: "cors" })).toBe(assets.get(script));
	expect(await visit(script, { mode: "cors", headers: new Headers({ authorization: "private" }) })).toBeUndefined();
	expect(await visit(script)).toBeUndefined();
	expect(await visit(style, { mode: "cors" })).toBeInstanceOf(Response);
	network.mockClear();
	for (const content of [
		response("text/css", "public, no-store, immutable"),
		response("text/css", "public"),
		response("text/html", "public, immutable"),
		new Response("login", { status: 401 }),
	]) {
		network.mockResolvedValueOnce(content);
		await load();
		expect(assets.has(style)).toBe(false);
	}
	network.mockResolvedValueOnce(response("Text/CSS; charset=utf-8", "PUBLIC, Immutable"));
	await load();
	expect(assets.get(style)?.headers.get("x-tome-offline")).toBe("1");
	expect(network).toHaveBeenCalledTimes(5);
	vi.stubGlobal("caches", {
		open: async () => {
			throw new Error("No cache");
		},
	});
	expect(await visit(script, { mode: "same-origin" })).toBeInstanceOf(Response);
	expect(network).toHaveBeenCalledTimes(6);
});

it("keeps only public shell files and falls back on failed navigations, never on API calls or individual downloads", async () => {
	const { dispatch, visit, network, activate, keys, claim, assets, previous, mime } = await shell();
	await dispatch("install");
	expect([...assets.keys()]).toEqual([...mime.keys()]);
	for (const [request] of network.mock.calls) {
		expect(request.credentials).toBe("omit");
		expect(request.cache).toBe("reload");
	}
	expect(activate).toHaveBeenCalledOnce();
	expect(keys.has(previous)).toBe(true);
	await dispatch("activate");
	expect(keys.has(previous)).toBe(false);
	expect(keys.has("unrelated")).toBe(true);
	expect(claim).toHaveBeenCalledOnce();
	network.mockClear();
	expect(await visit("/offline.css", { mode: "no-cors" })).toBe(assets.get("/offline.css"));
	expect(network).not.toHaveBeenCalled();
	const channel = "/channel/abc-123";
	expect(await (await visit(channel))?.text()).toBe(channel);
	network.mockRejectedValue(new Error("No network"));
	expect(await visit(channel)).toBe(assets.get("/offline.html"));
	expect(await visit("/")).toBe(assets.get("/offline.html"));
	for (const path of [
		"/api/channels",
		"/ws",
		"/share/abc",
		"/pair",
		"/oauth",
		"/assets/a",
		"/?token=one",
		"https://elsewhere.example/",
	]) {
		expect(await visit(path)).toBeUndefined();
	}
	expect(await visit(channel, { method: "POST" })).toBeUndefined();
	expect(await visit(channel, { mode: "same-origin" })).toBeUndefined();
	expect(await visit(channel, { headers: new Headers({ range: "bytes=1-3" }) })).toBeUndefined();
	assets.clear();
	expect((await visit(channel))?.type).toBe("error");
	await expect(visit("/offline.js")).rejects.toThrow("No network");
});

it("discards incomplete shell revisions when an asset is missing, mislabeled or not public", async () => {
	const { dispatch, keys, previous, activate, network } = await shell();
	for (const response of [
		new Response("server error", { status: 500 }),
		new Response("incomplete", { status: 206, headers: { "content-type": "text/html", "x-tome-offline": "1" } }),
		new Response("wrong subtype", { headers: { "content-type": "text/htmlx", "x-tome-offline": "1" } }),
		new Response("wrong type", { headers: { "content-type": "application/json", "x-tome-offline": "1" } }),
		new Response("login page", { headers: { "content-type": "text/html" } }),
	]) {
		network.mockResolvedValueOnce(response);
		await expect(dispatch("install")).rejects.toThrow("Disconnected shell is unavailable");
		expect([...keys]).toEqual([previous, "unrelated"]);
	}
	expect(activate).not.toHaveBeenCalled();
});

it("repairs a cleared cache on an active registration without downloading complete shells or mixing private responses", async () => {
	const { dispatch, network, assets, mime, activate } = await shell();
	await dispatch("install");
	network.mockClear();
	const check = () => dispatch("message", { data: "check-shell" });
	await check();
	expect(network).not.toHaveBeenCalled();
	assets.clear();
	await dispatch("message", { data: "other" });
	expect(network).not.toHaveBeenCalled();
	await Promise.all([check(), check()]);
	expect(network).toHaveBeenCalledTimes(mime.size);
	expect([...assets.keys()]).toEqual([...mime.keys()]);
	expect(activate).toHaveBeenCalledOnce();
	assets.delete("/offline.css");
	network.mockResolvedValueOnce(new Response("login", { headers: { "content-type": "text/css" } }));
	await expect(check()).rejects.toThrow("Disconnected shell is unavailable");
	expect(assets.has("/offline.css")).toBe(false);
	await check();
	expect(assets.size).toBe(mime.size);
	expect(network).toHaveBeenCalledTimes(mime.size + 2);
});

it("never replaces a cached build with a partial refresh or uses an unmarked HTML response", async () => {
	const { dispatch, network, assets, visit } = await shell();
	await dispatch("install");
	assets.delete("/offline.css");
	assets.delete("/offline.js");
	network
		.mockResolvedValueOnce(
			new Response("new css", { headers: { "content-type": "text/css", "x-tome-offline": "1" } }),
		)
		.mockRejectedValueOnce(new TypeError("Build changed"));
	await expect(dispatch("message", { data: "check-shell" })).rejects.toThrow();
	expect(assets.has("/offline.css")).toBe(false);
	expect(assets.has("/offline.js")).toBe(false);
	assets.set("/offline.html", new Response("wrong page", { headers: { "content-type": "text/html" } }));
	network.mockRejectedValueOnce(new TypeError("Offline"));
	expect((await visit("/"))?.type).toBe("error");
	await dispatch("message", { data: "check-shell" });
	expect(await assets.get("/offline.html")?.text()).toBe("/offline.html");
});

it("keeps a public retry screen for gateway outages while forwarding access decisions", async () => {
	const { dispatch, network, assets, visit } = await shell();
	await dispatch("install");
	for (const status of [502, 503, 504]) {
		network.mockResolvedValueOnce(new Response("Host offline", { status }));
		expect(await visit("/activity")).toBe(assets.get("/offline.html"));
	}
	for (const status of [401, 403, 404]) {
		network.mockResolvedValueOnce(new Response("Denied", { status }));
		expect((await visit("/activity"))?.status).toBe(status);
	}
});
