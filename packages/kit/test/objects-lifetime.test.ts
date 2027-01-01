import { Type } from "typebox";
import { it, expect, vi } from "vitest";
import { PluginHost } from "@tome/kit/host";
import { defineCatalog, type CatalogItem } from "@tome/kit/plugins";
import type { ReadableState } from "@tome/kit/state";
import { bindReact } from "@tome/kit/react";
import { createElement, useSyncExternalStore } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sampleProcess, serveProcessSamples, connectProcessSamples } from "@tome/kit/workers";
import {
	objectInbox,
	connectObjects,
	serveObjects,
	defineObject,
	provideObject,
	ObjectHost,
	ObjectClient,
	openObject,
	type ObjectLink,
} from "@tome/kit/objects";

const contract = defineObject({
	name: "example.item",
	version: 1,
	key: Type.Object({ id: Type.Integer(), tags: Type.Array(Type.String()) }),
	view: Type.String(),
	methods: {},
});
const item = { id: 1, tags: ["one"] };
const simple = provideObject(contract, { allow: () => true, open: () => ({ read: () => "one", methods: {} }) });

it("shares one worker read across inspectors and ends the channel when the worker closes", async () => {
	const send = vi.fn((frame: object) => server.receive(frame));
	const client = objectInbox(send);
	const server = objectInbox((frame) => client.receive(frame));
	const stop = serveProcessSamples(server);
	const connection = connectProcessSamples(client);
	expect(() => client.subscribe(() => {})).toThrow(/bound/);
	const signal = new AbortController().signal;
	const [a, b] = await Promise.all([connection.inspect(signal), connection.inspect(signal)]);
	expect(a).toEqual(b);
	expect(a.pid).toBe(sampleProcess().pid);
	expect(a.heap).toBeGreaterThan(0);
	expect(a.heapTotal).toBeGreaterThanOrEqual(a.heap);
	expect(a.external).toBeGreaterThan(0);
	expect(a).toMatchObject({ node: process.version, platform: process.platform, arch: process.arch });
	expect(
		send.mock.calls.filter(
			([m]) =>
				"request" in m &&
				m.request &&
				typeof m.request === "object" &&
				"op" in m.request &&
				m.request.op === "open",
		),
	).toHaveLength(1);
	expect(() => connection.inspect(AbortSignal.abort())).toThrow();
	stop();
	await expect(connection.inspect(signal)).rejects.toThrow();
	connection.close();
	client.close();
	server.close();
});
it("fails a broken or incompatible transport before it can publish a result", () => {
	const inbox = objectInbox(() => {});
	const host = new ObjectHost([]);
	const channel = host.connect(null);
	serveObjects(channel, inbox);
	inbox.receive({ seq: 1, kind: "invalid" });
	expect(channel.signal.aborted).toBe(true);
	const broken = host.connect(null);
	expect(() =>
		serveObjects(broken, {
			...inbox,
			subscribe() {
				throw Error("transport missing");
			},
		}),
	).toThrow("transport missing");
	expect(broken.signal.aborted).toBe(true);
	const rejected = objectInbox(() => {});
	const client = connectObjects(rejected);
	rejected.receive({ kind: "bad", seq: 1 });
	expect(client.signal.aborted).toBe(true);
	return host.close();
});
it("validates IDs and permits the same composite key in a different order", async () => {
	expect(() => defineCatalog(" ", Type.String())).toThrow();
	expect(() => defineObject({ ...contract, name: " " })).toThrow();
	expect(() =>
		defineObject({ ...contract, methods: { read: { input: Type.String(), result: Type.String() } } }),
	).toThrow();
	const damaged = { ...simple };
	Reflect.deleteProperty(damaged, "bind");
	expect(() => new ObjectHost([damaged])).toThrow();
	const close = vi.fn();
	const open = vi.fn(() => ({ read: () => "one", methods: {}, close }));
	const service = provideObject(contract, { open, allow: () => true });
	const host = new ObjectHost([service], { limit: 2 });
	try {
		const link = host.connect(null);
		const first = await openObject(link, contract, item);
		const second = await openObject(link, contract, { tags: ["one"], id: 1 });
		expect(open).toHaveBeenCalledOnce();
		await expect(openObject(link, contract, { ...item, id: 2 })).rejects.toThrow(/limit/i);
		expect(host.presence(contract, item, () => true).getSnapshot()).toHaveLength(1);
		await first.release();
		expect(close).not.toHaveBeenCalled();
		await second.release();
		expect(close).toHaveBeenCalledOnce();
	} finally {
		await host.close();
	}
});

