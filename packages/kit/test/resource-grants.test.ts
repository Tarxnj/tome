import { Type } from "typebox";
import { defineObject, ObjectClient, ObjectHost, provideObject } from "@tome/kit/objects";
import { expect, it, vi } from "vitest";
import {
	canEditResource,
	canGrantResource,
	listResources,
	resourceAccess,
	rolePolicy,
	resolveRoles,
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

it("revokes a live editor's fields, methods and events on only the limited item, including after reconnect", async () => {
	const note = defineObject({
		name: "note",
		version: 1,
		key: Type.String(),
		view: Type.String(),
		fields: { draft: { value: Type.String() } },
		events: { draft: { value: Type.String() } },
		methods: { edit: { input: Type.String(), result: Type.String() } },
	});
	const workspace = "one";
	const policy = rolePolicy([{ id: "editor", label: "Editor", permissions: ["read", "write"] }]);
	const limits = new Map<string, string[]>();
	const listeners = new Set<() => void>();
	const events = new Set<(draft: string) => void>();
	const edits = new Map<string, string>();
	function permissions({ principal, key }: { principal: string; key: string }) {
		const source = "manual";
		const permissionLimit = limits.get(key);
		return resolveRoles({
			policy,
			workspace,
			member: principal,
			resource: key,
			resources: [
				{ workspace, id: "project" },
				{ workspace, id: key, parent: "project" },
			],
			assignments: [
				{
					workspace,
					source,
					id: "editor",
					resource: "project",
					subject: { kind: "member", id: "maya" },
					kind: "role",
					role: "editor",
				},
				{
					workspace,
					source,
					id: "block",
					resource: "blocked",
					subject: { kind: "member", id: "maya" },
					kind: "block",
				},
			],
			...(permissionLimit && { permissionLimit }),
		}).permissions;
	}
	const host = new ObjectHost([
		provideObject<typeof note, string>(note, {
			allow: (context) => permissions(context).includes("read"),
			permissions: {
				grants: permissions,
				fields: { draft: "write" },
				events: { draft: "write" },
				methods: { edit: "write" },
				subscribe({ key }, changed) {
					if (key === "a") listeners.add(changed);
					return () => listeners.delete(changed);
				},
			},
			open: ({ key }) => ({
				read: () => key,
				fields: { draft: () => "draft" },
				events: {
					draft(emit) {
						events.add(emit);
						return () => events.delete(emit);
					},
				},
				methods: {
					edit(value) {
						edits.set(key, value);
						return value;
					},
				},
			}),
		}),
	]);
	const client = new ObjectClient();
	client.connect(host.connect("maya"));
	const first = client.view(note, "a");
	const second = client.view(note, "b");
	const blocked = client.view(note, "blocked");
	const draft = client.field(note, "a", "draft");
	const received: string[] = [];
	const stop = [first, second, blocked, draft].map((view) => view.subscribe(() => {}));
	stop.push(client.on(note, "a", "draft", (value) => received.push(value)));
	try {
		await expect.poll(() => draft.getSnapshot()).toEqual({ status: "ready", value: "draft" });
		await expect.poll(() => events.size).toBe(1);
		for (const emit of events) emit("before");
		await expect.poll(() => received).toEqual(["before"]);
		expect(blocked.getSnapshot().status).toBe("unavailable");
		await expect(first.call("edit", "before")).resolves.toBe("before");
		limits.set("a", ["read"]);
		limits.set("blocked", ["read"]);
		for (const changed of listeners) changed();
		for (const emit of events) emit("after");
		await expect.poll(() => draft.getSnapshot().status).toBe("unavailable");
		await expect(first.call("edit", "after")).rejects.toThrow();
		await expect(second.call("edit", "after")).resolves.toBe("after");
		client.connect(host.connect("maya"));
		await expect.poll(() => first.getSnapshot()).toEqual({ status: "ready", value: "a" });
		await expect.poll(() => draft.getSnapshot().status).toBe("unavailable");
		expect(blocked.getSnapshot().status).toBe("unavailable");
		await expect(first.call("edit", "again")).rejects.toThrow();
		await expect(second.call("edit", "again")).resolves.toBe("again");
		expect(edits).toEqual(
			new Map([
				["a", "before"],
				["b", "again"],
			]),
		);
		expect(events.size).toBe(0);
		expect(received).toEqual(["before"]);
	} finally {
		for (const dispose of stop) dispose();
		client.close();
		await host.close();
	}
});
