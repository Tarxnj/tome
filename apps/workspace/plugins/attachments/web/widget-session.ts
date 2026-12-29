import { Check } from "typebox/value";
import {
	WidgetPresenceSchema,
	type WidgetPresence,
	type WidgetSync,
	type WidgetSession,
	type WidgetPeer,
} from "@tome/shared";
import type { WidgetStorage } from "./widget-bridge.js";

type Save = { json: string; previous: string; expected: number };
type Peer = Pick<WidgetPeer, "id" | "name" | "access">;
export type WidgetView = {
	storage: WidgetStorage;
	self: Peer;
	revision: number;
	people: WidgetPeer[];
	busy: boolean;
};

function publicPeer({ id, name, access, presence }: WidgetPeer) {
	const { json, ...location } = presence;
	return { id, name, access, presence: { ...location, ...(json && { data: JSON.parse(json) }) } };
}

export function openWidgetSession(
	tab: string,
	send: (packet: WidgetSync, signal?: AbortSignal) => Promise<WidgetSession>,
	show: (view: WidgetView | undefined) => void,
) {
	const controller = new AbortController();
	let session: WidgetSession | undefined;
	let port: MessagePort | undefined;
	let storage: WidgetStorage | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let due = 0;
	let running = false;
	let pending: WidgetPresence | undefined;
	let json = "";
	let visible = "";
	let last = "";
	let delivered: number | undefined;
	const queue: { save: Save; resolve: (ok: boolean) => void }[] = [];

	function publish() {
		if (!session || !storage) return;
		const {
			self: { id, name, access },
			people,
			revision,
		} = session;
		const summary = { self: { id, name, access }, people, revision, busy: !!queue.length };
		const snapshot = JSON.stringify(summary);
		if (last === snapshot) return;
		last = snapshot;
		show({ storage, ...summary });
		if (!queue.length) {
			visible = json;
			if (port) {
				port.postMessage({
					...(delivered !== revision && { json }),
					revision,
					self: summary.self,
					people: people.map(publicPeer),
				});
				delivered = revision;
			}
		}
	}

	function schedule(delay = 0) {
		const at = Date.now() + delay;
		if (running || controller.signal.aborted || (timer && at >= due)) return;
		due = at;
		clearTimeout(timer);
		timer = setTimeout(() => void sync(), delay);
	}
	function close() {
		if (controller.signal.aborted) return;
		controller.abort();
		clearTimeout(timer);
		port?.close();
		for (const item of queue.splice(0)) item.resolve(false);
		if (session)
			void send(
				{ tab, revision: session.revision, token: session.token, leave: true },
				AbortSignal.timeout(3000),
			).catch(() => undefined);
	}
	function connect(initial: string): WidgetStorage {
		return {
			initial,
			save(next) {
				if (session?.self.access !== "edit" || queue.length >= 16 || controller.signal.aborted)
					return Promise.resolve(false);
				const save = { expected: session.revision, previous: visible, json: next };
				visible = next;
				const result = new Promise<boolean>((resolve) => queue.push({ save, resolve }));
				publish();
				schedule();
				return result;
			},
			live(target) {
				if (controller.signal.aborted) {
					target.close();
					return;
				}
				port?.close();
				port = target;
				delivered = undefined;
				port.onmessage = ({ data }: MessageEvent<unknown>) => {
					if (!Check(WidgetPresenceSchema, data)) return;
					pending = data;
					schedule(50);
				};
				last = "";
				publish();
			},
		};
	}
	async function sync() {
		timer = undefined;
		running = true;
		const item = queue[0];
		const presence = pending;
		pending = undefined;
		try {
			const packet: WidgetSync = session
				? {
						tab,
						token: session.token,
						revision: session.revision,
						...(presence && { presence }),
						...(item && { save: item.save }),
					}
				: { tab };
			const next = await send(packet, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
			if (controller.signal.aborted) return;
			if (!session && next.json === undefined) throw new Error("Missing initial widget state.");
			session = next;
			json = next.json ?? json;
			storage ??= connect(json);
			if (item) {
				queue.shift();
				if (queue[0]) queue[0].save.expected = next.revision;
				item.resolve(true);
			}
			publish();
			running = false;
			schedule(queue.length ? 0 : pending ? 50 : document.hidden ? 2500 : session.people.length ? 250 : 1100);
		} catch {
			if (!controller.signal.aborted) {
				close();
				show(undefined);
			}
		}
	}
	schedule();
	return close;
}
