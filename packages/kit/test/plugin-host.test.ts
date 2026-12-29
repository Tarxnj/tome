import { expect, it, vi } from "vitest";
import { createRegistry } from "@tome/agent";
import { definePlugin, selectPlugins } from "@tome/kit/plugins";
import { PluginHost } from "@tome/kit/host";

it("starts dependencies before the service and registers its agent contribution", async () => {
	const calls: string[] = [];
	const catalog = definePlugin<{ record(value: string): void }, string>({
		name: "catalog",
		version: "1.0.0",
		requires: ["data"],
		agent: { sections: [{ key: "catalog", render: async () => "Look up stock." }] },
		start({ record }) {
			record("open");
			return {
				handle(input) {
					record(input);
					return input === "list";
				},
				close() {
					record("close");
				},
			};
		},
	});
	const host = new PluginHost<{ record(value: string): void }, string>([
		catalog,
		{
			name: "data",
			start({ record }) {
				record("data");
				return {
					close() {
						record("end");
					},
				};
			},
		},
	]);
	const registry = createRegistry(host.extensions());
	expect(registry.snapshot().extension("catalog")?.sections?.[0]?.key).toBe("catalog");
	await host.start({ record: (value) => calls.push(value) });
	expect(await host.handle("list")).toBe(true);
	expect(await host.withResources(async (items) => items.size)).toBe(0);
	expect(await host.handle("other")).toBe(false);
	await Promise.all([host.close(), host.close()]);
	expect(calls).toEqual(["data", "open", "list", "other", "close", "end"]);
	expect(await host.handle("list")).toBe(false);
});

it("validates plugin identity, service dependencies and reload policy before opening services", () => {
	for (const name of ["", "MixedCase", "a".repeat(65)])
		expect(() => definePlugin({ name, version: "1" })).toThrow(/name/);
	expect(() => definePlugin({ name: "ok", version: "" })).toThrow(/version/);
	for (const raw of ['{"name":"sample"}', '{"version":"1"}', '{"name":"sample","version":1}']) {
		expect(() => definePlugin(JSON.parse(raw))).toThrow(/name or version/);
	}
	expect(() => new PluginHost([JSON.parse("{}")])).toThrow(/Invalid/);
	expect(() => new PluginHost([{ name: "z" }, { name: "z" }])).toThrow(/duplicate/);
	expect(() => new PluginHost([{ name: "a", requires: ["missing"] }])).toThrow(/requires/);
	expect(
		() =>
			new PluginHost([
				{ name: "a", requires: ["b"] },
				{ name: "b", requires: ["a"] },
			]),
	).toThrow(/cycle/);
	expect(() => new PluginHost([definePlugin({ name: "a", version: "1", agent: {}, reload: "live" })])).toThrow(
		/live/i,
	);
});

it("undoes partial startup in reverse order and lets the host retry", async () => {
	const calls: string[] = [];
	const host = new PluginHost<boolean, string>(
		["first", "second", "last"].map((name) => ({
			name,
			start(fail: boolean) {
				if (fail && name === "last") throw new Error("startup failed");
				return {
					close() {
						calls.push(name);
					},
				};
			},
		})),
	);
	await expect(host.start(true)).rejects.toThrow("startup failed");
	expect(calls).toEqual(["second", "first"]);
	await host.start(false);
	await expect(host.start(false)).rejects.toThrow("already");
	await host.close();
	expect(calls).toEqual(["second", "first", "last", "second", "first"]);
	await expect(host.start(false)).rejects.toThrow("closed");
});

it("publishes a replacement before draining the old request and does not lose it on a failed start", async () => {
	const wait = Promise.withResolvers<boolean>();
	const seen: string[] = [];
	const closed: string[] = [];
	const service = (version: string) =>
		definePlugin<void, string>({
			name: "sample",
			version,
			reload: "live",
			start() {
				if (version === "bad") throw new Error("broken");
				return {
					handle(input) {
						seen.push(version + input);
						return input === "hold" ? wait.promise : true;
					},
					close() {
						closed.push(version);
					},
				};
			},
		});
	const host = new PluginHost<void, string>([service("first")]);
	await host.start();
	const running = host.handle("hold");
	const update = host.reload(service("next"));
	await expect(host.reload(service("other"))).rejects.toThrow(/progress/);
	await expect.poll(() => host.status("sample")?.revision).toBe(2);
	expect(host.busy).toBe(true);
	expect(await host.handle("new")).toBe(true);
	expect(seen).toEqual(["firsthold", "nextnew"]);
	expect(closed).toEqual([]);
	wait.resolve(true);
	await Promise.all([running, update]);
	await expect(host.reload(service("bad"))).rejects.toThrow("broken");
	await expect(host.reload({ ...service("bad"), requires: ["missing"] })).rejects.toThrow(/requires/);
	expect(host.status("sample")?.revision).toBe(2);
	await host.close();
	expect(closed).toEqual(["first", "next"]);
});

