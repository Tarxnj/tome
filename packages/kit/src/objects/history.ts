import { Type, type TObject } from "typebox";
import { isRecord, jsonEqual } from "../json.ts";
import { immutable } from "../json-tree.ts";
import {
	checked,
	getMethod,
	memberGroups,
	type MemberGroup,
	type MemberName,
	type MethodName,
	type ObjectContract,
} from "./contract.ts";
import { ObjectUnavailable, type ObjectService } from "./service.ts";
import { checkedValue } from "./values.ts";
import { adaptVersion, includeVersions, type ObjectAdapter } from "./versions.ts";

type Group = MemberGroup | "methods" | "view";
type Names<C extends ObjectContract, G extends Group> = G extends "methods"
	? MethodName<C>
	: G extends "view"
		? C["view"] extends TObject<infer Fields>
			? keyof Fields & string
			: never
		: G extends MemberGroup
			? MemberName<C, G>
			: never;

/** Names on the left belong to the previous contract. Conversion hooks handle incompatible data. */
export type ObjectUpgrade<Older extends ObjectContract, C extends ObjectContract> = {
	readonly rename?: { readonly [G in Group]?: Partial<Record<Names<Older, G>, Names<C, G>>> };
	readonly key?: ObjectAdapter<C, Older>["key"];
	readonly view?: ObjectAdapter<C, Older>["view"];
	readonly methods?: Partial<ObjectAdapter<C, Older>["methods"]>;
	readonly member?: ObjectAdapter<C, Older>["member"];
};

export type ObjectChange =
	| { readonly kind: "add" | "remove" | "change"; readonly group: Group; readonly name: string }
	| { readonly kind: "rename"; readonly group: Group; readonly from: string; readonly to: string }
	| { readonly kind: "change"; readonly group: "key" | "view" | "host" };

export interface ObjectRevision {
	readonly from: number;
	readonly to: number;
	readonly changes: readonly ObjectChange[];
}

export type RequiredConversion =
	| { readonly group: "key" }
	| { readonly group: "view"; readonly name?: string }
	| { readonly group: MemberGroup | "methods"; readonly name: string };

export interface ObjectUpgradeReview {
	readonly revision: ObjectRevision;
	readonly required: readonly RequiredConversion[];
}

export interface ObjectHistory<C extends ObjectContract> {
	readonly contract: C;
	readonly revisions: readonly ObjectRevision[];
	review<Next extends ObjectContract>(current: Next, upgrade?: ObjectUpgrade<C, Next>): ObjectUpgradeReview;
	next<Next extends ObjectContract>(current: Next, upgrade?: ObjectUpgrade<C, Next>): ObjectHistory<Next>;
	serve<P>(service: ObjectService<P, C>): ObjectService<P, C>;
}

type Step = {
	previous: ObjectContract;
	revision: ObjectRevision;
	adapter: ObjectAdapter<ObjectContract, ObjectContract>;
};

const groups = Object.values(memberGroups);
const identity = (value: unknown) => value;

function constraints(view: TObject) {
	return Object.fromEntries(Object.entries(view).filter(([key]) => key !== "properties" && key !== "required"));
}

// Projection keeps only declared fields. Whole-object rules can depend on fields it drops or renames.
const structuralKeys = new Set([
	"type",
	"additionalProperties",
	"title",
	"description",
	"default",
	"examples",
	"deprecated",
	"readOnly",
	"writeOnly",
	"$comment",
]);

