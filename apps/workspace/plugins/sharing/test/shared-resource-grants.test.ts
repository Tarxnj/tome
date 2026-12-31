import { assertPresent, expectPresent } from "../../../../../test/expect-present.ts";
import { canGrant } from "../server/resources.js";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { legacyGrants } from "../../../test/support/legacy-sharing.js";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { Type } from "typebox";
import { it, expect } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";

async function setup(replacement?: AppExtension) {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-resources-"));
	const origin = "https://host.example";
	const app: AppExtension = {
		name: "reports",
		async start({ db }) {
			await db.sqlite.exec(
				"CREATE TABLE reports(channel TEXT PRIMARY KEY, value TEXT); CREATE TABLE records(channel TEXT, id TEXT,value TEXT,PRIMARY KEY(channel,id))",
			);
			return {
				resources: {
					async list(tx, channel) {
						return (await tx.get("SELECT 1 FROM reports WHERE channel=?", channel))
							? [
									{ id: "summary", title: "Report" },
									{
										id: "counter",
										title: "Counter",
										kind: "json",
										schema: Type.Object({ count: Type.Integer() }),
										actions: [
											{
												id: "increment",
												label: "Add one",
												apply: (text) => JSON.stringify({ count: JSON.parse(text).count + 1 }),
											},
											{ id: "invalid", label: "Bad update", apply: () => "{}" },
										],
									},
									{ id: "status", title: "Status", readOnly: true },
									{
										id: "record",
										title: "Record",
										kind: "json",
										schema: Type.Object({ count: Type.Integer() }, { additionalProperties: false }),
									},
									{ id: "export", title: "Export", kind: "download", filename: "Report 1.csv" },
								]
							: [];
					},
					async read(tx, channel, id) {
						if (id === "export") return new TextEncoder().encode("name,count\nexample,4");
						if (id === "record" || id === "counter")
							return (
								(
									await tx.get<{ value: string }>(
										"SELECT value FROM records WHERE channel=? AND id=?",
										channel,
										id,
									)
								)?.value ?? '{"count":0}'
							);
						return expectPresent(
							await tx.get<{ value: string }>("SELECT value FROM reports WHERE channel=?", channel),
						).value;
					},
					async write(tx, channel, id, text) {
						if (id === "record" || id === "counter") {
							await tx.run("INSERT OR REPLACE INTO records VALUES(?,?,?)", channel, id, text);
							return;
						}
						await tx.run("UPDATE reports SET value=? WHERE channel=?", text, channel);
					},
				},
			};
		},
	};
	const host = await createTomeServer({
		dataDir,
		port: 0,
		devMode: true,
		phone: { origin, port: 0, sharing: true },
		appExtensions: [replacement ?? app],
	});
	const close = async () => {
		await host.close();
		await rm(dataDir, { recursive: true, force: true });
	};
	try {
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		const other = await host.runtime.createChannel({ agentId: "agent-tome" });
		if (!replacement) await host.db.sqlite.run("INSERT INTO reports VALUES(?,?)", chat.id, "owner");
		const owner = (path = "", method = "GET", body?: unknown, channel = chat.id) =>
			fetch(`${host.url}/api/channels/${channel}/sharing${path}`, {
				method,
				headers: { "x-tome-token": host.token },
				body: JSON.stringify(body),
			});
		const link = new URL((await (await owner("", "POST", { name: "Guest", role: "viewer" })).json()).url);
		const id = link.pathname.split("/").at(-1);
		const root = `http://127.0.0.1:${host.phonePort}/api${link.pathname}`;
		const session = await fetch(`${root}/join`, {
			method: "POST",
			headers: { origin },
			body: JSON.stringify({ token: link.hash.slice(1) }),
		});
		const cookie = expectPresent(expectPresent(session.headers.get("set-cookie")).split(";")[0]);
		const guest = (path: string, body?: unknown) =>
			fetch(root + path, { method: body ? "PUT" : "GET", headers: { origin, cookie }, body: JSON.stringify(body) });
		const member = `/members/${id}`,
			path = "/resources/reports/summary";
		const follow = (etag: string) =>
			fetch(root, {
				headers: { origin, cookie, "if-none-match": etag, prefer: "wait=3" },
				signal: AbortSignal.timeout(2200),
			});
		return { host, dataDir, close, chat, other, id, owner, guest, member, path, follow };
	} catch (error) {
		await close();
		throw error;
	}
}
it("refreshes an open guest feed when the owner shares or removes an individual item", async () => {
	const { owner, guest, member, path, close, follow } = await setup();
	try {
		let feed = await guest("");
		for (const method of ["PUT", "DELETE"]) {
			const pending = follow(expectPresent(feed.headers.get("etag")));
			expect(await Promise.race([pending.then(() => "returned"), delay(60, "waiting")])).toBe("waiting");
			expect((await owner(member + path, method, method === "PUT" ? { access: "read" } : undefined)).ok).toBe(true);
			feed = await pending;
			expect((await feed.json()).resources).toMatchObject(method === "PUT" ? [{ id: "summary" }] : []);
		}
		expect((await guest(path)).status).toBe(404);
	} finally {
		await close();
	}
});