it("serves the previous selection while an asynchronous plugin save is pending or rejected", async () => {
	const close = vi.fn();
	const plugin = definePlugin<void, string>({
		name: "queue",
		version: "1",
		start: () => ({ handle: () => true, close }),
	});
	const host = new PluginHost<void, string>([]);
	await host.start();
	try {
		const enable = Promise.withResolvers<void>();
		const saving = Promise.withResolvers<void>();
		const opening = host.setEnabled(plugin, true, () => {
			saving.resolve();
			return enable.promise;
		});
		await saving.promise;
		expect(await host.handle("read")).toBe(false);
		enable.resolve();
		await opening;
		expect(await host.handle("read")).toBe(true);
		await expect(
			host.setEnabled(plugin, false, async () => {
				throw new Error("write failed");
			}),
		).rejects.toThrow("write failed");
		expect(await host.handle("read")).toBe(true);
		expect(close).not.toHaveBeenCalled();
		await host.setEnabled(plugin, false, async () => {});
		expect(close).toHaveBeenCalledTimes(1);
	} finally {
		await host.close();
	}
});

it("rolls back unsaved selections, retains dependencies and stops a retired service once", async () => {
	const closed: string[] = [];
	const store = {
		name: "store",
		start: () => ({
			close() {
				closed.push("store");
			},
		}),
	};
	const plugin = {
		name: "reader",
		requires: ["store"],
		start: () => ({
			close() {
				closed.push("reader");
			},
		}),
	};
	const host = new PluginHost<void, string>([store]);
	const changes: string[] = [];
	const publish = () => {
		changes.push("saved");
	};
	await expect(host.setEnabled(plugin, true, publish)).rejects.toThrow(/closed/);
	await host.start();
	await expect(
		host.setEnabled(plugin, true, () => {
			throw new Error("disk");
		}),
	).rejects.toThrow("disk");
	expect(host.status(plugin.name)).toBeUndefined();
	await host.setEnabled(plugin, true, publish);
	await host.setEnabled(plugin, true, publish);
	await expect(host.setEnabled(store, false, publish)).rejects.toThrow(/requires/);
	await host.setEnabled(plugin, false, publish);
	expect(host.plugins).toEqual([store]);
	expect(changes).toEqual(["saved", "saved"]);
	await host.close();
	expect(closed).toEqual(["reader", "reader", "store"]);
});

it("rejects a late startup during shutdown and releases the candidate", async () => {
	const ready = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	let closed = 0;
	const host = new PluginHost<void, string>([
		{
			name: "a",
			async start() {
				ready.resolve();
				await finish.promise;
				return {
					close() {
						closed++;
					},
				};
			},
		},
	]);
	const start = host.start();
	await ready.promise;
	const end = host.close();
	finish.resolve();
	await expect(start).rejects.toThrow(/closed/);
	await end;
	expect(closed).toBe(1);
});

it("does not partially apply an invalid live service through enable", async () => {
	const host = new PluginHost<void, string>([]);
	await host.start();
	await expect(host.setEnabled({ name: "invalid", reload: "live" }, true, () => {})).rejects.toThrow(/live/i);
	expect(host.plugins).toHaveLength(0);
	await host.close();
});

it("rejects incompatible plugin manifests and agent changes before publishing", async () => {
	expect(() => new PluginHost([JSON.parse('{"name":"api","apiVersion":2}')])).toThrow(/Unsupported/);
	const plugin = definePlugin<void, string>({ name: "tools", version: "1", agent: {} });
	const host = new PluginHost<void, string>([]);
	const publish = vi.fn();
	await expect(host.reload(plugin)).rejects.toThrow(/closed/);
	await host.start();
	await expect(host.setEnabled(plugin, true, publish)).rejects.toThrow(/restart/);
	expect(host.extensions()).toEqual([]);
	expect(publish).not.toHaveBeenCalled();
	await host.close();
});

