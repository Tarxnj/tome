import type { SshMachine } from "@tome/environments/node";
import { HttpError } from "@tome/kit/http";
import type { TomeDb } from "../../../src/storage/database.js";
import { watchMachineAccess } from "./machine-work.js";

type Forward = {
	machine: string;
	remote: number;
	port: number;
	name: string;
	channel?: string;
	close(): void;
};

const hosts = new WeakMap<TomeDb, ReturnType<typeof listenForwards>>();

export function portForwards(db: TomeDb) {
	return hosts.get(db);
}

export function listenForwards(db: TomeDb, changed: () => void) {
	const live = new Map<number, Forward>();
	const reservations = new Map<string, Promise<Forward>>();
	let stopped = false;
	async function create(
		key: string,
		target: SshMachine,
		machine: string,
		remote: number,
		name: string,
		channel?: string,
	) {
		const listener = await target.forward(remote);
		const port = listener.port;
		if (stopped || target.signal?.aborted) {
			listener.close();
			throw new HttpError(409, "This machine was disconnected.");
		}
		const forward: Forward = {
			machine,
			remote,
			port,
			name: name.trim(),
			...(channel && { channel }),
			close() {
				if (live.get(port) !== forward) return;
				live.delete(port);
				reservations.delete(key);
				unwatch?.();
				target.signal?.removeEventListener("abort", forward.close);
				listener.close();
				if (!stopped) changed();
			},
		};
		live.set(port, forward);
		target.signal?.addEventListener("abort", forward.close, { once: true });
		const unwatch = channel ? watchMachineAccess(db, machine, forward.close) : undefined;
		changed();
		return forward;
	}

	const host = {
		get: (port: number) => live.get(port),
		list: () => Array.from(live.values()),
		async open(target: SshMachine, machine: string, remote: number, name = "", channel?: string) {
			if (stopped) throw new HttpError(409, "This machine was disconnected.");
			const key = `${machine}:${remote}`;
			const existing = reservations.get(key);
			if (existing) {
				const forward = await existing;
				if (channel && channel !== forward.channel)
					throw new HttpError(409, "This port is already forwarded outside the chat.");
				return { forward, reused: true };
			}
			const pending = create(key, target, machine, remote, name, channel);
			reservations.set(key, pending);
			try {
				return { forward: await pending, reused: false };
			} catch (error) {
				reservations.delete(key);
				throw error;
			}
		},
		async close() {
			stopped = true;
			if (hosts.get(db) === host) hosts.delete(db);
			for (const forward of live.values()) forward.close();
			await Promise.allSettled(reservations.values());
		},
	};
	hosts.set(db, host);
	return host;
}