it("limits extension resources by channel, grant, role, project, cookie and revocation", async () => {
	const { host, close, other, id, owner, guest, member, path } = await setup();
	try {
		expect((await (await owner()).json()).resources[0]).toMatchObject({
			id: "summary",
			extension: "reports",
			title: "Report",
		});
		expect((await guest(path)).ok).toBe(false);
		expect((await owner(member + path, "PUT", { access: "edit" }, other.id)).ok).toBe(false);
		expect((await owner(`${member + path}2`, "PUT", { access: "edit" })).ok).toBe(false);
		expect((await owner(member + path, "PUT", { access: "edit" })).ok).toBe(true);
		expect((await (await guest("")).json()).resources).toMatchObject([{ id: "summary", access: "read" }]);
		const report = await (await guest(path)).json();
		expect(report.text).toBe("owner");
		const update = { text: "edited", revision: report.revision };
		expect((await guest(path, update)).status).toBe(403);
		expect((await owner(member, "PATCH", { role: "collaborator" })).ok).toBe(true);
		expect((await guest(path, update)).ok).toBe(true);
		expect((await guest(path, update)).status).toBe(409);
		expect((await (await guest(path)).json()).text).toBe("edited");
		const limits = { posting: true, downloads: true, history: false, stop: true };
		expect((await owner("/project", "PUT", limits)).ok).toBe(true);
		expect((await guest(path)).ok).toBe(false);
		expect((await owner("/project", "PUT", { ...limits, history: true })).ok).toBe(true);
		expect((await guest(path)).ok).toBe(true);
		expect((await owner(member + path, "DELETE")).ok).toBe(true);
		expect((await guest(path)).ok).toBe(false);
		expect((await owner(member + path, "PUT", { access: "read" })).ok).toBe(true);
		await host.db.sqlite.run("INSERT INTO reports VALUES(?,?)", other.id, "another report");
		const inherited = `/in/${other.id}${path}`;
		const rule = { members: [id], scope: "workspace", group: "Design" };
		expect((await owner("/access", "PUT", { ...rule, role: "editor" })).ok).toBe(true);
		expect((await guest(inherited)).ok).toBe(false);
		expect((await owner(member + path, "PUT", { access: "edit" }, other.id)).ok).toBe(true);
		const inheritedFeed = await (await owner("", "GET", undefined, other.id)).json();
		expect(inheritedFeed.inheritedMembers).toMatchObject([{ id, name: "Guest" }]);
		expect(inheritedFeed.resources[0].grants[expectPresent(id)]).toBe("edit");
		expect(await (await guest(inherited)).json()).toMatchObject({ text: "another report", access: "edit" });
		expect(await (await guest(path)).json()).toMatchObject({ text: "edited", access: "read" });
		expect((await owner(member + path, "DELETE", undefined, other.id)).ok).toBe(true);
		expect((await guest(path)).ok).toBe(true);
		expect((await guest(inherited)).ok).toBe(false);
		expect(
			(await owner("/audience", "PUT", { extension: "reports", id: "summary", access: "edit" }, other.id)).ok,
		).toBe(true);
		const shared = await (await guest(inherited)).json();
		expect(shared.text).toBe("another report");
		expect((await guest(inherited, { text: "new", revision: shared.revision })).ok).toBe(true);
		expect((await owner("/access", "PUT", { ...rule, role: "viewer" })).ok).toBe(true);
		const view = await (await guest(inherited)).json();
		expect(view.text).toBe("new");
		expect((await guest(inherited, { text: "forbidden", revision: view.revision })).status).toBe(403);
		expect((await owner(member, "DELETE")).ok).toBe(true);
		expect((await guest(inherited)).ok).toBe(false);
		expect((await guest(path)).ok).toBe(false);
	} finally {
		await close();
	}
});

