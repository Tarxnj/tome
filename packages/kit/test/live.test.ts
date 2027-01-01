import { setImmediate as nextTurn } from "node:timers/promises";
import { createLivePublisher, openLiveResource, httpLiveTransport, type LiveResource } from "@tome/kit/live";
import { bindReact } from "@tome/kit/react";
import { createElement, useSyncExternalStore } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Type } from "typebox";
import { expect, it } from "vitest";

const contract = {
	view: Type.Object({ title: Type.String(), count: Type.Number() }),
	change: Type.Number(),
	result: Type.Number(),
};
const first = { title: "private data ".repeat(200), count: 1 };
it("sends only edits from the correct view and falls back after eviction", () => {
	const host = createLivePublisher({ entries: 2, bytes: undefined });
	const start = host.frame("owner", first);
	expect(start.kind).toBe("snapshot");
	const delta = host.frame("owner", { ...first, count: 2 }, start.token);
	expect(delta.kind).toBe("delta");
	expect(JSON.stringify(delta)).not.toContain("private data");
	const guest = host.frame("guest", { ...first, title: "visible" }, start.token);
	expect(guest.kind).toBe("snapshot");
	expect(host.frame("owner", first, start.token).kind).toBe("snapshot");
	expect(() => createLivePublisher({ entries: 0 })).toThrow();
	const small = createLivePublisher({ bytes: 8 });
	expect(small.frame("owner", first, small.frame("owner", first).token).kind).toBe("snapshot");
});
it("shares a live resource, refreshes after a call, fails closed and reopens from a snapshot", async () => {
	const host = createLivePublisher();
	let count = 1,
		allowed = true,
		invalidations = 0;
	const tokens: (string | undefined)[] = [];
	const view = openLiveResource(contract, {
		async read(after) {
			tokens.push(after);
			if (!allowed) throw new Error("Denied");
			return host.frame("self", { ...first, count }, after);
		},
		async change(by) {
			if (!allowed) throw new Error("Denied");
			count += by;
			return count;
		},
	});
	const unmount = view.subscribe(() => invalidations++);
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: first });
	expect(await view.change(4)).toBe(5);
	expect(view.getSnapshot()).toEqual({ status: "ready", value: { ...first, count: 5 } });
	allowed = false;
	await expect(view.change(2)).rejects.toThrow("Denied");
	expect(view.getSnapshot()).toEqual({ status: "unavailable" });
	allowed = true;
	await view.refresh();
	expect(tokens.at(-1)).toBeUndefined();
	expect(invalidations).toBeGreaterThan(1);
	unmount();
	expect(view.getSnapshot().status).toBe("loading");
});
it("rejects a patch for a different base and checks every server reply", async () => {
	let next: unknown = { kind: "snapshot", token: "one", value: first };
	const view = openLiveResource(contract, {
		async read() {
			return next;
		},
		async change() {
			return false;
		},
	});
	const stop = view.subscribe(() => {});
	await view.refresh();
	for (next of [
		null,
		{ kind: "delta", base: "wrong", token: "two", edits: [] },
		{ kind: "snapshot", token: "three", value: 3 },
	]) {
		await view.refresh();
		expect(view.getSnapshot().status).toBe("unavailable");
	}
	await expect(view.change(1)).rejects.toThrow();
	stop();
});

const { useResource, useRegistry } = bindReact(useSyncExternalStore);
const installed = { snapshot: () => "Installed", subscribe: () => () => {} };

function ResourceStatus({ live }: { live: LiveResource<typeof contract> }) {
	const current = useResource(live);
	return createElement(
		"p",
		null,
		useRegistry(installed),
		" ",
		current.status === "ready" ? current.value.count : "loading",
	);
}