it("stops before starting the next service during shutdown", async () => {
	const start = vi.fn(() => ({}));
	const host = new PluginHost<void, string>([{ name: "first", start }]);
	const started = host.start();
	const closed = host.close();
	await expect(started).rejects.toThrow(/closed/);
	await closed;
	expect(start).not.toHaveBeenCalled();
});

it.each(["enable", "reload"])("retires a staged %s when shutdown wins", async (operation) => {
	const opened = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const closed: string[] = [];
	const publish = vi.fn();
	const service = (version: string) =>
		definePlugin<void, string>({
			name: "example",
			reload: "live",
			version,
			async start() {
				if (version === "2") {
					opened.resolve();
					await release.promise;
				}
				return {
					close() {
						closed.push(version);
					},
				};
			},
		});
	const host = new PluginHost<void, string>(operation === "reload" ? [service("1")] : []);
	await host.start();
	const change = operation === "reload" ? host.reload(service("2")) : host.setEnabled(service("2"), true, publish);
	await opened.promise;
	const stop = host.close();
	release.resolve();
	await expect(change).rejects.toThrow(/closed/);
	await stop;
	expect(closed).toEqual(operation === "reload" ? ["2", "1"] : ["2"]);
	expect(publish).not.toHaveBeenCalled();
});

it("keeps a startup failure visible when its cleanup also fails", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const host = new PluginHost<void, string>([
		{
			name: "invalid",
			start() {
				return {
					resources: JSON.parse('{"read":"invalid"}'),
					close() {
						throw new Error("cleanup");
					},
				};
			},
		},
	]);
	try {
		await expect(host.start()).rejects.toThrow(/Invalid shared resource/);
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("cleanup"));
	} finally {
		await host.close();
		warning.mockRestore();
	}
});

it("keeps agent-only plugins available when a service group is enabled", async () => {
	const agent = definePlugin<void, string>({ name: "tools", version: "1", agent: {} });
	const host = new PluginHost<void, string>([agent]);
	await host.start();
	try {
		const group = { name: "group", requires: ["tools"] };
		await host.setEnabled(group, true, () => {});
		expect(host.plugins).toEqual([agent, group]);
		expect(host.status("group")).toBeUndefined();
		expect(host.extensions()).toEqual([{ name: "tools" }]);
		expect(await host.handle("unhandled")).toBe(false);
	} finally {
		await host.close();
	}
});

it("validates direct plugin names and versions on the same terms as definePlugin", () => {
	expect(new PluginHost([{ name: "r".repeat(64) }]).plugins).toHaveLength(1);
	expect(() => new PluginHost([{ name: "r".repeat(65) }])).toThrow(/Invalid/);
	expect(() => new PluginHost([{ name: "report", version: "one two" }])).toThrow(/version/);
});

it("leaves the original service live after rejecting an invalid replacement version", async () => {
	const report = definePlugin<void, string>({
		name: "report",
		version: "1",
		reload: "live",
		start: () => ({ handle: () => true }),
	});
	const host = new PluginHost<void, string>([report]);
	await host.start();
	try {
		const start = vi.fn();
		await expect(host.reload({ ...report, version: "", start })).rejects.toThrow(/version/);
		expect(start).not.toHaveBeenCalled();
		expect(host.status("report")?.revision).toBe(1);
		expect(await host.handle("/report")).toBe(true);
	} finally {
		await host.close();
	}
});

it("lets an application override a built-in once and disable the entire feature", () => {
	const bundled = [
		{ name: "notes", version: "1" },
		{ name: "files", version: "1" },
	];
	const other = { name: "notes", version: "2" };
	const selected = selectPlugins(bundled, [other]);
	expect(selected.active.map((plugin) => plugin.version)).toEqual(["1", "2"]);
	expect(selected.builtins).toEqual(new Set(["files"]));
	const without = selectPlugins(bundled, [other], ["notes"]);
	expect(without.active.map((plugin) => plugin.name)).toEqual(["files"]);
	expect(without.disabled.map((plugin) => plugin.version)).toEqual(["1", "2"]);
	expect(() => selectPlugins(bundled, [other, other])).toThrow(/duplicate/);
	expect(() => selectPlugins(bundled, [], ["unknown"])).toThrow(/Unknown plugin/);
	expect(() => selectPlugins([{ name: "files", requires: ["!"] }])).toThrow(/dependencies/);
});