it("refuses edits to read-only items and checks structured records before committing a revision", async () => {
	const { owner, guest, member, close } = await setup();
	try {
		const record = "/resources/reports/record";
		const status = "/resources/reports/status";
		await owner(member, "PATCH", { role: "collaborator" });
		expect((await owner(member + status, "PUT", { access: "edit" })).status).toBe(404);
		expect((await owner("/audience", "PUT", { extension: "reports", id: "status", access: "edit" })).status).toBe(
			404,
		);
		expect((await owner(member + record, "PUT", { access: "edit" })).status).toBe(200);
		const doc = await (await guest(record)).json();
		expect(doc).toMatchObject({ access: "edit", text: '{"count":0}' });
		expect((await guest(record, { text: '{"count":"wrong"}', revision: doc.revision })).status).toBe(400);
		expect((await guest(record, { text: "{", revision: doc.revision })).status).toBe(400);
		const update = { text: '{"count":3}', revision: doc.revision };
		expect((await guest(record, update)).status).toBe(200);
		expect((await guest(record, update)).status).toBe(409);
		expect((await (await guest(record)).json()).text).toBe(update.text);
	} finally {
		await close();
	}
});

it("honors a personal block over a discussion grant, including a saved download URL", async () => {
	const { owner, guest, member, close, other, id } = await setup();
	try {
		const path = "/resources/reports/export";
		const grant = { extension: "reports", id: "export", access: "read" };
		expect((await owner("/audience", "PUT", grant)).status).toBe(200);
		const res = await guest(path);
		expect(res.headers.get("content-disposition")).toContain("Report%201.csv");
		expect(await res.text()).toBe("name,count\nexample,4");
		expect((await owner(member + path, "PUT", { access: "edit" })).status).toBe(404);
		expect((await owner(member + path, "PUT", { access: "blocked" })).status).toBe(200);
		expect((await guest(path)).status).toBe(404);
		expect((await (await guest("")).json()).resources).toEqual([]);
		expect((await owner(member + path, "DELETE")).status).toBe(200);
		expect((await guest(path)).status).toBe(200);
		await owner("/access", "PUT", { members: [id], scope: "workspace", group: "Team", role: "viewer" });
		expect((await guest(`/in/${other.id}${path}`)).status).toBe(404);
		const limits = { posting: true, history: true, downloads: false, stop: true };
		await owner("/project", "PUT", limits);
		expect((await guest(path)).status).toBe(404);
		expect((await (await guest("")).json()).resources).toEqual([]);
		await owner("/project", "PUT", { ...limits, downloads: true, history: false });
		expect((await guest(path)).status).toBe(404);
	} finally {
		await close();
	}
});

