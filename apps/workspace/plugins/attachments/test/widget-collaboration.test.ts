import { openObject } from "@tome/kit/objects";
import { chatWidget } from "@tome/shared";
import { connectHostObjects } from "../../../test/support/host-objects.js";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { saveAttachment } from "../server/save-attachment.js";

const { start, stop } = useChatHost();
const origin = "https://widgets.example.test";
const config = { devMode: true, phone: { port: 0, origin, sharing: true } };
const post = (value: object): RequestInit => ({
	method: "POST",
	body: JSON.stringify(value),
	headers: { "content-type": "application/json" },
});
async function json(response: Response) {
	const data = await response.json();
	expect(response.ok, data.error).toBe(true);
	return data;
}

async function open() {
	let host = await start(config);
	const channel = await host.live.runtime.createChannel({ agentId: "agent-tome" });
	const root = `/api/channels/${channel.id}/sharing`;
	const html = '<!-- tome {"id":"board","name":"Board","views":["widget"]} --><h2>Seats</h2>';
	const file = await saveAttachment(
		host.live.db,
		{ origin: "artifact", channelId: channel.id, filename: "board.html", mimeType: "text/html" },
		Buffer.from(html),
	);
	const owner = (packet: object, id = file.id) => host.call(`/api/attachments/${id}/widget/live`, post(packet));
	async function invite(name: string, role = "collaborator") {
		const { url } = await json(await host.call(root, post({ name, role })));
		const invitation = new URL(url);
		const member = expectPresent(invitation.pathname.split("/").at(-1));
		const path = () => `http://127.0.0.1:${host.live.phonePort}/api${invitation.pathname}`;
		const joined = await fetch(`${path()}/join`, {
			...post({ token: invitation.hash.slice(1) }),
			headers: { origin },
		});
		const cookie = expectPresent(expectPresent(joined.headers.get("set-cookie")).split(";")[0]);
		return {
			member,
			data: (input?: { revision: string; text: string }) =>
				fetch(`${path()}/resources/attachments/${file.id}`, {
					method: input ? "PUT" : "GET",
					body: JSON.stringify(input),
					headers: { origin, cookie },
				}),
			post: (packet: object, id = file.id) =>
				fetch(`${path()}/resources/attachments/${id}/widget`, { ...post(packet), headers: { origin, cookie } }),
			source: (id = file.id) =>
				fetch(`${path()}/resources/attachments/${id}/widget`, { headers: { origin, cookie } }),
			grant: (access?: "read" | "edit" | "blocked", extension = "attachments") =>
				host.call(
					`${root}/members/${member}/resources/${extension}/${file.id}`,
					access ? { method: "PUT", body: JSON.stringify({ access }) } : { method: "DELETE" },
				),
			role: (role: string) =>
				host.call(`${root}/members/${member}`, { method: "PATCH", body: JSON.stringify({ role }) }),
		};
	}
	async function restart() {
		await stop();
		host = await start(config);
	}
	return { host, channel, file, html, root, owner, invite, restart };
}

it("reserves action review for the host and withdraws it when the widget audience changes", async () => {
	const { host, file, invite } = await open();
	const guest = await invite("Taylor");
	await host.live.db.updateAgent("agent-tome", { enabledTools: ["widget_action"] });
	const path = `/api/attachments/${file.id}/widget`;
	const session = randomUUID();
	const enable = post({ session, action: "enable", actions: [{ name: "seats", input: "null", output: "number" }] });
	const { code } = await json(await host.call("/api/devices/pair", { method: "POST" }));
	const device = `http://127.0.0.1:${host.live.phonePort}`;
	const paired = await fetch(`${device}/pair`, {
		method: "POST",
		headers: { origin },
		body: new URLSearchParams({ code, name: "Test phone" }),
		redirect: "manual",
	});
	const cookie = expectPresent(paired.headers.get("set-cookie")?.split(";")[0]);
	const headers = { origin, cookie, "content-type": "application/json" };
	expect((await fetch(device + path, { headers })).status).toBe(200);
	expect((await fetch(`${device}${path}/actions`, { ...enable, headers })).status).toBe(403);
	await json(await host.call(`${path}/actions`, enable));
	await json(await guest.grant("edit"));
	expect((await host.call(`${path}/actions`, post({ session, action: "poll" }))).status).toBe(409);
	await json(await host.call(`${path}/actions`, enable));
	await json(await guest.grant());
	expect((await host.call(`${path}/actions`, post({ session, action: "poll" }))).status).toBe(409);
});

