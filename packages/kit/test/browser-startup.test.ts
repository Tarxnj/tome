import { once } from "node:events";
import { setImmediate as tick } from "node:timers/promises";
import { WebSocketServer } from "ws";
import { Type } from "typebox";
import { defineObject } from "@tome/kit/objects";
import { expect, it, vi, onTestFinished } from "vitest";
import { startWebApplication, webObjects, type WebSession } from "@tome/kit/web";

const page = Type.Object({ user: Type.String() });
function fixture() {
	const events = new EventTarget();
	const media = Object.assign(new EventTarget(), { matches: false });
	const reload = vi.fn();
	const device = { languages: ["en-CA"], onLine: true };
	vi.stubGlobal("navigator", device);
	vi.stubGlobal("window", Object.assign(events, { location: { reload }, matchMedia: () => media }));
	vi.stubGlobal("document", { getElementById: () => ({ textContent: JSON.stringify({ user: "Ada" }) }) });
	onTestFinished(() => {
		vi.unstubAllGlobals();
	});
	return { events, media, reload, device };
}

it("releases preference listeners without opening a connection when mounting fails", () => {
	const { media, events } = fixture();
	const open = vi.fn();
	const stopped = vi.fn();
	const detach = vi.spyOn(media, "removeEventListener");
	expect(() =>
		startWebApplication({
			schema: page,
			account: (data) => data.user,
			build: "one",
			languages: ["en"],
			open,
			mount(session) {
				session.signal.addEventListener("abort", stopped);
				throw Error("Cannot render");
			},
		}),
	).toThrow("Cannot render");
	events.dispatchEvent(new Event("online"));
	expect(open).not.toHaveBeenCalled();
	expect(stopped).toHaveBeenCalledOnce();
	expect(detach).toHaveBeenCalledWith("change", expect.any(Function));
});

it("starts the local shell before the session, follows appearance, and presents updates for review", async () => {
	const { events, media, reload, device } = fixture();
	const sockets = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(sockets, "listening");
	const address = sockets.address();
	if (typeof address === "string" || !address) throw Error("No test port");
	const url = `ws://127.0.0.1:${address.port}`;
	const mounted = vi.fn(),
		dispose = vi.fn(),
		changed = vi.fn();
	const attempts: boolean[] = [];
	let account = "Ada",
		version = "1";
	const host = startWebApplication({
		schema: page,
		account: (data) => data.user,
		build: "1",
		languages: ["en", "fr"],
		mount(session) {
			mounted(session.page, session.connection.getSnapshot());
			return dispose;
		},
		open({ refresh }) {
			attempts.push(refresh);
			return { account, build: version, socket: new WebSocket(url) };
		},
		onAccountChange: changed,
	});
	onTestFinished(async () => {
		host.close();
		for (const socket of sockets.clients) socket.terminate();
		await new Promise<void>((resolve) => sockets.close(() => resolve()));
	});
	expect(mounted).toHaveBeenCalledWith({ user: "Ada" }, "connecting");
	await vi.waitFor(() => expect(host.connection.getSnapshot()).toBe("online"));
	expect(host.update.getSnapshot()).toBeNull();
	expect(host.applyUpdate()).toBe(false);
	expect(host.language.getSnapshot()).toBe("en");
	expect(host.scheme.getSnapshot()).toBe("light");
	device.languages = ["fr-CA"];
	events.dispatchEvent(new Event("languagechange"));
	media.matches = true;
	media.dispatchEvent(new Event("change"));
	expect(host.language.getSnapshot()).toBe("fr");
	expect(host.scheme.getSnapshot()).toBe("dark");
	version = "2";
	for (const socket of sockets.clients) socket.terminate();
	await vi.waitFor(() => expect(host.update.getSnapshot()).toBe("2"), { timeout: 2500 });
	expect(attempts).toEqual([false, true]);
	expect(reload).not.toHaveBeenCalled();
	expect(host.applyUpdate()).toBe(true);
	expect(reload).toHaveBeenCalledOnce();
	events.dispatchEvent(new Event("offline"));
	expect(host.connection.getSnapshot()).toBe("offline");
	account = "Lin";
	events.dispatchEvent(new Event("online"));
	await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
	expect(host.signal.aborted).toBe(true);
	expect(host.connection.getSnapshot()).toBe("closed");
	expect(host.update.getSnapshot()).toBeNull();
	expect(dispose).toHaveBeenCalledOnce();
	expect(attempts).toEqual([false, true, true]);
	host.close();
	events.dispatchEvent(new Event("online"));
	media.matches = false;
	media.dispatchEvent(new Event("change"));
	expect(host.scheme.getSnapshot()).toBe("dark");
	expect(dispose).toHaveBeenCalledOnce();
});

