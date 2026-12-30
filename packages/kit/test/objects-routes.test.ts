import { setImmediate as nextTurn } from "node:timers/promises";
import { Type } from "typebox";
import { it, expect } from "vitest";
import { defineObject, ObjectRoutes, provideObject, ObjectHost, ObjectClient, openObject } from "@tome/kit/objects";
import { objectLink, socketLink } from "./fixtures/object-link.ts";

const draft = defineObject({
	name: "draft",
	host: "worker",
	version: 1,
	key: Type.Object({ machine: Type.String(), id: Type.String() }),
	view: Type.String(),
	methods: { change: { input: Type.String(), result: Type.String() } },
	fields: { value: { value: Type.String() } },
	events: { saved: { value: Type.String() } },
});
const key = { machine: "pc", id: "project" };
function source(label: string, beforeWrite?: () => Promise<void>) {
	const listeners = new Set<(item: string) => void>();
	let writes = 0;
	let value = label;
	const host = new ObjectHost([
		provideObject<typeof draft, string>(draft, {
			allow: ({ principal, action, key }) => key.id === "project" && (action === "read" || principal === "owner"),
			open: () => ({
				read: () => value,
				fields: { value: () => value },
				events: {
					saved(emit) {
						listeners.add(emit);
						return () => listeners.delete(emit);
					},
				},
				methods: {
					async change(text) {
						writes++;
						await beforeWrite?.();
						value = text;
						for (const listener of listeners) listener(text);
						return value;
					},
				},
			}),
		}),
	]);
	return { host, listeners, writes: () => writes };
}
it("selects a live machine, intersects both policies and releases member subscriptions", async () => {
	const pc = source("A");
	const laptop = source("B");
	const routes = new ObjectRoutes<string>();
	const opened: string[] = [];
	for (const [machine, origin] of [
		["pc", pc],
		["laptop", laptop],
	] as const)
		routes.register("worker", machine, ({ principal, signal }) => {
			opened.push(machine);
			return origin.host.connect(principal, { signal });
		});
	const gateway = new ObjectHost([
		routes.route(draft, { address: ({ key }) => key.machine, allow: ({ principal }) => principal !== "blocked" }),
	]);
	const client = new ObjectClient();
	client.connect(gateway.connect("owner"));
	const field = client.field(draft, key, "value");
	const received: string[] = [];
	const off = field.subscribe(() => {});
	const detach = client.on(draft, key, "saved", (value) => received.push(value));
	try {
		await expect.poll(() => field.getSnapshot()).toMatchObject({ value: "A" });
		await expect.poll(() => pc.listeners.size).toBe(1);
		const view = await openObject(gateway.connect("owner"), draft, key);
		expect(await view.call("change", "yes")).toBe("yes");
		await expect.poll(() => received).toEqual(["yes"]);
		await expect.poll(() => field.getSnapshot()).toMatchObject({ value: "yes" });
		const foreign = await openObject(gateway.connect("guest"), draft, { ...key, machine: "laptop" });
		expect(foreign.getSnapshot()).toMatchObject({ value: "B" });
		await expect(foreign.call("change", "no")).rejects.toThrow("unavailable");
		expect(laptop.writes()).toBe(0);
		const count = opened.length;
		await expect(openObject(gateway.connect("blocked"), draft, key)).rejects.toThrow();
		await expect(openObject(gateway.connect("owner"), draft, { ...key, machine: "unknown" })).rejects.toThrow();
		expect(opened).toHaveLength(count);
		detach();
		await expect.poll(() => pc.listeners.size).toBe(0);
		off();
		await expect.poll(() => pc.host.presence(draft, key, String).getSnapshot().length).toBe(1);
		routes.close();
		await expect.poll(() => view.getSnapshot().status).toBe("unavailable");
	} finally {
		client.close();
		await gateway.close();
		await laptop.host.close();
		await pc.host.close();
	}
});
it("drops a pending result on machine loss and opens a new lease without retrying the write", async () => {
	const writing = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const first = source("old", async () => {
		writing.resolve();
		await finish.promise;
	});
	const second = source("new");
	const routes = new ObjectRoutes<string>();
	const remove = routes.register("worker", "pc", ({ principal }) => first.host.connect(principal));
	expect(() => routes.register("worker", "pc", () => first.host.connect("guest"))).toThrow();
	const host = new ObjectHost([routes.route(draft, { address: ({ key }) => key.machine, allow: () => true })]);
	const client = new ObjectClient();
	client.connect(host.connect("owner"));
	const view = client.view(draft, key);
	const dispose = view.subscribe(() => {});
	try {
		await expect.poll(() => view.getSnapshot()).toMatchObject({ value: "old" });
		const rejected = expect(view.call("change", "save")).rejects.toThrow();
		await writing.promise;
		remove();
		routes.register("worker", "pc", ({ principal }) => second.host.connect(principal));
		remove();
		await rejected;
		expect(view.getSnapshot().status).toBe("unavailable");
		await view.refresh();
		expect(view.getSnapshot()).toMatchObject({ value: "new" });
		finish.resolve();
		expect(first.writes()).toBe(1);
		expect(second.writes()).toBe(0);
	} finally {
		finish.resolve();
		dispose();
		client.close();
		routes.close();
		await host.close();
		await first.host.close();
		await second.host.close();
	}
});
it("closes a late connection even when the connector ignores its abort signal", async () => {
	const origin = source("old");
	const routes = new ObjectRoutes<string>();
	const delayed = Promise.withResolvers<void>();
	const started = Promise.withResolvers<void>();
	const link = origin.host.connect("owner");
	const remove = routes.register("worker", "pc", async () => {
		started.resolve();
		await delayed.promise;
		return link;
	});
	const host = new ObjectHost([routes.route(draft, { address: () => "pc", allow: () => true })]);
	try {
		const pending = expect(openObject(host.connect("owner"), draft, key)).rejects.toThrow();
		await started.promise;
		remove();
		await pending;
		delayed.resolve();
		await expect.poll(() => link.signal.aborted).toBe(true);
	} finally {
		delayed.resolve();
		routes.close();
		await host.close();
		await origin.host.close();
	}
});

