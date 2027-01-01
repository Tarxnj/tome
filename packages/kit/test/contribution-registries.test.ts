import { expect, it, vi } from "vitest";
import { definePlugin } from "@tome/kit/plugins";
import { PluginHost } from "@tome/kit/host";
import { defineRegistry, RegistryUnavailable } from "@tome/kit/registries";
import { memoryState } from "@tome/kit/state";

function text(value: unknown) {
	if (typeof value !== "string") throw new TypeError("Expected text.");
	return value;
}

it("keeps contribution order stable when plugins start in a different order and reload", async () => {
	const labels = defineRegistry("labels", { version: 1, parse: text });
	const active = memoryState("extended");
	const actions = (version: string) =>
		definePlugin({
			name: "tools",
			version,
			reload: "live",
			start: () => ({
				registries: [
					labels.item("add", "Add"),
					labels.computed("edit", (read) => read(active), { order: -1 }),
					labels.item("about", "About"),
				],
			}),
		});
	const help = definePlugin({
		name: "help",
		version: "1",
		start: () => ({ registries: [labels.item("home", "Home"), labels.source("aside", active, { order: 10 })] }),
	});
	for (const plugins of [
		[actions("1"), help],
		[help, actions("1")],
	]) {
		const host = new PluginHost(plugins);
		const menu = host.registry(labels);
		const report = host.registryReport(labels, { consumer: "commands" });
		await host.start();
		try {
			const expected = ["edit", "home", "add", "about", "aside"];
			expect(menu.getSnapshot().map((item) => item.id)).toEqual(expected);
			await host.reload(actions("2"));
			expect(report.getSnapshot().items.map((item) => item.id)).toEqual(expected);
		} finally {
			await host.close();
		}
	}
	expect(() => labels.item("oops", "Broken", { order: Number.NaN })).toThrow(/order/);
});

it("computes live contributions, switches dependencies and removes only the retired owner's entries", async () => {
	const labels = defineRegistry("labels", { version: 1, parse: text });
	const first = memoryState("First");
	const second = memoryState("Second");
	const useFirst = memoryState(true);
	const feature = (version: string) =>
		definePlugin({
			name: "editor",
			version,
			reload: "live",
			start: () => ({
				registries: [labels.computed("open", (read) => (read(useFirst) ? read(first) : read(second)))],
			}),
		});
	const other = definePlugin({
		name: "viewer",
		version: "1",
		start: () => ({ registries: [labels.item("view", "View")] }),
	});
	const host = new PluginHost([feature("1"), other]);
	const menu = host.registry(labels);
	const changed = vi.fn();
	const stop = menu.subscribe(changed);
	await host.start();
	try {
		expect(menu.getSnapshot().map((item) => item.value)).toEqual(["First", "View"]);
		first.set("Choose");
		expect(menu.getSnapshot()[0]?.value).toBe("Choose");
		useFirst.set(false);
		expect(menu.getSnapshot()[0]?.value).toBe("Second");
		const calls = changed.mock.calls.length;
		first.set("Unselected");
		expect(changed).toHaveBeenCalledTimes(calls);
		await host.setEnabled(feature("1"), false, () => {});
		expect(menu.getSnapshot().map((item) => item.id)).toEqual(["view"]);
		second.set("Retired");
		expect(menu.getSnapshot().map((item) => item.value)).toEqual(["View"]);
	} finally {
		stop();
		await host.close();
	}
});