it("preserves earlier grants when upgrading and keeps blocks across restarts", async () => {
	const { host, dataDir, close, chat, id, member, owner, path } = await setup();
	try {
		expect((await owner(member + path, "PUT", { access: "read" })).ok).toBe(true);
		await host.db.sqlite.exec(`${legacyGrants}DELETE FROM tome_app_migrations WHERE id=12;`);
		await host.db.sqlite.run("INSERT INTO tome_app_notebooks VALUES ('group',?,'Notes',1,'selected','[]')", chat.id);
		assertPresent(id);
		await host.db.sqlite.run("INSERT INTO tome_app_note_grants VALUES ('group',?,'read')", id);
		await host.db.sqlite.run(
			"INSERT INTO tome_app_attachments VALUES ('att-test',?,'test','text/plain',0,'text','test','today')",
			chat.id,
		);
		await host.db.sqlite.run("INSERT INTO tome_app_file_grants VALUES (?,'att-test')", id);
		await host.close();
		const { TomeDb } = await import("../../../src/storage/database.js");
		const upgraded = await TomeDb.open(dataDir);
		const query = "SELECT access FROM tome_app_shared_resources WHERE member=? AND channel_id=?";
		try {
			assertPresent(id);
			expect(
				await upgraded.sqlite.all(
					"SELECT extension,access FROM tome_app_shared_resources WHERE member=? AND channel_id=? ORDER BY extension",
					id,
					chat.id,
				),
			).toEqual([
				{ extension: ":notes", access: "read" },
				{ extension: "file", access: "read" },
				{ extension: "reports", access: "read" },
			]);
			await upgraded.sqlite.run("UPDATE tome_app_resource_grants SET access='blocked' WHERE member=?", id);
		} finally {
			await upgraded.close();
		}
		const reopened = await TomeDb.open(dataDir);
		try {
			assertPresent(id);
			expect(await reopened.sqlite.get(query, id, chat.id)).toBeUndefined();
			expect(
				await reopened.sqlite.get("SELECT access FROM tome_app_resource_grants WHERE member=?", id),
			).toMatchObject({ access: "blocked" });
		} finally {
			await reopened.close();
		}
	} finally {
		await close();
	}
});

it("authorizes only the declared actions on an item and rechecks each revision and membership", async () => {
	const { owner, guest, member, close } = await setup();
	try {
		const path = "/resources/reports/counter";
		const access = (access: string) => owner(member + path, "PUT", { access });
		expect((await access("edit")).ok).toBe(true);
		const counter = (await (await owner("", "GET")).json()).resources.find(
			(item: { id: string }) => item.id === "counter",
		);
		expect(counter.actions).toEqual([
			{ id: "increment", label: "Add one" },
			{ id: "invalid", label: "Bad update" },
		]);
		const view = await (await guest(path)).json();
		expect(view.actions).toBeUndefined();
		const inc = { revision: view.revision, action: "increment" };
		expect((await guest(path, inc)).status).toBe(403);
		await owner(member, "PATCH", { role: "collaborator" });
		const edit = await (await guest(path)).json();
		expect(edit.actions[0]).toEqual({ id: "increment", label: "Add one" });
		expect((await guest(path, { revision: view.revision, text: '{"count":40}' })).status).toBe(403);
		expect((await guest(path, { ...inc, action: "unknown" })).status).toBe(404);
		expect((await guest(path, { ...inc, action: "invalid" })).status).toBe(400);
		expect((await guest(path, { ...inc, text: "{}" })).status).toBe(400);
		expect((await (await guest(path, inc)).json()).text).toBe('{"count":1}');
		expect((await guest(path, inc)).status).toBe(409);
		await access("read");
		expect((await guest(path, inc)).status).toBe(403);
		await access("blocked");
		expect((await guest(path, inc)).status).toBe(404);
		expect((await guest(path)).status).toBe(404);
	} finally {
		await close();
	}
});