it("closes a dedicated route after the destination refuses admission while the gateway lease remains open", async () => {
	const signals: AbortSignal[] = [];
	const routes = new ObjectRoutes<string>();
	const origin = source("hidden");
	routes.register("worker", "pc", ({ principal }) => {
		const link = origin.host.connect(principal);
		signals.push(link.signal);
		return link;
	});
	const gateway = new ObjectHost([routes.route(draft, { allow: () => true, address: () => "pc" })]);
	const client = gateway.connect("guest");
	try {
		const handle = await client.call({ op: "open", type: draft.name, version: 1, key: { ...key, id: "unknown" } });
		if (typeof handle !== "string") throw Error("No handle");
		await expect(client.call({ op: "read", key: handle })).rejects.toThrow();
		expect(signals).toHaveLength(1);
		expect(signals[0]?.aborted).toBe(true);
		expect(client.signal.aborted).toBe(false);
	} finally {
		await gateway.close();
		routes.close();
		await origin.host.close();
	}
});

it("pauses one destination until every caller resumes it and ignores stale resumes", async () => {
	const origin = source("available");
	const routes = new ObjectRoutes<string>();
	let opened = 0;
	const connect = () => {
		opened++;
		return origin.host.connect("owner");
	};
	const remove = routes.register("worker", "pc", connect);
	routes.register("worker", "laptop", connect);
	const host = new ObjectHost([routes.route(draft, { address: ({ key }) => key.machine, allow: () => true })]);
	const client = new ObjectClient();
	client.connect(host.connect("owner"));
	const pc = client.view(draft, key);
	const laptop = client.view(draft, { ...key, machine: "laptop" });
	const detach = [pc.subscribe(() => {}), laptop.subscribe(() => {})];
	try {
		await Promise.all([pc.refresh(), laptop.refresh()]);
		expect(opened).toBe(2);
		const resume = routes.pause("worker", "pc");
		const ready = routes.pause("worker", "pc");
		expect(pc.getSnapshot().status).toBe("unavailable");
		expect(laptop.getSnapshot().status).toBe("ready");
		resume();
		resume();
		await pc.refresh();
		expect(pc.getSnapshot().status).toBe("unavailable");
		expect(opened).toBe(2);
		ready();
		await pc.refresh();
		expect(pc.getSnapshot().status).toBe("ready");
		expect(opened).toBe(3);
		const stale = routes.pause("worker", "pc");
		remove();
		expect(() => routes.pause("worker", "pc")).toThrow();
		routes.register("worker", "pc", connect);
		const resumeNew = routes.pause("worker", "pc");
		stale();
		remove();
		await pc.refresh();
		expect(pc.getSnapshot().status).toBe("unavailable");
		resumeNew();
		await pc.refresh();
		expect(pc.getSnapshot().status).toBe("ready");
		expect(opened).toBe(4);
	} finally {
		for (const off of detach) off();
		client.close();
		routes.close();
		await host.close();
		await origin.host.close();
	}
});

