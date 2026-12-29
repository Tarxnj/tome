import { Type, type Static, type TSchema } from "typebox";
import { stringifyOrderedJson } from "../json.ts";
import { readJsonSchema as checked } from "../transport/schema.ts";
import { hasBytes } from "./values.ts";
export { checked };

/** The same contract runs in a browser, terminal, worker or server. Bump version for wire changes. */
export interface ObjectContract {
	readonly name: string;
	readonly version: number;
	readonly key: TSchema;
	readonly view: TSchema;
	readonly methods: Readonly<Record<string, { readonly input: TSchema; readonly result: TSchema }>>;
	readonly host?: string;
	readonly fields?: Readonly<Record<string, { readonly value: TSchema }>>;
	readonly keyed?: Readonly<Record<string, { readonly key: TSchema; readonly value: TSchema }>>;
	readonly queries?: Readonly<Record<string, { readonly input: TSchema; readonly value: TSchema }>>;
	readonly events?: Readonly<Record<string, { readonly value: TSchema }>>;
}

export type MethodName<C extends ObjectContract> = keyof C["methods"] & string;
export type MethodInput<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["input"]>;
export type MethodResult<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["result"]>;

export const memberGroups = { field: "fields", keyed: "keyed", query: "queries", event: "events" } as const;
export type MemberGroup = (typeof memberGroups)[keyof typeof memberGroups];
export type MemberName<C extends ObjectContract, G extends MemberGroup> = keyof NonNullable<C[G]> & string;
export type MemberSchema<C extends ObjectContract, G extends MemberGroup, N extends MemberName<C, G>> = NonNullable<
	C[G]
>[N]["value"];
export type MemberValue<C extends ObjectContract, G extends MemberGroup, N extends MemberName<C, G>> = Static<
	MemberSchema<C, G, N>
>;
export type MemberInput<
	C extends ObjectContract,
	G extends "keyed" | "queries",
	N extends MemberName<C, G>,
> = NonNullable<C[G]>[N] extends { readonly key: infer S extends TSchema }
	? Static<S>
	: NonNullable<C[G]>[N] extends { readonly input: infer S extends TSchema }
		? Static<S>
		: never;

export type ObjectMember =
	| { readonly kind: "field"; readonly name: string }
	| { readonly kind: "keyed"; readonly name: string; readonly key: unknown }
	| { readonly kind: "query"; readonly name: string; readonly input: unknown }
	| { readonly kind: "event"; readonly name: string };

const memberName = Type.String({ minLength: 1, maxLength: 128 });
export const memberSchema = Type.Union([
	Type.Object({ kind: Type.Literal("field"), name: memberName }, { additionalProperties: false }),
	Type.Object({ kind: Type.Literal("keyed"), name: memberName, key: Type.Unknown() }, { additionalProperties: false }),
	Type.Object(
		{ kind: Type.Literal("query"), name: memberName, input: Type.Unknown() },
		{ additionalProperties: false },
	),
	Type.Object({ kind: Type.Literal("event"), name: memberName }, { additionalProperties: false }),
]);

export function getMember(contract: ObjectContract, raw: ObjectMember) {
	const member = checked(memberSchema, raw);
	function select<T>(group: Readonly<Record<string, T>> | undefined) {
		const spec = group?.[member.name];
		if (!group || !Object.hasOwn(group, member.name) || !spec) throw new Error("Unknown object member.");
		return spec;
	}
	switch (member.kind) {
		case "keyed": {
			const spec = select(contract.keyed);
			return { member: { ...member, key: checked(spec.key, member.key) }, value: spec.value };
		}
		case "query": {
			const spec = select(contract.queries);
			return { member: { ...member, input: checked(spec.input, member.input) }, value: spec.value };
		}
		case "field":
			return { member, value: select(contract.fields).value };
		case "event":
			return { member, value: select(contract.events).value };
	}
}

const namePattern = /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/;

/** A name belongs to one service. Identity within that service comes from its validated key. */
export function defineObject<const C extends ObjectContract>(contract: C): C {
	if (
		typeof contract.name !== "string" ||
		!namePattern.test(contract.name) ||
		!Number.isSafeInteger(contract.version) ||
		contract.version < 1
	)
		throw new TypeError("Invalid object name or version.");
	for (const method of Object.keys(contract.methods)) {
		if (!namePattern.test(method) || method === "read" || Object.hasOwn(Object.prototype, method))
			throw new TypeError("Invalid object method.");
	}
	if (contract.host !== undefined && !namePattern.test(contract.host))
		throw new TypeError("Invalid object host kind.");
	if (hasBytes(contract.key) || hasBytes(contract.view))
		throw new TypeError("Object keys and views require JSON schemas.");
	for (const group of [contract.fields, contract.keyed, contract.queries, contract.events])
		for (const [name, spec] of Object.entries(group ?? {})) {
			if (!namePattern.test(name) || Object.hasOwn(Object.prototype, name))
				throw new TypeError("Invalid object member.");
			if (hasBytes(spec)) throw new TypeError("Object members require JSON schemas.");
		}
	return Object.freeze(contract);
}

export const invocation = Type.Object(
	{ method: Type.String(), input: Type.Unknown() },
	{ additionalProperties: false },
);

export function objectResource<C extends ObjectContract>(contract: C) {
	const view: C["view"] = contract.view;
	return { view, change: invocation, result: Type.Unknown() };
}

export function getMethod<C extends ObjectContract, M extends MethodName<C>>(contract: C, name: M) {
	const method = contract.methods[name];
	if (!method || !Object.hasOwn(contract.methods, name)) throw new Error("Unknown object method.");
	return method;
}

export function binaryMethod(spec: ObjectContract["methods"][string]) {
	return hasBytes(spec.input) || hasBytes(spec.result);
}
export function objectCall(contract: ObjectContract, key: string, method: string, input: unknown) {
	return binaryMethod(getMethod(contract, method))
		? { op: "invoke" as const, key, method, input }
		: { op: "change" as const, key, input: { method, input } };
}

/** Keep project keys independent of the order of properties in a request. */
export function objectId(contract: ObjectContract, key: unknown) {
	return stringifyOrderedJson([contract.name, contract.version, key]);
}

export function objectScope(contract: ObjectContract, key: unknown) {
	return stringifyOrderedJson([contract.name, key]);
}
