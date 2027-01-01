import { once } from "node:events";
import { WebSocketServer } from "ws";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import {
	defineObject,
	provideObject,
	ObjectHost,
	serveObjects,
	connectObjects,
	socketChannel,
	ObjectClient,
	openHttpObject,
} from "@tome/kit/objects";

const profile = defineObject({
	name: "profile",
	version: 1,
	key: Type.String(),
	view: Type.String(),
	methods: { rename: { input: Type.String(), result: Type.Null() } },
});
it("waits on the mounted connection for the first authorized read, without forwarding to a new user", async () => {
	const edit = defineObject({
		name: "draft",
		version: 1,
		key: Type.String(),
		view: Type.String(),
		methods: { save: { input: Type.Object({ title: Type.String() }), result: Type.String() } },
	});
	const calls: string[] = [];
	const gate = Promise.withResolvers<void>();
	const host = new ObjectHost([
		provideObject<typeof edit, string>(edit, {
			allow: ({ principal }) => principal !== "denied",
			open: ({ principal }) => ({
				read: async () => {
					await gate.promise;
					return principal;
				},
				methods: {
					save({ title }) {
						calls.push(principal);
						return title;
					},
				},
			}),
		}),
	]);
	const client = new ObjectClient();
	const view = client.view(edit, "one", { waitWhileOpening: true });
	await expect(view.call("save", { title: "unmounted" })).rejects.toThrow();
	client.connect(host.connect("first"));
	const stop = view.subscribe(() => {});
	try {
		const failed = expect(view.call("save", { title: "never" })).rejects.toThrow();
		client.connect(host.connect("second"));
		await failed;
		const ctrl = new AbortController();
		const aborted = expect(view.call("save", { title: "cancel" }, { signal: ctrl.signal })).rejects.toThrow(
			"dropped",
		);
		ctrl.abort(new Error("dropped"));
		await aborted;
		const input = { title: "requested" };
		const saving = view.call("save", input);
		input.title = "later";
		expect(calls).toEqual([]);
		gate.resolve();
		await expect(saving).resolves.toBe("requested");
		client.connect(host.connect("denied"));
		await expect(view.call("save", { title: "denied" })).rejects.toThrow();
		expect(calls).toEqual(["second"]);
		client.connect(host.connect("last"));
		const abandoned = expect(view.call("save", { title: "too late" })).rejects.toThrow();
		stop();
		await abandoned;
		expect(calls).toEqual(["second"]);
	} finally {
		stop();
		gate.resolve();
		client.close();
		await host.close();
	}
});

it("reopens mounted views over a fresh socket without replaying an interrupted write", async () => {
	const saved = new Map<string, string>();
	let writes = 0;
	const wrote = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const host = new ObjectHost([
		provideObject<typeof profile, string>(profile, {
			allow: () => true,
			open: ({ principal }) => ({
				read: () => saved.get(principal) ?? principal,
				methods: {
					async rename(name) {
						saved.set(principal, name);
						writes++;
						wrote.resolve();
						await release.promise;
						return null;
					},
				},
			}),
		}),
	]);
	const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("No port");
	const port = address.port;
	const client = new ObjectClient();
	const view = client.view(profile, "current");
	const listener = vi.fn();
	const stop = view.subscribe(listener);
	async function signIn(user: string) {
		server.once("connection", (socket) => serveObjects(host.connect(user), socketChannel(socket)));
		const ws = new WebSocket(`ws://127.0.0.1:${port}`);
		await new Promise<void>((resolve) => ws.addEventListener("open", () => resolve(), { once: true }));
		client.connect(connectObjects(socketChannel(ws)));
		await view.refresh();
		return ws;
	}
	try {
		await expect(view.call("rename", "stale")).rejects.toThrow();
		const socket = await signIn("Ada");
		expect(view.getSnapshot()).toEqual({ status: "ready", value: "Ada" });
		const interrupted = view.call("rename", "A");
		const failed = expect(interrupted).rejects.toThrow();
		await wrote.promise;
		socket.close();
		await failed;
		expect(view.getSnapshot().status).toBe("unavailable");
		release.resolve();
		await signIn("Ada");
		expect(view.getSnapshot()).toEqual({ status: "ready", value: "A" });
		expect(writes).toBe(1);
		await signIn("Lee");
		expect(view.getSnapshot()).toEqual({ status: "ready", value: "Lee" });
		expect(listener).toHaveBeenCalled();
		stop();
		expect(view.getSnapshot().status).toBe("loading");
		await expect(view.call("rename", "stale")).rejects.toThrow();
	} finally {
		stop();
		release.resolve();
		client.close();
		for (const peer of server.clients) peer.terminate();
		server.close();
		await host.close();
	}
});

