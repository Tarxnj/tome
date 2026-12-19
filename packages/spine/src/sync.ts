/** Minimal socket interface for a peer authenticated by the application. */
export interface DeviceConnection {
	readonly readyState: number;
	readonly OPEN: number;
	readonly bufferedAmount: number;
	on(event: "error" | "close", listener: () => void): unknown;
	ping(): void;
	terminate(): void;
	close(): void;
	send(payload: string): void;
}

/** Broadcast host events and track active device connections. */
export class EventHub<Event> {
	readonly #listeners = new Set<(event: Event) => void>();
	observe(listener: (event: Event) => void) {
		if (this.#closed) throw new Error("Host closed.");
		this.#listeners.add(listener);
		return () => {
			this.#listeners.delete(listener);
		};
	}
	readonly #clients = new Set<DeviceConnection>();
	readonly #heartbeat: ReturnType<typeof setInterval>;
	#closed = false;

	constructor() {
		this.#heartbeat = setInterval(() => {
			for (const ws of this.#clients) {
				if (ws.readyState === ws.OPEN) {
					try {
						ws.ping();
					} catch {
						ws.terminate();
					}
				}
			}
		}, 25_000);
		this.#heartbeat.unref();
	}

	add(ws: DeviceConnection): void {
		if (this.#closed) throw new Error("Host closed.");
		this.#clients.add(ws);
		ws.on("close", () => this.#clients.delete(ws));
		ws.on("error", () => this.#clients.delete(ws));
	}

	emit(event: Event): void {
		for (const listener of this.#listeners) {
			try {
				listener(event);
			} catch (error) {
				process.emitWarning(`Event listener failed: ${String(error)}`);
			}
		}
		if (this.#clients.size === 0) return;
		const payload = JSON.stringify(event);
		for (const ws of this.#clients) {
			if (ws.readyState === ws.OPEN && ws.bufferedAmount < 4 * 1024 * 1024) {
				try {
					ws.send(payload);
				} catch {
					ws.terminate();
				}
			}
		}
	}

	close(): void {
		this.#closed = true;
		clearInterval(this.#heartbeat);
		this.#listeners.clear();
		for (const ws of this.#clients) {
			try {
				ws.close();
			} catch {
				ws.terminate();
			}
		}
		this.#clients.clear();
	}
}
