import { Type, type Static, type TSchema } from "typebox";
import { traverse } from "../json-tree.ts";
export { readJsonSchema as checked } from "../transport/schema.ts";

/** The same contract runs in a browser, terminal, worker or server. Bump version for wire changes. */
export interface ObjectContract {
	readonly name: string;
	readonly version: number;
	readonly key: TSchema;
	readonly view: TSchema;
	readonly methods: Readonly<Record<string, { readonly input: TSchema; readonly result: TSchema }>>;
}

export type MethodName<C extends ObjectContract> = keyof C["methods"] & string;
export type MethodInput<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["input"]>;
export type MethodResult<C extends ObjectContract, M extends MethodName<C>> = Static<C["methods"][M]["result"]>;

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

/** Keep project keys independent of the order of properties in a request. */
export function objectId(contract: ObjectContract, key: unknown) {
	return JSON.stringify([contract.name, contract.version, traverse(key, "ordered")]);
}