it("clears a late connection after sign-out and never mounts invalid startup data", async () => {
	const { device, events } = fixture();
	device.onLine = false;
	const ready = Promise.withResolvers<{ account: string; build: string; socket: WebSocket }>();
	const mount = vi.fn((_ctx: WebSession<{ user: string }>) => () => {});
	const open = vi.fn(() => ready.promise);
	const options = {
		schema: page,
		account: (data: { user: string }) => data.user,
		build: "abc",
		languages: ["en"] as const,
		mount,
		open,
	};
	expect(() => startWebApplication({ ...options, build: "" })).toThrow(/account and build/);
	expect(() => startWebApplication({ ...options, account: () => "" })).toThrow(/account and build/);
	expect(() => startWebApplication({ ...options, element: null })).toThrow(/data/);
	expect(() => startWebApplication({ ...options, maxBytes: 0 })).toThrow(/socket message limit/);
	expect(() => webObjects(async () => undefined, { maxBytes: 1.5 })).toThrow(/socket message limit/);
	expect(mount).not.toHaveBeenCalled();
	const host = startWebApplication(options);
	expect(host.connection.getSnapshot()).toBe("offline");
	expect(open).not.toHaveBeenCalled();
	device.onLine = true;
	events.dispatchEvent(new Event("online"));
	expect(open).toHaveBeenCalledOnce();
	host.close();
	const socket = new WebSocket("ws://127.0.0.1:1");
	const close = vi.spyOn(socket, "close");
	ready.resolve({ account: "Ada", build: "abc", socket });
	await tick();
	expect(close).toHaveBeenCalledOnce();
	expect(host.connection.getSnapshot()).toBe("closed");
});

it("resamples device preferences on a restored page even when still offline", () => {
	const { events, media, device } = fixture();
	device.onLine = false;
	const open = vi.fn(() => undefined);
	const host = startWebApplication({
		schema: page,
		account: (data) => data.user,
		build: "1",
		languages: ["en", "fr"],
		mount: () => () => {},
		open,
	});
	try {
		events.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
		device.languages = ["fr-CA"];
		media.matches = true;
		events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
		expect(host.language.getSnapshot()).toBe("fr");
		expect(host.scheme.getSnapshot()).toBe("dark");
		expect(host.connection.getSnapshot()).toBe("offline");
		expect(open).not.toHaveBeenCalled();
	} finally {
		host.close();
	}
});

it("retires attempts if the page goes offline during authentication or closes in a connection listener", async () => {
	const { device, events } = fixture();
	device.onLine = false;
	const attempts: AbortSignal[] = [];
	const show = (persisted: boolean) => events.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
	const host = startWebApplication({
		schema: page,
		account: (data) => data.user,
		build: "abc",
		languages: ["en"],
		mount: () => () => {},
		open({ signal }) {
			attempts.push(signal);
			if (attempts.length === 1) events.dispatchEvent(new Event("offline"));
			return undefined;
		},
	});
	try {
		device.onLine = true;
		show(false);
		expect(attempts).toHaveLength(0);
		show(true);
		await tick();
		expect(host.connection.getSnapshot()).toBe("offline");
		expect(attempts[0]?.aborted).toBe(true);
		events.dispatchEvent(new Event("online"));
		events.dispatchEvent(new Event("online"));
		await tick();
		expect(attempts).toHaveLength(2);
		expect(host.connection.getSnapshot()).toBe("reconnecting");
		events.dispatchEvent(new Event("offline"));
		const stop = host.connection.subscribe(() => {
			if (host.connection.getSnapshot() === "reconnecting") events.dispatchEvent(new Event("pagehide"));
		});
		events.dispatchEvent(new Event("online"));
		stop();
		expect(host.connection.getSnapshot()).toBe("closed");
		expect(attempts).toHaveLength(2);
	} finally {
		host.close();
	}
});

it.each(["loading", "online", "unavailable"])("retires the session when a %s listener signs out", async (phase) => {
	const { events } = fixture();
	const signOut = () => events.dispatchEvent(new Event("pagehide"));
	const resource = defineObject({
		name: "account",
		version: 1,
		key: Type.String(),
		view: Type.String(),
		methods: {},
		events: { change: { value: Type.String() } },
	});
	vi.stubGlobal(
		"WebSocket",
		class extends EventTarget {
			readyState = 1;
			bufferedAmount = 0;
			send() {}
			close() {
				this.readyState = 3;
			}
		},
	);
	const socket = new WebSocket("wss://local.invalid");
	const updates: (string | null)[] = [];
	const host = startWebApplication({
		schema: page,
		account: (data) => data.user,
		build: "1",
		languages: ["en"],
		mount(session) {
			const stopUpdates = session.update.subscribe(() => updates.push(session.update.getSnapshot()));
			const stopConnection = session.connection.subscribe(() => {
				if (phase === "online" && session.connection.getSnapshot() === "online") signOut();
			});
			let connected = false;
			const stopEvents = session.objects.on(
				resource,
				"Ada",
				"change",
				() => {},
				(status) => {
					if (status === "loading") connected = true;
					if (connected && phase === status) signOut();
				},
			);
			return () => {
				stopEvents();
				stopConnection();
				stopUpdates();
			};
		},
		open: () => ({ account: "Ada", build: "2", socket }),
	});
	try {
		await tick();
		if (phase === "unavailable") {
			expect(host.connection.getSnapshot()).toBe("online");
			if (!socket.onclose) throw new Error("Missing socket close handler");
			Reflect.apply(socket.onclose, socket, []);
		}
		await tick();
		expect(host.connection.getSnapshot()).toBe("closed");
		expect(host.update.getSnapshot()).toBeNull();
		expect(updates).toEqual(phase === "unavailable" ? ["2", null] : []);
		expect(socket.readyState).toBe(3);
	} finally {
		host.close();
	}
});