it("requires an explicit widget grant and authenticates presence and writes for this file version", async () => {
	const { host, channel, file, html, root, owner, invite } = await open();
	const guest = await invite("Ari");
	const tab = randomUUID();
	expect((await guest.post({ tab })).status).toBe(404);
	await json(await guest.grant("read", "file"));
	expect((await guest.source()).status).toBe(404);
	expect((await guest.post({ tab })).status).toBe(404);
	const choices = await json(await host.call(root));
	expect(choices.resources).toContainEqual(expect.objectContaining({ extension: "attachments", id: file.id }));
	await json(await guest.grant("edit"));
	expect(await json(await guest.source())).toEqual({ filename: "board.html", html });
	const frame = await json(await guest.post({ tab }));
	expect(frame.self).toMatchObject({ name: "Ari", access: "edit", presence: {} });
	expect(frame).not.toHaveProperty("files");
	expect(frame).not.toHaveProperty("history");
	const packet = {
		tab,
		token: frame.token,
		revision: 0,
		presence: { cursor: { x: 0.25, y: 0.75 }, selection: "seat-a", json: '{"color":"blue"}' },
	};
	await json(await guest.post(packet));
	const seen = await json(await owner({ tab: randomUUID() }));
	expect(seen.people).toEqual([
		expect.objectContaining({ id: frame.self.id, name: "Ari", presence: packet.presence }),
	]);
	const other = await saveAttachment(
		host.live.db,
		{ origin: "artifact", channelId: channel.id, filename: "board2.html", mimeType: "text/html" },
		Buffer.from(html),
	);
	expect((await guest.post({ tab }, other.id)).status).toBe(404);
	expect((await guest.source(other.id)).status).toBe(404);
	expect((await json(await owner({ tab: randomUUID() }, other.id))).json).toBe("{}");
	expect((await guest.post({ ...packet, presence: { ...packet.presence, name: "Owner" } })).status).toBe(400);
	expect((await guest.post({ ...packet, presence: { cursor: { x: 2, y: 0 } } })).status).toBe(400);
	expect((await guest.post({ ...packet, presence: { json: "bad" } })).status).toBe(400);
	expect((await guest.post({ ...packet, presence: { json: JSON.stringify("x".repeat(4095)) } })).status).toBe(400);
	const leave = await json(await guest.post({ ...packet, leave: true }));
	expect(leave.people.some((p: { name: string }) => p.name === "Ari")).toBe(false);
	expect((await json(await owner({ tab: randomUUID() }))).people.some((p: { name: string }) => p.name === "Ari")).toBe(
		false,
	);
});

it("merges independent widget edits, acknowledges retries after restart, and rejects stale audiences", async () => {
	const { owner, invite, restart } = await open();
	const guest = await invite("Ari");
	await json(await guest.grant("edit"));
	const tab = randomUUID();
	const ownerTab = randomUUID();
	const first = await json(await guest.post({ tab }));
	const host = await json(await owner({ tab: ownerTab }));
	const save = { tab, token: first.token, revision: 0, save: { expected: 0, previous: "{}", json: '{"seat":"A"}' } };
	await json(await guest.post(save));
	const merged = await json(
		await owner({
			tab: ownerTab,
			token: host.token,
			revision: 0,
			save: { expected: 0, previous: "{}", json: '{"count":2}' },
		}),
	);
	expect(JSON.parse(merged.json)).toEqual({ seat: "A", count: 2 });
	await restart();
	const retried = await json(await guest.post(save));
	expect(retried.revision).toBe(2);
	expect(JSON.parse(retried.json)).toEqual({ seat: "A", count: 2 });
	const other = await invite("Mira");
	await json(await other.grant("read"));
	expect((await guest.post(save)).status).toBe(409);
	const current = await json(await guest.post({ tab }));
	expect(current.people).toEqual([]);
	expect((await guest.post({ tab, token: current.token, revision: 2 })).status).toBe(200);
	await json(await guest.grant());
	expect((await guest.source()).status).toBe(404);
	expect((await guest.post({ tab, token: current.token, revision: 2 })).status).toBe(404);
	const now = await json(await owner({ tab: ownerTab }));
	expect(now.people.some((peer: { name: string }) => peer.name === "Ari")).toBe(false);
	expect(JSON.parse(now.json)).toEqual({ seat: "A", count: 2 });
});

