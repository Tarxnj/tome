import { randomUUID } from "node:crypto";
import { issueInvitation } from "@tome/kit/auth/node";
import { expect, it, vi } from "vitest";
import { writeFile } from "node:fs/promises";
import { join as joinPath } from "node:path";
import { Check } from "typebox/value";
import { conversationId, UserEntry } from "@tome/agent";
import { SharingManagementSchema, type SharingManagement, type SharingTarget } from "@tome/shared";
import { searchWorkspace } from "../../workspace/server/search.js";
import { multiplayer } from "./sharing-host.js";

const conversation = { scope: "conversation" } as const;
const team = { scope: "workspace" } as const;
const originPath = "/sharing/management";
type Request = (path?: string, method?: string, input?: unknown) => Promise<Response>;
async function setup() {
	const reports = [
		{ id: "brief", title: "Brief" },
		{ id: "other", title: "Other" },
		{ id: "session", title: "Session" },
		{
			id: "review",
			title: "Review",
			actions: [
				{ id: "revise", label: "Revise", apply: () => "revision" },
				{ id: "approve", label: "Approve", apply: () => "approved" },
			],
		},
	];
	const list = vi.fn(async () => reports);
	const app = await multiplayer([
		{
			name: "reports",
			roles: [{ id: "reviewer", label: "Reviewer", inherits: ["participant"], permissions: ["reports.read"] }],
			start: () => ({
				resources: {
					list,
					read: async (_tx, _chat, id) => id,
					write: async () => {},
				},
			}),
		},
	]);
	const owner: Request = (path = "", method, input) => app.owner(originPath + path, method, input);
	const create = async (name: string, options: Record<string, unknown> = {}, api: Request = owner) => {
		const response = await api("/invitations", "POST", { name, role: "viewer", ...options });
		expect(response.status).toBe(201);
		const { url } = await response.json();
		const link = new URL(url);
		const id = link.pathname.split("/")[2];
		if (!id) throw new Error("Missing invitation");
		return { id, token: link.hash.slice(1), link };
	};
	const get = async (api: Request = owner): Promise<SharingManagement> => {
		const response = await api();
		expect(response.status).toBe(200);
		const result = await response.json();
		expect(Check(SharingManagementSchema, result)).toBe(true);
		return result;
	};
	const join = async (invite: Awaited<ReturnType<typeof create>>, name?: string) => {
		const fetchAsGuest = (path: string, method: string, body: unknown, cookie: string) =>
			fetch(`http://127.0.0.1:${app.host.phonePort}/api${path}`, {
				method,
				body: JSON.stringify(body),
				headers: { origin: app.origin, cookie },
			});
		const response = await fetchAsGuest(`${invite.link.pathname}/join`, "POST", { token: invite.token, name }, "");
		const cookie = response.headers.get("set-cookie")?.split(";")[0] ?? "";
		const body = await response.json();
		const path = body.path ?? invite.link.pathname;
		const guest: Request = (suffix = "", method = "GET", input) => fetchAsGuest(path + suffix, method, input, cookie);
		const manage: Request = (suffix = "", method, input) => guest(`/management${suffix}`, method, input);
		return { guest, manage, status: response.status, id: String(path.split("/")[2]) };
	};
	const assign = (
		id: string,
		role: string,
		target: SharingTarget = conversation,
		kind = "member",
		api: Request = owner,
	) => api("/roles", "PUT", { subject: { kind, id }, target, role });
	const revoke = (id: string, removeAccess = true, api: Request = owner) =>
		api(`/invitations/${id}`, "DELETE", { removeAccess });
	return { app, owner, get, create, join, assign, revoke, reports, list };
}

it("explains the actual grants, inherited editing, limits and blocks for one member without exposing credentials", async () => {
	const { app, owner, create, join, assign } = await setup();
	const group = await owner("/groups", "POST", { name: "Studio", members: [], target: team });
	const { id } = await group.json();
	expect((await assign(id, "editor", team, "group")).status).toBe(200);
	const link = await create("Designers", { target: team, group: id, maxUses: 3 });
	const person = await join(link, "Sunny");
	const path = `/access/${person.id}`;
	const explain = async (suffix = "") => {
		const result = await owner(path + suffix);
		expect(result.status).toBe(200);
		const detail = await result.json();
		expect(JSON.stringify(detail)).not.toMatch(/session_hash|credential|invitation:|sessionHash|token/i);
		expect(JSON.stringify(detail)).not.toContain(link.token);
		return detail;
	};
	expect((await assign(person.id, "viewer")).status).toBe(200);
	expect((await person.guest()).status).toBe(200);
	expect(await explain()).toMatchObject({
		discussion: "post",
		edits: true,
		manage: false,
		steer: false,
		sources: expect.arrayContaining([
			{ scope: "workspace", kind: "group", label: "Studio", role: "editor", allowsEditing: true },
			{ scope: "workspace", kind: "invitation", role: "viewer" },
			{ scope: "conversation", kind: "direct", role: "viewer" },
		]),
	});
	const item = { scope: "resource" as const, extension: "reports", id: "brief" };
	const query = `?${new URLSearchParams(item)}`;
	expect((await assign(person.id, "editor", item)).status).toBe(200);
	expect(await explain(query)).toMatchObject({ item: "edit" });
	expect((await assign(person.id, "admin")).status).toBe(200);
	expect(await explain()).toMatchObject({ manage: true });
	expect((await person.manage(path)).status).toBe(403);
	expect(
		(
			await app.owner("/sharing/access", "PUT", {
				scope: "conversation",
				role: "viewer",
				group: "Review",
				members: [person.id],
			})
		).status,
	).toBe(200);
	expect(await (await person.guest()).json()).toMatchObject({ role: "viewer" });
	expect(await explain(query)).toMatchObject({
		item: "read",
		discussion: "read",
		edits: false,
		sources: expect.arrayContaining([{ scope: "conversation", kind: "limit", label: "Review", role: "viewer" }]),
	});
	expect((await assign(person.id, "blocked", team)).status).toBe(200);
	expect((await person.guest()).status).toBe(401);
	expect(await explain()).toMatchObject({
		discussion: "none",
		edits: false,
		manage: false,
		steer: false,
		sources: expect.arrayContaining([{ scope: "workspace", kind: "direct", role: "blocked" }]),
	});
	expect((await owner(`/access/${randomUUID()}`)).status).toBe(404);
	expect((await owner(`${path}?scope=resource`)).status).toBe(400);
});

