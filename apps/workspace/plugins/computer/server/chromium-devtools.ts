import { isRecord } from "@tome/kit/json";
import { type BrowserInput, trySchema } from "@tome/shared";
import { WebSocket } from "ws";

import { Type, type TSchema, type Static } from "typebox";

const virtualKeys = new Map([
	["Backspace", 8],
	["Tab", 9],
	["Enter", 13],
	["Escape", 27],
	[" ", 32],
	["PageUp", 33],
	["PageDown", 34],
	["End", 35],
	["Home", 36],
	["ArrowLeft", 37],
	["ArrowUp", 38],
	["ArrowRight", 39],
	["ArrowDown", 40],
	["Delete", 46],
]);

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
	readonly #disconnect = new AbortController();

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
		ws.once("close", () => this.#release());
	}

	#release() {
		if (this.#disconnect.signal.aborted) return;
		this.#disconnect.abort();
		for (const entry of this.#pending.values()) {
			clearTimeout(entry.timer);
			entry.reject(new Error("Browser connection closed"));
		}
		this.#pending.clear();
		this.#listeners.clear();
	}

	static connect(wsUrl: string, remainingMs = Infinity): Promise<ChromiumDevTools> {
		return new Promise((resolve, reject) => {
			const ws = new WebSocket(wsUrl, { maxPayload: 32 * 1024 * 1024 });
			const timeoutMs = Math.min(10_000, remainingMs);
			const timer = setTimeout(() => {
				ws.terminate();
				reject(new Error("Timed out connecting to Chromium DevTools."));
			}, timeoutMs);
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
		return this.#disconnect.signal.aborted || this.#ws.readyState !== WebSocket.OPEN;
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
					this.#disconnect.signal.addEventListener("abort", disconnected, { once: true });
					timer = setTimeout(resolve, 2500);
				});
			}
			if (this.closed) throw new Error("Browser connection closed during navigation.");
		} finally {
			clearTimeout(timer);
			off();
			this.#disconnect.signal.removeEventListener("abort", disconnected);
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

	dispatchKey({
		action = "keyDown",
		key,
		code = key,
		text,
		modifiers = 0,
	}: Omit<Extract<BrowserInput, { type: "key" }>, "type">) {
		const windowsVirtualKeyCode =
			key && /^[a-z0-9]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : virtualKeys.get(key ?? "");
		return this.send("Input.dispatchKeyEvent", {
			type: action,
			key,
			code,
			text,
			modifiers,
			windowsVirtualKeyCode,
		});
	}

	async pressKey(key: string) {
		const text = key === "Enter" ? "\r" : key.length === 1 ? key : "";
		await this.dispatchKey({ key, text });
		await this.dispatchKey({ key, action: "keyUp" });
	}

	async screenshot(quality: number, timeoutMs?: number): Promise<string> {
		const result = await this.send("Page.captureScreenshot", { format: "jpeg", quality }, timeoutMs);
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
			const fail = (error: unknown) => {
				if (!this.#pending.delete(id)) return;
				clearTimeout(timer);
				reject(error);
			};
			try {
				this.#ws.send(request, (error) => {
					if (error) fail(error);
				});
			} catch (error) {
				fail(error);
			}
		});
	}

	close(): void {
		this.#release();
		this.#ws.close();
	}
}
