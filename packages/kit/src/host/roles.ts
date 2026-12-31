import { dependencyOrder } from "./dependency-order.ts";
import type { SqliteExecutor } from "../sqlite/index.ts";
import { validateSqliteSchemaPrefix } from "../sqlite/schema-prefix.ts";

/** A role contributes named permissions and can inherit other declared roles. */
export interface RoleDefinition {
	readonly id: string;
	readonly label: string;
	readonly inherits?: readonly string[];
	readonly permissions?: readonly string[];
}

const identifier = (value: unknown): value is string =>
	typeof value === "string" && /^[a-z][a-z0-9:._-]{0,127}$/.test(value);

function roleNames(input: readonly string[] = []): string[] {
	if (Array.isArray(input)) {
		const names: string[] = [...input];
		if (names.every(identifier)) return names;
	}
	throw new Error("Invalid role permissions or inheritance.");
}

/** Resolve a role graph once. Unknown roles never authorize an operation. */
export function rolePolicy(definitions: readonly RoleDefinition[]) {
	const roles = new Map<string, Required<RoleDefinition>>();
	const resolved = new Map<string, ReadonlySet<string>>();
	const none = new Set<string>();
	const permissionsFor = (id: string) => resolved.get(id) ?? none;
	for (const { id, label, inherits, permissions } of definitions) {
		if (!identifier(id) || roles.has(id) || typeof label !== "string" || !label.trim() || label.length > 96)
			throw new Error("Invalid or duplicate role.");
		roles.set(id, { id, label, inherits: roleNames(inherits), permissions: roleNames(permissions) });
	}
	for (const role of dependencyOrder(roles, (item) => item.inherits, "Role")) {
		const permissions = new Set(role.permissions);
		for (const parent of role.inherits) {
			for (const permission of permissionsFor(parent)) permissions.add(permission);
		}
		resolved.set(role.id, permissions);
	}
	return {
		has: (id: string) => roles.has(id),
		allows: (id: string, permission: string) => permissionsFor(id).has(permission),
		permissions: (id: string): readonly string[] => [...permissionsFor(id)],
		definitions: (): readonly RoleDefinition[] =>
			[...roles.values()].map((role) => ({
				...role,
				inherits: [...role.inherits],
				permissions: [...role.permissions],
			})),
	};
}
export type RolePolicy = ReturnType<typeof rolePolicy>;

/** Plugin role IDs are local names. Inheritance names are fully qualified or host role IDs. */
export function pluginRoles(
	plugins: readonly { readonly name: string; readonly roles?: readonly RoleDefinition[] }[],
): RoleDefinition[] {
	return plugins.flatMap(({ name, roles = [] }) =>
		roles.map(({ id, ...definition }) => {
			const qualified = `${name}:${id}`;
			if (!identifier(name) || name.includes(":") || !identifier(id) || id.includes(":") || !identifier(qualified))
				throw new Error("Invalid plugin role name.");
			return { ...definition, id: qualified };
		}),
	);
}

/** Resources and grants belong to one workspace. A private boundary stops inherited grants. */
export interface RoleResource {
	readonly workspace: string;
	readonly id: string;
	readonly parent?: string;
	readonly private?: boolean;
}
export type RoleSubject = { readonly kind: "member" | "group"; readonly id: string };
export type RoleAssignment = {
	readonly id: string;
	readonly workspace: string;
	readonly resource: string;
	readonly subject: RoleSubject;
	/** Track the invitation, policy or manual operation that introduced this assignment. */
	readonly source: string;
} & ({ readonly kind: "role"; readonly role: string } | { readonly kind: "block" });

/** A role decision is scoped to one member in one workspace and one resource. */
export interface RoleRequest {
	readonly policy: RolePolicy;
	readonly workspace: string;
	readonly member: string;
	readonly groups?: readonly string[];
	readonly resource: string;
	readonly resources: readonly RoleResource[];
	readonly assignments: readonly RoleAssignment[];
	/** Intersect this decision with these permissions. Roles and sources still describe the original grants. */
	readonly permissionLimit?: readonly string[];
}

/** Evaluate current assignments. Missing parents, cycles and blocks fail closed. */
export function resolveRoles(options: RoleRequest) {
	return explainRoles(options).access;
}

