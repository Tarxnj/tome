import type { NestedToolExecutionResult } from "@tome/agent";
import { Type } from "@tome/ai";
import type { createCodemodeTool } from "../../src/codemode/execute-code.ts";
export function scriptHost() {
	const memos = new Map<string, unknown>();
	let storeState: Record<string, unknown> = {};
	const makeApi = (failExecute = false, reply?: NestedToolExecutionResult) =>
		({
			now: () => 1000,
			models: { getModel: () => undefined, listModels: () => [] },
			agent: async () => ({
				callable: [{ name: "ping", description: "ping", parameters: Type.Object({}) }],
				deferred: [],
				extensions: [],
			}),
			getMemo: async (key: string) => memos.get(key),
			putMemo: async (key: string, value: unknown, opts?: { ifAbsent?: boolean }) => {
				if (opts?.ifAbsent && memos.has(key)) return memos.get(key);
				memos.set(key, value);
				return value;
			},
			getState: async () => storeState,
			updateStateWithMemo: async (
				_ns: string,
				updater: (cur: Record<string, unknown>) => Record<string, unknown>,
				memo: { key: string; value: unknown },
			) => {
				storeState = updater(storeState);
				memos.set(memo.key, memo.value);
				return { state: storeState, memo: memo.value };
			},
			executeTool: async () => {
				if (failExecute) throw new Error("transient storage outage");
				return reply ?? { isError: false, structuredOutput: "pong", diagnostics: [] };
			},
		}) as unknown as Parameters<ReturnType<typeof createCodemodeTool>["execute"]>[1];
	return { memos, makeApi, readStore: () => storeState };
}