function transition<Older extends ObjectContract, C extends ObjectContract>(
	previous: Older,
	current: C,
	upgrade: ObjectUpgrade<Older, C>,
): { review: ObjectUpgradeReview; step?: Step } {
	const required: RequiredConversion[] = [];
	if (previous.name !== current.name) throw new TypeError("Use the same object name throughout a history.");
	if (!Number.isSafeInteger(current.version) || current.version <= previous.version)
		throw new TypeError("Expected a newer object version.");
	const changes: ObjectChange[] = [];
	const { rename, key, view, member } = upgrade;
	const methods = new Map<string, Step["adapter"]["methods"][string]>();
	for (const convert of [key, view, member])
		if (convert !== undefined && typeof convert !== "function")
			throw new TypeError("Expected an object conversion function.");
	for (const group of Object.keys(rename ?? {}))
		if (![...groups, "view", "methods"].some((name) => name === group))
			throw new TypeError("Unknown object rename group.");
	for (const [name, convert] of Object.entries(upgrade.methods ?? {})) {
		if (!Object.hasOwn(previous.methods, name) || typeof convert !== "function")
			throw new TypeError(`Invalid conversion for methods.${name}.`);
		methods.set(name, (input) =>
			convert(checkedValue<Older["methods"][typeof name]["input"]>(getMethod(previous, name).input, input)),
		);
	}
	if (previous.host !== current.host) changes.push({ kind: "change", group: "host" });
	if (!jsonEqual(previous.key, current.key)) {
		if (!key) required.push({ group: "key" });
		changes.push({ kind: "change", group: "key" });
	}
	function match(
		group: Group,
		before: Readonly<Record<string, unknown>>,
		after: Readonly<Record<string, unknown>>,
		explicit: (name: string) => boolean,
	) {
		const names = new Map<string, string>();
		for (const [from, to] of Object.entries(rename?.[group] ?? {})) {
			if (!Object.hasOwn(before, from) || typeof to !== "string" || !Object.hasOwn(after, to) || from === to)
				throw new TypeError(`Invalid rename for ${group}.${from}.`);
			names.set(from, to);
		}
		const matched = new Map<string, string>();
		const taken = new Set<string>();
		for (const [name, prior] of Object.entries(before)) {
			const target = names.get(name) ?? name;
			if (taken.has(target)) throw new TypeError(`Ambiguous rename for ${group}.${name}.`);
			if (target !== name) changes.push({ kind: "rename", group, from: name, to: target });
			const next = after[target];
			if (!Object.hasOwn(after, target)) {
				changes.push({ kind: "remove", group, name });
			} else {
				taken.add(target);
				const same = jsonEqual(prior, next);
				const changedPresence = group === "view" && Type.IsOptional(prior) !== Type.IsOptional(next);
				if (!same || changedPresence) changes.push({ kind: "change", group, name });
				if (same && (!changedPresence || Type.IsOptional(prior))) {
					matched.set(name, target);
					continue;
				}
			}
			if (!explicit(name)) required.push({ group, name });
		}
		for (const name of Object.keys(after)) if (!taken.has(name)) changes.push({ kind: "add", group, name });
		return matched;
	}
	let projection = identity;
	if (Type.IsObject(previous.view) && Type.IsObject(current.view)) {
		const prior = constraints(previous.view);
		if (!jsonEqual(prior, constraints(current.view))) changes.push({ kind: "change", group: "view" });
		const fields = match("view", previous.view.properties, current.view.properties, () => !!view);
		if (!jsonEqual(previous.view, current.view) || rename?.view) {
			if (!view && Object.keys(prior).some((key) => !structuralKeys.has(key))) required.push({ group: "view" });
			projection = (raw) => {
				if (!isRecord(raw)) throw new ObjectUnavailable();
				return Object.fromEntries(
					[...fields].filter(([, name]) => Object.hasOwn(raw, name)).map(([old, name]) => [old, raw[name]]),
				);
			};
		}
	} else {
		if (rename?.view) throw new TypeError("Renaming view properties requires object schemas.");
		if (!jsonEqual(previous.view, current.view)) {
			if (!view) required.push({ group: "view" });
			changes.push({ kind: "change", group: "view" });
		}
	}
	const unchanged = match("methods", previous.methods, current.methods, (name) => methods.has(name));
	for (const [name, method] of unchanged) {
		if (!methods.has(name)) methods.set(name, (input) => ({ method, input, result: identity }));
	}
	const members = new Map<MemberGroup, Map<string, string>>();
	for (const group of groups)
		members.set(
			group,
			match(group, previous[group] ?? {}, current[group] ?? {}, () => !!member),
		);
	const revision = immutable({ from: previous.version, to: current.version, changes });
	const review = Object.freeze({ revision, required: immutable(required) });
	if (required.length) return { review };
	const adapter: Step["adapter"] = {
		key: key ? (value) => key(checked<Older["key"]>(previous.key, value)) : identity,
		view: view ? (value) => view(checked<C["view"]>(current.view, value)) : projection,
		methods: Object.fromEntries(methods),
		member(previous) {
			const name = members.get(memberGroups[previous.kind])?.get(previous.name);
			return name ? { target: { ...previous, name }, value: identity } : member?.(previous);
		},
	};
	return { review, step: { previous, revision, adapter } };
}

function history<C extends ObjectContract>(contract: C, steps: readonly Step[]): ObjectHistory<C> {
	return Object.freeze({
		contract,
		revisions: Object.freeze(steps.map((step) => step.revision)),
		review<Next extends ObjectContract>(current: Next, upgrade: ObjectUpgrade<C, Next> = {}) {
			return transition(contract, current, upgrade).review;
		},
		next<Next extends ObjectContract>(current: Next, upgrade: ObjectUpgrade<C, Next> = {}) {
			const { step, review } = transition(contract, current, upgrade);
			if (!step) {
				const missing = review.required.map((item) =>
					"name" in item ? `${item.group}.${item.name}` : `changed ${item.group}`,
				);
				throw new TypeError(`A conversion is required for ${missing.join(", ")}.`);
			}
			return history(current, [...steps, step]);
		},
		serve<P>(service: ObjectService<P, C>) {
			if (!jsonEqual(service.contract, contract))
				throw new TypeError("The service must implement the current contract.");
			if (!steps.length) return service;
			let selected: ObjectService<P> = service;
			const versions: ObjectService<P>[] = [];
			for (const step of steps.toReversed()) {
				selected = adaptVersion(selected, step.previous, step.adapter);
				versions.push(selected);
			}
			return includeVersions(service, versions);
		},
	});
}

/** Record each published contract in order. Serve previous clients through the latest service. */
export function objectHistory<C extends ObjectContract>(first: C): ObjectHistory<C> {
	return history(first, []);
}