it("ends an old observation when an access check fails and surfaces cleanup errors to the host", async () => {
	const fault = Error("policy unavailable");
	let permitted = true;
	const onError = vi.fn();
	const host = new ObjectHost(
		[
			provideObject(contract, {
				allow: () => {
					if (!permitted) throw fault;
					return true;
				},
				open: () => ({ read: () => "old", methods: {} }),
			}),
		],
		{ onError },
	);
	try {
		const link = host.connect(null);
		const active = await openObject(link, contract, item);
		permitted = false;
		host.invalidate(contract, item);
		await expect.poll(() => active.getSnapshot().status).toBe("unavailable");
		expect(onError).toHaveBeenCalledWith(fault);
	} finally {
		await host.close();
	}
});

it("releases a failed open, retries with a new activation and revokes on a failed rebind", async () => {
	let working = false;
	const problem = Error("missing");
	const onError = vi.fn();
	const host = new ObjectHost(
		[
			provideObject(contract, {
				allow: () => true,
				open: () => {
					if (!working) throw problem;
					return { read: () => "ok", methods: {} };
				},
			}),
		],
		{ onError, limit: 1 },
	);
	try {
		const link = host.connect(null);
		await expect(openObject(link, contract, item)).rejects.toThrow();
		working = true;
		const active = await openObject(link, contract, item);
		expect(active.getSnapshot()).toMatchObject({ value: "ok" });
		await host.replace([
			{
				...simple,
				bind() {
					throw problem;
				},
			},
		]);
		expect(active.getSnapshot().status).toBe("unavailable");
		expect(onError).toHaveBeenCalledWith(problem);
	} finally {
		await host.close();
	}
});

it("discards admission from a retired service before opening its first view", async () => {
	const checking = Promise.withResolvers<void>();
	const decision = Promise.withResolvers<boolean>();
	const open = vi.fn(() => ({ read: () => "old", methods: {} }));
	const previous = provideObject(contract, {
		allow() {
			checking.resolve();
			return decision.promise;
		},
		open,
	});
	const host = new ObjectHost([previous], { limit: 1 });
	try {
		const link = host.connect(null);
		const pending = openObject(link, contract, item);
		await checking.promise;
		await host.replace([simple]);
		decision.resolve(true);
		await expect(pending).rejects.toThrow();
		expect(open).not.toHaveBeenCalled();
		const current = await openObject(link, contract, item);
		expect(current.getSnapshot()).toEqual({ status: "ready", value: "one" });
		await current.release();
	} finally {
		decision.resolve(false);
		await host.close();
	}
});

it("returns a pending handle if the subscriber is cancelled during admission", async () => {
	const host = new ObjectHost([simple], { limit: 1 });
	const controller = new AbortController();
	try {
		const link = host.connect(null);
		const interrupted: ObjectLink = {
			...link,
			subscribe(fn) {
				controller.abort(Error("interrupted"));
				return link.subscribe(fn);
			},
		};
		await expect(openObject(interrupted, contract, item, { signal: controller.signal })).rejects.toThrow(
			"interrupted",
		);
		const fresh = await openObject(link, contract, item);
		expect(fresh.getSnapshot()).toEqual({ status: "ready", value: "one" });
	} finally {
		await host.close();
	}
});