it("previews additive roles without writing, then rejects a stale group or a different proposal", async () => {
	const { owner, create, join, assign, get } = await setup();
	const { id } = await (await owner("/groups", "POST", { name: "Studio", members: [], target: team })).json();
	expect((await assign(id, "editor", team, "group")).ok).toBe(true);
	const guest = await join(await create("Kit", { target: team, group: id }));
	const path = `/access/${guest.id}`;
	const change = { kind: "role", target: conversation, role: "viewer" };
	const before = await get();
	const result = await owner(path, "POST", change);
	expect(result.status).toBe(200);
	const { access, revision } = await result.json();
	expect(access).toMatchObject({
		discussion: "post",
		edits: true,
		steer: false,
		preview: "none",
		readOnly: false,
		sources: expect.arrayContaining([
			expect.objectContaining({ kind: "group", label: "Studio", role: "editor", allowsEditing: true }),
			{ scope: "conversation", kind: "direct", role: "viewer" },
		]),
	});
	expect(await get()).toEqual(before);
	expect((await guest.manage(path, "POST", change)).status).toBe(403);
	expect((await owner(path, "PUT", { change: { ...change, role: "admin" }, revision })).status).toBe(409);
	expect((await owner(path, "PUT", { change })).status).toBe(400);
	const group = (await get()).groups.find((g) => g.id === id);
	const update = { target: team, name: "Studio", members: [guest.id], expected: group?.revision };
	expect((await owner(`/groups/${id}`, "PUT", update)).ok).toBe(true);
	expect((await owner(path, "PUT", { change, revision })).status).toBe(409);
	expect((await get()).assignments).toEqual(before.assignments);
	const again = await (await owner(path, "POST", change)).json();
	const apply = () => owner(path, "PUT", { change, revision: again.revision });
	expect((await Promise.all([apply(), apply()])).map((r) => r.status).sort()).toEqual([200, 409]);
	expect(await (await owner(path)).json()).toEqual(again.access);
});

it("caps only one inherited discussion, never creates access and preserves blocks across restart", async () => {
	const { app, create, join, assign, revoke } = await setup();
	const second = await app.host.runtime.createChannel({ agentId: "agent-tome" });
	const link = await create("Kit", { target: team, accessRole: "editor" });
	const guest = await join(link);
	const path = `/in/${second.id}`;
	const owner = (method: string, body: unknown) =>
		app.ownerIn(second.id, `${originPath}/access/${guest.id}`, method, body);
	const change = { kind: "limit", readOnly: true };
	const response = await owner("POST", change);
	expect(response.status).toBe(200);
	const { access, revision } = await response.json();
	expect(access).toMatchObject({ readOnly: true, discussion: "read", edits: false });
	expect((await (await guest.guest(path)).json()).role).toBe("collaborator");
	expect((await owner("PUT", { change, revision })).ok).toBe(true);
	await app.restart();
	const post = { nonce: "member-cap-12345678", body: "Edit" };
	expect((await guest.guest(`${path}/messages`, "POST", post)).status).toBe(403);
	expect((await guest.guest("/messages", "POST", post)).ok).toBe(true);
	expect((await assign(guest.id, "blocked", team)).ok).toBe(true);
	expect((await guest.guest(path)).status).toBe(401);
	expect((await assign(guest.id, "remove", team)).ok).toBe(true);
	expect((await guest.guest(path)).status).toBe(200);
	expect((await assign(guest.id, "viewer")).ok).toBe(true);
	expect((await revoke(link.id)).ok).toBe(true);
	expect((await guest.guest()).status).toBe(200);
	expect((await guest.guest(path)).status).toBe(401);
});

it("previews and enforces the same chat limit for a connected guest, keeping separate grants intact", async () => {
	const { app, owner, create, join, assign } = await setup();
	const guest = await join(await create("Jo", { role: "collaborator" }));
	expect((await assign(guest.id, "admin")).ok).toBe(true);
	const member = `/sharing/members/${guest.id}`;
	const resource = "/resources/reports/brief";
	expect(
		(await app.owner(member, "PATCH", { role: "collaborator", history: "conversation", control: "stop" })).ok,
	).toBe(true);
	expect((await app.owner(`${member}/session`, "PUT", { steer: true })).ok).toBe(true);
	expect((await app.owner(member + resource, "PUT", { access: "edit" })).ok).toBe(true);
	const path = `/access/${guest.id}`;
	const direct = { kind: "direct", role: "viewer" };
	const preview = await owner(path, "POST", direct);
	expect(preview.status).toBe(200);
	expect((await preview.json()).access).toMatchObject({ discussion: "read", edits: false, steer: false });
	const before = await (await owner(path)).json();
	expect(before).toMatchObject({ discussion: "post", edits: true, steer: true, manage: true, control: "stop" });
	const edit = { text: "Draft", revision: (await (await guest.guest(resource)).json()).revision };
	const change = { kind: "limit", readOnly: true };
	const { access, revision } = await (await owner(path, "POST", change)).json();
	expect(access).toMatchObject({ discussion: "read", edits: false, steer: false, manage: false, control: "status" });
	expect((await guest.guest(resource, "PUT", edit)).ok).toBe(true);
	expect((await owner(path, "PUT", { change, revision })).ok).toBe(true);
	expect(await (await owner(path)).json()).toEqual(access);
	expect((await guest.guest(resource, "PUT", edit)).status).toBe(403);
	expect(
		(await guest.guest("/agent", "POST", { nonce: "agent-test-123456789", body: "Task", delivery: "steer" })).status,
	).toBe(403);
	expect((await guest.manage()).status).toBe(403);
	const remove = { kind: "limit", readOnly: false };
	const release = await (await owner(path, "POST", remove)).json();
	expect(release.access).toEqual(before);
	expect((await owner(path, "PUT", { change: remove, revision: release.revision })).ok).toBe(true);
	expect((await guest.guest(resource, "PUT", edit)).ok).toBe(true);
	const downgrade = await (await owner(path, "POST", direct)).json();
	expect((await owner(path, "PUT", { change: direct, revision: downgrade.revision })).ok).toBe(true);
	expect(await (await owner(path)).json()).toEqual(downgrade.access);
});

