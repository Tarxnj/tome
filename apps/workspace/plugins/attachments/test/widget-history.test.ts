import { openObject } from "@tome/kit/objects";
import { chatWidget } from "@tome/shared";
import { connectHostObjects } from "../../../test/support/host-objects.js";
import { expect, it } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { saveAttachment } from "../server/save-attachment.js";

const widget = (id: string) =>
	Buffer.from(`<!-- tome {"id":"${id}","name":"Counter","views":["widget"]} --><button>Add</button>`);
async function fixture() {
	const { server, api } = await startServer();
	const { db, runtime } = server;
	const channel = await runtime.createChannel({ agentId: "agent-tome" });
	const path = (id: string) => `/api/attachments/${id}/widget`;
	const share = (channelId: string | null, data = widget("counter"), origin: "artifact" | "upload" = "artifact") =>
		saveAttachment(db, { origin, channelId, filename: "counter.html", mimeType: "text/html" }, data);
	const action = (id: string, method: string, input: unknown) =>
		api(path(id), { method: "POST", body: JSON.stringify({ method, input }) });
	return { server, api, channel, share, action, path };
}

it("keeps chat-scoped versions and per-file state across conflicting edits and restore", async () => {
	const { server, api, channel, share, action, path } = await fixture();
	const first = await share(channel.id);
	const next = await share(channel.id);
	const other = await server.runtime.createChannel({ agentId: "agent-tome" });
	await share(other.id);
	await share(channel.id, widget("another"));
	expect(await api(`/api/attachments/${first.id}/preview`)).toMatchObject({ status: 200, data: { widget: true } });
	expect((await api(path(first.id))).data).toMatchObject({
		files: [
			{ id: next.id, version: 2 },
			{ id: first.id, version: 1 },
		],
		history: [],
		revision: 0,
		json: "{}",
	});
	const save = (expected: number, count: number) =>
		action(first.id, "save", { expected, json: JSON.stringify({ count }) });
	const writes = await Promise.all([save(0, 1), save(0, 2)]);
	expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
	const initial = (await api<{ json: string }>(path(first.id))).data;
	expect(await save(1, 3)).toMatchObject({ status: 200, data: 2 });
	expect(await action(first.id, "restore", { expected: 2, from: 1 })).toMatchObject({ status: 200, data: 3 });
	expect((await api(path(first.id))).data).toMatchObject({
		revision: 3,
		json: initial.json,
		history: [{ revision: 3, restored: 1 }, { revision: 2 }, { revision: 1 }],
	});
	expect((await api(path(next.id))).data).toMatchObject({ revision: 0, json: "{}" });
	expect(await action(first.id, "restore", { expected: 3, from: 8 })).toMatchObject({ status: 404 });
	expect(await action(first.id, "save", { expected: 3, json: "bad json" })).toMatchObject({ status: 400 });
	expect(await action(first.id, "save", { expected: 3, json: JSON.stringify("x".repeat(1024 * 1024)) })).toMatchObject(
		{ status: 400 },
	);
	expect(await action(first.id, "restore", { expected: 0, from: 2 })).toMatchObject({ status: 409 });
	expect((await fetch(server.url + path(first.id))).status).toBe(401);
	expect(await server.db.deleteChannel(channel.id)).toBe(true);
	expect((await api(path(first.id))).status).toBe(404);
	expect(await server.db.sqlite.get("SELECT 1 FROM tome_app_widget_history WHERE id=?", first.id)).toBeUndefined();
});

it("does not grant widget state access to regular files, uploads or an unbound artifact", async () => {
	const { api, channel, share, path } = await fixture();
	const files = await Promise.all([
		share(null),
		share(channel.id, widget("counter"), "upload"),
		share(channel.id, Buffer.from("<h1>No script</h1>")),
		share(channel.id, Buffer.from('<!-- tome {"id":"demo","name":"Page","views":["panel"]} -->text')),
	]);
	for (const { id } of files) {
		expect((await api(path(id))).status).toBe(404);
		expect((await api(`/api/attachments/${id}/preview`)).data).not.toHaveProperty("widget");
	}
});