it("limits a collaborator to selected resource actions, even with a discussion-wide edit grant", async () => {
	const { owner, guest, member, close, id } = await setup();
	try {
		const path = "/resources/reports/counter";
		await owner(member, "PATCH", { role: "collaborator" });
		expect((await owner("/audience", "PUT", { extension: "reports", id: "counter", access: "edit" })).status).toBe(
			200,
		);
		const grant = (actions: string[], access = "edit") => owner(member + path, "PUT", { access, actions });
		expect((await grant(["increment"])).status).toBe(200);
		const view = await (await guest(path)).json();
		expect(view.actions).toEqual([{ id: "increment", label: "Add one" }]);
		const record = (await (await owner("", "GET")).json()).resources.find(
			(entry: { id: string }) => entry.id === "counter",
		);
		expect(record.actionGrants[expectPresent(id)]).toEqual(["increment"]);
		expect((await grant(["missing"])).status).toBe(404);
		expect((await grant(["increment"], "read")).status).toBe(400);
		expect((await grant([])).status).toBe(400);
		expect(
			(await owner(`${member}/resources/reports/summary`, "PUT", { access: "edit", actions: ["increment"] })).status,
		).toBe(404);
		expect((await guest(path, { action: "invalid", revision: view.revision })).status).toBe(403);
		const update = await (await guest(path, { action: "increment", revision: view.revision })).json();
		expect(update.text).toBe('{"count":1}');
		expect(update.actions).toEqual(view.actions);
		await grant(["invalid"]);
		expect((await guest(path, { action: "increment", revision: update.revision })).status).toBe(403);
		await owner(member + path, "DELETE");
		expect((await (await guest(path)).json()).actions).toHaveLength(2);
	} finally {
		await close();
	}
});

it("finishes an edit on its original service and rejects stale edits after a live change", async () => {
	const waiting = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const closed: string[] = [];
	let value = "initial";
	const reports = (version: string): AppExtension => ({
		name: "reports",
		apiVersion: 1,
		reload: "live",
		start() {
			if (version === "broken") throw new Error("Startup failed");
			return {
				resources: {
					async list() {
						return [{ id: "summary", title: version }];
					},
					async read() {
						return value;
					},
					async write(_tx, _channel, _id, next) {
						if (version === "first") {
							waiting.resolve();
							await finish.promise;
						}
						value = next;
					},
				},
				close() {
					closed.push(version);
				},
			};
		},
	});
	const { host, owner, guest, member, path, close } = await setup(reports("first"));
	try {
		expect((await owner(member, "PATCH", { role: "collaborator" })).ok).toBe(true);
		expect((await owner(member + path, "PUT", { access: "edit" })).ok).toBe(true);
		const { revision } = await (await guest(path)).json();
		const pending = guest(path, { revision, text: "edited" });
		await waiting.promise;
		const changing = host.reloadApp(reports("second"));
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(closed).toEqual([]);
		finish.resolve();
		const saved = await (await pending).json();
		expect(saved.text).toBe("edited");
		await changing;
		expect((await (await guest("")).json()).resources[0]?.title).toBe("second");
		expect(closed).toEqual(["first"]);
		await expect(host.reloadApp(reports("broken"))).rejects.toThrow("Startup failed");
		expect((await guest(path, { revision: saved.revision, text: "old" })).status).toBe(409);
		const fresh = await (await guest(path)).json();
		expect(fresh.text).toBe("edited");
		const results = await Promise.all(["a", "b"].map((text) => guest(path, { revision: fresh.revision, text })));
		expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
		expect((await owner(member + path, "DELETE")).ok).toBe(true);
		expect((await guest(path)).status).toBe(404);
	} finally {
		finish.resolve();
		await close();
	}
	expect(closed).toEqual(["first", "second"]);
});