/** Inspect the exact path used for authorization. Only expose matched grants to trusted administrators. */
export function explainRoles(options: RoleRequest) {
	const denied = { access: { roles: [], permissions: [], sources: [], blocked: true }, matched: [] };
	if (!options.workspace || !options.member || !options.resource) return denied;
	const resources = new Map<string, RoleResource>();
	for (const item of options.resources) {
		if (item.workspace !== options.workspace) continue;
		if (!item.id || resources.has(item.id)) return denied;
		resources.set(item.id, item);
	}
	const path = new Set<string>();
	let current: string | undefined = options.resource;
	while (current !== undefined) {
		if (path.has(current)) return denied;
		const resource = resources.get(current);
		if (!resource) return denied;
		path.add(current);
		if (resource.private) break;
		current = resource.parent;
	}
	const matched = options.assignments.filter(
		(assignment) =>
			assignment.workspace === options.workspace &&
			path.has(assignment.resource) &&
			(assignment.subject.kind === "member"
				? assignment.subject.id === options.member
				: assignment.subject.kind === "group" && options.groups?.includes(assignment.subject.id)),
	);
	if (matched.some((assignment) => assignment.kind === "block")) return { access: denied.access, matched };
	const roles = new Set<string>();
	const permissions = new Set<string>();
	const sources = new Set<string>();
	for (const assignment of matched) {
		if (assignment.kind !== "role" || !options.policy.has(assignment.role)) continue;
		roles.add(assignment.role);
		sources.add(assignment.source);
		for (const permission of options.policy.permissions(assignment.role)) permissions.add(permission);
	}
	const { permissionLimit } = options;
	if (permissionLimit !== undefined) {
		const allowed = new Set(roleNames(permissionLimit));
		for (const permission of permissions) if (!allowed.has(permission)) permissions.delete(permission);
	}
	return {
		access: { roles: [...roles], permissions: [...permissions], sources: [...sources], blocked: false },
		matched,
	};
}

/** Persist assignments in the host transaction. Revoking a source preserves other sources. */
export function roleAssignments(prefix: string) {
	validateSqliteSchemaPrefix(prefix);
	const table = `"${prefix}"`;
	type Row = {
		id: string;
		workspace: string;
		resource: string;
		subject_kind: RoleSubject["kind"];
		subject: string;
		source: string;
		role: string | null;
	};
	return {
		schema: `CREATE TABLE IF NOT EXISTS ${table}(
		 id TEXT NOT NULL, workspace TEXT NOT NULL, resource TEXT NOT NULL,
		 subject_kind TEXT NOT NULL CHECK(subject_kind IN ('member','group')), subject TEXT NOT NULL,
		 source TEXT NOT NULL, role TEXT, PRIMARY KEY(workspace,id));
		 CREATE INDEX IF NOT EXISTS "${prefix}_by_subject" ON ${table}(workspace,subject_kind,subject);
		 CREATE INDEX IF NOT EXISTS "${prefix}_by_source" ON ${table}(workspace,source);`,
		async set(tx: SqliteExecutor, assignment: RoleAssignment) {
			if (
				[assignment.id, assignment.workspace, assignment.resource, assignment.subject.id, assignment.source].some(
					(value) => typeof value !== "string" || !value || value.length > 512,
				)
			)
				throw new Error("Invalid role assignment.");
			if (assignment.kind !== "block" && (assignment.kind !== "role" || !identifier(assignment.role)))
				throw new Error("Invalid assigned role.");
			await tx.run(
				`INSERT INTO ${table}(id,workspace,resource,subject_kind,subject,source,role) VALUES(?,?,?,?,?,?,?)
				 ON CONFLICT(workspace,id) DO UPDATE SET resource=excluded.resource,subject_kind=excluded.subject_kind,
				 subject=excluded.subject,source=excluded.source,role=excluded.role`,
				assignment.id,
				assignment.workspace,
				assignment.resource,
				assignment.subject.kind,
				assignment.subject.id,
				assignment.source,
				assignment.kind === "role" ? assignment.role : null,
			);
		},
		async list(tx: SqliteExecutor, workspace: string, subjects?: readonly RoleSubject[]): Promise<RoleAssignment[]> {
			if (subjects?.length === 0) return [];
			const select = subjects
				? " AND (subject_kind,subject) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))"
				: "";
			return (
				await tx.all<Row>(
					`SELECT * FROM ${table} WHERE workspace=?${select} ORDER BY id`,
					workspace,
					...(subjects ? [JSON.stringify(subjects.map((s) => [s.kind, s.id]))] : []),
				)
			).map((row) => ({
				id: row.id,
				workspace: row.workspace,
				resource: row.resource,
				subject: { kind: row.subject_kind, id: row.subject },
				source: row.source,
				...(row.role === null ? { kind: "block" } : { kind: "role", role: row.role }),
			}));
		},
		async remove(tx: SqliteExecutor, workspace: string, id: string) {
			await tx.run(`DELETE FROM ${table} WHERE workspace=? AND id=?`, workspace, id);
		},
		async revokeSource(tx: SqliteExecutor, workspace: string, source: string) {
			await tx.run(`DELETE FROM ${table} WHERE workspace=? AND source=?`, workspace, source);
		},
	};
}
