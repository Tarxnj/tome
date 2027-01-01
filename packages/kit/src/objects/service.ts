import type { Static } from "typebox";
import { InvalidChange } from "../transport/resources.ts";
import { closeOnce, notifyObserver } from "../state/observer.ts";
import { isRecord } from "../json.ts";
import { raceWithAbort } from "../platform.ts";
import {
	checked,
	getMethod,
	getMember,
	objectScope,
	type MemberInput,
	type MemberName,
	type MemberValue,
	type MethodInput,
	type MethodName,
	type MethodResult,
	type ObjectContract,
	type ObjectMember,
} from "./contract.ts";
import { checkedValue } from "./values.ts";
import {
	currentGrants,
	memberPermission,
	permits,
	projectView,
	validatePermissions,
	type ObjectPermissions,
} from "./permissions.ts";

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
	readonly fields?: {
		[N in MemberName<C, "fields">]: (signal: AbortSignal) => Answer<MemberValue<C, "fields", N>>;
	};
	readonly keyed?: {
		[N in MemberName<C, "keyed">]: (
			key: MemberInput<C, "keyed", N>,
			signal: AbortSignal,
		) => Answer<MemberValue<C, "keyed", N>>;
	};
	readonly queries?: {
		[N in MemberName<C, "queries">]: (
			input: MemberInput<C, "queries", N>,
			signal: AbortSignal,
		) => Answer<MemberValue<C, "queries", N>>;
	};
	readonly events?: {
		[N in MemberName<C, "events">]: (
			emit: (value: MemberValue<C, "events", N>) => void,
			signal: AbortSignal,
		) => Answer<() => void>;
	};
	close?(): Answer<void>;
}

export interface ObjectProvider<C extends ObjectContract, Principal> {
	/** Check the current principal before opening and before and after each read or call. */
	allow(
		access: ObjectContext<C, Principal> & { readonly action: "read" | MethodName<C>; readonly member?: ObjectMember },
	): Answer<boolean>;
	readonly permissions?: ObjectPermissions<C, Principal>;
	/** One activation per key on an authenticated connection. Store persistent data outside the activation. */
	open(context: ObjectContext<C, Principal> & { invalidate(member?: ObjectMember): void }): Answer<ObjectInstance<C>>;
}

export interface BoundObject {
	read(signal: AbortSignal): Promise<unknown>;
	change(input: unknown, signal: AbortSignal): Promise<unknown>;
	readMember?(member: ObjectMember, signal: AbortSignal, lifetime?: AbortSignal): Promise<unknown>;
	listen?(member: ObjectMember, emit: (value: unknown) => void, signal: AbortSignal): Promise<() => void>;
	close(): Promise<void>;
}

/** Keep existing subscribers while a destination is paused. The callback reports recovery or removal. */
export type SuspendObject = (wait: (settle: (available: boolean) => void) => () => void) => void;

export interface ObjectService<Principal, C extends ObjectContract = ObjectContract> {
	readonly contract: C;
	/** Accepted older contracts use the same domain service and current authorization. */
	readonly versions?: readonly ObjectService<Principal>[];
	/** Project the current authorized binding for transports that already resolved the object's key. */
	adaptBinding?(current: BoundObject): BoundObject;
	identify?(key: unknown): string;
	canRead(principal: Principal, key: unknown, signal: AbortSignal): Promise<boolean>;
	canMember?(principal: Principal, key: unknown, member: ObjectMember, signal: AbortSignal): Promise<boolean>;
	bind(
		principal: Principal,
		key: unknown,
		invalidate: (member?: ObjectMember) => void,
		revoke?: () => void,
		suspend?: SuspendObject,
	): BoundObject;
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
	const readMember = target.readMember?.bind(target);
	const listen = target.listen?.bind(target);
	function run<T>(abort: AbortSignal, execute: (stop: AbortSignal) => Promise<T>): Promise<T> {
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
		...(readMember && {
			readMember: (member: ObjectMember, abort: AbortSignal, scope?: AbortSignal) =>
				run(abort, (stop) => readMember(member, stop, scope)),
		}),
		...(listen && {
			listen: (member: ObjectMember, emit: (value: unknown) => void, abort: AbortSignal) =>
				run(abort, (stop) => listen(member, emit, stop)),
		}),
		close: closeOnce(async () => {
			lifetime.abort(new ObjectUnavailable());
			await Promise.allSettled(active);
			await target.close?.();
		}),
	};
}