it("uses the application's React instance to render the authorized view and the current registry", async () => {
	const host = createLivePublisher();
	const paths: string[] = [];
	const transport = httpLiveTransport<typeof contract>(async (path, init) => {
		paths.push(path);
		if (init?.method === "POST") return JSON.parse(String(init.body));
		const after = new URL(path, "https://localhost").searchParams.get("live") ?? "";
		return host.frame("session", first, after);
	}, "/resource?locale=en");
	const live = openLiveResource(contract, transport);
	const stop = live.subscribe(() => {});
	try {
		await live.refresh();
		expect(renderToStaticMarkup(createElement(ResourceStatus, { live }))).toEqual("<p>Installed 1</p>");
		const separate = host.frame("another", first);
		host.clear("session");
		expect(host.frame("another", first, separate.token)).toMatchObject({ kind: "delta", edits: [] });
		expect(await live.change(2)).toBe(2);
		expect(renderToStaticMarkup(createElement(ResourceStatus, { live }))).toEqual("<p>Installed 1</p>");
		expect(paths[0]).toBe("/resource?locale=en&live=");
		expect(paths).toContain("/resource?locale=en");
		const token = host.frame("session", first).token;
		host.clear("session");
		expect(host.frame("session", first, token).kind).toBe("snapshot");
	} finally {
		stop();
	}
});

it("rechecks access but does not notify a renderer when the authorized view is unchanged", async () => {
	const server = createLivePublisher();
	let renders = 0,
		reads = 0;
	const live = openLiveResource(contract, {
		async read(after) {
			reads++;
			return server.frame("viewer", first, after);
		},
		async change() {
			return 0;
		},
	});
	const stop = live.subscribe(() => renders++);
	try {
		await live.refresh();
		const published = live.getSnapshot();
		expect(published.status).toBe("ready");
		await live.refresh();
		expect(reads).toBe(3);
		expect(renders).toBe(1);
		expect(live.getSnapshot()).toBe(published);
	} finally {
		stop();
	}
});

class Registry {
	#label = "Active";
	snapshot() {
		return this.#label;
	}
	subscribe() {
		return () => {};
	}
}

function RegistryLabel({ registry }: { registry: Registry }) {
	return createElement("span", null, useRegistry(registry));
}

it("renders the current snapshot of a class-based application registry", () => {
	expect(renderToStaticMarkup(createElement(RegistryLabel, { registry: new Registry() }))).toBe("<span>Active</span>");
});

it("settles a completed change when the last reader leaves during a stuck refresh", async () => {
	const stale = Promise.withResolvers<unknown>();
	const waiting = Promise.withResolvers<AbortSignal>();
	const host = createLivePublisher();
	const live = openLiveResource(contract, {
		async read(after, signal) {
			if (!after) return host.frame("owner", first);
			waiting.resolve(signal);
			return stale.promise;
		},
		async change() {
			return 2;
		},
	});
	const mounted = Promise.withResolvers<void>();
	const stop = live.subscribe(mounted.resolve);
	await mounted.promise;
	const changed = live.change(1);
	const signal = await waiting.promise;
	stop();
	try {
		expect(signal.aborted).toBe(true);
		expect(await Promise.race([changed, nextTurn()])).toBe(2);
	} finally {
		stale.resolve(host.frame("owner", first));
		await changed;
	}
	expect(live.getSnapshot()).toEqual({ status: "loading" });
});

it("negotiates compact text updates and preserves snapshot support for older clients", async () => {
	const host = createLivePublisher();
	const base = host.frame("mine", first);
	const updated = { ...first, title: `${first.title}!` };
	expect(host.frame("mine", updated, base.token).kind).toBe("snapshot");
	const frame = host.frame("mine", updated, base.token, { text: true });
	expect(frame.kind).toBe("delta");
	expect(JSON.stringify(frame)).not.toContain("private data");
	expect(host.frame("other", updated, base.token, { text: true }).kind).toBe("snapshot");
	const http = httpLiveTransport<typeof contract>(async (path) => {
		const params = new URL(path, "https://service.test").searchParams;
		expect(params.get("textEdits")).toBe("1");
		expect(params.get("compactEdits")).toBe("1");
		expect(params.get("live")).toBe(base.token);
		return frame;
	}, "/note");
	await expect(http.read(base.token, new AbortController().signal)).resolves.toEqual(frame);
});