it("does not replay an acknowledged widget edit after another editor undoes it", async () => {
	const { owner, invite, restart } = await open();
	const guest = await invite("Lee");
	await json(await guest.grant("edit"));
	const tab = randomUUID();
	const { token } = await json(await guest.post({ tab }));
	const save = { tab, token, revision: 0, save: { expected: 0, previous: "{}", json: '{"booked":true}' } };
	await json(await guest.post(save));
	const desk = randomUUID();
	const view = await json(await owner({ tab: desk }));
	await json(
		await owner({
			tab: desk,
			token: view.token,
			revision: 1,
			save: { expected: 1, previous: view.json, json: '{"seats":2}' },
		}),
	);
	await restart();
	expect((await guest.post(save)).status).toBe(409);
	expect(await json(await owner({ tab: desk }))).toMatchObject({ revision: 2, json: '{"seats":2}' });
});

it("allows read presence but rechecks role downgrades and changed or deleted source files", async () => {
	const { host, file, owner, invite } = await open();
	const guest = await invite("Sam", "viewer");
	await json(await guest.grant("edit"));
	const tab = randomUUID();
	const frame = await json(await guest.post({ tab }));
	expect(frame.self.access).toBe("read");
	const save = { expected: 0, previous: "{}", json: '{"secret":"changed"}' };
	expect((await guest.post({ tab, token: frame.token, revision: 0, save })).status).toBe(403);
	await json(await guest.role("collaborator"));
	const edit = await json(await guest.post({ tab }));
	expect(edit.self.access).toBe("edit");
	await json(await guest.post({ tab, token: edit.token, revision: 0, save }));
	await json(await guest.role("viewer"));
	expect((await guest.post({ tab, token: edit.token, revision: 1, save })).status).toBe(409);
	const reader = await json(await guest.post({ tab }));
	expect(reader.self.access).toBe("read");
	expect((await guest.post({ tab, token: reader.token, revision: 1, save })).status).toBe(403);
	await writeFile(file.diskPath, "<script>changed</script>");
	expect((await guest.source()).status).toBe(404);
	await rm(file.diskPath);
	expect((await guest.source()).status).toBe(404);
	await host.live.db.deleteChannel(file.channelId ?? "");
	expect((await owner({ tab })).status).toBe(404);
	expect((await guest.source()).status).toBe(404);
});

it("syncs a large document once, then delivers presence without repeating the same state", async () => {
	const { owner, invite } = await open();
	const participant = await invite("Ren");
	await json(await participant.grant("edit"));
	const tab = randomUUID();
	const start = await json(await participant.post({ tab }));
	const next = { tab, token: start.token, revision: 0 };
	const payload = JSON.stringify({ notes: "多".repeat(345000) });
	const presence = { json: JSON.stringify("é".repeat(2047)) };
	expect(Buffer.byteLength(presence.json)).toEqual(4096);
	const saved = await json(
		await participant.post({ ...next, save: { expected: 0, previous: "{}", json: payload }, presence }),
	);
	expect(saved.revision).toEqual(1);
	expect(saved.json === payload).toBe(true);
	const other = await json(await owner({ tab: randomUUID() }));
	expect(other.json === payload).toBe(true);
	expect(other.people[0]?.presence).toEqual(presence);
	const skip = await json(await participant.post({ ...next, revision: 1, presence: { selection: "chapter 3" } }));
	expect(skip).not.toHaveProperty("json");
	expect(skip.self.presence).toEqual({ selection: "chapter 3" });
	expect((await participant.post({ ...next, presence: { json: `${presence.json} ` } })).status).toBe(413);
	const invalid = await participant.post({
		...next,
		revision: 1,
		save: { expected: 1, previous: payload, json: JSON.stringify("多".repeat(355000)) },
	});
	expect(invalid.status).toBe(413);
	expect((await json(await owner({ tab: randomUUID() }))).revision).toBe(1);
});