it("reauthenticates mounted views, fields and events after a pause without replaying the interrupted write", async () => {
	const writing = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const first = source("old", async () => {
		writing.resolve();
		await finish.promise;
	});
	const second = source("new");
	let destination = first;
	const users = new Set(["guest", "owner"]);
	const logins: string[] = [];
	const routes = new ObjectRoutes<string>();
	routes.register("worker", "pc", ({ principal }) => {
		logins.push(principal);
		return objectLink(destination.host, principal);
	});
	const gateway = new ObjectHost([
		routes.route(draft, {
			address: () => "pc",
			allow: ({ principal }) => users.has(principal),
			refreshOnResume: true,
		}),
	]);
	const owner = new ObjectClient();
	const guest = new ObjectClient();
	const socket = await socketLink(gateway, "owner");
	owner.connect(socket.link);
	guest.connect(objectLink(gateway, "guest"));
	const main = owner.view(draft, key);
	const field = owner.field(draft, key, "value");
	const visitor = guest.view(draft, key);
	const events: string[] = [];
	const status: string[] = [];
	const off = [main, field, visitor].map((view) => view.subscribe(() => {}));
	off.push(
		owner.on(
			draft,
			key,
			"saved",
			(text) => events.push(text),
			(value) => status.push(value),
		),
	);
	try {
		await Promise.all([main.refresh(), field.refresh(), visitor.refresh()]);
		await expect.poll(() => status.at(-1)).toBe("ready");
		expect(logins.toSorted()).toEqual(["guest", "owner"]);
		const handle = await socket.link.call({ op: "open", type: draft.name, version: 1, key });
		if (typeof handle !== "string") throw Error("Missing lease");
		const pending = expect(main.call("change", "uncertain")).rejects.toThrow();
		await writing.promise;
		const resume = routes.pause("worker", "pc");
		await pending;
		for (const view of [main, field, visitor])
			await expect.poll(() => view.getSnapshot()).toEqual({ status: "unavailable" });
		await expect.poll(() => status.at(-1)).toBe("unavailable");
		await field.refresh();
		await expect(main.call("change", "during outage")).rejects.toThrow();
		await expect(socket.link.call({ op: "read", key: handle })).rejects.toThrow();
		await expect(
			socket.link.call({ op: "change", key: handle, input: { method: "change", input: "queued" } }),
		).rejects.toThrow();
		destination = second;
		users.delete("guest");
		resume();
		await expect.poll(() => main.getSnapshot()).toEqual({ status: "ready", value: "new" });
		await expect.poll(() => field.getSnapshot()).toEqual({ status: "ready", value: "new" });
		await expect.poll(() => status.at(-1)).toBe("ready");
		expect(visitor.getSnapshot()).toEqual({ status: "unavailable" });
		expect(logins).toHaveLength(3);
		expect(logins.at(-1)).toBe("owner");
		await expect(socket.link.call({ op: "read", key: handle })).resolves.toMatchObject({
			kind: "snapshot",
			value: "new",
		});
		await socket.link.call({ op: "release", key: handle });
		expect(first.writes()).toBe(1);
		expect(second.writes()).toBe(0);
		finish.resolve();
		await expect(main.call("change", "intentional")).resolves.toBe("intentional");
		await expect.poll(() => events).toEqual(["intentional"]);
		expect(second.writes()).toBe(1);
	} finally {
		finish.resolve();
		for (const stop of off) stop();
		guest.close();
		owner.close();
		await socket.close();
		routes.close();
		await gateway.close();
		await first.host.close();
		await second.host.close();
	}
});