it("keeps group editing when sharing history and preserves steering when changing task access", async () => {
	const { app, owner, create, join, assign } = await setup();
	const group = await owner("/groups", "POST", { name: "Reviewers", members: [], target: conversation });
	const { id } = await group.json();
	expect((await assign(id, "editor", conversation, "group")).ok).toBe(true);
	const person = await join(await create("Jo", { group: id }));
	const path = `/sharing/members/${person.id}`;
	const feed = async () => (await person.guest()).json();
	const initial = { role: "viewer", control: "none", history: "none" };
	const showing = { ...initial, history: "answers" };
	expect(await feed()).toMatchObject({ role: "collaborator" });
	expect((await app.owner(path, "PATCH", { ...showing, expected: initial })).ok).toBe(true);
	expect(await feed()).toMatchObject({ role: "collaborator", history: "answers" });
	expect((await app.owner(`${path}/session`, "PUT", { steer: true })).ok).toBe(true);
	const status = { ...showing, control: "status" };
	expect((await app.owner(path, "PATCH", { ...status, expected: showing })).ok).toBe(true);
	expect(await feed()).toMatchObject({ role: "collaborator", canSteer: true });
	expect((await app.owner(path, "PATCH", { ...initial, expected: status })).ok).toBe(true);
	expect((await feed()).canSteer).toBeFalsy();
	const direct = { ...showing, role: "collaborator" };
	expect((await app.owner(path, "PATCH", { ...direct, expected: initial })).ok).toBe(true);
	expect((await app.owner(`${path}/session`, "PUT", { steer: true })).ok).toBe(true);
	expect((await app.owner(path, "PATCH", { ...showing, expected: direct })).ok).toBe(true);
	const downgraded = await feed();
	expect(downgraded.role).toBe("viewer");
	expect(downgraded.canSteer).toBeFalsy();
	const post = { nonce: "downgraded-member-01", body: "No posting" };
	expect((await person.guest("/messages", "POST", post)).status).toBe(403);
});

it("shows exceptions to a viewer role and obeys the live history limit for shared items", async () => {
	const { app, owner, create, join, assign } = await setup();
	const guest = await join(await create("Studio"), "Dee");
	const path = `/access/${guest.id}`;
	const item = { scope: "resource" as const, extension: "reports", id: "brief" };
	const details = async () => (await owner(path)).json();
	expect((await assign(guest.id, "editor", item)).status).toBe(200);
	expect(await (await guest.guest()).json()).toMatchObject({
		role: "viewer",
		resources: expect.arrayContaining([expect.objectContaining({ title: "Brief", access: "edit" })]),
	});
	expect(await details()).toMatchObject({
		discussion: "read",
		edits: false,
		editableItems: ["Brief"],
		sources: expect.arrayContaining([
			expect.objectContaining({ scope: "resource", kind: "direct", role: "editor", item: "Brief" }),
		]),
	});
	expect((await assign(guest.id, "editor")).status).toBe(200);
	expect(await details()).toMatchObject({ edits: true });
	expect((await app.owner("/sharing/conversation", "PATCH", { history: false })).status).toBe(200);
	const limited = await details();
	expect(limited).toMatchObject({
		discussion: "post",
		edits: false,
		sources: expect.arrayContaining([{ scope: "conversation", kind: "limit", role: "history" }]),
	});
	expect(limited.editableItems).toBeUndefined();
	expect((await (await owner(`${path}?${new URLSearchParams(item)}`)).json()).item).toBe("none");
});

it("distinguishes a private item from discussion access, including a read-only item", async () => {
	const { owner, create, join } = await setup();
	const target = { scope: "resource", extension: "reports", id: "other" };
	const guest = await join(await create("One", { target, accessRole: "viewer" }), "Uma");
	expect(await (await owner(`/access/${guest.id}`)).json()).toMatchObject({
		discussion: "none",
		item: "read",
		edits: false,
	});
	const result = await owner(`/access/${guest.id}?${new URLSearchParams(target)}`);
	expect(result.status).toBe(200);
	expect(await result.json()).toMatchObject({ discussion: "none", item: "read", edits: false });
	expect((await owner(`/access/${guest.id}?scope=resource&extension=reports&id=unknown`)).status).toBe(404);
});

it("delegates discussion invitations only, then denies and audits a stale administrator", async () => {
	const { get, create, join, assign, revoke } = await setup();
	const invite = await create("Jordan");
	const admin = await join(invite);
	expect(admin.status).toBe(200);
	expect((await admin.manage()).status).toBe(403);
	expect((await assign(admin.id, "admin")).ok).toBe(true);
	const visible = await get(admin.manage);
	expect(visible.targets).toContainEqual(conversation);
	expect(visible.targets).not.toContainEqual(team);
	expect(await (await admin.guest()).json()).toMatchObject({ canManage: true });
	const unused = await create("Unused", { accessRole: "participant" }, admin.manage);
	const viaAdmin = await create("Another", { accessRole: "participant" }, admin.manage);
	const friend = await join(viaAdmin);
	expect((await assign(friend.id, "reports:reviewer")).ok).toBe(true);
	expect(await (await friend.guest()).json()).toMatchObject({ role: "collaborator" });
	expect(
		(await admin.manage("/invitations", "POST", { name: "Other admin", role: "viewer", accessRole: "admin" })).status,
	).toBe(403);
	expect((await admin.manage("/invitations", "POST", { name: "More", role: "viewer", target: team })).status).toBe(
		403,
	);
	expect((await assign(admin.id, "admin", team, "member", admin.manage)).status).toBe(403);
	expect((await revoke(invite.id, true, admin.manage)).status).toBe(403);
	expect((await assign(admin.id, "remove")).ok).toBe(true);
	expect((await admin.manage("/invitations", "POST", { name: "Another", role: "viewer" })).status).toBe(403);
	expect(await (await admin.guest()).json()).not.toHaveProperty("canManage");
	expect((await join(unused)).status).toBe(401);
	const audit = (await get()).audit;
	expect(audit.some((a) => a.actor === admin.id && a.action === "invitation.create" && a.outcome === "allowed")).toBe(
		true,
	);
	expect(audit[0]).toMatchObject({ actor: admin.id, outcome: "denied" });
	expect(JSON.stringify(audit)).not.toContain(invite.token);
	expect((await revoke(viaAdmin.id)).ok).toBe(true);
	expect((await friend.guest()).status).toBe(200);
	expect((await assign(friend.id, "remove")).status).toBe(200);
	expect((await friend.guest()).status).toBe(401);
});