it("adapts contribution and reader versions explicitly and reports unsupported versions", async () => {
	const old = defineRegistry("actions", { version: 1, parse: text, adapters: { 2: (value) => action(value).label } });
	function action(value: unknown) {
		if (
			!value ||
			typeof value !== "object" ||
			!("label" in value) ||
			!("run" in value) ||
			typeof value.run !== "function"
		)
			throw new TypeError("Expected action.");
		return { label: text(value.label), run: value.run as () => string };
	}
	const current = defineRegistry("actions", {
		version: 2,
		parse: action,
		adapters: { 1: (value) => ({ label: text(value), run: () => "old" }) },
	});
	const incompatible = defineRegistry("actions", { version: 3, parse: text });
	const host = new PluginHost([
		definePlugin({
			name: "commands",
			version: "1",
			start: () => ({
				registries: [old.item("old", "Open"), current.item("new", { label: "Save", run: () => "ran" })],
			}),
		}),
	]);
	await host.start();
	try {
		expect(
			host
				.registry(old)
				.getSnapshot()
				.map((item) => item.value),
		).toEqual(["Open", "Save"]);
		expect(
			host
				.registry(current)
				.getSnapshot()
				.map((item) => item.value.run()),
		).toEqual(["old", "ran"]);
		expect(() => host.registry(incompatible).getSnapshot()).toThrow(TypeError);
	} finally {
		await host.close();
	}
});

it("retains a function invocation until it finishes and rejects a handle from an unloaded revision", async () => {
	const functions = defineRegistry("commands", {
		version: 1,
		parse(value: unknown) {
			if (typeof value !== "function") throw new TypeError("Expected function.");
			return value as () => Promise<string>;
		},
	});
	const finish = Promise.withResolvers<string>();
	const closed = vi.fn();
	const feature = (version: string) =>
		definePlugin({
			name: "editor",
			version,
			reload: "live",
			start: () => ({ registries: [functions.item("save", () => finish.promise)], close: closed }),
		});
	const host = new PluginHost([feature("1")]);
	await host.start();
	const entry = host.registry(functions).getSnapshot()[0];
	if (!entry) throw new Error("Missing command.");
	await expect(
		entry.invoke(() => {
			throw new Error("Command failed.");
		}),
	).rejects.toThrow("Command failed.");
	const running = entry.invoke((run) => run());
	const replacing = host.reload(feature("2"));
	await expect.poll(() => host.status("editor")?.revision).toBe(2);
	expect(closed).not.toHaveBeenCalled();
	await expect(entry.invoke((run) => run())).rejects.toBeInstanceOf(RegistryUnavailable);
	finish.resolve("saved");
	expect(await running).toBe("saved");
	await replacing;
	expect(closed).toHaveBeenCalledOnce();
	await host.close();
});

it("rejects invalid and duplicate candidates without changing the active registry", async () => {
	const labels = defineRegistry("labels", { version: 1, parse: text });
	const plugin = definePlugin({
		name: "one",
		version: "1",
		start: () => ({ registries: [labels.item("open", "Open")] }),
	});
	const host = new PluginHost([plugin]);
	await host.start();
	try {
		const before = host.registry(labels).getSnapshot();
		const publish = vi.fn();
		const duplicate = definePlugin({
			name: "two",
			version: "1",
			start: () => ({ registries: [labels.item("open", "Other")] }),
		});
		await expect(host.setEnabled(duplicate, true, publish)).rejects.toThrow(TypeError);
		expect(publish).not.toHaveBeenCalled();
		expect(
			host
				.registry(labels)
				.getSnapshot()
				.map((item) => item.value),
		).toEqual(before.map((item) => item.value));
		expect(() => labels.item("invalid id", "x")).toThrow(TypeError);
		expect(() => defineRegistry("Bad", { version: 1, parse: text })).toThrow(TypeError);
	} finally {
		await host.close();
	}
});

it("reports a live computation failure, follows recovery, and detaches after stop", async () => {
	const labels = defineRegistry("labels", { version: 1, parse: text });
	const source = memoryState(false);
	const host = new PluginHost([
		definePlugin({
			name: "editor",
			version: "1",
			start: () => ({
				registries: [
					labels.computed("open", (read) => {
						if (read(source)) throw new RangeError("Offline");
						return "Open";
					}),
				],
			}),
		}),
	]);
	await host.start();
	const menu = host.registry(labels);
	const changed = vi.fn();
	const failed = vi.fn();
	const stop = menu.subscribe(changed, failed);
	source.set(true);
	expect(failed).toHaveBeenCalledWith(expect.any(RangeError));
	expect(() => menu.getSnapshot()).toThrow(RangeError);
	source.set(false);
	expect(menu.getSnapshot()[0]?.value).toBe("Open");
	stop();
	await host.close();
	expect(menu.getSnapshot()).toEqual([]);
});