function resumableRoute(origin: ObjectHost<string>) {
	const routes = new ObjectRoutes<string>();
	routes.register("worker", "pc", ({ principal }) => objectLink(origin, principal));
	const gateway = new ObjectHost([
		routes.route(draft, { address: () => "pc", allow: () => true, refreshOnResume: true }),
	]);
	const client = new ObjectClient();
	const link = objectLink(gateway, "owner");
	return {
		client,
		link,
		pause: () => routes.pause("worker", "pc"),
		async close() {
			client.close();
			routes.close();
			await gateway.close();
			await origin.close();
		},
	};
}

it.each(["view", "field"])("restores a mounted %s paused during its first read", async (kind) => {
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<string>();
	let reads = 0;
	const read = () => {
		if (++reads > 1) return "current";
		started.resolve();
		return finish.promise;
	};
	const origin = new ObjectHost([
		provideObject<typeof draft, string>(draft, {
			allow: () => true,
			open: () => ({ read, fields: { value: read }, methods: { change: (text) => text } }),
		}),
	]);
	const { client, link, pause, close } = resumableRoute(origin);
	client.connect(link);
	const view = kind === "view" ? client.view(draft, key) : client.field(draft, key, "value");
	const off = view.subscribe(() => {});
	try {
		await started.promise;
		const resume = pause();
		await nextTurn();
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		await view.refresh();
		resume();
		await nextTurn();
		expect(view.getSnapshot()).toEqual({ status: "ready", value: "current" });
		finish.resolve("old");
		await nextTurn();
		expect(view.getSnapshot()).toEqual({ status: "ready", value: "current" });
	} finally {
		finish.resolve("old");
		off();
		await close();
	}
});

it.each(["event", "view", "field"])("restores %s subscriptions paused between the grant and setup", async (kind) => {
	const sourceHost = source("old");
	const { client, link, pause, close } = resumableRoute(sourceHost.host);
	const held = await openObject(link, draft, key);
	const paused = Promise.withResolvers<() => void>();
	client.connect({
		...link,
		async call(request, signal) {
			const reply = await link.call(request, signal);
			if (request.op === "observe" || request.op === "open") paused.resolve(pause());
			return reply;
		},
	});
	const view = kind === "view" ? client.view(draft, key) : kind === "field" ? client.field(draft, key, "value") : null;
	const states: string[] = [];
	const events: string[] = [];
	const off = view
		? view.subscribe(() => states.push(view.getSnapshot().status))
		: client.on(
				draft,
				key,
				"saved",
				(value) => events.push(value),
				(status) => states.push(status),
			);
	try {
		const resume = await paused.promise;
		await nextTurn();
		expect(states.at(-1)).toBe("unavailable");
		resume();
		await nextTurn();
		expect(states.at(-1)).toBe("ready");
		await held.call("change", "current");
		await nextTurn();
		if (view) expect(view.getSnapshot()).toEqual({ status: "ready", value: "current" });
		else expect(events).toEqual(["current"]);
	} finally {
		off();
		await held.release();
		await close();
	}
});

it("restores an event subscription paused while its first listener is opening", async () => {
	const starting = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let attempts = 0;
	let releases = 0;
	const origin = new ObjectHost([
		provideObject<typeof draft, string>(draft, {
			allow: () => true,
			open: () => ({
				read: () => "draft",
				methods: { change: (text) => text },
				events: {
					async saved(emit) {
						if (++attempts === 1) {
							starting.resolve();
							await finish.promise;
							emit("stale");
						} else emit("current");
						return () => releases++;
					},
				},
			}),
		}),
	]);
	const { client, link, pause, close } = resumableRoute(origin);
	client.connect(link);
	const events: string[] = [];
	const states: string[] = [];
	const off = client.on(
		draft,
		key,
		"saved",
		(text) => events.push(text),
		(state) => states.push(state),
	);
	try {
		await starting.promise;
		const resume = pause();
		await nextTurn();
		expect(states).toEqual(["loading", "unavailable"]);
		resume();
		await nextTurn();
		expect(states).toEqual(["loading", "unavailable", "ready"]);
		finish.resolve();
		await nextTurn();
		expect(events).toEqual(["current"]);
		expect(releases).toBe(1);
	} finally {
		finish.resolve();
		off();
		await close();
	}
	expect(releases).toBe(2);
});