it("keeps a delegated invitation usable after a resource provider fails during the join", async () => {
	const { app, create, join, list } = await setup();
	const lead = await join(await create("Lead", { accessRole: "admin" }));
	const grant = `/sharing/members/${lead.id}/resources/reports/brief`;
	expect((await app.owner(grant, "PUT", { access: "read" })).status).toBe(200);
	const invite = await create("Guest", { accessRole: "participant" }, lead.manage);
	list.mockRejectedValueOnce(new Error("The report database is unavailable."));
	expect((await join(invite)).status).toBe(500);
	expect((await join(invite)).status).toBe(200);
	expect((await join(invite)).status).toBe(401);
});

it("lets a named administrator manage ordinary groups only in the expressly delegated scope", async () => {
	const { owner, create, join, get, assign } = await setup();
	const admin = await join(await create("Jordan"));
	const peer = await join(await create("Mina"));
	const other = await join(await create("Other", { target: team }));
	const pending = await create("Not joined");
	const draft = { name: "Reviewers", target: conversation, members: [peer.id] };
	const delegate = (role: string, groups: boolean, links: boolean) =>
		owner("/roles", "PUT", {
			target: conversation,
			subject: { kind: "member", id: admin.id },
			role,
			delegation: { groups, links },
		});
	expect((await assign(admin.id, "admin")).ok).toBe(true);
	expect((await admin.manage("/groups", "POST", draft)).status).toBe(403);
	expect((await get(admin.manage)).members).toEqual([]);
	expect((await delegate("viewer", true, false)).status).toBe(400);
	expect((await delegate("admin", true, false)).status).toBe(200);
	const view = await get(admin.manage);
	expect(view.groupTargets?.map((i) => view.targets[i])).toEqual([conversation]);
	expect(view.members.map((m) => m.name)).toEqual(["Jordan", "Mina"]);
	expect((await admin.manage("/groups", "POST", { ...draft, target: team })).status).toBe(403);
	for (const id of [other.id, pending.id])
		expect((await admin.manage("/groups", "POST", { ...draft, members: [id] })).status).toBe(403);
	const response = await admin.manage("/groups", "POST", draft);
	expect(response.status).toBe(200);
	const { id } = await response.json();
	expect((await assign(id, "participant", conversation, "group", admin.manage)).ok).toBe(true);
	expect(await (await peer.guest()).json()).toMatchObject({ role: "collaborator" });
	for (const role of ["admin", "blocked", "reports:reviewer", "admin-groups"])
		expect((await assign(id, role, conversation, "group", admin.manage)).status).toBe(403);
	expect((await assign(peer.id, "participant", conversation, "member", admin.manage)).status).toBe(403);
	expect((await admin.manage(`/invitations/${pending.id}`, "DELETE", { removeAccess: false })).status).toBe(403);
	const revised = { ...draft, name: "Readers", members: [], expected: 1 };
	expect((await admin.manage(`/groups/${id}`, "PUT", revised)).status).toBe(200);
	expect((await admin.manage(`/groups/${id}`, "PUT", revised)).status).toBe(409);
	expect(await (await peer.guest()).json()).toMatchObject({ role: "viewer" });
	expect((await assign(id, "admin", conversation, "group")).ok).toBe(true);
	expect((await get(admin.manage)).groups).toEqual([]);
	expect((await admin.manage(`/groups/${id}`, "PUT", { ...draft, expected: 2 })).status).toBe(403);
	expect((await admin.manage(`/groups/${id}`, "DELETE")).status).toBe(403);
	expect((await assign(id, "viewer", conversation, "group")).ok).toBe(true);
	expect((await delegate("admin", false, false)).ok).toBe(true);
	expect((await admin.manage(`/groups/${id}`, "DELETE")).status).toBe(403);
	expect((await get()).audit[0]).toMatchObject({ actor: admin.id, outcome: "denied" });
});

it("limits delegated group roles and new invitations when the owner caps the administrator at viewer", async () => {
	const { app, owner, create, join, get, assign } = await setup();
	const admin = await join(await create("Kai"));
	const adminRole = {
		target: conversation,
		subject: { kind: "member", id: admin.id },
		role: "admin",
		delegation: { groups: true, links: false },
	};
	expect((await owner("/roles", "PUT", adminRole)).ok).toBe(true);
	const createGroup = async (name: string) =>
		(
			await (
				await admin.manage("/groups", "POST", {
					name,
					target: conversation,
					members: [],
				})
			).json()
		).id;
	const editors = await createGroup("Editors");
	const readers = await createGroup("Readers");
	expect((await assign(editors, "editor", conversation, "group", admin.manage)).ok).toBe(true);
	const link = await create("Guest", { accessRole: "participant" }, admin.manage);
	expect((await app.owner(`/sharing/members/${admin.id}`, "PATCH", { role: "viewer" })).ok).toBe(true);
	expect((await get(admin.manage)).groups.map((group) => group.id)).toEqual([readers]);
	expect((await assign(readers, "participant", conversation, "group", admin.manage)).status).toBe(403);
	expect((await assign(readers, "viewer", conversation, "group", admin.manage)).ok).toBe(true);
	expect((await admin.manage("/invitations", "POST", { name: "Guest 2", role: "collaborator" })).status).toBe(403);
	expect((await join(link)).status).toBe(401);
});

