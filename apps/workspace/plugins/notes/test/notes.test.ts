import type { NoteGroup } from "@tome/shared";
import type { LiveFrame } from "@tome/spine/live";
import { applyDelta } from "@tome/spine/delta";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTomeServer } from "../../../src/http/http-server.js";

it("enforces inherited limits on versioned shared notes without exposing private notes", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-groups-"));
	const origin = "https://host.example.test";
	const start = () => createTomeServer({ dataDir, port: 0, devMode: true, phone: { port: 0, origin, sharing: true } });
	let host = await start();
	try {
		const child = await host.db.createProject({
			name: "Project",
			defaults: { parentId: "agent-tome", model: false, instructions: false },
		});
		const chat = await host.runtime.createChannel({ agentId: child.id });
		const root = await host.runtime.createChannel({ agentId: "agent-tome" });
		const owner = (url: string, body?: object, method = body ? "POST" : "GET", id = chat.id) =>
			fetch(`${host.url}/api/channels/${id}/${url}`, {
				method,
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				body: JSON.stringify(body),
			});
		const groups = (body?: object) => owner("notes", body);
		const invite = new URL((await (await owner("sharing", { name: "Rae", role: "collaborator" })).json()).url);
		const phone = () => `http://127.0.0.1:${host.phonePort}/api${invite.pathname}`;
		const joined = await fetch(`${phone()}/join`, {
			method: "POST",
			headers: { origin },
			body: JSON.stringify({ token: invite.hash.slice(1) }),
		});
		const cookie = expectPresent(expectPresent(joined.headers.get("set-cookie")).split(";")[0]);
		const guest = (body?: object) =>
			fetch(`${phone()}/notes`, {
				method: body ? "POST" : "GET",
				headers: { origin, cookie },
				body: JSON.stringify(body),
			});
		const created = await groups({ action: "create", title: "Ideas" });
		expect(created.status).toBe(200);
		const { id } = await created.json();
		const original = await (await owner("notes?live=")).json();
		expect(original.kind).toEqual("snapshot");
		const update = await (await owner(`notes?live=${original.token}`)).json();
		expect(update).toMatchObject({ kind: "delta", edits: [] });
		const visitor = await fetch(`${phone()}/notes?live=${original.token}`, { headers: { origin, cookie } });
		expect(await visitor.json()).toMatchObject({ kind: "snapshot", value: [] });
		expect(await (await guest()).json()).toEqual([]);
		expect((await guest({ action: "add", id, revision: 1, text: "private" })).status).toBe(404);
		expect((await groups({ id, revision: 1, action: "access", access: "edit" })).status).toBe(200);
		const add = { action: "add", id, revision: 2, text: "A" };
		expect((await guest({ ...add, localId: "e04c9d1e-78f4-4d43-8687-c501192b47f9" })).status).toBe(403);
		const writes = await Promise.all([guest(add), guest(add)]);
		expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
		const localId = "e04c9d1e-78f4-4d43-8687-c501192b47f9";
		const { notes } = await (await groups({ ...add, revision: 3, text: "B", localId })).json();
		expect(notes[1].id).toBe(localId);
		expect((await groups({ ...add, revision: 4, localId })).status).toBe(409);
		expect(notes[0].author).toBe("Rae");
		const note = notes[0].id;
		expect((await (await guest({ action: "move", id, revision: 4, note, index: 1 })).json()).notes[0].text).toBe("B");
		expect((await guest({ action: "access", id, revision: 5, access: "read" })).status).toBe(403);
		const allow = { history: true, stop: true, posting: true, downloads: true };
		const edit = { action: "edit", id, revision: 5, note, text: "Updated" };
		expect((await owner("sharing/project", { ...allow, posting: false }, "PUT", root.id)).ok).toBe(true);
		expect((await guest(edit)).status).toBe(403);
		expect((await (await owner("sharing")).json()).effective.posting).toBe(false);
		expect((await owner("sharing/conversation", { ...allow, history: false }, "PUT")).ok).toBe(true);
		expect(await (await guest()).json()).toEqual([]);
		await owner("sharing/project", allow, "PUT", root.id);
		await owner("sharing/conversation", allow, "PUT");
		expect((await guest(edit)).status).toBe(200);
		await host.close();
		host = await start();
		expect((await (await guest()).json())[0].notes[1].text).toBe("Updated");
		expect((await owner("notes", { ...edit, revision: 6 }, "POST", root.id)).status).toBe(404);
		expect((await guest({ id, revision: 6, note, action: "remove" })).ok).toBe(true);
		const member = invite.pathname.split("/").pop();
		const rootNotes = (body?: object) => owner("notes", body, body ? "POST" : "GET", root.id);
		const rootGroup = (await (await rootNotes({ action: "create", title: "Team" })).json()).id;
		await rootNotes({ action: "access", id: rootGroup, access: "selected", revision: 1 });
		const team = { scope: "workspace", members: [member], group: "", role: "editor" };
		expect((await owner("sharing/access", team, "PUT")).ok).toBe(true);
		expect((await (await rootNotes()).json())[0].members).toMatchObject([{ id: member, access: "none" }]);
		const readRoot = () => fetch(`${phone()}/in/${root.id}/notes`, { headers: { origin, cookie } });
		expect(await (await readRoot()).json()).toEqual([]);
		expect((await rootNotes({ action: "grant", revision: 2, id: rootGroup, member, access: "edit" })).ok).toBe(true);
		expect(await (await readRoot()).json()).toMatchObject([{ id: rootGroup, access: "edit" }]);
		const changeRoot = (revision: number, access: string) =>
			rootNotes({ id: rootGroup, action: "grant", revision, member, access });
		await rootNotes({ action: "access", id: rootGroup, access: "edit", revision: 3 });
		expect((await changeRoot(4, "blocked")).status).toBe(200);
		expect(await (await readRoot()).json()).toEqual([]);
		await rootNotes({ action: "access", id: rootGroup, access: "read", revision: 5 });
		expect(await (await readRoot()).json()).toEqual([]);
		expect((await changeRoot(6, "edit")).status).toBe(200);
		expect(await (await readRoot()).json()).toMatchObject([{ id: rootGroup, access: "read" }]);
		expect((await changeRoot(7, "none")).status).toBe(200);
		expect(await (await readRoot()).json()).toMatchObject([{ id: rootGroup, access: "read" }]);
		await changeRoot(8, "edit");
		await rootNotes({ action: "access", id: rootGroup, access: "selected", revision: 9 });
		expect(await (await readRoot()).json()).toEqual([]);
		await changeRoot(10, "read");
		await rootNotes({ action: "access", id: rootGroup, access: "selected", revision: 11 });
		expect(await (await readRoot()).json()).toMatchObject([{ id: rootGroup, access: "read" }]);
		const [base] = await (await rootNotes()).json();
		expect(base.audience).toMatch(/^[a-f0-9]{64}$/);
		expect((await (await readRoot()).json())[0]).not.toHaveProperty("audience");
		await owner("sharing/access", { ...team, role: "remove" }, "PUT");
		const stale = await rootNotes({
			id: rootGroup,
			action: "add",
			text: "Saved before access changed",
			revision: base.revision,
			audience: base.audience,
		});
		expect(stale.status).toBe(409);
		const [current] = await (await rootNotes()).json();
		expect(current.revision).toBe(base.revision);
		expect(current.audience).not.toBe(base.audience);
		expect(current.notes).toEqual([]);
		expect((await readRoot()).status).toBe(401);
		const selected = await groups({ id, revision: 7, action: "access", access: "selected" });
		expect(selected.status).toBe(200);
		expect(await (await guest()).json()).toEqual([]);
		const permission = (revision: number, access: string) => ({ id, revision, action: "grant", member, access });
		expect((await groups({ ...permission(8, "edit"), member: "does-not-exist" })).status).toBe(404);
		expect((await groups(permission(8, "read"))).ok).toBe(true);
		expect((await (await guest()).json())[0]).toMatchObject({ access: "read" });
		expect((await guest({ ...edit, revision: 9 })).status).toBe(403);
		expect((await guest(permission(9, "edit"))).status).toBe(403);
		expect((await groups(permission(9, "edit"))).ok).toBe(true);
		expect((await guest({ action: "add", id, revision: 10, text: "Mine" })).ok).toBe(true);
		await host.close();
		host = await start();
		const visible = (await (await guest()).json())[0];
		expect(visible.access).toBe("edit");
		expect(visible).not.toHaveProperty("members");
		expect((await groups(permission(10, "none"))).status).toBe(409);
		expect((await groups(permission(11, "none"))).ok).toBe(true);
		expect(await (await guest()).json()).toEqual([]);
		expect((await guest({ action: "add", id, revision: 12, text: "Denied" })).status).toBe(404);
		await owner(`sharing/members/${invite.pathname.split("/").pop()}`, undefined, "DELETE");
		expect((await guest()).status).toBe(401);
		expect((await groups({ id, revision: 12, action: "delete" })).ok).toBe(true);
		expect(await (await groups()).json()).toEqual([]);
	} finally {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
it("enforces the note group limit per chat without leaking missing chats", async () => {
	const { server, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const route = `/api/channels/${chat.id}/notes`;
	const create = (i: number) =>
		api(route, { method: "POST", body: JSON.stringify({ action: "create", title: `Group ${i}` }) });
	expect((await api("/api/channels/missing/notes")).status).toBe(404);
	const calls = await Promise.all(Array.from({ length: 13 }, (_, i) => create(i)));
	expect(calls.filter(({ status }) => status === 200)).toHaveLength(12);
	expect(calls.filter(({ status }) => status === 409)).toHaveLength(1);
});

it("sends only the changed text when a chat opts into compact note edits", async () => {
	const { server, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const route = `/api/channels/${chat.id}/notes`;
	const save = async (change: object) => {
		const response = await api<NoteGroup>(route, { method: "POST", body: JSON.stringify(change) });
		expect(response.status).toBe(200);
		return response.data;
	};
	const body = "A long paragraph. ".repeat(480);
	const { id } = await save({ action: "create", title: "Field notes" });
	const { notes } = await save({ action: "add", revision: 1, id, text: body });
	const { data: base } = await api<LiveFrame>(`${route}?live=`);
	if (base.kind !== "snapshot") throw Error("Missing initial note");
	const url = `${route}?live=${base.token}`;
	await save({ action: "edit", id, revision: 2, note: expectPresent(notes[0]).id, text: `${body}📚` });
	const { data: latest } = await api(route);
	const { data: patch } = await api<LiveFrame>(`${url}&textEdits=1`);
	if (patch.kind !== "delta") throw Error("Did not receive compact text changes");
	expect(JSON.stringify(patch)).not.toContain("paragraph");
	expect(applyDelta(base.value, patch.edits)).toEqual(latest);
	const { data: old } = await api(url);
	expect(JSON.stringify(old)).toContain("paragraph");
});
