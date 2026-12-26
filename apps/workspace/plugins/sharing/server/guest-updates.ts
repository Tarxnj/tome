import type { ApiRequest } from "@tome/spine/http";
import type { EventHub } from "../../../src/http/websocket-events.js";
import type { guestDiscussion } from "./discussions.js";

export interface GuestWait {
	readonly until: number;
	readonly preference: string;
	watch(channel: string): void;
}

type Reply = Awaited<ReturnType<typeof guestDiscussion>>;

function observeUpdates(events: EventHub, channel: string, wake: () => void) {
	return events.observe((event) => {
		if (
			event.type === "services.updated" ||
			(event.type === "channel.updated" && event.channel.id === channel) ||
			((event.type === "discussion.updated" ||
				event.type === "channel.deleted" ||
				event.type === "queue.updated" ||
				event.type === "preview.updated") &&
				event.channelId === channel)
		)
			wake();
	});
}

/** Wait outside storage and extension leases. A host event only triggers a fresh authorized read. */
export async function serveGuestUpdates(
	{ req, res, method }: ApiRequest,
	events: EventHub,
	read: (wait: GuestWait | undefined) => Promise<Reply>,
) {
	const preference = req.headers.prefer;
	const wait =
		method === "GET" && typeof preference === "string" && /^wait=[1-3]$/.test(preference)
			? { preference, until: performance.now() + Number(preference.slice(5)) * 1000 }
			: undefined;
	while (!res.destroyed) {
		const change = wait && Promise.withResolvers<void>();
		let stop: (() => void) | undefined;
		try {
			const result = await read(
				wait && change
					? {
							...wait,
							watch(channel) {
								stop = observeUpdates(events, channel, change.resolve);
							},
						}
					: undefined,
			);
			if (typeof result !== "object") {
				if (result) events.emit({ type: "discussion.updated", channelId: result });
				return;
			}
			const remaining = result.until - performance.now();
			if (change && remaining > 0 && !res.destroyed) {
				const timer = setTimeout(change.resolve, remaining);
				res.once("close", change.resolve);
				await change.promise;
				res.off("close", change.resolve);
				clearTimeout(timer);
			}
		} finally {
			stop?.();
		}
	}
}