it("stops accepting new requests as soon as shutdown starts", async () => {
	const handle = vi.fn(() => true);
	const host = new PluginHost<void, string>([{ name: "reader", start: () => ({ handle }) }]);
	await host.start();
	const closing = host.close();
	expect(await host.handle("late")).toBe(false);
	await closing;
	expect(handle).not.toHaveBeenCalled();
});

it("keeps draining dependencies after a service rejects cleanup with an opaque value", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const close = vi.fn();
	const host = new PluginHost<void, string>([
		{ name: "storage", start: () => ({ close }) },
		{ name: "viewer", requires: ["storage"], start: () => ({ close: () => Promise.reject(Object.create(null)) }) },
	]);
	try {
		await host.start();
		await host.close();
		expect(close).toHaveBeenCalledOnce();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("viewer"));
	} finally {
		warning.mockRestore();
	}
});

it("rejects invalid service handlers before a replacement can take over", async () => {
	const close = vi.fn();
	const plugin = definePlugin<void, string>({
		name: "inventory",
		version: "1",
		reload: "live",
		start: () => ({ handle: () => true, close }),
	});
	const host = new PluginHost<void, string>([plugin]);
	await host.start();
	try {
		const dispose = vi.fn();
		await expect(
			host.reload({ ...plugin, start: () => ({ handle: JSON.parse("false"), close: dispose }) }),
		).rejects.toThrow(/handle/i);
		expect(dispose).toHaveBeenCalledTimes(1);
		for (const json of ['{"close":true}', "null", "[]"]) {
			await expect(host.reload({ ...plugin, start: () => JSON.parse(json) })).rejects.toThrow(/service|handler/i);
		}
		expect(host.status("inventory")?.revision).toBe(1);
		expect(await host.handle("/stock")).toBe(true);
		expect(close).not.toHaveBeenCalled();
	} finally {
		await host.close();
	}
	expect(close).toHaveBeenCalledTimes(1);
});

it("allows a registry owner to switch a plugin once and blocks publishing after rollback", async () => {
	const closed: string[] = [];
	const plugin = (version: string) =>
		definePlugin<void, string>({
			name: "news",
			version,
			reload: "live",
			agent: {},
			start: () => ({
				handle: (value) => value === version,
				close: () => {
					closed.push(version);
				},
			}),
		});
	let skipped: (() => void) | undefined;
	class Hosted extends PluginHost<void, string> {
		protected override async coordinateReload(
			_context: unknown,
			changes: readonly { revision: number }[],
			publish: () => void,
		) {
			if (changes[0]?.revision === 2 && !skipped) {
				skipped = publish;
				return;
			}
			publish();
		}
		call(revision: number, run: () => Promise<number>) {
			return this.track("news", revision, run);
		}
	}
	const host = new Hosted([plugin("a")]);
	const work = Promise.withResolvers<number>();
	const run = vi.fn(() => work.promise);
	await host.start();
	try {
		await expect(host.reload(plugin("abandoned"))).rejects.toThrow(/not published/);
		expect(closed).toEqual(["abandoned"]);
		const earlier = host.call(1, run);
		const change = host.reload(plugin("b"));
		await vi.waitFor(() => expect(host.status("news")?.revision).toBe(2));
		expect(closed).toEqual(["abandoned"]);
		expect(() => skipped?.()).toThrow(/expired/);
		expect(await host.handle("b")).toBe(true);
		await expect(host.call(1, run)).rejects.toThrow(/unavailable/);
		expect(run).toHaveBeenCalledOnce();
		work.resolve(42);
		await expect(earlier).resolves.toBe(42);
		await change;
		expect(closed).toEqual(["abandoned", "a"]);
	} finally {
		work.resolve(42);
		await host.close();
	}
});

it("keeps published plugin selections stable across a live update", async () => {
	const feature = definePlugin<void, string>({
		name: "clock",
		version: "1",
		reload: "live",
		start: () => ({ handle: () => false }),
	});
	const host = new PluginHost<void, string>([feature]);
	await host.start();
	try {
		const before = host.plugins;
		await host.reload({ ...feature, version: "2" });
		expect(before[0]?.version).toBe("1");
		expect(Object.isFrozen(before)).toBe(true);
		expect(host.plugins[0]?.version).toBe("2");
	} finally {
		await host.close();
	}
});