it("keeps a saved action private when a workspace or project rule restricts the original invitation", async () => {
	const { owner, guest, member, id, close } = await setup();
	try {
		const path = "/resources/reports/counter";
		expect((await owner(member, "PATCH", { role: "collaborator" })).ok).toBe(true);
		expect((await owner(member + path, "PUT", { access: "edit", actions: ["increment"] })).ok).toBe(true);
		const before = await (await guest(path)).json();
		const edit = { revision: before.revision, action: "increment" };
		const rule = { scope: "project", group: "", members: [id] };
		expect((await owner("/access", "PUT", { ...rule, role: "viewer" })).ok).toBe(true);
		expect((await guest(path, edit)).status).toBe(403);
		expect((await (await guest(path)).json()).actions).toBeUndefined();
		const limits = { history: false, posting: true, stop: true, downloads: true };
		expect((await owner("/workspace", "PUT", limits)).ok).toBe(true);
		expect((await owner("/access", "PUT", { ...rule, role: "remove" })).ok).toBe(true);
		expect((await guest(path)).status).toBe(404);
		expect((await guest(path, edit)).status).toBe(404);
		expect((await owner("/workspace", "PUT", { ...limits, history: true })).ok).toBe(true);
		expect((await (await guest(path, edit)).json()).text).toBe('{"count":1}');
	} finally {
		await close();
	}
});

it("upgrades machine assignments and direct guests without widening access, then persists workspace restrictions", async () => {
	const { host, owner, member, id, path, dataDir, close } = await setup();
	const { TomeDb } = await import("../../../src/storage/database.js");
	try {
		await owner(member, "PATCH", { role: "collaborator" });
		await owner(member + path, "PUT", { access: "edit" });
		await owner("/access", "PUT", { group: "", role: "viewer", scope: "workspace", members: [id] });
		await host.db.sqlite.exec(`
			ALTER TABLE tome_app_ssh_work DROP COLUMN access;
			ALTER TABLE tome_app_ssh_work DROP COLUMN projects;
			INSERT INTO tome_app_ssh_work VALUES ('studio','["agent-tome"]',3);
			DROP TABLE tome_app_workspace_limits;
			DELETE FROM tome_app_migrations WHERE id>=18;
		`);
		await host.close();
		const updated = await TomeDb.open(dataDir);
		try {
			expect(await updated.sqlite.get("SELECT * FROM tome_app_ssh_work")).toEqual({
				machine: "studio",
				agents: '["agent-tome"]',
				revision: 3,
				projects: null,
				access: null,
			});
			expect(
				await updated.sqlite.get("SELECT access FROM tome_app_shared_resources WHERE member=?", expectPresent(id)),
			).toEqual({ access: "read" });
			await updated.sqlite.run("INSERT INTO tome_app_workspace_limits VALUES(1,1,0,1,1)");
		} finally {
			await updated.close();
		}
		const again = await TomeDb.open(dataDir);
		try {
			assertPresent(id);
			expect(
				await again.sqlite.get("SELECT access FROM tome_app_shared_resources WHERE member=?", id),
			).toBeUndefined();
			expect(await again.sqlite.get("SELECT access FROM tome_app_resource_grants WHERE member=?", id)).toMatchObject(
				{ access: "edit" },
			);
		} finally {
			await again.close();
		}
	} finally {
		await close();
	}
});

