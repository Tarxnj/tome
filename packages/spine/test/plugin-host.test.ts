import { expect, it, vi } from "vitest";
import { createRegistry } from "@tome/agent";
import { definePlugin, selectPlugins } from "@tome/spine/plugins";
import { PluginHost } from "@tome/spine/host";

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
	await expect(host.reload({ ...service("bad"), requires: ["missing"] })).rejects.toThrow(/restart/);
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