it("delivers current widget state over authenticated sockets and forgets the view when a chat disappears", async () => {
	const { server, api, channel, share, path, action } = await fixture();
	const first = await share(channel.id);
	const one = await connectHostObjects(server);
	try {
		const two = await connectHostObjects(server);
		try {
			const left = await openObject(one, chatWidget, first.id);
			const right = await openObject(two, chatWidget, first.id);
			await left.call("save", { expected: 0, json: '{"n":12}' });
			await expect.poll(() => right.getSnapshot()).toMatchObject({ status: "ready", value: { revision: 1 } });
			expect((await api(path(first.id))).data).toMatchObject({ revision: 1 });
			await action(first.id, "save", { expected: 1, json: '{"n":19}' });
			await expect.poll(() => right.getSnapshot()).toMatchObject({ status: "ready", value: { revision: 2 } });
			await server.db.deleteChannel(channel.id);
			await right.refresh();
			expect(right.getSnapshot().status).toBe("unavailable");
			await expect(left.call("save", { expected: 2, json: "{}" })).rejects.toThrow();
		} finally {
			two.close();
		}
	} finally {
		one.close();
	}
});

it("preserves the last widget state when the database cannot accept another revision", async () => {
	const { server, api, channel, share, path, action } = await fixture();
	const file = await share(channel.id);
	const save = () => action(file.id, "save", { expected: 0, json: '{"count":1}' });
	await server.db.sqlite.exec(
		"CREATE TRIGGER reject_widget BEFORE INSERT ON tome_app_widget_history BEGIN SELECT RAISE(ABORT,'unavailable'); END",
	);
	expect((await save()).status).toBe(500);
	expect((await api(path(file.id))).data).toMatchObject({ revision: 0, history: [] });
	await server.db.sqlite.exec("DROP TRIGGER reject_widget");
	expect((await save()).status).toBe(200);
});

it("combines deeply nested widget state within the data limit across supported runtimes", async () => {
	const { share, channel, action, api, path } = await fixture();
	const { id } = await share(channel.id);
	const deep = `${"[".repeat(8120)}1${"]".repeat(8120)}`;
	const save = (json: string) => action(id, "save", { expected: 0, previous: "{}", json });
	expect(await save('{"title":"old"}')).toMatchObject({ status: 200, data: 1 });
	expect(await save(`{"settings":${deep}}`)).toMatchObject({ status: 200, data: 2 });
	expect((await api(path(id))).data).toMatchObject({ revision: 2, json: `{"settings":${deep},"title":"old"}` });
});

it("keeps edits from two live widget frames while protecting overlapping fields and explicit restores", async () => {
	const { api, channel, share, action, path } = await fixture();
	const { id } = await share(channel.id);
	const read = async () => (await api<{ revision: number; json: string }>(path(id))).data;
	const edit = (expected: number, previous: string, json: string) => action(id, "save", { expected, previous, json });
	const first = '{"units":4}';
	const second = '{"cost":2}';
	const changes = await Promise.all([edit(0, "{}", first), edit(0, "{}", second)]);
	expect(changes.map((c) => c.status)).toEqual([200, 200]);
	expect(JSON.parse((await read()).json)).toEqual({ units: 4, cost: 2 });
	expect((await edit(2, second, '{"cost":5}')).status).toBe(200);
	const updated = await read();
	expect(JSON.parse(updated.json)).toEqual({ units: 4, cost: 5 });
	expect((await edit(2, second, '{"cost":6}')).status).toBe(409);
	expect((await edit(2, second, '{"cost":5}')).status).toBe(409);
	expect((await edit(3, "bad", "{}")).status).toBe(400);
	expect((await edit(5, updated.json, "{}")).status).toBe(409);
	expect((await action(id, "save", { expected: 0, json: '{"x":1}' })).status).toBe(409);
	expect(await read()).toEqual(expect.objectContaining(updated));
	expect((await action(id, "restore", { expected: 3, from: 2 })).status).toBe(200);
	expect((await edit(3, updated.json, '{"units":4,"cost":5,"tax":1}')).status).toBe(409);
	expect(JSON.parse((await read()).json)).toEqual({ units: 4, cost: 2 });
});

it("detects edits that returned to their starting value and still merges independent fields", async () => {
	const { api, channel, share, action, path } = await fixture();
	const { id } = await share(channel.id);
	const save = (expected: number, previous: string, json: string) => action(id, "save", { expected, previous, json });
	expect((await save(0, "{}", '{"seat":"A"}')).status).toBe(200);
	expect((await save(1, '{"seat":"A"}', "{}")).status).toBe(200);
	expect((await save(0, "{}", '{"seat":"B"}')).status).toBe(409);
	expect((await save(0, "{}", '{"row":3}')).status).toBe(200);
	expect((await api(path(id))).data).toMatchObject({ revision: 3, json: '{"row":3}' });
});