it("manages workspace and project links across chats without revealing private chat links or elevated groups", async () => {
	const { app, create, join, get, assign, owner, revoke } = await setup();
	const second = await app.host.runtime.createChannel({ agentId: "agent-tome" });
	const other: Request = (path = "", method, body) => app.ownerIn(second.id, originPath + path, method, body);
	const admin = await join(await create("Ari"));
	const teamAccess = (links: boolean) =>
		owner("/roles", "PUT", {
			target: team,
			subject: { kind: "member", id: admin.id },
			role: "admin",
			delegation: { groups: false, links },
		});
	expect((await teamAccess(true)).ok).toBe(true);
	const local = await create("Local", {}, other);
	const wide = await create("Wide", { target: team, maxUses: 4 }, other);
	const project = await create("Project", { target: { scope: "project" } }, other);
	const group = await (await other("/groups", "POST", { name: "Managers", target: team, members: [] })).json();
	const elevated = await create("Restricted", { target: team, group: group.id }, other);
	expect((await assign(group.id, "admin", team, "group", other)).ok).toBe(true);
	const member = await join(wide, "River");
	expect(
		(await get()).invitations
			.filter((i) => i.otherChat)
			.map((i) => i.name)
			.sort(),
	).toEqual(["Project", "Restricted", "Wide"]);
	expect((await get(admin.manage)).invitations.map((i) => i.name)).toEqual(["Wide"]);
	expect((await revoke(local.id)).status).toBe(404);
	expect((await revoke(project.id, true, admin.manage)).ok).toBe(false);
	expect((await revoke(elevated.id, true, admin.manage)).ok).toBe(false);
	expect((await revoke(wide.id, false, admin.manage)).ok).toBe(true);
	expect((await join(wide, "New person")).status).toBe(401);
	expect((await member.guest()).ok).toBe(true);
	expect((await teamAccess(false)).ok).toBe(true);
	expect((await revoke(wide.id, true, admin.manage)).ok).toBe(false);
	expect((await revoke(wide.id)).ok).toBe(true);
	expect((await member.guest()).status).toBe(401);
	expect((await join(local)).status).toBe(200);
	expect((await join(project)).status).toBe(200);
});

it("delegates ordinary link withdrawal separately and leaves elevated links and other scopes to the owner", async () => {
	const { owner, create, join, get, assign, revoke } = await setup();
	const admin = await join(await create("Kai", { accessRole: "admin" }));
	const set = (groups: boolean, links: boolean) =>
		owner("/roles", "PUT", {
			target: team,
			subject: { kind: "member", id: admin.id },
			role: "admin",
			delegation: { groups, links },
		});
	const guestLink = await create("Reviewers", { maxUses: 3, target: team });
	const reader = await join(guestLink, "Mina");
	const elsewhere = await create("Local");
	const superior = await create("Owner agent", { accessRole: "admin", target: team });
	const custom = await create("Custom", { accessRole: "reports:reviewer", target: team });
	const { id } = await (await owner("/groups", "POST", { name: "Leads", members: [], target: team })).json();
	const group = await create("Via group", { target: team, group: id, maxUses: 3 });
	expect((await assign(id, "admin", team, "group")).ok).toBe(true);
	expect((await set(false, true)).ok).toBe(true);
	const visible = await get(admin.manage);
	expect(visible.invitations.map((i) => i.name)).toEqual(["Reviewers"]);
	expect(visible.groups).toEqual([]);
	expect(visible.members).toEqual([]);
	for (const invite of [elsewhere, superior, group, custom])
		expect((await revoke(invite.id, true, admin.manage)).status).toBe(403);
	expect((await revoke(guestLink.id, false, admin.manage)).ok).toBe(true);
	expect((await join(guestLink, "Lee")).status).toBe(401);
	expect((await reader.guest()).status).toBe(200);
	expect((await set(true, false)).ok).toBe(true);
	expect((await revoke(guestLink.id, true, admin.manage)).status).toBe(403);
	expect((await set(true, true)).ok).toBe(true);
	expect((await revoke(guestLink.id, true, admin.manage)).status).toBe(200);
	expect((await reader.guest()).status).toBe(401);
	expect((await assign(id, "viewer", team, "group")).ok).toBe(true);
	expect((await admin.manage(`/groups/${id}`, "DELETE")).status).toBe(403);
	expect((await revoke(group.id, false, admin.manage)).ok).toBe(true);
	expect((await admin.manage(`/groups/${id}`, "DELETE")).ok).toBe(true);
	expect((await set(false, false)).ok).toBe(true);
	expect((await get(admin.manage)).invitations).toEqual([]);
	expect((await get()).audit.some((a) => a.actor === admin.id && a.action === "group.delete")).toBe(true);
});

it("keeps delegated administration on one item and never grants it through groups or links", async () => {
	const { owner, get, create, join, assign, revoke } = await setup();
	const target = { scope: "resource", extension: "reports", id: "brief" } as const;
	const other = { ...target, id: "other" };
	const admin = await join(await create("Admin"));
	const item = await create("Brief", { target, maxUses: 2 });
	const peer = await join(item, "Peer");
	const elsewhere = await create("Other", { target: other, maxUses: 2 });
	const delegate = (kind: string, id: string) =>
		owner("/roles", "PUT", {
			subject: { kind, id },
			target,
			role: "admin",
			delegation: { groups: true, links: true },
		});
	expect(
		(await owner("/invitations", "POST", { name: "Group admin", target, role: "viewer", accessRole: "admin-groups" }))
			.status,
	).toBe(403);
	expect((await assign(admin.id, "admin-access", target)).status).toBe(403);
	expect((await delegate("member", admin.id)).status).toBe(200);
	const view = await get(admin.manage);
	expect(view.targets).toEqual([target]);
	expect(view.members.map((m) => m.id)).toEqual([peer.id]);
	expect(view.invitations.map((i) => i.id)).toEqual([item.id]);
	const draft = { name: "Report team", target, members: [peer.id] };
	const { id } = await (await admin.manage("/groups", "POST", draft)).json();
	expect((await delegate("group", id)).status).toBe(400);
	expect((await assign(id, "editor", target, "group", admin.manage)).ok).toBe(true);
	expect((await revoke(elsewhere.id, true, admin.manage)).status).toBe(403);
	expect((await revoke(item.id, false, admin.manage)).ok).toBe(true);
	expect((await assign(admin.id, "remove", target)).status).toBe(200);
	expect((await admin.manage(`/groups/${id}`, "DELETE")).status).toBe(403);
});

