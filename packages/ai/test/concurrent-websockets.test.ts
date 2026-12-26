import { expectPresent } from "../../../test/expect-present.ts";
import { afterEach, expect, it, vi } from "vitest";
import { closeOpenAICodexWebSocketSessions, runCodexWebSocket } from "../src/api/openai/codex-websocket.ts";

afterEach(() => {
	closeOpenAICodexWebSocketSessions();
	vi.unstubAllGlobals();
});

it("does not leak the first WebSocket when two cached Codex requests race on connect()", async () => {
	type Listener = (event: unknown) => void;
	const sockets: Array<{
		readyState: number;
		closed: unknown[];
		emit(type: string, ev: unknown): void;
	}> = [];
	const openGates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	let idx = 0;
	vi.stubGlobal(
		"WebSocket",
		class {
			readyState = 0;
			readonly closed: unknown[] = [];
			readonly listeners = new Map<string, Set<Listener>>();
			constructor() {
				const myIdx = idx++;
				sockets.push(this);
				void openGates[myIdx]?.promise.then(() => {
					this.readyState = 1;
					this.emit("open", {});
				});
			}
			addEventListener(type: string, fn: Listener) {
				let set = this.listeners.get(type);
				if (!set) {
					set = new Set();
					this.listeners.set(type, set);
				}
				set.add(fn);
			}
			removeEventListener(type: string, fn: Listener) {
				this.listeners.get(type)?.delete(fn);
			}
			emit(type: string, ev: unknown) {
				for (const fn of [...(this.listeners.get(type) ?? [])]) fn(ev);
			}
			send() {
				queueMicrotask(() => this.emit("message", { data: '{"type":"response.completed"}' }));
			}
			close(code?: number, reason?: string) {
				this.readyState = 3;
				this.closed.push({ code, reason });
			}
		},
	);

	const runOnce = () =>
		runCodexWebSocket({
			url: "wss://provider.invalid/responses",
			headers: new Headers(),
			body: { model: "test" },
			session: "race-session",
			account: "acct",
			signal: undefined,
			connectTimeout: 1000,
			idleTimeout: 1000,
			cached: true,
			async consume(events) {
				for await (const _ of events) {
				}
				return { responseId: "r", items: [] };
			},
		});

	const p1 = runOnce();
	const p2 = runOnce();
	expectPresent(openGates[0]).resolve();
	expectPresent(openGates[1]).resolve();
	await Promise.all([p1, p2]);
	closeOpenAICodexWebSocketSessions("race-session");
	expect(sockets.every((s) => s.closed.length > 0)).toBe(true);
});