export function parseCall<C extends ObjectContract>(contract: C, raw: unknown) {
	try {
		if (
			!isRecord(raw) ||
			typeof raw.method !== "string" ||
			!Object.hasOwn(raw, "input") ||
			Object.keys(raw).some((name) => name !== "method" && name !== "input")
		)
			throw new TypeError();
		const { method, input } = raw;
		const spec = getMethod(contract, method);
		const arg = checkedValue<C["methods"][typeof method]["input"]>(spec.input, input);
		return { method, arg, spec };
	} catch {
		throw new InvalidChange("Unknown object method or invalid input.");
	}
}

function requireHandler<Handler>(group: Readonly<Record<string, Handler>> | undefined, name: string): Handler {
	const handler = group && Object.hasOwn(group, name) ? group[name] : undefined;
	if (typeof handler !== "function") throw new ObjectUnavailable();
	return handler;
}

export function provideObject<C extends ObjectContract, Principal>(
	contract: C,
	provider: ObjectProvider<C, Principal>,
): ObjectService<Principal, C> {
	return guardedObject(contract, provider);
}

type Routed<C extends ObjectContract> = Omit<ObjectInstance<C>, "methods"> & {
	dispatch(method: MethodName<C>, arg: unknown, signal: AbortSignal): Promise<unknown>;
	readMember?(member: ObjectMember, signal: AbortSignal, lifetime?: AbortSignal): Promise<unknown>;
	listen?(member: ObjectMember, emit: (value: unknown) => void, signal: AbortSignal): Promise<() => void>;
};

