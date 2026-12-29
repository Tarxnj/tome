import { Type, type TObject, type TOptional } from "typebox";
import { isRecord } from "../json.ts";
import { memberGroups, type ObjectContract, type ObjectMember, type MemberName, type MethodName } from "./contract.ts";
import type { ObjectContext } from "./service.ts";

export type ObjectPermission =
	boolean | string | { readonly all: readonly ObjectPermission[] } | { readonly any: readonly ObjectPermission[] };

type Rules<Name extends string> = [Name] extends [never]
	? Readonly<Record<string, never>>
	: Readonly<Partial<Record<Name, ObjectPermission>>>;

type OptionalFields<View> =
	View extends TObject<infer Fields>
		? { [K in keyof Fields]: Fields[K] extends TOptional ? K : never }[keyof Fields] & string
		: never;

export interface ObjectRules<C extends ObjectContract> {
	readonly view?: Rules<OptionalFields<C["view"]>>;
	readonly fields?: Rules<MemberName<C, "fields">>;
	readonly methods?: Rules<MethodName<C>>;
	readonly keyed?: Rules<MemberName<C, "keyed">>;
	readonly queries?: Rules<MemberName<C, "queries">>;
	readonly events?: Rules<MemberName<C, "events">>;
}

/** Rules select current named grants. Restricted aggregate view properties must be optional in the view schema. */
export interface ObjectPermissions<C extends ObjectContract, Principal> extends ObjectRules<C> {
	grants(
		context: ObjectContext<C, Principal> & { readonly member?: ObjectMember },
	): ReadonlySet<string> | readonly string[] | Promise<ReadonlySet<string> | readonly string[]>;
	/** Call changed when a grant changes. Existing leases are revoked and their cached values are cleared. */
	subscribe?(context: ObjectContext<C, Principal>, changed: () => void): () => void;
}

export function permits(permission: ObjectPermission | undefined, grants: ReadonlySet<string>): boolean {
	if (permission === undefined) return true;
	if (typeof permission === "boolean") return permission;
	if (typeof permission === "string") return grants.has(permission);
	if ("all" in permission) return permission.all.every((rule) => permits(rule, grants));
	return permission.any.some((rule) => permits(rule, grants));
}

export function memberPermission<C extends ObjectContract>(
	permissions: ObjectRules<C> | undefined,
	member: ObjectMember,
) {
	return permissions?.[memberGroups[member.kind]]?.[member.name];
}

export async function currentGrants<C extends ObjectContract, P>(
	permissions: ObjectPermissions<C, P> | undefined,
	context: ObjectContext<C, P> & { readonly member?: ObjectMember },
): Promise<ReadonlySet<string>> {
	if (!permissions) return new Set();
	return grantSet(await permissions.grants(context));
}
export function grantSet(values: ReadonlySet<string> | readonly string[]) {
	const result = new Set<string>();
	for (const grant of values) {
		if (typeof grant !== "string" || !grant.length || grant.length > 128)
			throw new TypeError("Invalid object grant.");
		result.add(grant);
	}
	return result;
}

export function projectView<C extends ObjectContract>(
	permissions: ObjectRules<C> | undefined,
	value: unknown,
	grants: ReadonlySet<string>,
): unknown {
	if (!permissions?.view || !isRecord(value)) return value;
	const fields = Object.getOwnPropertyDescriptors(value);
	for (const [name, rule] of Object.entries(permissions.view)) {
		if (!permits(rule, grants)) delete fields[name];
	}
	return Object.defineProperties({}, fields);
}

export function validatePermissions<C extends ObjectContract>(contract: C, permissions: ObjectRules<C> | undefined) {
	if (!permissions) return;
	function rule(value: ObjectPermission | undefined, depth = 0): void {
		if (depth > 32) throw new TypeError("Object permission is too deeply nested.");
		if (typeof value === "boolean" || (typeof value === "string" && value.length > 0 && value.length <= 128)) return;
		if (typeof value !== "object" || !value) throw new TypeError("Invalid object permission.");
		const rules = "all" in value ? value.all : "any" in value ? value.any : undefined;
		if (!Array.isArray(rules) || !rules.length || Object.keys(value).length !== 1)
			throw new TypeError("Invalid object permission.");
		for (const child of rules) rule(child, depth + 1);
	}
	for (const group of ["fields", "methods", "keyed", "queries", "events"] as const)
		for (const [name, permission] of Object.entries(permissions[group] ?? {})) {
			if (!Object.hasOwn(contract[group] ?? {}, name)) throw new TypeError("Unknown object permission member.");
			rule(permission);
		}
	for (const [name, permission] of Object.entries(permissions.view ?? {})) {
		const schema =
			Type.IsObject(contract.view) && Object.hasOwn(contract.view.properties, name)
				? contract.view.properties[name]
				: undefined;
		if (!schema || !Type.IsOptional(schema) || "default" in schema)
			throw new TypeError("A restricted view field must be optional and have no default.");
		rule(permission);
	}
}
