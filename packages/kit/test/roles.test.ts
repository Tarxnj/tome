import { expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";
import {
	pluginRoles,
	roleAssignments,
	rolePolicy,
	resolveRoles,
	explainRoles,
	type RoleAssignment,
} from "../src/host/permissions.ts";

const definitions = [
	{ id: "viewer", label: "Viewer", permissions: ["read"] },
	{ id: "editor", label: "Editor", inherits: ["viewer"], permissions: ["write"] },
	{ id: "admin", label: "Admin", inherits: ["editor"], permissions: ["share"] },
];
const policy = rolePolicy([
	...definitions,
	...pluginRoles([
		{
			name: "reviews",
			roles: [{ id: "reviewer", label: "Reviewer", inherits: ["viewer"], permissions: ["approve"] }],
		},
	]),
]);
const resources = [
	{ workspace: "one", id: "workspace" },
	{ workspace: "one", id: "project", parent: "workspace" },
	{ workspace: "one", id: "document", parent: "project" },
	{ workspace: "one", id: "private", parent: "project", private: true },
];
const grant: RoleAssignment = {
	id: "initial",
	workspace: "one",
	subject: { kind: "member", id: "maya" },
	resource: "project",
	source: "invite:one",
	kind: "role",
	role: "admin",
};
const resolve = (resource: string, assignments: readonly RoleAssignment[], groups: string[] = []) =>
	resolveRoles({ policy, workspace: "one", member: "maya", resource, resources, assignments, groups });

it("can prefer direct roles and apply only the nearest contributing groups", () => {
	const rules = rolePolicy([...policy.definitions(), { id: "none", label: "No access" }], { inheritance: "nearest" });
	const reader: RoleAssignment = { ...grant, id: "read", source: "manual", role: "viewer" };
	const group = (id: string, role: string, resource: string): RoleAssignment => ({
		...grant,
		subject: { kind: "group", id },
		resource,
		role,
		id: id + resource,
		source: id,
	});
	const review = group("review", "reviews:reviewer", "document");
	const write = group("writers", "editor", "project");
	const check = (...assignments: RoleAssignment[]) =>
		explainRoles({
			policy: rules,
			workspace: "one",
			member: "maya",
			groups: ["review", "writers"],
			resource: "document",
			resources,
			assignments,
		});
	expect(check(grant, { ...reader, resource: "document" }, review).access.permissions).toEqual(["read"]);
	expect(check(review, write, reader).access.permissions.sort()).toEqual(["approve", "read"]);
	expect(check(review, write, { ...reader, role: "none" }).access.permissions).toEqual([]);
	expect(check(review, write).matched).toEqual([review]);
	expect(
		check(write, group("writers", "none", "document"), group("review", "viewer", "workspace")).access.permissions,
	).toEqual(["read"]);
	expect(check(review, group("writers", "editor", "document")).access.permissions.sort()).toEqual([
		"approve",
		"read",
		"write",
	]);
	expect(check(review, { ...reader, kind: "block" }).access.blocked).toBe(true);
});

it("requires explicit priority roles to cross private boundaries and preserves blocks and caps", () => {
	const priority = ["admin"];
	const rules = rolePolicy(definitions, { inheritance: "nearest", priorityRoles: priority });
	priority.push("editor");
	const local: RoleAssignment = { ...grant, id: "child", resource: "private", role: "viewer" };
	const request = {
		policy: rules,
		workspace: "one",
		member: "maya",
		resource: "private",
		resources,
		assignments: [grant, local],
	};
	expect(explainRoles(request).matched).toEqual([grant]);
	expect(resolveRoles({ ...request, permissionLimit: ["read"] }).permissions).toEqual(["read"]);
	expect(resolveRoles({ ...request, assignments: [grant, { ...local, kind: "block" }] }).blocked).toBe(true);
	expect(resolveRoles({ ...request, assignments: [{ ...grant, role: "editor" }, local] }).permissions).toEqual([
		"read",
	]);
	expect(
		resolveRoles({ ...request, policy: rolePolicy(definitions, { inheritance: "nearest" }) }).permissions,
	).toEqual(["read"]);
	expect(resolveRoles({ ...request, resources: resources.slice(1) }).blocked).toBe(true);
	expect(() => rolePolicy(definitions, { inheritance: "nearest", priorityRoles: ["missing"] })).toThrow();
});

it("explains only relevant grants along the same path as enforcement, including the rule that blocked it", () => {
	const rule: RoleAssignment = {
		...grant,
		subject: { kind: "group", id: "critics" },
		resource: "document",
		kind: "block",
		id: "denied",
	};
	const options = {
		policy,
		workspace: "one",
		member: "maya",
		resource: "document",
		resources,
		assignments: [grant, rule],
	};
	expect(explainRoles(options)).toEqual({ access: resolveRoles(options), matched: [grant] });
	const blocked = { ...options, groups: ["critics"] };
	expect(explainRoles(blocked)).toEqual({ access: resolveRoles(blocked), matched: [grant, rule] });
	expect(explainRoles({ ...blocked, resource: "private" }).matched).toEqual([]);
	expect(explainRoles({ ...blocked, resource: "removed" }).matched).toEqual([]);
});

it("inherits custom plugin permissions and validates the whole role graph", () => {
	expect(policy.allows("reviews:reviewer", "approve")).toBe(true);
	expect(policy.allows("reviews:reviewer", "read")).toBe(true);
	expect(policy.allows("reviews:reviewer", "write")).toBe(false);
	expect(policy.allows("missing", "read")).toBe(false);
	expect(() => rolePolicy([{ id: "a", label: "A", inherits: ["b"] }])).toThrow();
	expect(() => rolePolicy([{ id: "a", label: "A", inherits: ["a"] }])).toThrow();
	expect(() => rolePolicy([...definitions, { id: "viewer", label: "Duplicate" }])).toThrow();
	const copy = policy.definitions();
	const permissions = copy[0]?.permissions;
	if (!permissions) throw new Error("Missing permissions.");
	Reflect.set(permissions, 0, "ungranted");
	expect(policy.definitions()[0]?.permissions).toEqual(["read"]);
	expect(policy.allows("viewer", "ungranted")).toBe(false);
});

it("isolates workspaces and private boundaries, resolves groups, and lets a block revoke every child", () => {
	expect(resolve("document", [grant]).permissions.sort()).toEqual(["read", "share", "write"]);
	expect(resolve("private", [grant]).permissions).toEqual([]);
	expect(resolve("workspace", [grant]).permissions).toEqual([]);
	expect(resolve("document", [{ ...grant, workspace: "two" }]).permissions).toEqual([]);
	expect(
		resolve("document", [{ ...grant, subject: { kind: "group", id: "reviewers" } }], ["reviewers"]).permissions,
	).toContain("share");
	expect(resolve("document", [{ ...grant, subject: { kind: "group", id: "reviewers" } }]).permissions).toEqual([]);
	expect(resolve("document", [grant, { ...grant, id: "stop", resource: "workspace", kind: "block" }]).blocked).toBe(
		true,
	);
	expect(
		resolveRoles({
			policy,
			workspace: "one",
			member: "maya",
			resource: "document",
			resources: [{ workspace: "one", id: "document", parent: "document" }],
			assignments: [grant],
		}).blocked,
	).toBe(true);
	expect(resolve("missing", [grant]).blocked).toBe(true);
});

it("persists source grants through restart and revokes one source without removing an explicit child grant", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-roles-"));
	const path = join(dir, "roles.sqlite");
	let db = await openNodeSqliteDatabase(path);
	const assignments = roleAssignments("roles");
	try {
		await db.exec(assignments.schema);
		await db.transaction(async (tx) => {
			await assignments.set(tx, grant);
			await assignments.set(tx, {
				...grant,
				id: "explicit",
				resource: "document",
				source: "manual",
				role: "reviews:reviewer",
			});
		});
		await db.close();
		db = await openNodeSqliteDatabase(path);
		expect(resolve("document", await assignments.list(db, "one")).permissions).toContain("share");
		await db.transaction((tx) => assignments.revokeSource(tx, "one", "invite:one"));
		expect(resolve("document", await assignments.list(db, "one")).permissions.sort()).toEqual(["approve", "read"]);
		expect(await assignments.list(db, "two")).toEqual([]);
		await expect(
			db.transaction(async (tx) => {
				await assignments.remove(tx, "one", "explicit");
				throw Error("rollback");
			}),
		).rejects.toThrow();
		expect(resolve("document", await assignments.list(db, "one")).permissions).toContain("approve");
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("filters large sets of group memberships without mixing member and group IDs", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	const roles = roleAssignments("access");
	try {
		await db.exec(roles.schema);
		const group = { ...grant, id: "team", subject: { kind: "group", id: "maya" } } as const;
		await roles.set(db, grant);
		await roles.set(db, group);
		const others = Array.from({ length: 1000 }, (_, i) => ({ kind: "group" as const, id: String(i) }));
		expect(await roles.list(db, "one", [...others, group.subject, group.subject])).toEqual([group]);
		expect(await roles.list(db, "one", [grant.subject, ...others])).toEqual([grant]);
		expect(await roles.list(db, "one", [])).toEqual([]);
	} finally {
		await db.close();
	}
});

it("rejects an ambiguous hierarchy even when it would grant a permission", () => {
	const resource = { workspace: "one", id: "document", parent: "project" };
	const result = resolveRoles({
		policy,
		workspace: "one",
		member: "maya",
		resource: resource.id,
		resources: [{ ...resource, private: true }, ...resources],
		assignments: [grant],
	});
	expect(result.blocked).toBe(true);
	expect(result.permissions).toEqual([]);
});

it("retains a private exclusion after reopening and rejects malformed replacements without overwriting it", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-roles-block-"));
	const path = join(dir, "roles.sqlite");
	let db = await openNodeSqliteDatabase(path);
	const roles = roleAssignments("assignments");
	try {
		await db.exec(roles.schema);
		await roles.set(db, grant);
		const block: RoleAssignment = {
			id: "except",
			workspace: "one",
			resource: "document",
			subject: grant.subject,
			source: "manual",
			kind: "block",
		};
		await roles.set(db, block);
		await db.close();
		db = await openNodeSqliteDatabase(path);
		for (const change of [{ source: "" }, { id: "i".repeat(513) }, { subject: { kind: "member" as const, id: "" } }])
			await expect(roles.set(db, { ...block, ...change })).rejects.toThrow(/assignment/);
		await expect(roles.set(db, { ...block, kind: "role", role: "!" })).rejects.toThrow(/assigned role/);
		const assignments = await roles.list(db, "one", [grant.subject]);
		expect(assignments).toContainEqual(block);
		expect(resolve("document", assignments).blocked).toBe(true);
		expect(resolve("project", assignments).permissions).toContain("write");
		await roles.remove(db, "one", block.id);
		expect(resolve("document", await roles.list(db, "one")).permissions).toContain("write");
	} finally {
		await db.close();
		await rm(dir, { recursive: true, force: true });
	}
});

it("keeps roles local to the producing plugin and ignores an unloaded role", () => {
	expect(pluginRoles([{ name: "reviews" }])).toEqual([]);
	for (const [name, id] of [
		["review:other", "owner"],
		["other", "review:owner"],
		["review", "x".repeat(125)],
	] as const) {
		expect(() => pluginRoles([{ name, roles: [{ id, label: "Custom" }] }])).toThrow(/plugin role/);
	}
	expect(policy.permissions("absent")).toEqual([]);
	const removed: RoleAssignment = { ...grant, kind: "role", role: "absent" };
	expect(resolve("document", [removed]).sources).toEqual([]);
	const input = {
		policy,
		workspace: "one",
		member: "maya",
		resource: "document",
		assignments: [grant],
		resources: [{ workspace: "two", id: "document", private: true }, ...resources],
	};
	expect(resolveRoles(input).permissions).toContain("read");
	expect(resolveRoles({ ...input, member: "" }).blocked).toBe(true);
});

it("resolves deep inheritance in declaration order including shared ancestors", () => {
	const count = 12000;
	const definitions = Array.from({ length: count }, (_, i) => ({
		id: `r${i}`,
		label: "Member",
		...(i + 1 < count ? { inherits: [`r${i + 1}`] } : { permissions: ["read"] }),
	}));
	const roles = rolePolicy([
		{ id: "reviewer", label: "Reviewer", permissions: ["comment"], inherits: ["r0", "review", "r1"] },
		...definitions,
		{ id: "review", label: "Review", permissions: ["review"], inherits: ["r0"] },
	]);
	expect(roles.permissions("reviewer")).toEqual(["comment", "read", "review"]);
	expect(roles.permissions("r0")).toEqual(["read"]);
});

it("captures computed plugin role names and permissions exactly once", () => {
	let readNames = 0,
		readTags = 0,
		readGrants = 0;
	const selected = pluginRoles([
		{
			get name() {
				return ++readNames === 1 ? "proof" : "alternate";
			},
			roles: [
				{
					get id() {
						return ++readTags === 1 ? "reader" : "full";
					},
					label: "Read only",
					permissions: ["view"],
				},
			],
		},
	]);
	const local = rolePolicy([
		{
			id: "review",
			label: "Review",
			get permissions() {
				return ++readGrants === 1 ? ["read"] : ["edit"];
			},
		},
		...selected,
	]);
	expect(local.permissions("review")).toEqual(["read"]);
	expect(local.permissions("proof:reader")).toEqual(["view"]);
	expect([readNames, readTags, readGrants]).toEqual([1, 1, 1]);
});
it("rejects sparse and non-array permissions before a role can be used", () => {
	for (const permissions of [Array<string>(2), JSON.parse('"read"')]) {
		expect(() => rolePolicy([{ id: "empty", label: "Empty", permissions }])).toThrow(/role/);
	}
});

it("intersects one resource's effective permissions without granting a custom role or changing its sources", () => {
	const reviewer: RoleAssignment = {
		...grant,
		id: "team",
		resource: "document",
		role: "reviews:reviewer",
		subject: { kind: "group", id: "critics" },
		source: "team",
	};
	const request = {
		policy,
		workspace: "one",
		member: "maya",
		groups: ["critics"],
		resource: "document",
		resources,
		assignments: [grant, reviewer],
	};
	const access = resolveRoles(request);
	expect(access.permissions.sort()).toEqual(["approve", "read", "share", "write"]);
	const limit = policy.permissions("reviews:reviewer");
	expect(explainRoles({ ...request, permissionLimit: limit })).toEqual({
		matched: [grant, reviewer],
		access: { ...access, permissions: ["read", "approve"] },
	});
	expect(resolveRoles({ ...request, groups: [], permissionLimit: limit }).permissions).toEqual(["read"]);
	expect(resolveRoles({ ...request, permissionLimit: [] }).permissions).toEqual([]);
	expect(resolveRoles({ ...request, permissionLimit: limit, resource: "private" }).permissions).toEqual([]);
	const blocked = { ...request, assignments: [grant, { ...reviewer, kind: "block" as const }] };
	expect(resolveRoles({ ...blocked, permissionLimit: limit })).toEqual(resolveRoles(blocked));
	expect(resolveRoles(request).permissions).toContain("write");
});