export function guardedObject<C extends ObjectContract, Principal>(
	contract: C,
	provider: {
		allow: ObjectProvider<C, Principal>["allow"];
		permissions?: ObjectPermissions<C, Principal>;
		open(
			context: ObjectContext<C, Principal> & {
				invalidate(member?: ObjectMember): void;
				revoke(): void;
				suspend?: SuspendObject;
			},
		): Answer<ObjectInstance<C> | Routed<C>>;
	},
): ObjectService<Principal, C> {
	validatePermissions(contract, provider.permissions);
	return {
		contract,
		identify: (raw) => objectScope(contract, checked(contract.key, raw)),
		async canRead(principal, raw, signal) {
			const key = checked<C["key"]>(contract.key, raw);
			signal.throwIfAborted();
			return (await provider.allow({ principal, key, signal, action: "read" })) === true;
		},
		async canMember(principal, raw, rawMember, signal) {
			const key = checked<C["key"]>(contract.key, raw);
			const { member } = getMember(contract, rawMember);
			signal.throwIfAborted();
			if ((await provider.allow({ principal, key, signal, action: "read", member })) !== true) return false;
			const grants = await currentGrants(provider.permissions, { principal, key, signal, member });
			signal.throwIfAborted();
			return permits(memberPermission(provider.permissions, member), grants);
		},
		bind(principal, raw, invalidate, revoke = () => invalidate(), suspend) {
			const key = checked<C["key"]>(contract.key, raw);
			return activation((signal) => {
				let pending: Promise<ObjectInstance<C> | Routed<C>> | undefined;
				let revoked = false;
				const unwatch = provider.permissions?.subscribe?.({ principal, key, signal }, () => {
					revoked = true;
					revoke();
				});
				// A cancellation or grant change can land between a completed check and its caller resuming.
				function assertActive(stop: AbortSignal) {
					stop.throwIfAborted();
					if (revoked) throw new ObjectUnavailable();
				}
				async function guard(action: "read" | MethodName<C>, stop: AbortSignal, member?: ObjectMember) {
					assertActive(stop);
					if (
						((member || action !== "read") &&
							(await provider.allow({ principal, key, signal: stop, action: "read" })) !== true) ||
						(await provider.allow({ principal, key, signal: stop, action, ...(member && { member }) })) !== true
					)
						throw new ObjectUnavailable();
					const grants = await currentGrants(provider.permissions, {
						principal,
						key,
						signal: stop,
						...(member && { member }),
					});
					assertActive(stop);
					if (
						!permits(
							member
								? memberPermission(provider.permissions, member)
								: action === "read"
									? undefined
									: provider.permissions?.methods?.[action],
							grants,
						)
					)
						throw new ObjectUnavailable();
					return grants;
				}
				async function instance(action: "read" | MethodName<C>, stop: AbortSignal, member?: ObjectMember) {
					if (!pending) {
						// Authorize the first operation before acquiring a remote lease or starting a worker.
						await guard(action, stop, member);
						assertActive(stop);
						pending ??= Promise.resolve(
							provider.open({ principal, key, signal, invalidate, revoke, ...(suspend && { suspend }) }),
						).catch((error) => {
							pending = undefined;
							throw error;
						});
					}
					return pending;
				}
				async function run(
					action: "read" | MethodName<C>,
					stop: AbortSignal,
					execute: (instance: ObjectInstance<C> | Routed<C>) => Answer<unknown>,
					finish: (value: unknown, grants: ReadonlySet<string>) => unknown,
					member?: ObjectMember,
				) {
					const current = await instance(action, stop, member);
					await guard(action, stop, member);
					assertActive(stop);
					let value: unknown;
					try {
						value = await execute(current);
					} catch (error) {
						await guard(action, stop, member);
						assertActive(stop);
						throw error;
					}
					const grants = await guard(action, stop, member);
					assertActive(stop);
					return finish(value, grants);
				}
				return {
					read: (stop) =>
						run(
							"read",
							stop,
							(current) => current.read(stop),
							(value, grants) => checked(contract.view, projectView(provider.permissions, value, grants)),
						),
					async change(value, stop) {
						const { method, arg, spec } = parseCall(contract, value);
						return run(
							method,
							stop,
							(current) => {
								if (!("methods" in current)) return current.dispatch(method, arg, stop);
								return requireHandler(current.methods, method)(arg, stop);
							},
							(result) => checkedValue(spec.result, result),
						);
					},
					async readMember(rawMember, stop, lifetime) {
						const { member, value } = getMember(contract, rawMember);
						if (member.kind === "event") throw new ObjectUnavailable();
						return run(
							"read",
							stop,
							(current) => {
								if ("readMember" in current && current.readMember)
									return current.readMember(member, stop, lifetime);
								return readObjectMember(current, member, stop);
							},
							(result) => checked(value, result),
							member,
						);
					},
					async listen(rawMember, emit, stop) {
						const { member, value } = getMember(contract, rawMember);
						if (member.kind !== "event") throw new ObjectUnavailable();
						const current = await instance("read", stop, member);
						await guard("read", stop, member);
						assertActive(stop);
						let detached = false;
						let detach: (() => void) | undefined;
						let queued = 0;
						// A source may emit while opening, then fail. Deliver only after setup and its final access check.
						const ready = Promise.withResolvers<void>();
						let tail = ready.promise;
						const delivery = new AbortController();
						const end = () => {
							if (detached) return;
							detached = true;
							stop.removeEventListener("abort", end);
							delivery.abort();
							ready.resolve();
							if (detach) notifyObserver(detach);
						};
						const fail = () => {
							if (detached) return;
							end();
							if (!stop.aborted) revoke();
						};
						const send = (raw: unknown) => {
							if (detached || stop.aborted) return;
							let event: unknown;
							try {
								event = checked(value, raw);
							} catch {
								return fail();
							}
							if (++queued > 256) return fail();
							tail = tail
								.then(async () => {
									if (detached) return;
									await raceWithAbort(guard("read", delivery.signal, member), delivery.signal);
									assertActive(delivery.signal);
									emit(event);
								})
								.catch(fail)
								.finally(() => {
									queued--;
								});
						};
						stop.addEventListener("abort", end, { once: true });
						try {
							if ("listen" in current && current.listen) detach = await current.listen(member, send, stop);
							else detach = await requireHandler(current.events, member.name)(send, stop);
							if (detached) {
								detach();
								throw new ObjectUnavailable();
							}
							await guard("read", stop, member);
							assertActive(stop);
							if (detached) throw new ObjectUnavailable();
							ready.resolve();
							return end;
						} catch (error) {
							end();
							throw error;
						}
					},
					async close() {
						try {
							unwatch?.();
						} finally {
							await (await pending)?.close?.();
						}
					},
				};
			});
		},
	};
}

export type ObjectReaders<C extends ObjectContract> = Pick<ObjectInstance<C>, "fields" | "keyed" | "queries">;
export function readObjectMember<C extends ObjectContract>(
	current: ObjectReaders<C>,
	member: Exclude<ObjectMember, { kind: "event" }>,
	stop: AbortSignal,
): Answer<unknown> {
	if (member.kind === "field") return requireHandler(current.fields, member.name)(stop);
	const handler =
		member.kind === "keyed"
			? requireHandler(current.keyed, member.name)
			: requireHandler(current.queries, member.name);
	// getMember already checked the dynamic name and its specific input schema.
	return Reflect.apply(handler, undefined, [member.kind === "keyed" ? member.key : member.input, stop]);
}