it("limits item delegation to the administrator's current effective grants, including a live read cap", async () => {
	const { owner, app, get, create, join, assign } = await setup();
	const target = { scope: "resource", extension: "reports", id: "review" } as const;
	const admin = await join(await create("Admin", { accessRole: "admin" }));
	const offer = (accessRole: string) =>
		admin.manage("/invitations", "POST", {
			name: "New observer",
			target,
			role: "viewer",
			accessRole,
		});
	expect((await get(admin.manage)).targets).not.toContainEqual(target);
	expect((await offer("viewer")).status).toBe(403);
	const subject = { kind: "member", id: admin.id };
	expect(
		(await owner("/roles", "PUT", { subject, target, role: "admin", delegation: { groups: true, links: true } }))
			.status,
	).toBe(200);
	const draft = { name: "Writers", target, members: [] };
	const { id } = await (await admin.manage("/groups", "POST", draft)).json();
	const pending = await create("Reader", { target, accessRole: "editor" }, admin.manage);
	const grant = `/sharing/members/${admin.id}/resources/reports/review`;
	expect((await app.owner(grant, "PUT", { access: "read" })).status).toBe(200);
	expect((await assign(id, "editor", target, "group", admin.manage)).status).toBe(403);
	expect((await offer("editor")).status).toBe(403);
	expect((await join(pending)).status).toBe(401);
	expect((await app.owner(grant, "PUT", { access: "edit", actions: ["revise"] })).status).toBe(200);
	expect(await (await admin.guest()).json()).toMatchObject({
		resources: [{ id: "review", access: "edit", actions: [{ id: "revise" }] }],
	});
	expect((await offer("editor")).status).toBe(403);
	expect((await offer("viewer")).status).toBe(201);
	expect((await app.owner(grant, "PUT", { access: "blocked" })).status).toBe(200);
	expect((await get(admin.manage)).targets).not.toContainEqual(target);
	expect((await admin.manage(`/groups/${id}`, "DELETE")).status).toBe(403);
});

it("shows a delegate only granted attachments and rechecks downloads before admitting a file guest", async () => {
	const { app, get, create, join } = await setup();
	const admin = await join(await create("Admin", { accessRole: "admin" }));
	const diskPath = joinPath(app.host.db.attachmentsDir, "draft.txt");
	await writeFile(diskPath, "Draft");
	const { id } = await app.host.db.createAttachment({
		channelId: app.chat.id,
		filename: "draft.txt",
		diskPath,
		sizeBytes: 5,
		mimeType: "text/plain",
		modality: "document",
	});
	const target = { scope: "resource", extension: "file", id };
	expect((await get(admin.manage)).targets).not.toContainEqual(target);
	const grant = `/sharing/members/${admin.id}/resources/file/${id}`;
	expect((await app.owner(grant, "PUT", { access: "read" })).status).toBe(200);
	expect((await get(admin.manage)).targets).toContainEqual(target);
	const pending = await create("Download", { target, accessRole: "viewer" }, admin.manage);
	expect(
		(await app.owner("/sharing/conversation", "PUT", { posting: true, history: true, downloads: false, stop: true }))
			.status,
	).toBe(200);
	expect((await get(admin.manage)).targets).not.toContainEqual(target);
	expect((await join(pending)).status).toBe(401);
});

it("shares an extension item named session without changing the guest’s session permissions", async () => {
	const { app, create, join } = await setup();
	const guest = await join(await create("Mina"));
	const resource = "/resources/reports/session";
	const grant = `/sharing/members/${guest.id}${resource}`;
	expect((await app.owner(grant, "PUT", { access: "read" })).status).toBe(200);
	expect((await guest.guest(resource)).status).toBe(200);
	expect((await app.owner(grant, "DELETE")).status).toBe(200);
	expect((await guest.guest(resource)).status).toBe(404);
	expect((await guest.guest()).status).toBe(200);
});

it("lets the owner close and withdraw an item link while the extension no longer lists it", async () => {
	const { create, join, revoke, get, owner, reports } = await setup();
	const target = { scope: "resource", extension: "reports", id: "brief" };
	const link = await create("Readers", { maxUses: 3, target });
	const friend = await join(link, "Jordan");
	expect(friend.status).toBe(200);
	reports.shift();
	const view = await get();
	expect(view.targets).not.toContainEqual(target);
	expect(view.invitations).toMatchObject([{ id: link.id, members: 1 }]);
	expect((await owner("/invitations", "POST", { target, role: "viewer", name: "Another" })).status).toBe(404);
	expect((await revoke(link.id, false)).ok).toBe(true);
	expect((await get()).invitations).toMatchObject([{ id: link.id, revoked: true, members: 1 }]);
	expect((await revoke(link.id)).ok).toBe(true);
	expect((await get()).invitations).toEqual([]);
	reports.push({ id: "brief", title: "Brief" });
	expect((await join(link, "Sam")).status).toBe(401);
	expect((await friend.guest()).status).toBe(401);
});

it("retains the current discussion’s audit after 100 changes in a different discussion", async () => {
	const { app, create, get } = await setup();
	const invitation = await create("Mina");
	const other = await app.host.runtime.createChannel({ agentId: "agent-tome" });
	await app.host.db.sqlite.run(
		`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100)
		INSERT INTO tome_app_sharing_audit(actor,action,outcome,target,at)
		SELECT 'owner','group.create','allowed',?,? FROM n`,
		`conversation:${other.id}`,
		new Date().toISOString(),
	);
	expect((await get()).audit).toMatchObject([{ action: "invitation.create", subject: invitation.id }]);
});