it("shares a lazy connection, falls back only on transport failure and forgets it after the last view closes", async () => {
	const host = new ObjectHost([
		provideObject<typeof profile, string>(profile, {
			allow: ({ principal }) => principal === "owner",
			open: () => ({ read: () => "socket", methods: { rename: () => null } }),
		}),
	]);
	const start = vi.fn();
	const stop = vi.fn();
	const fallbackStop = vi.fn();
	const write = vi.fn(async () => null);
	const fallback = vi.fn(() => ({
		getSnapshot: () => ({ status: "ready" as const, value: "fallback" }),
		subscribe: () => fallbackStop,
		refresh: async () => {},
		call: openHttpObject(profile, write, "/profile").call,
	}));
	const client = new ObjectClient((_ready, lost) => {
		start();
		lost();
		return stop;
	});
	const left = client.view(profile, "left", { fallback });
	const right = client.view(profile, "right", { fallback });
	expect(start).not.toHaveBeenCalled();
	const unsub = left.subscribe(() => {});
	const unsub2 = right.subscribe(() => {});
	expect(start).toHaveBeenCalledOnce();
	expect(left.getSnapshot()).toMatchObject({ value: "fallback" });
	await left.call("rename", "new");
	expect(write).toHaveBeenCalledOnce();
	client.connect(host.connect("other"));
	await vi.waitFor(() => expect(left.getSnapshot().status).toBe("unavailable"));
	await expect(left.call("rename", "second")).rejects.toThrow();
	expect(write).toHaveBeenCalledOnce();
	expect(fallbackStop).toHaveBeenCalledTimes(2);
	client.connect(host.connect("owner"));
	await vi.waitFor(() => expect(right.getSnapshot()).toMatchObject({ value: "socket" }));
	host.revoke(() => true);
	expect(right.getSnapshot()).toMatchObject({ value: "fallback" });
	unsub();
	expect(stop).not.toHaveBeenCalled();
	unsub2();
	expect(stop).toHaveBeenCalledOnce();
	const late = client.view(profile, "again", { fallback }).subscribe(() => {});
	expect(start).toHaveBeenCalledTimes(2);
	client.close();
	expect(stop).toHaveBeenCalledTimes(2);
	late();
	await host.close();
});