it("can replace an unrelated plugin while a live contribution is temporarily unavailable", async () => {
	const labels = defineRegistry("labels", { version: 1, parse: text });
	const available = memoryState(true);
	const owner = definePlugin({
		name: "labels",
		version: "1",
		start: () => ({
			registries: [
				labels.computed("open", (read) => {
					if (!read(available)) throw new RangeError("Offline");
					return "Open";
				}),
			],
		}),
	});
	const reader = definePlugin({
		name: "reader",
		version: "1",
		reload: "live",
		start: () => ({}),
	});
	const host = new PluginHost([owner, reader]);
	const menu = host.registry(labels);
	await host.start();
	try {
		available.set(false);
		expect(() => menu.getSnapshot()).toThrow(RangeError);
		await host.reload({ ...reader, version: "2" });
		expect(host.status("reader")?.revision).toBe(2);
		const broken = labels.computed("save", () => {
			throw new TypeError("No label");
		});
		await expect(host.reload({ ...reader, start: () => ({ registries: [broken] }) })).rejects.toThrow(TypeError);
		expect(host.status("reader")?.revision).toBe(2);
		available.set(true);
		expect(menu.getSnapshot().map((item) => item.value)).toEqual(["Open"]);
	} finally {
		await host.close();
	}
});

it("checks producer version and source contracts before publishing a registry", async () => {
	for (const version of [-1, 1.5, 0])
		expect(() => defineRegistry("text", { version, parse: text })).toThrow(/version/);
	expect(() => defineRegistry("text", JSON.parse('{"version":1}'))).toThrow(/parser/);
	expect(() => defineRegistry("text", { version: 1, parse: text, adapters: { 1: text } })).toThrow(/adapter/);
	const feature = definePlugin({
		name: "menu",
		version: "1",
		start: () => ({ registries: [{ registry: "text", id: "save", version: 1, source: JSON.parse("{}") }] }),
	});
	const host = new PluginHost([feature]);
	await expect(host.start()).rejects.toMatchObject({
		message: expect.stringMatching(/registry source/),
		diagnostic: { kind: "registration", reason: "source", plugin: "menu", registry: "text", id: "save", version: 1 },
	});
	expect(host.snapshot()).toEqual([]);
	await host.close();
});

it("keeps independent entries available and identifies failed conversions without leaking values", async () => {
	const previous = defineRegistry("labels", { version: 1, parse: text });
	const future = defineRegistry("labels", { version: 3, parse: text });
	const convert = vi.fn((value: unknown) => {
		if (value === "private") throw new Error(`secret from ${value}`);
		return text(value);
	});
	const labels = defineRegistry("labels", { version: 2, parse: text, adapters: { 1: convert } });
	const title = memoryState("private");
	const edit = definePlugin({
		name: "editor",
		version: "1",
		reload: "live",
		start: () => ({ registries: [previous.source("edit", title), future.item("copy", "secret")] }),
	});
	const host = new PluginHost([
		edit,
		definePlugin({ name: "reader", version: "1", start: () => ({ registries: [previous.item("read", "Read")] }) }),
		definePlugin({ name: "writer", version: "1", start: () => ({ registries: [labels.item("write", "Write")] }) }),
	]);
	await host.start();
	const report = host.registryReport(labels, { consumer: "menu" });
	const stop = report.subscribe(() => {});
	try {
		const initial = report.getSnapshot();
		expect(initial.items.map((item) => item.value)).toEqual(["Read", "Write"]);
		const source = { plugin: "editor", revision: 1, consumer: "menu", registry: "labels", readerVersion: 2 };
		expect(initial.diagnostics).toEqual([
			{ ...source, id: "edit", version: 1, kind: "conversion" },
			{ ...source, id: "copy", version: 3, kind: "unsupported" },
		]);
		expect(report.getSnapshot()).toBe(initial);
		expect(convert).toHaveBeenCalledTimes(2);
		const missing = defineRegistry("missing", { version: 1, parse: text });
		expect(host.registryReport(missing, { consumer: "menu" }).getSnapshot()).toEqual({ items: [], diagnostics: [] });
		expect(() =>
			host.registryReport(labels, {
				consumer: "menu",
				required: [
					{ plugin: "editor", id: "edit" },
					{ plugin: "writer", id: "edit" },
				],
			}),
		).toThrow(/Duplicate registry dependency/);
		const required = host.registryReport(labels, { consumer: "menu", required: [{ plugin: "editor", id: "edit" }] });
		expect(() => required.getSnapshot()).toThrow(
			expect.objectContaining({
				diagnostic: initial.diagnostics[0],
				message: expect.stringMatching(/labels\/edit.*version 1.*editor.*menu.*version 2/),
			}),
		);
		title.set("Edit");
		expect(report.getSnapshot().diagnostics).toEqual([initial.diagnostics[1]]);
		expect(convert).toHaveBeenCalledTimes(4);
		const old = report.getSnapshot().items[0];
		await host.reload({ ...edit, version: "2", start: () => ({ registries: [labels.item("copy", "Copy")] }) });
		await expect(old?.invoke(text)).rejects.toBeInstanceOf(RegistryUnavailable);
		expect(report.getSnapshot().items.map((item) => item.value)).toEqual(["Copy", "Read", "Write"]);
		expect(report.getSnapshot().diagnostics).toEqual([]);
		expect(convert).toHaveBeenCalledTimes(4);
		title.set("retired");
		expect(report.getSnapshot().diagnostics).toEqual([]);
	} finally {
		stop();
		await host.close();
	}
});