it("uses the current service when an earlier handler passes the request on after a reload", async () => {
	const gate = Promise.withResolvers<boolean>();
	const calls: string[] = [];
	const service = (version: string) =>
		definePlugin<void, string>({
			name: "reader",
			version,
			reload: "live",
			start: () => ({
				handle(request) {
					calls.push(`${version}:${request}`);
					return true;
				},
			}),
		});
	const host = new PluginHost<void, string>([
		{ name: "first", start: () => ({ handle: () => gate.promise }) },
		service("old"),
	]);
	try {
		await host.start();
		const request = host.handle("read");
		await host.reload(service("new"));
		gate.resolve(false);
		expect(await request).toBe(true);
		expect(calls).toEqual(["new:read"]);
	} finally {
		gate.resolve(false);
		await host.close();
	}
});

it("notifies registry readers on publication, even while a previous request drains", async () => {
	const release = Promise.withResolvers<boolean>();
	const feature = definePlugin<void, string>({
		name: "clock",
		version: "1",
		reload: "live",
		start: () => ({ handle: () => release.promise }),
	});
	const host = new PluginHost<void, string>([feature]);
	const readings: string[] = [];
	const detach = host.subscribe(() => {
		readings.push(
			host
				.snapshot()
				.map(({ plugin, revision }) => `${plugin.name}@${revision}`)
				.join(),
		);
	});
	expect(host.snapshot()).toEqual([]);
	try {
		await host.start();
		const first = host.snapshot();
		expect(first).toBe(host.snapshot());
		expect(first[0]).toEqual({ plugin: feature, revision: 1, resources: false });
		expect(Object.isFrozen(first)).toBe(true);
		expect(Object.isFrozen(first[0])).toBe(true);
		const pending = host.handle("slow");
		const next = host.reload({ ...feature, version: "2", start: () => ({ handle: () => true }) });
		await vi.waitFor(() => expect(readings).toEqual(["clock@1", "clock@2"]));
		expect(await host.handle("fast")).toBe(true);
		expect(first[0]?.plugin.version).toBe("1");
		release.resolve(true);
		await Promise.all([pending, next]);
		const second = host.snapshot();
		await expect(
			host.reload({
				...feature,
				start: () => {
					throw Error("failed");
				},
			}),
		).rejects.toThrow("failed");
		expect(host.snapshot()).toBe(second);
		const save = vi.fn();
		await host.setEnabled({ name: "report" }, true, save);
		await host.setEnabled({ name: "report" }, true, save);
		expect(save).toHaveBeenCalledTimes(1);
		await expect(
			host.setEnabled({ name: "report" }, false, () => {
				throw Error("not saved");
			}),
		).rejects.toThrow("not saved");
		await host.setEnabled({ name: "report" }, false, save);
	} finally {
		release.resolve(false);
		await host.close();
	}
	expect(readings).toEqual(["clock@1", "clock@2", "clock@2,report@1", "clock@2", ""]);
	expect(detach()).toBe(false);
	expect(host.subscribe(() => {})()).toBe(false);
});

it("keeps a failed listener from blocking other listeners or installation", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const host = new PluginHost<void, string>([{ name: "clock" }]);
	const notify = vi.fn();
	const stop = host.subscribe(() => {
		throw Error("reader disconnected");
	});
	const detached = host.subscribe(async () => {
		throw Error("observer busy");
	});
	const detach = host.subscribe(notify);
	try {
		await host.start();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("reader disconnected"));
		expect(notify).toHaveBeenCalledOnce();
		expect(stop()).toBe(true);
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("observer busy"));
		expect(detached()).toBe(true);
		expect(detach()).toBe(true);
	} finally {
		await host.close();
		warning.mockRestore();
	}
	expect(notify).toHaveBeenCalledOnce();
});