it("refreshes an open widget after a guest saves its shared JSON resource", async () => {
	const { host, file, invite, owner } = await open();
	const guest = await invite("Kim");
	await json(await guest.grant("edit"));
	const first = await json(await guest.data());
	expect(first.text).toBe("{}");
	const link = await connectHostObjects(host.live);
	try {
		const widget = await openObject(link, chatWidget, file.id);
		const next = { revision: first.revision, text: '{"seats":4}' };
		const saved = await json(await guest.data(next));
		expect(saved.text).toBe(next.text);
		expect((await guest.data(next)).status).toBe(409);
		expect((await json(await owner({ tab: randomUUID() }))).json).toBe(next.text);
		await expect
			.poll(() => widget.getSnapshot(), { timeout: 2000 })
			.toMatchObject({ status: "ready", value: { revision: 1, json: next.text } });
	} finally {
		link.close();
	}
});

it("denies a stale session and reuses a presence slot as soon as someone leaves", async () => {
	const { host, file, owner, invite, root } = await open();
	const guest = await invite("Kai");
	await json(await guest.grant("edit"));
	const tab = randomUUID();
	const one = await json(await guest.post({ tab }));
	const rest = await Promise.all(Array.from({ length: 31 }, () => owner({ tab: randomUUID() }).then(json)));
	expect(Math.max(...rest.map((item) => item.people.length))).toBe(31);
	expect((await owner({ tab: randomUUID() })).status).toBe(429);
	await json(await guest.post({ tab, token: one.token, revision: 0, leave: true }));
	expect((await json(await owner({ tab: randomUUID() }))).people).toHaveLength(31);
	expect((await host.call(`${root}/members/${guest.member}`, { method: "DELETE" })).ok).toBe(true);
	expect((await guest.source(file.id)).status).toBe(401);
});

it("keeps invalid participant data out of widget presence and accepts a repaired record", async () => {
	const { host, invite, owner } = await open();
	const guest = await invite("Val");
	await json(await guest.grant("edit"));
	const sql = host.live.db.sqlite;
	await sql.run("UPDATE tome_app_members SET name=CAST(name AS BLOB) WHERE id=?", guest.member);
	expect((await guest.post({ tab: randomUUID() })).status).toBe(500);
	await sql.run("UPDATE tome_app_members SET name='Val' WHERE id=?", guest.member);
	expect((await json(await owner({ tab: randomUUID() }))).people).toEqual([]);
	expect((await json(await guest.post({ tab: randomUUID() }))).self.name).toBe("Val");
});

it("restores delegated sharing across processes but never carries a pending widget approval to a new host", async () => {
	const { host, channel, root, file } = await open();
	await host.live.db.updateAgent("agent-tome", { enabledTools: ["widget_action"] });
	const { url } = await json(
		await host.call(
			`${root}/management/invitations`,
			post({
				name: "Organizer",
				role: "viewer",
				accessRole: "admin",
			}),
		),
	);
	const session = randomUUID();
	const dataDir = host.live.db.dataDir;
	await stop();
	const request = execFileSync(
		process.execPath,
		["--import", "tsx", fileURLToPath(new URL("./fixtures/widget-restart.mjs", import.meta.url))],
		{
			input: JSON.stringify({ origin, dataDir, channel: channel.id, file: file.id, url, session }),
			encoding: "utf8",
			timeout: 20000,
		},
	);
	expect(request).toMatch(/^[\da-f-]{36}$/);
	const reopened = await start(config);
	const path = `/api/attachments/${file.id}/widget`;
	expect((await reopened.call(`${path}/actions`, post({ session, action: "run", id: request }))).status).toBe(409);
	expect(await json(await reopened.call(`${path}/live`, post({ tab: randomUUID() })))).toMatchObject({
		revision: 0,
		json: "{}",
	});
}, 30000);