it("bounds team links, preserves group membership sources, and honors independent child grants after revocation", async () => {
	const { app, owner, create, join, get, assign, revoke } = await setup();
	const child = await app.host.runtime.createChannel({ agentId: "agent-tome" });
	const group = await owner("/groups", "POST", { name: "Editors", members: [], target: team });
	expect(group.status).toBe(200);
	const { id } = await group.json();
	const rule = await assign(id, "editor", team, "group");
	expect(rule.status).toBe(200);
	const draft = { target: team, name: "Editors", members: [], expected: 1 };
	const link = await create("Team", {
		maxUses: 2,
		target: team,
		group: id,
		expiresInMs: 60000,
		sessionLifetimeMs: 90000,
	});
	const responses = await Promise.all(["Ada", "Ben", "Cal"].map((name) => join(link, name)));
	expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 401]);
	const [first, second] = responses.filter((r) => r.status === 200);
	if (!first || !second) throw Error("Missing joins");
	expect(first.id).not.toBe(second.id);
	const path = `/in/${child.id}`;
	for (const guest of [first, second]) {
		expect(await (await guest.guest()).json()).toMatchObject({ role: "collaborator" });
		expect(await (await guest.guest(path)).json()).toMatchObject({ role: "collaborator" });
	}
	const management = await get();
	expect(management.invitations[0]).toMatchObject({ uses: 2, sessionLifetimeMs: 90000 });
	expect(JSON.stringify(management)).not.toContain(link.token);
	expect((await owner(`/groups/${id}`, "PUT", draft)).status).toBe(409);
	const members = [first.id, second.id];
	expect(
		(await owner(`/groups/${id}`, "PUT", { ...draft, expected: management.groups[0]?.revision, members })).status,
	).toBe(200);
	expect((await assign(first.id, "participant")).status).toBe(200);
	expect((await revoke(link.id)).status).toBe(200);
	await app.restart();
	expect((await first.guest()).status).toBe(200);
	expect((await first.guest(path)).status).toBe(401);
	expect((await second.guest()).status).toBe(401);
	expect((await get()).groups[0]?.members).toEqual([]);
	expect((await assign(first.id, "blocked", team)).status).toBe(200);
	expect((await first.guest()).status).toBe(401);
});

it("releases unclaimed invitations on group deletion without removing joined guests", async () => {
	const { owner, get, create, join } = await setup();
	const response = await owner("/groups", "POST", { name: "North", members: [], target: conversation });
	const group = (await response.json()).id;
	const admitted = await join(await create("Mina", { group }));
	const pending = await create("Alex", { group });
	expect((await owner(`/groups/${group}`, "DELETE")).ok).toBe(true);
	expect((await join(pending)).status).toBe(401);
	expect((await admitted.guest()).status).toBe(200);
	expect((await get()).members.map((m) => m.name)).toEqual(["Mina"]);
	expect((await join(await create("Alex"))).status).toBe(200);
});

it("lets an owner edit a group after one membership expires", async () => {
	const { app, owner, get, create } = await setup();
	const guest = await create("Lee");
	const response = await owner("/groups", "POST", { name: "Review", members: [guest.id], target: conversation });
	const { id } = await response.json();
	await app.host.db.sqlite.run("UPDATE tome_app_members SET expires=0 WHERE id=?", guest.id);
	const group = (await get()).groups[0];
	expect(group?.members).toEqual([]);
	expect(
		(
			await owner(`/groups/${id}`, "PUT", {
				name: "Readers",
				target: conversation,
				expected: group?.revision,
				members: group?.members,
			})
		).ok,
	).toBe(true);
});

it("removes device work and private search as soon as a reusable link can admit a guest", async () => {
	const { app, create, revoke, join } = await setup();
	const { runtime, db } = app.host;
	const nearby = await runtime.createChannel({ agentId: app.chat.agentId });
	await runtime.store.appendEntries(conversationId(app.chat.runtimeConversationId), [
		{ kind: UserEntry.kind, timestamp: 1, data: { displayText: "blueprints" } },
	]);
	const recall = async () =>
		(await searchWorkspace(db.sqlite, "blueprints", 5, { channel: nearby.id, workspace: true })).messages;
	const work = async () => (await app.owner("/device-work")).json();
	expect((await app.owner("/device-work", "POST", { action: "grant" })).ok).toBe(true);
	expect(await recall()).toHaveLength(1);
	const link = await create("Planning", { maxUses: 5 });
	expect(await work()).toMatchObject({ available: false, granted: false });
	expect(await recall()).toEqual([]);
	expect((await revoke(link.id, false)).ok).toBe(true);
	expect(await work()).toMatchObject({ available: true, granted: false });
	expect(await recall()).toHaveLength(1);

	const open = await create("Planning", { maxUses: 2, target: team });
	expect((await join(open, "Leo")).status).toBe(200);
	expect((await revoke(open.id, false)).ok).toBe(true);
	expect(await work()).toMatchObject({ available: false });
	expect((await revoke(open.id)).ok).toBe(true);
	expect(await work()).toMatchObject({ available: true });
});

it("covers future discussions in a reusable link's scope until its last place expires", async () => {
	const { app, create } = await setup();
	const { runtime, db } = app.host;
	const link = await create("Project", { maxUses: 2, target: { scope: "project" } });
	const project = await db.createProject({ name: "Unrelated" });
	const other = await runtime.createChannel({ agentId: project.id });
	const later = await runtime.createChannel({ agentId: app.chat.agentId });
	const available = async (id: string) => (await (await app.ownerIn(id, "/device-work")).json()).available;
	expect(await available(other.id)).toBe(true);
	expect(await available(later.id)).toBe(false);
	await db.sqlite.run("UPDATE tome_app_invitation_tokens SET expires=0 WHERE id=?", link.id);
	expect(await available(later.id)).toBe(true);
});

it("withholds conversation posts, history and other items from a single-resource link", async () => {
	const { app, create, join, assign, revoke } = await setup();
	const target = { scope: "resource", extension: "reports", id: "brief" } as const;
	const link = await create("Private", { target, accessRole: "editor" });
	const reader = await join(link);
	expect(reader.status).toBe(200);
	await app.owner("/sharing/messages", "POST", { nonce: "private-message-xxxxxxxx", body: "Private" });
	const response = await reader.guest();
	const feed = await response.json();
	expect(feed.posts).toEqual([]);
	expect(feed.resources).toMatchObject([{ id: "brief", access: "edit" }]);
	expect(feed.resources).toHaveLength(1);
	expect((await reader.guest("/resources/reports/other")).status).toBeGreaterThanOrEqual(400);
	expect((await reader.guest("/messages", "POST", { nonce: "private-message-xxxxxxxx", body: "Cannot" })).status).toBe(
		403,
	);
	expect((await reader.guest("/presence", "POST", { through: 0 })).status).toBe(401);
	expect((await assign(reader.id, "blocked", target)).status).toBe(200);
	expect((await reader.guest("/resources/reports/brief")).status).toBeGreaterThanOrEqual(400);
	expect((await revoke(link.id)).ok).toBe(true);
});