it("forgets paused observers on release, sign-out and removal before an address is reused", async () => {
	const pc = source("online");
	const routes = new ObjectRoutes<string>();
	let attempts = 0;
	const connect = () => {
		attempts++;
		return objectLink(pc.host, "owner");
	};
	const remove = routes.register("worker", "pc", connect);
	const gateway = new ObjectHost([
		routes.route(draft, {
			address: () => "pc",
			allow: () => true,
			refreshOnResume: true,
		}),
	]);
	const clients = ["first", "second", "third"].map((name) => {
		const client = new ObjectClient();
		client.connect(objectLink(gateway, name));
		const view = client.view(draft, key);
		return { client, view, stop: view.subscribe(() => {}) };
	});
	try {
		await Promise.all(clients.map(({ view }) => view.refresh()));
		const resume = routes.pause("worker", "pc");
		await expect.poll(() => clients.every(({ view }) => view.getSnapshot().status === "unavailable")).toBe(true);
		clients[0]?.stop();
		clients[1]?.client.close();
		await expect.poll(() => gateway.presence(draft, key, String).getSnapshot().length).toBe(1);
		remove();
		routes.register("worker", "pc", connect);
		resume();
		await expect.poll(() => gateway.presence(draft, key, String).getSnapshot().length).toBe(0);
		expect(attempts).toBe(3);
	} finally {
		for (const { client, stop } of clients) {
			stop();
			client.close();
		}
		routes.close();
		await gateway.close();
		await pc.host.close();
	}
});

it("forgets a paused snapshot immediately and starts a fresh read after a compatible gateway reload", async () => {
	const origin = source("online");
	const routes = new ObjectRoutes<string>();
	routes.register("worker", "pc", ({ principal }) => origin.host.connect(principal));
	const route = () => routes.route(draft, { address: () => "pc", allow: () => true, refreshOnResume: true });
	const gateway = new ObjectHost([route()]);
	const connection = gateway.connect("owner");
	const bases: (string | undefined)[] = [];
	try {
		const view = await openObject(
			{
				...connection,
				call(request, signal) {
					if (request.op === "read") bases.push(request.after);
					return connection.call(request, signal);
				},
			},
			draft,
			key,
		);
		const resume = routes.pause("worker", "pc");
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		expect(bases).toEqual([undefined]);
		await gateway.replace([route()]);
		expect(view.getSnapshot()).toEqual({ status: "unavailable" });
		resume();
		await expect.poll(() => view.getSnapshot()).toEqual({ status: "ready", value: "online" });
		expect(bases).toEqual([undefined, undefined]);
		await view.release();
	} finally {
		await gateway.close();
		routes.close();
		await origin.host.close();
	}
});

it("rejects empty and oversized addresses before creating a connection", () => {
	const routes = new ObjectRoutes<string>();
	const offline = () => {
		throw Error("No route");
	};
	for (const address of ["", "   ", "local\0worker", "x".repeat(1025)])
		expect(() => routes.register("worker", address, offline)).toThrow(/address/);
	expect(() => routes.register("remote device", "valid", offline)).toThrow(/address/);
});

it("authorizes the local key before mapping it into the selected host's namespace", async () => {
	const routes = new ObjectRoutes<string>();
	const pc = source("v1");
	const local = { machine: "office", id: "active" };
	const allow = ({ key }: { key: typeof local }) => key.id === local.id;
	const address = () => key.machine;
	const { host: _host, ...unroutable } = draft;
	expect(() => routes.route(defineObject(unroutable), { allow, address })).toThrow(/host kind/);
	routes.register("worker", key.machine, ({ principal }) => pc.host.connect(principal));
	const gateway = new ObjectHost([routes.route(draft, { address, allow, key: () => key })]);
	try {
		await expect(openObject(gateway.connect("owner"), draft, key)).rejects.toThrow();
		const view = await openObject(gateway.connect("owner"), draft, local);
		expect(view.getSnapshot()).toMatchObject({ value: "v1" });
		expect(await view.call("change", "v2")).toBe("v2");
		expect(pc.writes()).toBe(1);
		const guest = await openObject(gateway.connect("guest"), draft, local);
		await expect(guest.call("change", "denied")).rejects.toThrow("unavailable");
		expect(pc.writes()).toBe(1);
	} finally {
		await gateway.close();
		routes.close();
		await pc.host.close();
	}
});
