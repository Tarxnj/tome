import type { Static } from "typebox";
import { frameStore, readFrame } from "../transport/frames.ts";
import { acquireObject, watchObject } from "./client.ts";
import { checked, type ObjectContract } from "./contract.ts";
import type { ObjectLink } from "./host.ts";
import {
	guardedObject,
	ObjectUnavailable,
	type ObjectContext,
	type ObjectProvider,
	type ObjectService,
} from "./service.ts";

type Destination<C extends ObjectContract> = { link: ObjectLink; key: Static<C["key"]> };
export interface ForwardObjectOptions<C extends ObjectContract, Principal> {
	/** Apply the local policy in addition to the upstream policy on every operation. */
	allow: ObjectProvider<C, Principal>["allow"];
	/** Look up an authenticated upstream from trusted session data. The caller cannot supply a link or handle. */
	resolve(access: ObjectContext<C, Principal>): Destination<C> | Promise<Destination<C>>;
}

/** Re-export one object under a local key. Every activation holds its own upstream lease. */
export function forwardObject<C extends ObjectContract, Principal>(
	contract: C,
	options: ForwardObjectOptions<C, Principal>,
): ObjectService<Principal, C> {
	const frames = frameStore();
	return guardedObject(contract, {
		allow: (access) => options.allow(access),
		async open(access) {
			const { invalidate, revoke, signal } = access;
			async function connect() {
				const { link, key } = await options.resolve(access);
				return { link, handle: await acquireObject(link, contract, key, signal) };
			}
			const { link, handle } = await connect().catch(() => {
				throw new ObjectUnavailable();
			});
			const slot = Symbol();
			const release = async () => link.call({ op: "release", key: handle });
			const detach = watchObject(link, handle, (kind) => (kind === "revoked" ? revoke() : invalidate()), release);
			link.signal.addEventListener("abort", revoke, { once: true });
			if (link.signal.aborted) revoke();
			return {
				async read(stop) {
					const prev = frames.previous(slot);
					try {
						const response = await link.call(
							{ op: "read", key: handle, ...(prev && { after: prev.token, textEdits: true }) },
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
						return await link.call({ op: "change", key: handle, input: { method, input } }, stop);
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