it("shares an eager connection, stops once, and rejects a late session", async () => {
	const host = new ObjectHost([simple]);
	let accept: ((link: ObjectLink) => void) | undefined;
	const stop = vi.fn();
	const app = new ObjectClient((connected) => {
		accept = connected;
		connected(host.connect(null));
		return stop;
	});
	try {
		const view = app.view(contract, item);
		const off = view.subscribe(() => {});
		await expect.poll(() => view.getSnapshot()).toEqual({ status: "ready", value: "one" });
		off();
		const late = host.connect(null);
		accept?.(late);
		expect(late.signal.aborted).toBe(true);
		expect(stop).toHaveBeenCalledOnce();
		const offline = new ObjectClient(() => {
			throw Error("offline");
		});
		const failed = offline.view(contract, item, {
			fallback: () => {
				throw Error("unreachable");
			},
		});
		const done = failed.subscribe(() => {});
		expect(failed.getSnapshot().status).toBe("unavailable");
		done();
	} finally {
		await host.close();
	}
});

const { useSnapshot } = bindReact(useSyncExternalStore);
function Menu({ source }: { source: ReadableState<readonly CatalogItem<string>[]> }) {
	return createElement("span", null, useSnapshot(source)[0]?.value);
}

it("renders the registry and reports a service cleanup failure without keeping the host alive", async () => {
	const menu = defineCatalog("actions", Type.String());
	const host = new PluginHost<void, string>([
		{
			name: "viewer",
			start: () => ({
				contributions: [menu.item("editor", "Edit")],
				objects: [
					provideObject(contract, {
						allow: () => true,
						open: () => ({
							read: () => "ok",
							methods: {},
							close: () => {
								throw Error("cannot detach");
							},
						}),
					}),
				],
			}),
		},
	]);
	using warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	await host.start(undefined);
	try {
		const apps = host.catalog(menu);
		expect(renderToStaticMarkup(createElement(Menu, { source: apps }))).toBe("<span>Edit</span>");
		const ref = await openObject(host.connectObjects("owner"), contract, item);
		await ref.release();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("cannot detach"));
	} finally {
		await host.close();
	}
});

it("cleans up when the channel closes during service subscription", async () => {
	const stop = new AbortController();
	const host = new ObjectHost([]);
	const link = host.connect(null);
	try {
		const release = vi.fn();
		serveObjects(
			{
				...link,
				subscribe: () => {
					stop.abort();
					return release;
				},
			},
			{ signal: stop.signal, send() {}, subscribe: () => () => {} },
		);
		expect(release).toHaveBeenCalledOnce();
		expect(link.signal.aborted).toBe(true);
	} finally {
		await host.close();
	}
});

it("takes a new sample when every consumer of the last request has stopped waiting", async () => {
	const client = objectInbox((frame) => server.receive(frame));
	const held = Promise.withResolvers<object>();
	let hold = true;
	const server = objectInbox((frame) => {
		if (hold) held.resolve(frame);
		else client.receive(frame);
	});
	const stop = serveProcessSamples(server);
	const connection = connectProcessSamples(client);
	const first = new AbortController();
	try {
		const stalled = connection.inspect(first.signal);
		const reply = await held.promise;
		first.abort(Error("probe cancelled"));
		await expect(stalled).rejects.toThrow("probe cancelled");
		hold = false;
		const retry = connection.inspect(AbortSignal.timeout(1000));
		try {
			expect((await retry).pid).toEqual(process.pid);
		} finally {
			client.receive(reply);
		}
	} finally {
		connection.close();
		stop();
		client.close();
		server.close();
	}
});

it("cancels only the departing inspector when another viewer still needs the probe", async () => {
	const client = objectInbox((frame) => server.receive(frame));
	const server = objectInbox((frame) => client.receive(frame));
	const stop = serveProcessSamples(server);
	const connection = connectProcessSamples(client);
	const leave = new AbortController();
	try {
		const early = connection.inspect(leave.signal);
		const active = connection.inspect(new AbortController().signal);
		leave.abort(Error("viewer left"));
		await expect(early).rejects.toThrow("viewer left");
		expect((await active).pid).toBe(process.pid);
	} finally {
		connection.close();
		stop();
		client.close();
		server.close();
	}
});

