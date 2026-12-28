import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { describe, expect, it } from "vitest";
import { formatResult } from "../src/codemode/output.ts";
import { createCodemodeTool } from "../src/codemode/execute-code.ts";

import { scriptHost } from "./fixtures/script-host.ts";
describe("codemode output and state", () => {
	it("reports line and estimated token counts without dropping the saved output", async () => {
		const original = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
		let full: string | Uint8Array = "";
		const report = await formatResult(
			{ ok: true, value: original, output: [], calls: [], storeWrites: { set: {}, delete: [] } },
			{
				generatedImages: 0,
				wallMs: 1,
				maxOutputTokens: 20_000,
				calls: [],
				limits: { maxBytes: 1_000_000, maxLines: 104 },
				write: async (name, data) => {
					full = data;
					return { kind: "saved", path: name };
				},
			},
		);
		expect(full).toBe(original);
		const text = report.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");
		expect(text).toContain("5000 lines");
		expect(text).toContain("estimated");
		expect(text).toContain("line 0\nline 1…");
		expect(text).toContain("…line 4998\nline 4999");
		expect(text).not.toContain("line 2500");
	});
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
		expect(res.content.filter((item) => item.type === "image").map((item) => item.mimeType)).toEqual([
			"image/png",
			"image/jpeg",
		]);
		expect(saved.filter((name) => name.endsWith(".png"))).toEqual(["image-1.png"]);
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

const formatOptions = {
	generatedImages: 0,
	wallMs: 10,
	maxOutputTokens: 2048,
	calls: [{ name: "write", status: "ok" }],
	limits: { maxBytes: 65536, maxLines: 1024 },
	write: async (name: string) => ({ kind: "saved" as const, path: name }),
};
it.each([
	[{ kind: "script", message: "missing" }, "Error: missing"],
	[{ kind: "script", name: "TypeError", message: "expected a number" }, "TypeError: expected a number"],
	[{ kind: "script", message: "message", stack: "from helper" }, "from helper"],
	[{ kind: "timeout", message: "deadline" }, "Script timed out: deadline"],
	[{ kind: "aborted", message: "cancelled" }, "Script aborted: cancelled"],
] as const)("includes the diagnostic and prior effects after %s", async (error, heading) => {
	const result = await formatResult({ ok: false, error, calls: [], output: [] }, formatOptions);
	expect(result.content[1]).toMatchObject({ text: expect.stringContaining(heading) });
	expect(result.content[1]).toMatchObject({ text: expect.stringContaining("write (ok)") });
});

it("numbers explicit output blocks and only saves a repeated image once", async () => {
	const writes: string[] = [];
	const image = { type: "image" as const, data: "AQI=", mimeType: "image/png" };
	const result = await formatResult(
		{
			ok: true,
			output: [{ type: "text", text: "start" }, image, image],
			calls: [],
			storeWrites: { set: {}, delete: [] },
			value: "end",
		},
		{
			...formatOptions,
			async write(name) {
				writes.push(name);
				return { kind: "saved", path: name };
			},
		},
	);
	expect(writes).toEqual(["image-1.png"]);
	expect(result.content.filter((item) => item.type === "image")).toHaveLength(2);
	const text = result.content.map((item) => (item.type === "text" ? item.text : "")).join("");
	expect(text).toContain("text 1/2 <==\nstart");
	expect(text).toContain("text 2/2 <==\nend");
	expect(text.match(/image-1\.png/g)).toHaveLength(2);
});

it("warns on a generated but undisplayed image even when the script emits empty text", async () => {
	const result = await formatResult(
		{
			ok: true,
			output: [{ type: "text", text: "" }],
			calls: [],
			storeWrites: { set: {}, delete: [] },
			value: undefined,
		},
		{ ...formatOptions, generatedImages: 1 },
	);
	expect(result.content[1]).toMatchObject({ text: expect.stringContaining("generated 1 image but displayed none") });
});

it("keeps a non-JSON primitive from a custom sandbox readable", async () => {
	const result = await formatResult(
		{ ok: true, output: [], calls: [], storeWrites: { set: {}, delete: [] }, value: Symbol("custom") },
		formatOptions,
	);
	expect(result.content[1]).toEqual({ type: "text", text: "Symbol(custom)" });
});
