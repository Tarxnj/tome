import { heartbeatIntervalMs, heartbeatFrame } from "./heartbeat.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { errorMessage, warn } from "../error-message.ts";

/** Minimal socket interface for a peer authenticated by the application. */
export interface DeviceConnection {
	readonly readyState: number;
	readonly OPEN: number;
	readonly bufferedAmount: number;
	on(event: "error" | "close", listener: () => void): unknown;
	/** When supported, a ping must receive a pong by the next heartbeat. */
	once?(event: "pong", listener: () => void): unknown;
	ping(): void;
	terminate(): void;
	close(): void;
	send(payload: string): void;
}

/** Broadcast host events and track active device connections. */
export class EventHub<Event> {
	readonly #listeners = new ListenerSet<[Event]>();
	observe(listener: (event: Event) => void): () => void {
		if (this.#closed) throw new Error("Host closed.");
		return this.#listeners.subscribe(listener);
	}
	readonly #clients = new Map<
		DeviceConnection,
		{ events: boolean; heartbeat: boolean; sequence: number | undefined; awaitingPong: boolean }
	>();
	readonly #heartbeat: ReturnType<typeof setInterval>;
	#closed = false;

	constructor() {
		this.#heartbeat = setInterval(() => {
			for (const [ws, client] of this.#clients) {
				if (ws.readyState !== ws.OPEN) continue;
				if (client.awaitingPong) {
					this.#terminate(ws);
					continue;
				}
				try {
					if (ws.once) {
						client.awaitingPong = true;
						ws.once("pong", () => {
							client.awaitingPong = false;
							if (client.heartbeat && this.#clients.get(ws) === client) this.#pulse(ws);
						});
					}
					ws.ping();
					if (!ws.once && client.heartbeat && this.#clients.get(ws) === client) this.#pulse(ws);
				} catch {
					this.#terminate(ws);
				}
			}
		}, heartbeatIntervalMs);
		this.#heartbeat.unref?.();
	}

	#terminate(ws: DeviceConnection) {
		this.#clients.delete(ws);
		notifyObserver(
			() => ws.terminate(),
			(error) => warn(`Peer cleanup failed: ${errorMessage(error)}`),
		);
	}

	#pulse(ws: DeviceConnection) {
		try {
			ws.send(heartbeatFrame);
		} catch {
			this.#terminate(ws);
		}
	}

	/** Check for abandoned peers without subscribing them to application events. */
	monitor(ws: DeviceConnection, options: { heartbeat?: boolean } = {}) {
		this.#track(ws, false, false, options.heartbeat === true);
	}
	add(ws: DeviceConnection, options: { sequenced?: boolean; heartbeat?: boolean } = {}): void {
		this.#track(ws, true, options.sequenced === true, options.heartbeat === true);
	}
	#track(ws: DeviceConnection, events: boolean, sequenced: boolean, heartbeat: boolean) {
		if (this.#closed) throw new Error("Host closed.");
		if (this.#clients.has(ws)) return;
		this.#clients.set(ws, { events, heartbeat, sequence: sequenced ? 0 : undefined, awaitingPong: false });
		ws.on("close", () => this.#clients.delete(ws));
		ws.on("error", () => this.#clients.delete(ws));
		if (heartbeat) this.#pulse(ws);
	}

	readonly #queue: Event[] = [];
	emit(event: Event): void {
		// Finish the current broadcast before a listener can publish the next event.
		if (this.#queue.push(event) > 1) return;
		try {
			for (const next of this.#queue) this.#deliver(next);
		} finally {
			this.#queue.length = 0;
		}
	}

	#deliver(event: Event) {
		for (const listener of this.#listeners.snapshot()) {
			notifyObserver(
				() => listener(event),
				(error) => warn(`Event listener failed: ${errorMessage(error)}`),
			);
		}
		if (this.#clients.size === 0) return;
		const payload = JSON.stringify(event);
		for (const [ws, client] of this.#clients) {
			if (!client.events || ws.readyState !== ws.OPEN) continue;
			if (ws.bufferedAmount >= 4 * 1024 * 1024) {
				this.#terminate(ws);
				continue;
			}
			try {
				if (client.sequence === undefined) ws.send(payload);
				else ws.send(`{"sequence":${++client.sequence},"event":${payload}}`);
			} catch {
				this.#terminate(ws);
			}
		}
	}

	close(): void {
		this.#closed = true;
		clearInterval(this.#heartbeat);
		this.#listeners.clear();
		for (const ws of this.#clients.keys()) {
			try {
				ws.close();
			} catch {
				this.#terminate(ws);
			}
		}
		this.#clients.clear();
	}
}
