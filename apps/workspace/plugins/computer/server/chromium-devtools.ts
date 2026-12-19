import { isRecord } from "@tome/core/json";
import { trySchema } from "@tome/shared";
import { WebSocket } from "ws";

import { Type, type TSchema, type Static } from "typebox";

const devtoolsMessage = Type.Union([
	Type.Object({
		id: Type.Number(),
		result: Type.Optional(Type.Unknown()),
		error: Type.Optional(Type.Object({ message: Type.Optional(Type.String()) })),
	}),
	Type.Object({ method: Type.String(), params: Type.Optional(Type.Record(Type.String(), Type.Unknown())) }),
]);

export class ChromiumDevTools {
	readonly #ws: WebSocket;
	#nextId = 1;
	readonly #pending = new Map<
		number,
		{ resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }
	>();
	readonly #listeners = new Map<string, Set<(params: Record<string, unknown>) => void>>();
	#closed = false;

	private constructor(ws: WebSocket) {
		this.#ws = ws;
		ws.on("message", (raw) => {
			let value: unknown;
			try {
				value = JSON.parse(raw.toString());
			} catch {
				return;
			}
			const parsed = trySchema(devtoolsMessage, value);
			if (!parsed.success) return;
			const msg = parsed.data;
			if ("id" in msg) {
				const entry = this.#pending.get(msg.id);
				if (entry) {
					clearTimeout(entry.timer);
					this.#pending.delete(msg.id);
					if (msg.error) {
						entry.reject(new Error(msg.error.message || "CDP error"));
					} else {
						entry.resolve(msg.result);
					}
				}
				return;
			}
			for (const handler of this.#listeners.get(msg.method) ?? []) {
				try {
					handler(msg.params ?? {});
				} catch {
					console.warn("Browser event listener failed", msg.method);
				}
			}
		});
		ws.on("close", () => {
			this.#closed = true;
			for (const entry of this.#pending.values()) {
				clearTimeout(entry.timer);
				entry.reject(new Error("Browser connection closed"));
			}
			this.#pending.clear();
			this.#listeners.clear();
		});
	}

	static connect(wsUrl: string): Promise<ChromiumDevTools> {
		return new Promise((resolve, reject) => {
			const ws = new WebSocket(wsUrl, { maxPayload: 32 * 1024 * 1024 });
			const timer = setTimeout(() => {
				ws.terminate();
				reject(new Error("Timed out connecting to Chromium DevTools."));
			}, 10_000);
			ws.once("open", () => {
				clearTimeout(timer);
				resolve(new ChromiumDevTools(ws));
			});
			ws.once("error", (err) => {
				clearTimeout(timer);
				reject(err);
			});
		});
	}

	onClose(handler: () => void): void {
		this.#ws.once("close", handler);
	}

	get closed(): boolean {
		return this.#closed || this.#ws.readyState !== WebSocket.OPEN;
	}

	on(method: string, handler: (params: Record<string, unknown>) => void): () => void {
		let set = this.#listeners.get(method);
		if (!set) {
			set = new Set();
			this.#listeners.set(method, set);
		}
		set.add(handler);
		return () => set?.delete(handler);
	}

	async navigate(url: string): Promise<void> {
		const loaded = new Set<string>();
		let finish: (() => void) | undefined;
		let pending: string | undefined;
		const off = this.on("Page.lifecycleEvent", ({ name, loaderId }) => {
			if (name !== "load" || typeof loaderId !== "string") return;
			if (pending === undefined) loaded.add(loaderId);
			else if (loaderId === pending) finish?.();
		});
		const disconnected = () => finish?.();
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const result = await this.send("Page.navigate", { url });
			if (!isRecord(result) || (result.errorText !== undefined && typeof result.errorText !== "string"))
				throw new Error("Unexpected browser navigation response.");
			if (result.errorText) throw new Error(`Navigation failed: ${result.errorText}`);
			if (result.loaderId === undefined) return;
			if (typeof result.loaderId !== "string") throw new Error("Unexpected browser navigation response.");
			pending = result.loaderId;
			if (!this.closed && !loaded.has(pending)) {
				await new Promise<void>((resolve) => {
					finish = resolve;
					this.#ws.once("close", disconnected);
					timer = setTimeout(resolve, 2500);
				});
			}
			if (this.closed) throw new Error("Browser connection closed during navigation.");
		} finally {
			clearTimeout(timer);
			off();
			this.#ws.off("close", disconnected);
		}
	}

	async evaluate<S extends TSchema>(schema: S, expression: string, timeoutMs?: number): Promise<Static<S>> {
		const response = await this.send("Runtime.evaluate", { expression, returnByValue: true }, timeoutMs);
		if (!isRecord(response) || response.exceptionDetails || !isRecord(response.result))
			throw new Error("Browser evaluation failed.");
		const parsed = trySchema(schema, response.result.value);
		if (!parsed.success) throw new Error("Browser evaluation returned an unexpected value.");
		return parsed.data;
	}

	async screenshot(quality: number): Promise<string> {
		const result = await this.send("Page.captureScreenshot", { format: "jpeg", quality });
		if (!isRecord(result) || typeof result.data !== "string" || !result.data)
			throw new Error("Screenshot returned no image data.");
		return result.data;
	}

	send(method: string, params: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<unknown> {
		if (this.closed) return Promise.reject(new Error("Browser DevTools disconnected."));
		const id = this.#nextId++;
		return new Promise<unknown>((resolve, reject) => {
			const request = JSON.stringify({ id, method, params });
			const timer = setTimeout(() => {
				this.#pending.delete(id);
				reject(new Error(`Browser command "${method}" timed out.`));
			}, timeoutMs);
			this.#pending.set(id, {
				timer,
				resolve,
				reject,
			});
			this.#ws.send(request, (error) => {
				if (error && this.#pending.delete(id)) {
					clearTimeout(timer);
					reject(error);
				}
			});
		});
	}

	close(): void {
		this.#closed = true;
		this.#ws.close();
	}
}
