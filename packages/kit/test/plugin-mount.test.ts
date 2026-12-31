import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { defineCatalog, type PluginDefinition } from "@tome/kit/plugins";
import { PluginHost, PluginService } from "@tome/kit/host";
import { defineObject, openObject, provideObject } from "@tome/kit/objects";

const commands = defineCatalog("commands", Type.String());
const status = defineObject({ name: "status", version: 1, key: Type.Null(), view: Type.String(), methods: {} });
function extension(label: string, close = vi.fn<() => void>()) {
	return new PluginService<string, never>("example", {
		handle: (request) => request === label,
		objects: [
			provideObject(status, {
				allow: ({ principal }) => principal === "local",
				open: () => ({ read: () => label, methods: {} }),
			}),
		],
		contributions: [commands.item("go", label)],
		close,
	});
}

it("uses the original plugin type argument and switches objects, routes and catalogs together", async () => {
	type Plugin = PluginDefinition<void, string, never> & { label: string };
	const host = new PluginHost<void, string, never, Plugin>([{ name: "base", label: "Base" }]);
	const previous = vi.fn(),
		next = vi.fn();
	const menu = host.catalog(commands);
	await host.start(undefined, [extension("one", previous)]);
	expect(host.plugins[0]?.label).toBe("Base");
	const link = host.connectObjects("local");
	const view = await openObject(link, status, null);
	try {
		expect(await host.handle("one")).toBe(true);
		expect(menu.getSnapshot()[0]?.value).toBe("one");
		await host.mount([extension("two", next)], async (select) => {
			expect(view.getSnapshot()).toMatchObject({ value: "one" });
			select();
			expect(menu.getSnapshot()[0]?.value).toBe("two");
			expect(await host.handle("one")).toBe(false);
			expect(() => select()).toThrow(/expired/);
		});
		expect(previous).toHaveBeenCalledOnce();
		expect(await host.handle("two")).toBe(true);
		await expect.poll(() => view.getSnapshot()).toMatchObject({ value: "two" });
	} finally {
		await host.close();
	}
	expect(next).toHaveBeenCalledOnce();
});

it("discards unselected services, prevents shadowing and never publishes a failed save", async () => {
	const host = new PluginHost<void, string>([{ name: "base", start: () => ({}) }]);
	const first = extension("one");
	await host.start(undefined, [first]);
	const rejected = vi.fn();
	try {
		const apply = vi.fn(async () => {});
		await expect(host.mount([new PluginService("base", { close: rejected })], apply)).rejects.toThrow(/duplicate/i);
		expect(apply).not.toHaveBeenCalled();
		await expect(host.mount([first, first], apply)).rejects.toThrow(/duplicate/i);
		let stale: (() => void) | undefined;
		await expect(
			host.mount([extension("ignored", rejected)], async (commit) => {
				stale = commit;
			}),
		).rejects.toThrow(/publish/);
		expect(() => stale?.()).toThrow(/expired/);
		await expect(
			host.mount([extension("failed", rejected)], async (commit) =>
				commit(() => {
					throw Error("disk");
				}),
			),
		).rejects.toThrow("disk");
		expect(rejected).toHaveBeenCalledTimes(3);
		expect(await host.handle("one")).toBe(true);
	} finally {
		await host.close();
	}
});

it("declines unpublished mounts and incompatible schemas on both sides of a catalog", async () => {
	const host = new PluginHost<void, string>([]);
	const alternate = defineCatalog(commands.name, Type.Number());
	const rejected = vi.fn();
	const apply = vi.fn(async (select: () => void) => select());
	await expect(host.mount([extension("unset", rejected)], apply)).rejects.toThrow(/not running/i);
	expect(rejected).toHaveBeenCalledOnce();
	const running = extension("original");
	await host.start(undefined, [running]);
	try {
		expect(() => host.catalog(alternate).getSnapshot()).toThrow("Incompatible catalog");
		const conflict = new PluginService<string, never>("conflict", { contributions: [alternate.item("new", 4)] });
		await expect(host.mount([running, conflict], apply)).rejects.toThrow("Incompatible catalog");
		expect(apply).not.toHaveBeenCalled();
		expect(host.catalog(commands).getSnapshot()[0]?.value).toBe("original");
	} finally {
		await host.close();
	}
});

it("releases prepared services after a failed startup and rejects previously retired services", async () => {
	const host = new PluginHost<void, string>([]);
	const closed = vi.fn();
	const discarded = extension("one", closed);
	await expect(host.start(undefined, [discarded, extension("two")])).rejects.toThrow(/duplicate/i);
	expect(closed).toHaveBeenCalledOnce();
	expect(host.snapshot()).toEqual([]);
	await host.start(undefined, [extension("working")]);
	try {
		const publish = vi.fn(async (select: () => void) => select());
		await expect(host.mount([discarded], publish)).rejects.toThrow(/closed/i);
		expect(publish).not.toHaveBeenCalled();
		expect(await host.handle("working")).toBe(true);
	} finally {
		await host.close();
	}
	expect(closed).toHaveBeenCalledOnce();
});

it("validates mounted handlers and identities before publishing a replacement", async () => {
	const host = new PluginHost<void, string>([]);
	await host.start(undefined, [extension("one")]);
	const publish = vi.fn(async (select: () => void) => select());
	const close = vi.fn();
	try {
		for (const service of [
			new PluginService<string, never>("example", { handle: JSON.parse("false"), close }),
			new PluginService<string, never>("", { close }),
			new PluginService<string, never>("example", { close }, 0),
		]) {
			await expect(host.mount([service], publish)).rejects.toThrow(TypeError);
			expect(await host.handle("one")).toBe(true);
		}
		expect(publish).not.toHaveBeenCalled();
		expect(close).toHaveBeenCalledTimes(3);
	} finally {
		await host.close();
	}
});

it("names the incompatible catalog registration and leaves the prior service active", async () => {
	const host = new PluginHost<void, string>([]);
	const running = extension("original");
	await host.start(undefined, [running]);
	try {
		const malformed = new PluginService<string, never>(
			"broken",
			{
				contributions: [{ ...commands.item("new", "Menu"), value: { private: "never publish" } }],
			},
			4,
		);
		await expect(host.mount([running, malformed], async (publish) => publish())).rejects.toMatchObject({
			name: "ContributionError",
			diagnostic: { plugin: "broken", revision: 4, catalog: "commands", id: "new", reason: "value" },
		});
		const alternate = defineCatalog(commands.name, Type.Number());
		const conflict = new PluginService<string, never>("conflict", { contributions: [alternate.item("new", 42)] }, 5);
		await expect(host.mount([running, conflict], async (publish) => publish())).rejects.toMatchObject({
			name: "ContributionError",
			diagnostic: {
				kind: "registration",
				reason: "schema",
				plugin: "conflict",
				revision: 5,
				catalog: "commands",
				id: "new",
			},
		});
		expect(await host.handle("original")).toBe(true);
	} finally {
		await host.close();
	}
});