it("changes dependency order and callable services in one selection and rolls the entire selection back on failure", async () => {
	const events: string[] = [];
	const plugin = (name: string, version: string, requires: string[] = []) =>
		definePlugin<void, string>({
			name,
			requires,
			version,
			reload: "live",
			start() {
				events.push(`start ${name}${version}`);
				if (version === "fail") throw Error("refused");
				return {
					handle: (request) => request === name + version,
					close() {
						events.push(`stop ${name}${version}`);
					},
				};
			},
		});
	const host = new PluginHost<void, string>([plugin("editor", "1", ["source"]), plugin("source", "1")]);
	await host.start();
	const selection = host.snapshot();
	const notify = vi.fn();
	host.subscribe(notify);
	try {
		events.length = 0;
		await expect(host.reload([plugin("editor", "2", ["source"]), plugin("source", "2", ["editor"])])).rejects.toThrow(
			/cycle/,
		);
		await expect(host.reload([plugin("editor", "2"), plugin("editor", "2")])).rejects.toThrow(/duplicate/i);
		expect(events).toEqual([]);
		await expect(host.reload([plugin("source", "fail", ["editor"]), plugin("editor", "2")])).rejects.toThrow(
			/refused/,
		);
		expect(events).toEqual(["start editor2", "start sourcefail", "stop editor2"]);
		expect(host.snapshot()).toBe(selection);
		expect(notify).not.toHaveBeenCalled();
		expect(await host.handle("editor1")).toBe(true);
		events.length = 0;
		await host.reload([plugin("source", "2", ["editor"]), plugin("editor", "2")]);
		expect(events).toEqual(["start editor2", "start source2", "stop editor1", "stop source1"]);
		expect(host.snapshot().map((v) => [v.plugin.name, v.revision])).toEqual([
			["editor", 2],
			["source", 2],
		]);
		expect(await host.handle("source2")).toBe(true);
		expect(notify).toHaveBeenCalledTimes(1);
	} finally {
		await host.close();
	}
});

it("orders long dependency chains without recursion and preserves the order of sibling dependencies", () => {
	const count = 12000;
	const chain = Array.from({ length: count }, (_, i) => ({
		name: `p${i}`,
		requires: i + 1 < count ? [`p${i + 1}`] : [],
	}));
	const host = new PluginHost([{ name: "join", requires: ["p0", "another", "p0"] }, { name: "another" }, ...chain]);
	expect(host.plugins.map((plugin) => plugin.name)).toEqual([
		...chain.toReversed().map((plugin) => plugin.name),
		"another",
		"join",
	]);
});

it.each(["retire", "close"])("stops a paused dispatch from entering an unavailable service on %s", async (mode) => {
	const gate = Promise.withResolvers<boolean>();
	const handle = vi.fn(() => true);
	const next = { name: "last", start: () => ({ handle }) };
	const host = new PluginHost<void, string>([{ name: "first", start: () => ({ handle: () => gate.promise }) }, next]);
	await host.start();
	try {
		const pending = host.handle("work");
		if (mode === "close") void host.close();
		else await host.setEnabled(next, false, () => {});
		gate.resolve(false);
		expect(await pending).toBe(false);
		expect(handle).not.toHaveBeenCalled();
	} finally {
		gate.resolve(false);
		await host.close();
	}
});

it("changes an agent-only contribution in one coordinated publication without requiring a route", async () => {
	const plugin = (version: string) =>
		definePlugin<void, string>({ name: "helper", version, reload: "live", agent: { purpose: version } });
	const publishRequest = vi.fn();
	class Hosted extends PluginHost<void, string> {
		protected override async coordinateReload(
			_context: unknown,
			changes: readonly { revision: number }[],
			publish: () => void,
		) {
			publishRequest(changes);
			publish();
		}
	}
	const host = new Hosted([plugin("old"), { name: "fixed" }, { name: "passive", start: () => ({}) }]);
	await host.start();
	try {
		await host.reload([]);
		await expect(host.reload({ name: "unknown" })).rejects.toThrow(/restart/);
		await expect(host.reload({ name: "fixed" })).rejects.toThrow(/restart/);
		await expect(host.reload({ name: "passive" })).rejects.toThrow(/restart/);
		await expect(host.reload({ name: "helper" })).rejects.toThrow(/restart/);
		expect(publishRequest).not.toHaveBeenCalled();
		await host.reload(plugin("new"));
		expect(host.extensions()).toEqual([{ name: "helper", purpose: "new" }]);
		expect(publishRequest).toHaveBeenCalledOnce();
		const changing = host.reload(plugin("late"));
		const closing = host.close();
		await expect(changing).rejects.toThrow(/closed/);
		await closing;
		expect(publishRequest).toHaveBeenCalledOnce();
	} finally {
		await host.close();
	}
});

it("declines plugin data and socket calls after the host closes", async () => {
	const host = new PluginHost<void, string>([]);
	const socket = host.webSocket({ origin: "https://test.example", authenticate: () => "reader" });
	await host.start();
	expect(() => host.pluginData("missing", "reader", "scope")).toThrow(/no longer active/);
	await host.close();
	const accept = vi.fn();
	expect((await socket(new Request("https://test.example/path"), accept))?.status).toBe(404);
	expect(accept).not.toHaveBeenCalled();
});
