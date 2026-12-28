import { it, expect, vi } from "vitest";
import { Type } from "typebox";
import { defineObject, provideObject, openObject } from "@tome/spine/objects";
import { PluginHost } from "@tome/spine/host";
import { definePlugin, defineCatalog } from "@tome/spine/plugins";

const status = defineObject({ name: "status", version: 1, key: Type.String(), view: Type.String(), methods: {} });
function plugin(name: string, text: string, events: string[], contract = status) {
	return definePlugin<void, string>({
		name,
		version: text,
		reload: "live",
		start: () => ({
			objects: [
				provideObject<typeof status, string>(contract, {
					allow: ({ principal }) => principal === "user",
					open: () => ({
						read: () => text,
						methods: {},
						close() {
							events.push(`object ${text}`);
						},
					}),
				}),
			],
			close() {
				events.push(`service ${text}`);
			},
		}),
	});
}
it("publishes object and service revisions together and drains objects before their owner", async () => {
	const events: string[] = [];
	const one = plugin("status", "one", events);
	const host = new PluginHost([one]);
	expect(() => host.connectObjects("user")).toThrow();
	await host.start();
	const link = host.connectObjects("user");
	const item = await openObject(link, status, "a");
	expect(item.getSnapshot()).toEqual({ status: "ready", value: "one" });
	const publish = vi.fn();
	await expect(host.setEnabled(plugin("other", "dupe", events), true, publish)).rejects.toThrow(/duplicate/i);
	expect(publish).not.toHaveBeenCalled();
	await expect(
		host.reload(plugin("status", "bad", events, { ...status, view: Type.String({ minLength: 2 }) })),
	).rejects.toThrow(/version/i);
	expect(events).toEqual(["service dupe", "service bad"]);
	expect(host.status("status")?.revision).toBe(1);
	expect(item.getSnapshot()).toEqual({ status: "ready", value: "one" });
	const next = plugin("status", "two", events);
	await host.reload(next);
	await expect.poll(() => item.getSnapshot()).toEqual({ status: "ready", value: "two" });
	expect(events.slice(-2)).toEqual(["object one", "service one"]);
	await expect(
		host.setEnabled(next, false, () => {
			throw new Error("Save failed");
		}),
	).rejects.toThrow("Save failed");
	expect(item.getSnapshot().status).toBe("ready");
	await host.setEnabled(next, false, publish);
	expect(item.getSnapshot().status).toBe("unavailable");
	expect(events.slice(-2)).toEqual(["object two", "service two"]);
	await host.setEnabled(one, true, publish);
	await openObject(link, status, "a");
	host.revokeObjects((id) => id === "user");
	expect(link.signal.aborted).toBe(true);
	await host.close();
	expect(events.slice(-2)).toEqual(["object one", "service one"]);
});

it("rejects a duplicate at startup and stops all its services", async () => {
	const events: string[] = [];
	const host = new PluginHost([plugin("a", "first", events), plugin("b", "second", events)]);
	await expect(host.start()).rejects.toThrow(/duplicate/i);
	expect(events).toEqual(["service second", "service first"]);
	expect(host.snapshot()).toEqual([]);
	await host.close();
});

it("publishes a typed catalog atomically and refuses conflicting contributions", async () => {
	const menu = defineCatalog("commands", Type.Object({ label: Type.String() }));
	const feature = (label: string) =>
		definePlugin({
			name: "library",
			version: "1",
			reload: "live",
			start: () => ({ contributions: [menu.item("open", { label })] }),
		});
	const host = new PluginHost([feature("Open")]);
	const entries = host.catalog(menu);
	const notify = vi.fn();
	const stop = entries.subscribe(notify);
	expect(entries.getSnapshot()).toEqual([]);
	await host.start();
	const initial = entries.getSnapshot();
	expect(initial).toEqual([{ plugin: "library", id: "open", value: { label: "Open" } }]);
	expect(Object.isFrozen(initial[0]?.value)).toBe(true);
	expect(notify).toHaveBeenCalledOnce();
	const duplicate = definePlugin({
		name: "duplicate",
		version: "1",
		reload: "live",
		start: () => ({ contributions: [menu.item("open", { label: "Other" })] }),
	});
	await expect(host.setEnabled(duplicate, true, () => {})).rejects.toThrow(/duplicate/i);
	expect(entries.getSnapshot()).toBe(initial);
	expect(notify).toHaveBeenCalledOnce();
	await host.reload(feature("Choose"));
	expect(entries.getSnapshot()[0]?.value.label).toBe("Choose");
	expect(notify).toHaveBeenCalledTimes(2);
	await host.close();
	expect(entries.getSnapshot()).toEqual([]);
	stop();
});
