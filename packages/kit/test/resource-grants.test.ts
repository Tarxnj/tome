import { expect, it, vi } from "vitest";
import {
	canEditResource,
	canGrantResource,
	listResources,
	resourceAccess,
	type SharedResources,
	type SharedItem,
} from "@tome/kit/permissions";
import { PluginHost, PluginService } from "@tome/kit/host";

const action = { id: "done", label: "Done", apply: () => "done" };
const task: SharedItem = { id: "task", title: "My task", actions: [action] };
const resources: SharedResources<string> = {
	list: async () => [task],
	read: async (tx, channel, id) => [tx, channel, id].join("/"),
	write: async () => {},
};

it("publishes resources and status only after every service has started", async () => {
	const ready = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const host = new PluginHost<void, string, string>([
		{ name: "catalog", start: () => ({ resources, handle: () => true }) },
		{
			name: "session",
			async start() {
				ready.resolve();
				await finish.promise;
				return {};
			},
		},
	]);
	const starting = host.start();
	await ready.promise;
	const visible = await host.withResources(async (all) => all.has("catalog"));
	const status = host.status("catalog");
	const handled = await host.handle("list");
	finish.reject(new Error("session failed"));
	await expect(starting).rejects.toThrow("session failed");
	expect({ visible, status, handled }).toEqual({ visible: false, status: undefined, handled: false });
	expect(await host.withResources(async (all) => all.size)).toBe(0);
	await host.close();
});

it("limits grants to writable resources and their advertised actions", async () => {
	const { write: _write, ...readOnly } = resources;
	const note = { id: "note", title: "Read only" };
	expect(await listResources({ ...readOnly, list: async () => [note] }, "tx", "chat")).toEqual([note]);
	expect(await listResources(resources, "tx", "chat")).toEqual([task]);
	expect(canEditResource(readOnly, task)).toBe(false);
	expect(canGrantResource(resources, task, "edit", ["done"])).toBe(true);
	expect(canGrantResource(resources, task, "edit", [])).toBe(false);
	expect(canGrantResource(resources, task, "edit", ["done", "done"])).toBe(false);
	expect(canGrantResource(resources, task, "edit", ["removed"])).toBe(false);
	expect(canGrantResource(readOnly, task, "read")).toBe(true);
	expect(canGrantResource(resources, task, "read", ["done"])).toBe(false);
	expect(resourceAccess(resources, task, "edit", ["done"])).toEqual({
		access: "edit",
		actions: [{ id: "done", label: "Done" }],
	});
	expect(resourceAccess(resources, task, "edit", ["removed"])).toEqual({ access: "read" });
	expect(resourceAccess(readOnly, task, "edit")).toEqual({ access: "read" });
	expect(resourceAccess(resources, task, "read")).toEqual({ access: "read" });
	await expect(listResources(readOnly, "tx", "chat")).rejects.toThrow(/writable/);
	for (const list of [
		[task, task],
		[{ ...task, id: "bad id" }],
		[{ ...task, actions: [action, action] }],
		[{ ...task, actions: [{ ...action, label: " " }] }],
	]) {
		await expect(listResources({ ...resources, list: async () => list }, "tx", "chat")).rejects.toThrow();
	}
});

it("holds a shared resource open through its last read and rejects ambiguous ownership", async () => {
	const hold = Promise.withResolvers<void>();
	let closed = false;
	const host = new PluginHost<void, string, string>([
		{
			name: "list",
			start: () => ({
				resources,
				close() {
					closed = true;
				},
			}),
		},
	]);
	await host.start();
	expect(() => host.withResources(async () => {}, [new PluginService("list", { resources })])).toThrow(/Duplicate/);
	const read = host.withResources(async (all) => {
		await hold.promise;
		expect(closed).toBe(false);
		return all.get("list")?.api.read("tx", "chat", "task");
	});
	const end = host.close();
	await Promise.resolve();
	hold.resolve();
	expect(await read).toBe("tx/chat/task");
	await end;
	expect(closed).toBe(true);
});

it("closes a candidate with an invalid resource namespace before it can handle a request", async () => {
	let closed = 0;
	const host = new PluginHost<void, string, string>([
		{
			name: "file",
			start: () => ({
				resources,
				close() {
					closed++;
				},
			}),
		},
	]);
	await expect(host.start()).rejects.toThrow(/other than file/);
	expect(closed).toBe(1);
	expect(await host.handle("task")).toBe(false);
	await host.close();
});

it("does not grant new resource work while the service is draining", async () => {
	const host = new PluginHost<void, string, string>([{ name: "list", start: () => ({ resources }) }]);
	await host.start();
	const closing = host.close();
	const available = await host.withResources(async (registry) => registry.has("list"));
	await closing;
	expect(available).toBe(false);
});

it("rejects missing resource IDs and actions that a loaded service cannot execute", async () => {
	for (const item of [
		JSON.parse('{"title":"missing"}'),
		{ ...task, id: JSON.parse("7") },
		{ ...task, actions: [{ ...action, id: JSON.parse("false") }] },
		{ ...task, actions: [JSON.parse('{"id":"go","label":"Go"}')] },
	]) {
		await expect(listResources({ ...resources, list: async () => [item] }, "tx", "chat")).rejects.toThrow();
	}
});

it("stops routing requests and sharing resources before a service runs cleanup", async () => {
	const handle = vi.fn(() => true);
	const host = new PluginHost<void, string, string>([]);
	const service = new PluginService<string, string>("reader", {
		resources,
		handle,
		close() {
			service.handle("cleanup");
		},
	});
	await host.start();
	try {
		await service.close();
		expect(await service.handle("late")).toBe(false);
		expect(handle).not.toHaveBeenCalled();
		expect(await host.withResources(async (all) => all.size, [service])).toBe(0);
	} finally {
		await host.close();
	}
});