it("prevents replay and expiry races, invalidating only the uses specified", async () => {
	const { app, join, create, revoke } = await setup();
	const link = await create("Single");
	const results = await Promise.all([join(link), join(link)]);
	expect(results.map((x) => x.status).sort()).toEqual([200, 401]);
	const accepted = results.find((r) => r.status === 200);
	expect((await revoke(link.id, false)).status).toBe(200);
	expect((await accepted?.guest())?.status).toBe(200);
	const expiring = await create("Timed out", { maxUses: 20 });
	await app.host.db.sqlite.run("UPDATE tome_app_invitation_tokens SET expires=0 WHERE id=?", expiring.id);
	expect((await join(expiring, "Ana")).status).toBe(401);
	const disabled = await create("Disabled", { maxUses: 20 });
	await revoke(disabled.id, false);
	expect((await join(disabled, "Ana")).status).toBe(401);
});

it("revokes scoped items and invalidates open child sessions when the parent is removed", async () => {
	const { app, create, join, assign } = await setup();
	const child = await app.host.runtime.createChannel({ agentId: "agent-tome" });
	const guest = await join(await create("Guest"));
	const parent = { scope: "project" } as const;
	expect((await assign(guest.id, "reports:reviewer", parent)).ok).toBe(true);
	const second = `/in/${child.id}`;
	const view = await guest.guest(second);
	expect(view.status).toBe(200);
	const tag = view.headers.get("etag");
	expect(tag).toBeTruthy();
	expect((await assign(guest.id, "remove", parent)).ok).toBe(true);
	expect((await guest.guest(second)).status).toBe(401);
	expect((await guest.guest()).status).toBe(200);
	const target = { scope: "resource", extension: "reports", id: "brief" } as const;
	expect((await assign(guest.id, "editor", target)).ok).toBe(true);
	expect(await (await guest.guest()).json()).toMatchObject({ resources: [{ id: "brief", access: "edit" }] });
	expect((await assign(guest.id, "remove", target)).ok).toBe(true);
	expect((await guest.guest("/resources/reports/brief")).ok).toBe(false);
});

it("keeps unused single-use links visible, revocable and redeemable across an upgrade", async () => {
	const { app, get, join, revoke } = await setup();
	const before = async (name: string, expired = false) => {
		const id = randomUUID();
		const { hash, token, expires } = issueInvitation(60000, Date.now() - (expired ? 120000 : 0));
		await app.host.db.sqlite.run(
			"INSERT INTO tome_app_members(id,channel_id,name,role,invite_hash,expires) VALUES(?,?,?,'viewer',?,?)",
			id,
			app.chat.id,
			name,
			hash,
			expires,
		);
		return { id, token, expires, link: new URL(`/share/${id}#${token}`, app.origin) };
	};
	const pending = await before("Kai");
	const withdrawn = await before("Nia");
	const expired = await before("Pat", true);
	await app.host.db.sqlite.run("DELETE FROM tome_app_migrations WHERE id>=31");
	await app.restart();
	const links = (await get()).invitations;
	expect(links).toContainEqual(
		expect.objectContaining({
			id: pending.id,
			name: "Kai",
			role: "viewer",
			maxUses: 1,
			uses: 0,
			expires: pending.expires,
			sessionLifetimeMs: 7 * 86400_000,
		}),
	);
	expect(JSON.stringify(links)).not.toContain(pending.token);
	expect((await revoke(withdrawn.id)).ok).toBe(true);
	expect((await join(withdrawn)).status).toBe(401);
	expect((await join(expired)).status).toBe(401);
	const accepted = await join(pending);
	expect(accepted.status).toBe(200);
	expect((await accepted.guest()).ok).toBe(true);
	await app.restart();
	expect((await join(pending)).status).toBe(401);
	expect((await accepted.guest()).ok).toBe(true);
	expect((await get()).invitations).toContainEqual(expect.objectContaining({ id: pending.id, uses: 1, members: 1 }));
	expect((await revoke(pending.id)).ok).toBe(true);
	expect((await accepted.guest()).status).toBe(401);
});

it("keeps unrelated invitations usable when a stored target is missing or malformed", async () => {
	const { app, get, join, create } = await setup();
	const valid = await create("Current");
	for (const [index, resource] of [
		"[",
		'["other","reports","brief"]',
		JSON.stringify([app.chat.id, "bad tag", "brief"]),
	].entries()) {
		const stale = await create(`Retired ${index}`);
		await app.host.db.sqlite.run("UPDATE tome_app_invitations SET resource=? WHERE id=?", resource, stale.id);
		expect((await join(stale)).status).toBe(401);
	}
	expect((await get()).invitations.map((link) => link.id)).toEqual([valid.id]);
	expect((await join(valid)).status).toBe(200);
});

it("keeps item administrators on the invited item and rejects unknown or deleted subjects", async () => {
	const { owner, create, join, assign, get } = await setup();
	const missing = randomUUID();
	expect((await owner("/roles")).status).toBe(404);
	expect((await assign(missing, "participant")).status).toBe(404);
	expect((await assign(missing, "viewer", conversation, "group")).status).toBe(404);
	const group = { name: "Review", target: conversation, members: [] };
	expect((await owner("/groups", "POST", group)).ok).toBe(true);
	expect((await owner("/groups", "POST", { ...group, name: "review" })).status).toBe(409);
	const target = { scope: "resource", extension: "reports", id: "brief" } as const;
	const single = await join(await create("Lee", { target, accessRole: "editor" }));
	expect((await assign(single.id, "gone:role", target)).status).toBe(403);
	expect((await assign(single.id, "admin", target)).status).toBe(200);
	expect((await get(single.manage)).targets).toEqual([target]);
	expect((await single.manage("/invitations", "POST", { name: "Outside", role: "viewer" })).status).toBe(403);
});
