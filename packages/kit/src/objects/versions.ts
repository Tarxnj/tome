import type { Static } from "typebox";
import {
	checked,
	getMember,
	getMethod,
	objectScope,
	type MethodInput,
	type MethodName,
	type MethodResult,
	type ObjectContract,
	type ObjectMember,
} from "./contract.ts";
import { parseCall, ObjectUnavailable, type BoundObject, type ObjectService } from "./service.ts";
import { checkedValue } from "./values.ts";

type TranslateMethod<C extends ObjectContract, T> = {
	[M in MethodName<C>]: {
		readonly method: M;
		readonly input: MethodInput<C, M>;
		result(value: MethodResult<C, M>): T;
	};
}[MethodName<C>];

/** Explicit wire mappings. Authorization and state always belong to the current service. */
export interface ObjectAdapter<C extends ObjectContract, Older extends ObjectContract> {
	key(previous: Static<Older["key"]>): Static<C["key"]>;
	view(current: Static<C["view"]>): Static<Older["view"]>;
	readonly methods: {
		[M in MethodName<Older>]: (input: MethodInput<Older, M>) => TranslateMethod<C, MethodResult<Older, M>>;
	};
	/** Return undefined to retire a member while preserving the rest of the contract. */
	member?(previous: ObjectMember): { readonly target: ObjectMember; value(current: unknown): unknown } | undefined;
}

/** Serve an older contract through the current service and its permission checks. */
export function acceptObjectVersion<C extends ObjectContract, Older extends ObjectContract, P>(
	service: ObjectService<P, C>,
	older: Older,
	adapter: ObjectAdapter<C, Older>,
): ObjectService<P, C> {
	return includeVersions(service, [adaptVersion(service, older, adapter)]);
}

export function adaptVersion<C extends ObjectContract, Older extends ObjectContract, P>(
	service: ObjectService<P, C>,
	older: Older,
	adapter: ObjectAdapter<C, Older>,
): ObjectService<P, Older> {
	const current = service.contract;
	if (older.name !== current.name || older.version >= current.version)
		throw new TypeError("Expected a distinct earlier version of the same object.");
	const bindings = adapter.methods;
	const methods = new Map(
		Object.keys(older.methods).map((name) => {
			const convert = Object.hasOwn(bindings, name) ? bindings[name] : undefined;
			if (typeof convert !== "function") throw new TypeError(`Missing object method mapping for ${name}.`);
			return [name, convert] as const;
		}),
	);
	const convertKey = adapter.key.bind(adapter);
	const convertView = adapter.view.bind(adapter);
	const convertMember = adapter.member?.bind(adapter);
	function translate(raw: unknown) {
		return checked<C["key"]>(current.key, convertKey(checked<Older["key"]>(older.key, raw)));
	}
	function select(rawMember: ObjectMember) {
		const { member, value } = getMember(older, rawMember);
		const mapping = convertMember?.(member);
		if (!mapping || (member.kind === "event") !== (mapping.target.kind === "event")) throw new ObjectUnavailable();
		const target = getMember(current, mapping.target);
		return {
			member: target.member,
			project: (raw: unknown) => checked(value, mapping.value(checked(target.value, raw))),
		};
	}
	function projectBinding(active: BoundObject): BoundObject {
		return {
			async read(signal) {
				const view = checked<C["view"]>(current.view, await active.read(signal));
				return checked(older.view, convertView(view));
			},
			async change(raw, signal) {
				const { method, arg, spec } = parseCall(older, raw);
				const map = methods.get(method);
				if (!map) throw new ObjectUnavailable();
				const target = map(arg);
				const next = getMethod(current, target.method);
				const input = checkedValue(next.input, target.input);
				const result = await active.change({ method: target.method, input }, signal);
				signal.throwIfAborted();
				return checkedValue(
					spec.result,
					target.result(checkedValue<C["methods"][typeof target.method]["result"]>(next.result, result)),
				);
			},
			async readMember(raw, signal, lifetime) {
				const { member, project } = select(raw);
				if (!active.readMember) throw new ObjectUnavailable();
				return project(await active.readMember(member, signal, lifetime));
			},
			async listen(raw, emit, signal) {
				const { member, project } = select(raw);
				if (!active.listen) throw new ObjectUnavailable();
				return active.listen(member, (value) => emit(project(value)), signal);
			},
			close: () => active.close(),
		};
	}
	return {
		contract: older,
		identify(raw) {
			const key = translate(raw);
			return service.identify?.(key) ?? objectScope(current, key);
		},
		canRead: (principal, raw, signal) => service.canRead(principal, translate(raw), signal),
		async canMember(principal, raw, member, signal) {
			if (!service.canMember) return false;
			return service.canMember(principal, translate(raw), select(member).member, signal);
		},
		adaptBinding: (binding) => projectBinding(service.adaptBinding?.(binding) ?? binding),
		bind(principal, raw, invalidate, revoke, suspend) {
			return projectBinding(service.bind(principal, translate(raw), () => invalidate(), revoke, suspend));
		},
	};
}

export function includeVersions<P, C extends ObjectContract>(
	service: ObjectService<P, C>,
	versions: readonly ObjectService<P>[],
): ObjectService<P, C> {
	const selected = new Set(service.versions?.map((item) => item.contract.version));
	for (const { contract } of versions) {
		if (selected.has(contract.version))
			throw new TypeError("Expected a distinct earlier version of the same object.");
		selected.add(contract.version);
	}
	return {
		contract: service.contract,
		canRead: service.canRead.bind(service),
		bind: service.bind.bind(service),
		...(service.canMember && { canMember: service.canMember.bind(service) }),
		...(service.identify && { identify: service.identify.bind(service) }),
		versions: [...(service.versions ?? []), ...versions],
	};
}