it("settles probes across disconnects during acquisition, reading and release", async () => {
	const outcomes = new Set<string>();
	for (let turns = 0; turns < 32; turns++) {
		const client = objectInbox((frame) => server.receive(frame));
		let responses = 0;
		const server = objectInbox((frame) => {
			client.receive(frame);
			if (++responses === 2) {
				let remaining = turns;
				const end = () => {
					if (remaining-- > 0) queueMicrotask(end);
					else client.close();
				};
				end();
			}
		});
		const stop = serveProcessSamples(server);
		const connection = connectProcessSamples(client);
		try {
			const result = await connection.inspect(new AbortController().signal).catch((error: unknown) => {
				expect(error).toBeInstanceOf(Error);
				return undefined;
			});
			if (result) expect(result.pid).toBe(process.pid);
			outcomes.add(result ? "complete" : "closed");
		} finally {
			connection.close();
			stop();
			client.close();
			server.close();
		}
	}
	expect(outcomes).toEqual(new Set(["complete", "closed"]));
});

it.each(["denied", "delayed", "failed", "disconnected"])(
	"handles a %s grant after cancelling an open",
	async (outcome) => {
		const grant = Promise.withResolvers<string>();
		const release = vi.fn();
		const interrupted = new AbortController();
		const transport = new AbortController();
		const close = vi.fn();
		const link: ObjectLink = {
			signal: transport.signal,
			close,
			subscribe: vi.fn(),
			call(req) {
				if (req.op === "open") return grant.promise;
				release(req);
				if (outcome === "failed") throw Error("link lost");
				return Promise.resolve();
			},
		};
		const view = openObject(link, contract, item, { signal: interrupted.signal });
		interrupted.abort(Error("leaving"));
		await expect(view).rejects.toThrow("leaving");
		if (outcome === "disconnected") transport.abort();
		if (outcome === "denied") grant.reject(Error("no permission"));
		else grant.resolve("late");
		await grant.promise.catch(() => undefined);
		await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(outcome === "failed" ? 1 : 0));
		if (outcome === "denied" || outcome === "disconnected") expect(release).not.toHaveBeenCalled();
		else expect(release).toHaveBeenCalledExactlyOnceWith({ op: "release", key: "late" });
	},
);

it("closes the provider even if removing a permission listener fails", async () => {
	const problem = Error("cannot remove listener");
	const close = vi.fn();
	const errors: unknown[] = [];
	const service = provideObject(contract, {
		allow: () => true,
		permissions: {
			grants: () => [],
			subscribe: () => () => {
				throw problem;
			},
		},
		open: () => ({ read: () => "active", methods: {}, close }),
	});
	const host = new ObjectHost([service], { onError: (error) => errors.push(error) });
	try {
		const ref = await openObject(host.connect(null), contract, item);
		await ref.release();
		expect(errors).toEqual([problem]);
		expect(close).toHaveBeenCalledOnce();
	} finally {
		await host.close();
	}
});

it.each(["release", "revoke"])("withholds a method result when %s occurs during refresh", async (cause) => {
	const operation = defineObject({ ...contract, methods: { get: { input: Type.Null(), result: Type.String() } } });
	const refreshing = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let changed = false;
	const host = new ObjectHost([
		provideObject(operation, {
			allow: () => true,
			open: () => ({
				async read() {
					if (changed) {
						refreshing.resolve();
						await finish.promise;
					}
					return "public";
				},
				methods: {
					get: () => {
						changed = true;
						return "private";
					},
				},
			}),
		}),
	]);
	try {
		const ref = await openObject(host.connect(null), operation, item);
		const result = ref.call("get", null);
		await refreshing.promise;
		const closing = cause === "release" ? ref.release() : host.revoke(() => true);
		finish.resolve();
		await Promise.all([expect(result).rejects.toThrow(), closing]);
		expect(ref.getSnapshot()).toEqual({ status: "unavailable" });
	} finally {
		finish.resolve();
		await host.close();
	}
});