it("rejects a missing or failed required provider and observes recovery of computed values", async () => {
	const source = memoryState("Open");
	const labels = defineRegistry("labels", { version: 1, parse: text });
	const feature = definePlugin({
		name: "editor",
		version: "1",
		start: () => ({
			registries: [
				labels.computed("open", (read) => {
					if (!read(source)) throw new Error("secret");
					return "Open";
				}),
			],
		}),
	});
	const host = new PluginHost([feature]);
	const entry = { plugin: "editor", id: "open" };
	const menu = host.registryReport(labels, { consumer: "menu", required: [entry] });
	const optional = host.registryReport(labels, { consumer: "toolbar" });
	const failed = vi.fn();
	const stop = menu.subscribe(() => {}, failed);
	try {
		expect(failed).toHaveBeenCalledWith(
			expect.objectContaining({ diagnostic: expect.objectContaining({ ...entry, kind: "missing" }) }),
		);
		await host.start();
		expect(menu.getSnapshot().items[0]?.value).toBe("Open");
		source.set("");
		expect(optional.getSnapshot().diagnostics).toMatchObject([{ ...entry, kind: "source" }]);
		expect(() => menu.getSnapshot()).toThrow(
			expect.objectContaining({
				diagnostic: {
					...entry,
					kind: "source",
					plugin: "editor",
					consumer: "menu",
					registry: "labels",
					readerVersion: 1,
					version: 1,
					revision: 1,
				},
			}),
		);
		expect(String(failed.mock.lastCall?.[0])).not.toMatch(/secret/);
		source.set("again");
		expect(menu.getSnapshot().diagnostics).toEqual([]);
		await host.setEnabled(feature, false, () => {});
		expect(() => menu.getSnapshot()).toThrow(/missing/);
	} finally {
		stop();
		await host.close();
	}
});

it("rejects a candidate with a typed, redacted registration failure", async () => {
	const labels = defineRegistry("labels", { version: 2, parse: text });
	const host = new PluginHost([
		definePlugin({
			name: "menu",
			version: "1",
			start: () => ({
				registries: [
					labels.computed("open", () => {
						throw new Error("secret");
					}),
				],
			}),
		}),
	]);
	await expect(host.start()).rejects.toMatchObject({
		name: "ContributionError",
		diagnostic: {
			kind: "registration",
			reason: "source",
			plugin: "menu",
			revision: 1,
			registry: "labels",
			id: "open",
			version: 2,
		},
		message: expect.not.stringContaining("secret"),
	});
	await host.close();
});
