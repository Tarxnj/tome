import type { Static } from "typebox";
import { InvalidChange } from "../transport/resources.ts";
import { closeOnce } from "../state/observer.ts";
import {
	checked,
	getMethod,
	invocation,
	type MethodInput,
	type MethodName,
	type MethodResult,
	type ObjectContract,
} from "./contract.ts";

type Answer<T> = T | Promise<T>;
export type ObjectContext<C extends ObjectContract, Principal> = {
	readonly principal: Principal;
	readonly key: Static<C["key"]>;
	readonly signal: AbortSignal;
};

export interface ObjectInstance<C extends ObjectContract> {
	read(signal: AbortSignal): Answer<Static<C["view"]>>;
	readonly methods: {
		[M in MethodName<C>]: (input: MethodInput<C, M>, signal: AbortSignal) => Answer<MethodResult<C, M>>;
	};
	close?(): Answer<void>;
}

export interface ObjectProvider<C extends ObjectContract, Principal> {
	/** Check the current principal before opening and before and after each read or call. */
	allow(access: ObjectContext<C, Principal> & { readonly action: "read" | MethodName<C> }): Answer<boolean>;
	/** One activation per key on an authenticated connection. Store persistent data outside the activation. */
	open(context: ObjectContext<C, Principal> & { invalidate(): void }): Answer<ObjectInstance<C>>;
}

export interface BoundObject {
	read(signal: AbortSignal): Promise<unknown>;
	change(input: unknown, signal: AbortSignal): Promise<unknown>;
	close(): Promise<void>;
}

export interface ObjectService<Principal, C extends ObjectContract = ObjectContract> {
	readonly contract: C;
	canRead(principal: Principal, key: unknown, signal: AbortSignal): Promise<boolean>;
	bind(principal: Principal, key: unknown, invalidate: () => void, revoke?: () => void): BoundObject;
}

export class ObjectUnavailable extends Error {
	constructor() {
		super("Object unavailable.");
	}
}

/** Track open operations so service replacement never releases dependencies too early. */
export function activation(
	setup: (signal: AbortSignal) => Omit<BoundObject, "close"> & { close?: () => Answer<void> },
): BoundObject {
	const lifetime = new AbortController();
	const active = new Set<Promise<unknown>>();
	const target = setup(lifetime.signal);
	function run(abort: AbortSignal, execute: (stop: AbortSignal) => Promise<unknown>) {
		const stop = AbortSignal.any([abort, lifetime.signal]);
		const work = Promise.resolve().then(() => {
			stop.throwIfAborted();
			return execute(stop);
		});
		active.add(work);
		return work.finally(() => active.delete(work));
	}
	return {
		read: (abort) => run(abort, (stop) => target.read(stop)),
		change: (input, abort) => run(abort, (stop) => target.change(input, stop)),
		close: closeOnce(async () => {
			lifetime.abort(new ObjectUnavailable());
			await Promise.allSettled(active);
			await target.close?.();
		}),
	};
}

export function parseCall<C extends ObjectContract>(contract: C, raw: unknown) {
	try {
		const { method, input } = checked(invocation, raw);
		const spec = getMethod(contract, method);
		const arg = checked<C["methods"][typeof method]["input"]>(spec.input, input);
		return { method, arg, spec };
	} catch {
		throw new InvalidChange("Unknown object method or invalid input.");
	}
}

export function provideObject<C extends ObjectContract, Principal>(
	contract: C,
	provider: ObjectProvider<C, Principal>,
): ObjectService<Principal, C> {
	return guardedObject(contract, provider);
}

type Routed<C extends ObjectContract> = Omit<ObjectInstance<C>, "methods"> & {
	dispatch(method: MethodName<C>, arg: unknown, signal: AbortSignal): Promise<unknown>;
};
export function guardedObject<C extends ObjectContract, Principal>(
	contract: C,
	provider: {
		allow: ObjectProvider<C, Principal>["allow"];
		open(
			context: ObjectContext<C, Principal> & { invalidate: () => void; revoke: () => void },
		): Answer<ObjectInstance<C> | Routed<C>>;
	},
): ObjectService<Principal, C> {
	return {
		contract,
		async canRead(principal, raw, signal) {
			const key = checked<C["key"]>(contract.key, raw);
			signal.throwIfAborted();
			return (await provider.allow({ principal, key, signal, action: "read" })) === true;
		},
		bind(principal, raw, invalidate, revoke = invalidate) {
			const key = checked<C["key"]>(contract.key, raw);
			return activation((signal) => {
				let pending: Promise<ObjectInstance<C> | Routed<C>> | undefined;
				async function guard(action: "read" | MethodName<C>, stop: AbortSignal) {
					stop.throwIfAborted();
					if ((await provider.allow({ principal, key, signal: stop, action })) !== true)
						throw new ObjectUnavailable();
					stop.throwIfAborted();
				}
				async function open() {
					await guard("read", signal);
					return provider.open({ principal, key, signal, invalidate, revoke });
				}
				async function run(
					action: "read" | MethodName<C>,
					stop: AbortSignal,
					execute: (instance: ObjectInstance<C> | Routed<C>) => Promise<unknown>,
				) {
					pending ??= open().catch((error) => {
						pending = undefined;
						throw error;
					});
					const instance = await pending;
					await guard(action, stop);
					try {
						return await execute(instance);
					} finally {
						// A revoked caller must not get the original error either.
						await guard(action, stop);
					}
				}
				return {
					read: (stop) => run("read", stop, async (instance) => checked(contract.view, await instance.read(stop))),
					async change(value, stop) {
						const { method, arg, spec } = parseCall(contract, value);
						return run(method, stop, async (instance) => {
							if (!("methods" in instance))
								return checked(spec.result, await instance.dispatch(method, arg, stop));
							const handler = instance.methods[method];
							if (!Object.hasOwn(instance.methods, method) || !handler) throw new ObjectUnavailable();
							return checked(spec.result, await handler(arg, stop));
						});
					},
					async close() {
						await (await pending)?.close?.();
					},
				};
			});
		},
	};
}
