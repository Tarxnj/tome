import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { errorMessage } from "../error-message.ts";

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
	readonly #clients = new Map<DeviceConnection, { sequence: number | undefined; awaitingPong: boolean }>();
	readonly #heartbeat: ReturnType<typeof setInterval>;
	#closed = false;

	constructor() {
		this.#heartbeat = setInterval(() => {
			for (const [ws, client] of this.#clients) {
				if (ws.readyState !== ws.OPEN) continue;
				if (client.awaitingPong) {
					this.#clients.delete(ws);
					notifyObserver(() => ws.terminate());
					continue;
				}
				try {
					if (ws.once) {
						client.awaitingPong = true;
						ws.once("pong", () => {
							client.awaitingPong = false;
						});
					}
					ws.ping();
				} catch {
					ws.terminate();
				}
			}
		}, 25_000);
		this.#heartbeat.unref?.();
	}

	add(ws: DeviceConnection, options: { sequenced?: boolean } = {}): void {
		if (this.#closed) throw new Error("Host closed.");
		if (this.#clients.has(ws)) return;
		this.#clients.set(ws, { sequence: options.sequenced ? 0 : undefined, awaitingPong: false });
		ws.on("close", () => this.#clients.delete(ws));
		ws.on("error", () => this.#clients.delete(ws));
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
				(error) => process.emitWarning(`Event listener failed: ${errorMessage(error)}`),
			);
		}
		if (this.#clients.size === 0) return;
		const payload = JSON.stringify(event);
		for (const [ws, client] of this.#clients) {
			if (ws.readyState !== ws.OPEN) continue;
			if (ws.bufferedAmount >= 4 * 1024 * 1024) {
				this.#clients.delete(ws);
				ws.terminate();
				continue;
			}
			try {
				if (client.sequence === undefined) ws.send(payload);
				else ws.send(`{"sequence":${++client.sequence},"event":${payload}}`);
			} catch {
				ws.terminate();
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
				ws.terminate();
			}
		}
		this.#clients.clear();
	}
}