it("identifies each source of an inherited rule and keeps a blocked branch private", async () => {
	const { host, close, owner, guest, id, path } = await setup();
	try {
		const child = (name: string, parentId: string) =>
			host.db.createProject({ name, defaults: { parentId, model: false, instructions: false } });
		const division = await child("Products", "agent-tome");
		const team = await child("Design", division.id);
		const teamChat = await host.runtime.createChannel({ agentId: team.id });
		const divisionChat = await host.runtime.createChannel({ agentId: division.id });
		const rule = (role: string, channel: string, members = [id]) =>
			owner("/access", "PUT", { group: "Reviewers", scope: "project", role, members }, channel);
		expect((await rule("editor", teamChat.id, [id, "00000000-0000-0000-0000-000000000000"])).status).toBe(404);
		expect((await (await owner("", "GET", undefined, teamChat.id)).json()).rules).toEqual([]);
		for (const channel of [divisionChat.id, teamChat.id]) expect((await rule("editor", channel)).ok).toBe(true);
		const project = await child("New site", team.id);
		const chat = await host.runtime.createChannel({ agentId: project.id });
		const inherited = `/in/${chat.id}${path}`;
		await host.db.sqlite.run("INSERT INTO reports VALUES(?,?)", chat.id, "proposal");
		expect(
			(await owner("/audience", "PUT", { extension: "reports", id: "summary", access: "edit" }, chat.id)).ok,
		).toBe(true);
		const view = await (await owner("", "GET", undefined, chat.id)).json();
		expect(view.rules).toHaveLength(2);
		expect(view.rules).toEqual(
			expect.arrayContaining(
				[division, team].map(({ id, name }) =>
					expect.objectContaining({ inherited: true, sourceProject: { id, name } }),
				),
			),
		);
		const sources = async () => {
			const response = await owner(`/management/access/${id}`, "GET", undefined, chat.id);
			expect(response.status).toBe(200);
			return (await response.json()).sources;
		};
		const parent = expectPresent(await host.db.getAgent("agent-tome"));
		const role = { subject: { kind: "member", id }, target: { scope: "project" }, role: "viewer" };
		expect((await owner("/management/roles", "PUT", role)).ok).toBe(true);
		expect(await sources()).toContainEqual({ scope: "project", item: parent.name, kind: "direct", role: "viewer" });
		expect(await sources()).toEqual(
			expect.arrayContaining(
				["Products", "Design"].map((item) => ({
					scope: "project",
					item,
					kind: "rule",
					label: "Reviewers",
					role: "editor",
					allowsEditing: true,
				})),
			),
		);
		const report = await (await guest(inherited)).json();
		expect(report.access).toBe("edit");
		expect((await rule("blocked", divisionChat.id)).ok).toBe(true);
		expect((await guest(inherited)).ok).toBe(false);
		expect((await guest(inherited, { revision: report.revision, text: "forbidden" })).ok).toBe(false);
		expect((await rule("remove", divisionChat.id)).ok).toBe(true);
		expect(await (await guest(inherited)).json()).toMatchObject({ access: "edit", text: "proposal" });
		const limits = { posting: true, history: false, downloads: true, stop: true };
		expect((await owner("/project", "PUT", limits, divisionChat.id)).ok).toBe(true);
		expect((await guest(inherited)).status).toBe(404);
		expect((await owner("/project", "PUT", limits, teamChat.id)).ok).toBe(true);
		const historyLimits = (items: string[]) =>
			expect.arrayContaining(items.map((item) => ({ scope: "project", item, kind: "limit", role: "history" })));
		expect(await sources()).toEqual(historyLimits(["Products", "Design"]));
		await host.db.updateAgent(team.id, { name: division.name });
		const names = [division, team].map(({ id }) => `${division.name} (${id})`);
		expect(await sources()).toEqual(historyLimits(names));
	} finally {
		await close();
	}
});

it("refuses ambiguous action names before saving a resource grant", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const action = { id: "save", label: "Save", apply: (text: string) => text };
	const api = {
		async list() {
			return [{ id: "draft", title: "Draft", actions: [action, { ...action, label: "Publish" }] }];
		},
		async read() {
			return "draft";
		},
		async write() {},
	};
	try {
		const registry = new Map([["writer", { api, instance: "current" }]]);
		await expect(canGrant(db, registry, "chat", "writer", "draft", "edit", ["save"])).rejects.toThrow(
			"Invalid or duplicate shared action",
		);
	} finally {
		await db.close();
	}
});
