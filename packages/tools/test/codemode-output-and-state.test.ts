import type { NestedToolExecutionResult } from "@tome/agent";
import { Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/core/context";
import { describe, expect, it } from "vitest";
import { formatResult } from "../src/codemode/output.ts";
import { createCodemodeTool } from "../src/codemode/execute-code.ts";

function scriptHost() {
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

describe("codemode output and state", () => {
	it("does not split UTF-16 surrogate pairs during codemode output truncation or traverse Object.prototype for image extensions", async () => {
		const savedNames: string[] = [];
		const formatted = await formatResult(
			{
				ok: true,
				value: `a${"😀".repeat(20)}b`,
				output: [{ type: "image", data: "AA==", mimeType: "toString" }],
				calls: [],
				storeWrites: { set: {}, delete: [] },
			},
			{
				generatedImages: 0,
				wallMs: 10,
				maxOutputTokens: 5,
				calls: [],
				limits: { maxBytes: 1024 * 1024, maxLines: 2000 },
				write: async (name) => {
					savedNames.push(name);
					return { kind: "saved", path: `/tmp/${name}` };
				},
			},
		);
		const text = formatted.content
			.filter((item): item is { type: "text"; text: string } => item.type === "text")
			.map((item) => item.text)
			.join("\n");
		expect(text.isWellFormed()).toBe(true);
		expect(savedNames).toContain("image-1.bin");
	});

	it("preserves __proto__ in codemode store, guards MODEL_CALLS prototype lookup, and does not memoize fresh host failures as divergence", async () => {
		const codemode = createCodemodeTool({
			models: false,
			globals: [
				{
					name: "toString",
					async execute() {
						return "custom-global-ok";
					},
				},
			],
		});
		const { memos, makeApi, readStore } = scriptHost();

		await expect(codemode.execute({ code: "return await tools.ping();" }, makeApi(true), context)).rejects.toThrow(
			"transient storage outage",
		);
		expect(memos.has("codemode.result")).toBe(false);

		memos.clear();
		const res = await codemode.execute(
			{ code: 'const g = await toString(); store("__proto__", { safe: true }); return g;' },
			makeApi(false),
			context,
		);
		expect("isError" in res ? res.isError : undefined).toBe(false);
		const storeState = readStore();
		expect(Object.getPrototypeOf(storeState)).toBe(Object.prototype);
		expect(Object.hasOwn(storeState, "__proto__")).toBe(true);
		expect(Object.getOwnPropertyDescriptor(storeState, "__proto__")?.value).toEqual({ safe: true });

		memos.clear();
		const argRes = await codemode.execute(
			{ code: 'try { await tools.ping("not-an-object"); return "unexpected"; } catch (e) { return e.message; }' },
			makeApi(false),
			context,
		);
		expect("isError" in argRes ? argRes.isError : undefined).toBe(false);
		expect(JSON.stringify("output" in argRes ? argRes.output : undefined)).toContain("expects an arguments object");
	});

	it("handles zero maxOutputTokens, malformed base64 images, and distinct image MIME types in formatResult", async () => {
		const saved: string[] = [];
		const res = await formatResult(
			{
				ok: true,
				value: "hello world",
				output: [
					{ type: "image", data: "AA==", mimeType: "image/png" },
					{ type: "image", data: "AA==", mimeType: "image/jpeg" },
					{ type: "image", data: "%%%invalid%%%", mimeType: "image/png" },
				],
				calls: [],
				storeWrites: { set: {}, delete: [] },
			},
			{
				generatedImages: 0,
				wallMs: 5,
				maxOutputTokens: 0,
				calls: [],
				limits: { maxBytes: 1024, maxLines: 50 },
				write: async (name) => {
					saved.push(name);
					return { kind: "saved", path: `/tmp/${name}` };
				},
			},
		);
		expect(saved).toContain("image-1.png");
		expect(saved).toContain("image-2.jpg");
		expect(JSON.stringify(res.content)).toContain("could not be saved");
	});
});

it.each(["retry", "changed arguments", "changed target", "fewer calls", "new sandbox", "new version"])(
	"resumes a script after a host failure without repeating a completed global (%s)",
	async (mode) => {
		const { memos, makeApi } = scriptHost();
		let visits = 0;
		const tool = createCodemodeTool({
			models: false,
			globals: [
				{
					name: "marker",
					async execute() {
						return ++visits;
					},
				},
			],
		});
		const code = 'const n=await marker({id:"first"}); await tools.ping(); return n;';
		await expect(tool.execute({ code }, makeApi(true), context)).rejects.toThrow("transient storage outage");
		expect(memos.has("codemode.result")).toBe(false);
		expect(visits).toBe(1);
		if (mode === "new sandbox" || mode === "new version") {
			memos.set("codemode.start", {
				...(memos.get("codemode.start") as object),
				[mode === "new sandbox" ? "fingerprint" : "version"]: "previous",
			});
		}
		const resumed =
			mode === "changed arguments"
				? code.replace("first", "second")
				: mode === "changed target"
					? "return await tools.ping();"
					: mode === "fewer calls"
						? "return 0;"
						: code;
		const result = await tool.execute({ code: resumed }, makeApi(), context);
		expect(result).toMatchObject({ isError: mode !== "retry" });
		expect(visits).toBe(1);
		if (mode !== "retry") expect(JSON.stringify(result)).toMatch(/cannot resume|different path/);
		expect(await tool.execute({ code: resumed }, makeApi(true), context)).toEqual(result);
	},
);

it("limits nested truncation warnings while preserving the full output location", async () => {
	const { makeApi } = scriptHost();
	const tool = createCodemodeTool({ models: false });
	const result = await tool.execute(
		{ code: "for(let i=0;i<7;i++) await tools.ping(); return 'done';" },
		makeApi(false, {
			callId: "ping",
			durationMs: 1,
			isError: false,
			structuredOutput: [{ type: "text", text: "short" }],
			diagnostics: [
				{ severity: "warn", code: "truncated", message: "Partial output" },
				{ severity: "info", code: "full_output", message: "See report.txt" },
			],
		}),
		context,
	);
	if (!("output" in result)) throw new Error("Unexpected wait");
	expect(result.isError).toBe(false);
	expect(result.diagnostics).toHaveLength(6);
	expect(result.diagnostics?.[0]?.message).toContain("See report.txt");
	expect(result.diagnostics?.at(-1)?.message).toContain("Additional nested calls with truncated output: 2");
});