it("shares a browser socket between views, replaces a broken connection and releases the last handle", async () => {
	const { webObjects } = await import("@tome/kit/web");
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw Error("No port");
	const host = new ObjectHost([
		provideObject<typeof profile, string>(profile, {
			allow: () => true,
			open: ({ principal, key }) => ({ read: () => principal + key, methods: { rename: () => null } }),
		}),
	]);
	const opens = vi.fn(
		(refresh: boolean) => new WebSocket(`ws://127.0.0.1:${address.port}${refresh ? "/resume" : "/initial"}`),
	);
	server.on("connection", (socket, req) => serveObjects(host.connect(req.url ?? ""), socketChannel(socket)));
	const client = webObjects(opens);
	const a = client.view(profile, "A"),
		b = client.view(profile, "B");
	expect(opens).not.toHaveBeenCalled();
	const first = a.subscribe(() => {}),
		second = b.subscribe(() => {});
	try {
		await expect.poll(() => a.getSnapshot()).toMatchObject({ value: "/initialA" });
		expect(opens).toHaveBeenCalledOnce();
		for (const socket of server.clients) socket.send("invalid JSON from stale host");
		await expect.poll(() => b.getSnapshot(), { timeout: 4000 }).toEqual({ status: "ready", value: "/resumeB" });
		expect(opens).toHaveBeenCalledTimes(2);
		first();
		expect(server.clients.size).toBe(1);
		second();
		await expect.poll(() => server.clients.size).toBe(0);
	} finally {
		first();
		second();
		client.close();
		await host.close();
		for (const socket of server.clients) socket.terminate();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

it("detaches synchronous fallback subscriptions even if a listener closes the view immediately", () => {
	let disconnected = () => {};
	const client = new ObjectClient((_, lost) => {
		disconnected = lost;
		return () => {};
	});
	const cleanup = vi.fn();
	const view = client.view(profile, "one", {
		fallback: () => ({
			getSnapshot: () => ({ status: "ready", value: "web" }),
			subscribe(listener) {
				listener();
				return cleanup;
			},
			refresh: async () => {},
			call: openHttpObject(profile, async () => null, "/profile").call,
		}),
	});
	const stop = view.subscribe(() => stop());
	disconnected();
	expect(view.getSnapshot().status).toBe("loading");
	expect(cleanup).toHaveBeenCalledOnce();
});
it("does not deliver a late HTTP response into a replacement session", async () => {
	const client = new ObjectClient((_, lost) => {
		lost();
		return () => {};
	});
	const pending = Promise.withResolvers<null>();
	const view = client.view(profile, "one", {
		fallback: () => ({
			getSnapshot: () => ({ status: "ready", value: "before" }),
			subscribe: () => () => {},
			refresh: async () => {},
			call: openHttpObject(profile, () => pending.promise, "/profile").call,
		}),
	});
	const stop = view.subscribe(() => {});
	const writing = view.call("rename", "change");
	client.close();
	pending.resolve(null);
	await expect(writing).rejects.toThrow();
	expect(view.getSnapshot().status).toBe("unavailable");
	stop();
});

it("replaces a silent socket without waiting for TCP close, keeping each heartbeat out of object frames", async () => {
	const { webObjects } = await import("@tome/kit/web");
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw Error("No port");
	const host = new ObjectHost([
		provideObject<typeof profile, string>(profile, {
			allow: () => true,
			open: ({ principal }) => ({ read: () => principal, methods: { rename: () => null } }),
		}),
	]);
	server.on("connection", (ws, req) => serveObjects(host.connect(req.url ?? ""), socketChannel(ws)));
	const socket = new WebSocket(`ws://127.0.0.1:${address.port}/member`);
	await once(socket, "open");
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	const open = vi.fn((refresh: boolean) => (refresh ? undefined : socket));
	const close = vi.spyOn(socket, "close").mockImplementation(() => {});
	const client = webObjects(open, { heartbeat: true });
	const view = client.view(profile, "first");
	const ready = Promise.withResolvers<void>();
	const remove = view.subscribe(() => {
		if (view.getSnapshot().status === "ready") ready.resolve();
	});
	try {
		await ready.promise;
		await vi.advanceTimersByTimeAsync(25_000);
		socket.dispatchEvent(new MessageEvent("message", { data: '{"heartbeat":1}' }));
		await vi.advanceTimersByTimeAsync(49_999);
		expect(view.getSnapshot()).toMatchObject({ status: "ready", value: "/member" });
		await vi.advanceTimersByTimeAsync(1);
		expect(open).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));
		expect(close).toHaveBeenCalled();
		expect(view.getSnapshot().status).toBe("unavailable");
	} finally {
		remove();
		client.close();
		vi.useRealTimers();
		close.mockRestore();
		for (const peer of server.clients) peer.terminate();
		await host.close();
		server.close();
	}
});

it("drops pending calls and closes a real socket on invalid input or backpressure", async () => {
	const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("No port");
	try {
		for (const invalid of [new Uint8Array([1]), "★".repeat(64), undefined]) {
			const ws = new WebSocket(`ws://127.0.0.1:${address.port}`);
			expect(() => socketChannel(ws)).toThrow(/open/i);
			await once(ws, "open");
			expect(() => socketChannel(ws, { maxBytes: -1 })).toThrow(RangeError);
			const link = connectObjects(socketChannel(ws, { maxBytes: 128 }));
			const pending = link.call({ op: "open", type: "profile", version: 1, key: invalid ? "id" : "x".repeat(160) });
			if (invalid) for (const client of server.clients) client.send(invalid);
			await expect(pending).rejects.toThrow();
			expect(link.signal.aborted).toBe(true);
			await expect.poll(() => server.clients.size).toBe(0);
		}
	} finally {
		for (const client of server.clients) client.terminate();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

it("drops a fallback that could not start listening before it can receive commands", async () => {
	const client = new ObjectClient((_, lost) => {
		lost();
		return () => {};
	});
	const writes = vi.fn(async () => null);
	const view = client.view(profile, "one", {
		fallback: () => ({
			getSnapshot: () => ({ status: "ready", value: "stale" }),
			subscribe() {
				throw Error("could not start");
			},
			refresh: async () => {},
			call: openHttpObject(profile, writes, "/one").call,
		}),
	});
	const off = view.subscribe(() => {});
	try {
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		await expect(view.call("rename", "bad")).rejects.toThrow("Object unavailable");
		expect(writes).not.toHaveBeenCalled();
	} finally {
		off();
		client.close();
	}
});
it("replaces a late failure from a former connection with a generic error", async () => {
	const lost = Promise.withResolvers<never>();
	const client = new ObjectClient((_, fallback) => {
		fallback();
		return () => {};
	});
	const view = client.view(profile, "one", {
		fallback: () => ({
			getSnapshot: () => ({ status: "ready", value: "text" }),
			subscribe: () => () => {},
			refresh: async () => {},
			call: openHttpObject(profile, () => lost.promise, "/one").call,
		}),
	});
	const off = view.subscribe(() => {});
	const pending = view.call("rename", "ok");
	client.close();
	lost.reject(Error("private failed operation"));
	await expect(pending).rejects.toThrow("Object unavailable");
	off();
});

it("keeps one lease for several listeners and retries a denied read only on request", async () => {
	let allow = false;
	const reads = vi.fn(() => "current");
	const service = provideObject(profile, {
		allow: () => allow,
		open: () => ({ read: reads, methods: { rename: () => null } }),
	});
	const host = new ObjectHost([service]);
	const client = new ObjectClient();
	const link = host.connect(null);
	const view = client.view(profile, "one");
	await view.refresh();
	client.connect(link);
	const first = view.subscribe(() => {});
	const second = view.subscribe(() => {});
	try {
		await view.refresh();
		expect(view.getSnapshot().status).toBe("unavailable");
		allow = true;
		await view.refresh();
		expect(view.getSnapshot()).toMatchObject({ value: "current" });
		first();
		client.connect(link);
		expect(reads).toHaveBeenCalledOnce();
		await view.refresh();
		expect(reads).toHaveBeenCalledTimes(2);
		allow = false;
		await view.refresh();
		expect(view.getSnapshot().status).toBe("unavailable");
		allow = true;
		await view.refresh();
		expect(view.getSnapshot().status).toBe("ready");
	} finally {
		first();
		second();
		client.close();
		await host.close();
	}
});
it("ignores callbacks from an already detached fallback", async () => {
	let late = () => {};
	const refresh = vi.fn(async () => {});
	const client = new ObjectClient((_, lost) => {
		lost();
		return () => {};
	});
	const view = client.view(profile, "one", {
		fallback: () => ({
			getSnapshot: () => ({ status: "ready", value: "cached" }),
			subscribe(listener) {
				late = listener;
				return () => {};
			},
			refresh,
			call: openHttpObject(profile, async () => null, "/one").call,
		}),
	});
	const stop = view.subscribe(() => {});
	await view.refresh();
	expect(refresh).toHaveBeenCalledOnce();
	stop();
	late();
	expect(view.getSnapshot().status).toBe("loading");
});
it("stops a transport closed by its own startup callback and ignores later disconnects", () => {
	const stop = vi.fn();
	const client = new ObjectClient((_, lost) => {
		client.close();
		lost();
		return stop;
	});
	const view = client.view(profile, "one");
	const off = view.subscribe(() => {});
	expect(stop).toHaveBeenCalledOnce();
	expect(view.getSnapshot().status).toBe("unavailable");
	off();
});
it("detaches a view at every stage of opening without publishing a late snapshot", async () => {
	const host = new ObjectHost([
		provideObject(profile, {
			allow: () => true,
			open: () => ({ read: () => "private", methods: { rename: () => null } }),
		}),
	]);
	const client = new ObjectClient();
	const link = host.connect(null);
	client.connect(link);
	const view = client.view(profile, "one");
	try {
		for (let step = 0; step < 50; step++) {
			const stop = view.subscribe(() => {});
			const opening = view.refresh();
			for (let i = 0; i < step; i++) await Promise.resolve();
			stop();
			await opening;
			expect(view.getSnapshot().status).toBe("loading");
		}
	} finally {
		client.close();
		await host.close();
	}
});

it("passes cancellation to an HTTP object change and drops a late result", async () => {
	const response = Promise.withResolvers<null>();
	let sent: RequestInit | undefined;
	const view = openHttpObject(
		profile,
		async (_path, request) => {
			sent = request;
			return response.promise;
		},
		"/profile",
	);
	const stop = new AbortController();
	const pending = view.call("rename", "unused", { signal: stop.signal });
	stop.abort(Error("cancel rename"));
	const outcome = await Promise.race([
		pending.catch((error: unknown) => error),
		new Promise((resolve) => setImmediate(() => resolve("still waiting"))),
	]);
	response.resolve(null);
	expect(outcome).toBe(stop.signal.reason);
	expect(sent?.signal?.aborted).toBe(true);
});

it("cancels a pending HTTP fallback change on sign-out", async () => {
	const client = new ObjectClient((_, lost) => {
		lost();
		return () => {};
	});
	const response = Promise.withResolvers<null>();
	let request: RequestInit | undefined;
	const view = client.view(profile, "one", {
		fallback: () =>
			openHttpObject(
				profile,
				async (_path, init) => {
					if (init?.method !== "POST") return { kind: "snapshot", token: "one", value: "public" };
					request = init;
					return response.promise;
				},
				"/profile",
			),
	});
	const off = view.subscribe(() => {});
	try {
		await view.refresh();
		const writing = view.call("rename", "withdrawn");
		client.close();
		const outcome = await Promise.race([
			writing.catch((error: unknown) => error),
			new Promise((resolve) => setImmediate(() => resolve("still waiting"))),
		]);
		expect(outcome).toBeInstanceOf(Error);
		expect(request?.signal?.aborted).toBe(true);
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
	} finally {
		response.resolve(null);
		off();
		client.close();
	}
});
