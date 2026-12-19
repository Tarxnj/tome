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
		expect(await (await guest()).json()).toEqual([]);
		expect((await guest({ action: "add", id, revision: 1, text: "private" })).status).toBe(404);
		expect((await groups({ id, revision: 1, action: "access", access: "edit" })).status).toBe(200);
		const add = { action: "add", id, revision: 2, text: "A" };
		const writes = await Promise.all([guest(add), guest(add)]);
		expect(writes.map((r) => r.status).sort()).toEqual([200, 409]);
		const { notes } = await (await groups({ ...add, revision: 3, text: "B" })).json();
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
		await owner("sharing/access", { ...team, role: "remove" }, "PUT");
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
