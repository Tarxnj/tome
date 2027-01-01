import type { Static } from "typebox";
import { frameStore, readFrame } from "../transport/frames.ts";
import { notifyObserver } from "../state/observer.ts";
import { raceWithAbort } from "../platform.ts";
import { acquireObject, watchObject, listenObject } from "./client.ts";
import { checked, objectCall, objectId, type ObjectContract } from "./contract.ts";
import type { ObjectLink } from "./host.ts";
import {
	guardedObject,
	ObjectUnavailable,
	type ObjectContext,
	type ObjectProvider,
	type ObjectService,
	type SuspendObject,
} from "./service.ts";

type Destination<C extends ObjectContract> = { link: ObjectLink; key: Static<C["key"]> };
export interface ForwardObjectOptions<C extends ObjectContract, Principal> {
	/** Apply the local policy in addition to the upstream policy on every operation. */
	allow: ObjectProvider<C, Principal>["allow"];
	permissions?: NonNullable<ObjectProvider<C, Principal>["permissions"]>;
	/** Look up an authenticated upstream from trusted session data. The caller cannot supply a link or handle. */
	resolve(access: ObjectContext<C, Principal> & { suspend?: SuspendObject }): Destination<C> | Promise<Destination<C>>;
}

/** Re-export one object under a local key. Every activation holds its own upstream lease. */
export function forwardObject<C extends ObjectContract, Principal>(
	contract: C,
	options: ForwardObjectOptions<C, Principal>,
): ObjectService<Principal, C> {
	const frames = frameStore();
	return guardedObject(contract, {
		allow: (access) => options.allow(access),
		...(options.permissions && { permissions: options.permissions }),
		async open(access) {
			const { invalidate, revoke, signal } = access;
			async function connect() {
				const attempt = new AbortController();
				try {
					const { link, key } = await options.resolve({
						...access,
						signal: AbortSignal.any([signal, attempt.signal]),
					});
					const handle = await acquireObject(link, contract, key, signal);
					const release = async () => link.call({ op: "release", key: handle });
					const detach = watchObject(
						link,
						handle,
						(kind) => (kind === "revoked" ? revoke() : invalidate()),
						release,
					);
					return { link, key, handle, release, detach };
				} catch {
					attempt.abort(new ObjectUnavailable());
					throw new ObjectUnavailable();
				}
			}
			const { link, key, handle, release, detach } = await connect();
			const slot = Symbol();
			link.signal.addEventListener("abort", revoke, { once: true });
			if (link.signal.aborted) revoke();
			const subscriptions = new WeakMap<AbortSignal, Map<string, Promise<string>>>();
			return {
				async readMember(member, stop, lifetime) {
					let direct: AbortController | undefined;
					let scope = lifetime;
					if (!scope) {
						direct = new AbortController();
						scope = direct.signal;
					}
					// One group can watch several different fields, keys or queries.
					const id = objectId(contract, member);
					const members = subscriptions.get(scope) ?? new Map<string, Promise<string>>();
					let opening = members.get(id);
					if (!opening) {
						const end = AbortSignal.any([scope, signal]);
						opening = acquireObject(link, contract, key, end, member).then((item) => {
							const release = () => link.call({ op: "release", key: item });
							const stop = watchObject(
								link,
								item,
								(kind) => (kind === "revoked" ? revoke() : invalidate(member)),
								release,
							);
							const close = () => {
								stop();
								if (!link.signal.aborted) notifyObserver(release, () => link.close());
							};
							if (end.aborted) close();
							else end.addEventListener("abort", close, { once: true });
							end.throwIfAborted();
							return item;
						});
						members.set(id, opening);
						subscriptions.set(scope, members);
						void opening.catch(() => members.delete(id));
					}
					try {
						const reading = lifetime ? AbortSignal.any([stop, lifetime]) : stop;
						const item = await raceWithAbort(opening, reading);
						reading.throwIfAborted();
						const reply = await link.call({ op: "read", key: item }, reading);
						reading.throwIfAborted();
						return readFrame(reply).value;
					} catch {
						throw new ObjectUnavailable();
					} finally {
						direct?.abort();
					}
				},
				listen(member, emit, stop) {
					return listenObject(link, contract, key, member.name, emit, revoke, stop);
				},
				async read(stop) {
					const prev = frames.previous(slot);
					try {
						const response = await link.call(
							{
								op: "read",
								key: handle,
								...(prev && { after: prev.token, textEdits: true, compactEdits: true }),
							},
							stop,
						);
						stop.throwIfAborted();
						const base = readFrame(response, prev);
						const value = checked<C["view"]>(contract.view, base.value);
						frames.remember(slot, handle, base);
						return value;
					} catch {
						frames.drop(slot);
						throw new ObjectUnavailable();
					}
				},
				async dispatch(method, input, stop) {
					try {
						return await link.call(objectCall(contract, handle, method, input), stop);
					} catch {
						throw new ObjectUnavailable();
					}
				},
				async close() {
					link.signal.removeEventListener("abort", revoke);
					detach();
					frames.drop(slot);
					if (!link.signal.aborted)
						await release().catch(() => {
							throw new ObjectUnavailable();
						});
				},
			};
		},
	});
}
