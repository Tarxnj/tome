import type { Static } from "typebox";
import { createRefreshingView, type ResourceView, type ResourceViewOptions } from "../client/resource-view.ts";
import { copyJson } from "../json.ts";
import { frameStore, readFrame, type LiveBase, type LivePublisher } from "./frames.ts";
export type { LiveFrame, LivePublisher } from "./frames.ts";
import type { ResourceContract } from "./resources.ts";
import { readSchema } from "./schema.ts";

/** Keep a bounded set of recent read results. Tokens identify a base and never grant access. */
export function createLivePublisher(
	options: { entries?: number | undefined; bytes?: number | undefined } = {},
): LivePublisher {
	const { frame, clear } = frameStore(options);
	return { frame, clear };
}

export interface LiveTransport<C extends ResourceContract> {
	read(after: string | undefined, signal: AbortSignal): Promise<unknown>;
	change(input: Static<C["change"]>): Promise<unknown>;
}

export interface LiveResource<C extends ResourceContract> extends ResourceView<Static<C["view"]>> {
	change(input: Static<C["change"]>): Promise<Static<C["result"]>>;
}

/** Subscribe once per authorized projection. Changes are sent once and followed by a fresh read. */
export function openLiveResource<C extends ResourceContract>(
	contract: C,
	transport: LiveTransport<C>,
	options: ResourceViewOptions = {},
): LiveResource<C> {
	let base: LiveBase | undefined;
	const view = createRefreshingView<Static<C["view"]>>(
		async (snapshot, signal) => {
			try {
				const previous = base;
				const frame = await transport.read(previous?.token, signal);
				signal.throwIfAborted();
				base = readFrame(frame, previous);
				if (snapshot.status === "ready" && previous && previous.value === base.value) return snapshot.value;
				return readSchema<C["view"]>(contract.view, base.value);
			} catch (error) {
				if (!signal.aborted) base = undefined;
				throw error;
			}
		},
		{
			...options,
			subscribe(invalidate) {
				const dispose = options.subscribe?.(invalidate);
				return () => {
					base = undefined;
					dispose?.();
				};
			},
		},
	);
	return {
		...view,
		async change(input) {
			const request = readSchema<C["change"]>(contract.change, copyJson(input));
			try {
				return readSchema<C["result"]>(contract.result, copyJson(await transport.change(request)));
			} finally {
				await view.refresh();
			}
		},
	};
}

export function httpLiveTransport<C extends ResourceContract>(
	request: (path: string, init?: RequestInit) => Promise<unknown>,
	path: string,
): LiveTransport<C> {
	return {
		read: (after, signal) =>
			request(
				`${path + (path.includes("?") ? "&" : "?")}live=${encodeURIComponent(after ?? "")}${after ? "&textEdits=1" : ""}`,
				{ signal },
			),
		change: (input) => request(path, { method: "POST", body: JSON.stringify(input) }),
	};
}