it("keeps merged widget records within the saved state budget and retained history", async () => {
	const { api, channel, share, action, path } = await fixture();
	const { id } = await share(channel.id);
	const save = (expected: number, json: string) => action(id, "save", { expected, previous: "{}", json });
	const large = "é".repeat(256 * 1024);
	expect((await save(0, JSON.stringify({ left: large }))).status).toBe(200);
	expect((await save(0, JSON.stringify({ right: large }))).status).toBe(409);
	for (let i = 1; i <= 32; i++) {
		expect((await action(id, "save", { expected: i, json: JSON.stringify({ i }) })).status).toBe(200);
	}
	expect((await save(0, '{"a":1}')).status).toBe(409);
	expect((await api(path(id))).data).toMatchObject({ revision: 33, json: '{"i":32}' });
});

it("copies a chosen predecessor once without linking files or crossing chats", async () => {
	const { server, api, channel, share, action, path } = await fixture();
	const first = await share(channel.id);
	const second = await share(channel.id);
	const unrelated = await share(channel.id, widget("budget"));
	const elsewhere = await share((await server.runtime.createChannel({ agentId: "agent-tome" })).id);
	const source = { id: first.id, version: 1, revision: 1 };
	const save = async (n: number) => action(first.id, "save", { expected: n - 1, json: JSON.stringify({ n }) });
	expect((await api(path(second.id))).data).toMatchObject({ copyFrom: null });
	await save(1);
	expect((await api(path(second.id))).data).toMatchObject({ copyFrom: source, revision: 0, json: "{}" });
	for (const target of [unrelated, elsewhere, first]) {
		expect((await api(path(target.id))).data).toMatchObject({ copyFrom: null });
		expect((await action(target.id, "copyState", source)).status).toBe(409);
	}
	await save(2);
	expect((await action(second.id, "copyState", source)).status).toBe(409);
	const current = { ...source, revision: 2 };
	expect((await action(second.id, "copyState", { ...current, id: elsewhere.id })).status).toBe(409);
	expect((await action(second.id, "copyState", { ...current, version: 3 })).status).toBe(409);
	const writes = await Promise.all([action(second.id, "copyState", current), action(second.id, "copyState", current)]);
	expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
	await save(3);
	expect((await api(path(second.id))).data).toMatchObject({ revision: 1, json: '{"n":2}', copyFrom: null });
	expect((await api(path(first.id))).data).toMatchObject({ revision: 3, json: '{"n":3}' });
});

it("stores a one MiB UTF-8 state, keeps the full base for an edit and rejects larger values without changing history", async () => {
	const { api, channel, share, action, path } = await fixture();
	const { id } = await share(channel.id);
	const limit = 1024 * 1024;
	const full = JSON.stringify("\\".repeat(limit / 2 - 1));
	const multibyte = JSON.stringify("é".repeat(limit / 2 - 1));
	expect(Buffer.byteLength(full)).toBe(limit);
	expect(Buffer.byteLength(multibyte)).toBe(limit);
	expect(await action(id, "save", { expected: 0, json: full })).toMatchObject({ status: 200, data: 1 });
	expect(await action(id, "save", { expected: 1, previous: full, json: full })).toMatchObject({
		status: 200,
		data: 2,
	});
	expect(await action(id, "save", { expected: 2, previous: full, json: multibyte })).toMatchObject({
		status: 200,
		data: 3,
	});
	expect(await action(id, "save", { expected: 3, json: `${multibyte} ` })).toMatchObject({ status: 413 });
	expect(await action(id, "save", { expected: 3, json: "{}", previous: `${multibyte} ` })).toMatchObject({
		status: 413,
	});
	const after = await api<{ revision: number; json: string }>(path(id));
	expect(after.data.revision).toBe(3);
	expect(after.data.json === multibyte).toBe(true);
});

it("restores large widget states across retained snapshots and copies only the latest value", async () => {
	const { api, channel, share, action, path } = await fixture();
	const first = await share(channel.id);
	const text = "concert 🪕 ".repeat(600);
	const state = (tickets: number) => JSON.stringify({ text, tickets });
	for (let expected = 0; expected < 33; expected++) {
		expect(await action(first.id, "save", { expected, json: state(expected + 1) })).toMatchObject({
			status: 200,
			data: expected + 1,
		});
	}
	expect(await action(first.id, "restore", { expected: 33, from: 1 })).toMatchObject({ status: 404 });
	expect(await action(first.id, "restore", { expected: 33, from: 2 })).toMatchObject({ status: 200, data: 34 });
	expect((await api(path(first.id))).data).toMatchObject({ json: state(2), revision: 34 });
	const next = await share(channel.id);
	expect(await action(next.id, "copyState", { id: first.id, revision: 34, version: 1 })).toMatchObject({
		status: 200,
	});
	expect((await api(path(next.id))).data).toMatchObject({ json: state(2), revision: 1 });
});
