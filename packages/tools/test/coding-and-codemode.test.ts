import { resultText } from "../../../test/tool-result.ts";
import { classifierModel, imageModel } from "./fixtures/script-models.ts";
import { scriptHost } from "./fixtures/script-host.ts";
import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentActivities, createRuntime, defineExtension, defineTool, ToolResultEntry } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, createProvider, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { InlineCodemodeSandbox, loadQuickJSWasm } from "@tome/codemode";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/kit/context";
import { NodeExecutionEnv } from "@tome/environments";
import { createNodePhotonImages } from "@tome/images/node";
import { describe, expect, it, vi } from "vitest";
import {
	CodingTools,
	createReadTool,
	createCodingTools,
	createCodemodeExtension,
	createFitImagesExtension,
} from "../src/index.ts";

const ONE_BY_ONE_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==";

describe("CodingTools runtime formatting and diagnostics", () => {
	it("limits text at UTF-8 and line boundaries, and only sends images the reader can prepare", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-read-"));
		const env = new NodeExecutionEnv({ cwd });
		const provider = fauxProvider();
		const models = createModels();
		models.setProvider(provider.provider);
		const model = provider.getModel();
		const png = Buffer.from(ONE_BY_ONE_PNG_BASE64, "base64");
		const wide = Buffer.from(png);
		wide.writeUInt32BE(5000, 16);
		const large = Buffer.alloc(4 * 1024 * 1024);
		png.copy(large);
		const bitmap = Buffer.alloc(30);
		bitmap.write("BM");
		bitmap.writeUInt32LE(bitmap.length, 2);
		bitmap.writeUInt32LE(26, 10);
		bitmap.writeUInt32LE(12, 14);
		bitmap.set([1, 0, 1, 0, 1, 0, 24, 0], 18);
		const files = {
			"text.txt": "€".repeat(18000),
			"lines.txt": Array.from({ length: 2001 }, (_, i) => String(i + 1)).join("\n"),
			"icon.png": png,
			"wide.png": wide,
			"big.png": large,
			"icon.bmp": bitmap,
		};
		async function read(paths: string[], extension: ReturnType<typeof createCodingTools>) {
			provider.setResponses([
				fauxAssistantMessage(
					paths.map((path, i) => fauxToolCall("read", { path }, { id: `read-${i}` })),
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Read"),
			]);
			const runtime = createRuntime({ models, env, extensions: [extension] });
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
				});
				expect((await conv.prompt("Read the files")).submission.status).toBe("done");
				return (await conv.entries({}, 20)).items.filter(ToolResultEntry.is);
			} finally {
				await runtime.close();
			}
		}
		try {
			for (const [path, bytes] of Object.entries(files)) await writeFile(join(cwd, path), bytes);
			const [line, many, icon, oversize, heavy, unconverted] = await read(Object.keys(files), CodingTools);
			expect(resultText(line).split("\n")[0]).toBe("€".repeat(Math.floor((50 * 1024) / 3)));
			expect(resultText(line)).toContain("tail -c +51199");
			expect(resultText(line)).not.toContain("�");
			expect(resultText(many)).toContain("Use offset=2001 to continue.");
			expect(icon?.model?.[0]).toMatchObject({ role: "toolResult", isError: false });
			expect(resultText(icon)).toContain("Read image file [image/png]");
			expect(resultText(oversize)).toContain("5000x1");
			expect(resultText(heavy)).toContain("too large to send");
			expect(resultText(unconverted)).toContain("image/bmp) that needs converting");
			const [resized, unsupported] = await read(
				["wide.png", "icon.png"],
				createCodingTools({
					images: {
						async prepare(bytes, mimeType, limits) {
							expect(limits.maxWidth).toBe(2000);
							if (Buffer.from(bytes).equals(png)) return undefined;
							return {
								data: ONE_BY_ONE_PNG_BASE64,
								mimeType,
								resized: { from: { width: 5000, height: 1 }, to: { width: 1, height: 1 } },
							};
						},
					},
				}),
			);
			expect(resultText(resized)).toContain("Resized from 5000x1 to 1x1");
			expect(resultText(unsupported)).toContain("cannot be prepared");
		} finally {
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		}
	});

	it("delivers plain bash stdout plus <runtime> diagnostics for exit codes, read pagination, empty files, and image rejection", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-tools-unit1-"));
		const env = new NodeExecutionEnv({ cwd });
		await writeFile(join(cwd, "empty.txt"), "");
		await writeFile(join(cwd, "many.txt"), Array.from({ length: 12 }, (_, i) => `line-${i + 1}`).join("\n"));
		await writeFile(
			join(cwd, "bad.png"),
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]),
		);

		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("bash", { command: "printf 'hello shell\\n'" }, { id: "b1" }),
					fauxToolCall("bash", { command: "printf 'failing\\n'; exit 7" }, { id: "b2" }),
					fauxToolCall("read", { path: "empty.txt" }, { id: "r1" }),
					fauxToolCall("read", { path: "many.txt", offset: 1, limit: 3 }, { id: "r2" }),
					fauxToolCall("read", { path: "bad.png" }, { id: "r3" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Observed all results."),
		]);

		const runtime = createRuntime({ models, extensions: [CodingTools], env });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
			});
			const res = await conv.prompt("Inspect tool outputs");
			expect(res.submission.status).toBe("done");

			const entries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(entries).toHaveLength(5);

			const b1Text = resultText(entries[0]);
			expect(b1Text).toBe("hello shell\n");
			expect(b1Text).not.toContain('"exitCode"');

			const b2Text = resultText(entries[1]);
			expect(b2Text).toContain("failing\n");
			expect(b2Text).toContain("<runtime>");
			expect(b2Text).toContain("[error] Command exited with code 7");

			const r1Msg = expectPresent(entries[2]).model?.[0];
			expect(r1Msg?.role === "toolResult" && r1Msg.content).toEqual([]);

			const r2Text = resultText(entries[3]);
			expect(r2Text).toContain("line-1\nline-2\nline-3");
			expect(r2Text).toContain("<runtime>");
			expect(r2Text).toContain("Use offset=4 to continue.");

			const r3Text = resultText(entries[4]);
			expect(r3Text).toContain("<runtime>");
			expect(r3Text).toContain("bad.png is an image (image/png)");
		} finally {
			await runtime.close();
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		}
	});
});

describe("Codemode start(), model calls, concurrency cap, custom sandbox, replay, security, and temp dir spill", () => {
	it("runs models.classify and models.generateImages, enforces 4-slot concurrency cap, and supports custom sandbox + globals", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const chatModel = scripted.getModel();

		let activeModelCalls = 0;
		let peakModelCalls = 0;

		const baseProvider = createProvider({
			id: "mock-models",
			models: [classifierModel, imageModel],
			auth: { apiKey: { name: "Mock", resolve: async () => ({ auth: { apiKey: "mock" } }) } },
			api: {
				stream: scripted.provider.stream,
				streamSimple: scripted.provider.streamSimple,
			},
		});
		models.setProvider({
			...baseProvider,
			async classify(_model, ctx) {
				activeModelCalls++;
				peakModelCalls = Math.max(peakModelCalls, activeModelCalls);
				await new Promise((r) => setTimeout(r, 20));
				activeModelCalls--;
				return {
					api: "test-cls",
					provider: "mock-models",
					model: "cls-1",
					answers: Object.fromEntries(
						Object.keys(ctx.questions).map((k) => [k, { type: "bool" as const, probability: 0.9 }]),
					),
					usage: {
						input: 5,
						output: 2,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 7,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop" as const,
					timestamp: Date.now(),
				};
			},
			async generateImages() {
				activeModelCalls++;
				peakModelCalls = Math.max(peakModelCalls, activeModelCalls);
				await new Promise((r) => setTimeout(r, 20));
				activeModelCalls--;
				return {
					api: "test-img",
					provider: "mock-models",
					model: "img-1",
					output: [{ type: "image" as const, data: ONE_BY_ONE_PNG_BASE64, mimeType: "image/png" }],
					usage: {
						input: 3,
						output: 4,
						cacheRead: 0,
						cacheWrite: 0,
						totalTokens: 7,
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
					},
					stopReason: "stop" as const,
					timestamp: Date.now(),
				};
			},
		});

		const pingTool = defineTool({
			name: "ping_custom",
			description: "Ping via custom sandbox",
			parameters: Type.Object({ msg: Type.String() }),
			callers: ["tools"],
			replay: "safe",
			async execute({ msg }) {
				return { output: [{ type: "text", text: `pong:${msg}` }] };
			},
		});

		const customSandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });

		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{
							code: `
const cls = await models.getModelOfType("classifier", "mock-models", "cls-1");
const img = await models.getModelOfType("image", "mock-models", "img-1");
const catalog = await models.getModelsOfType("classifier", "mock-models");
const available = await models.getAvailableOfType("image");
const invalid = [];
for (const invoke of [
	()=>models.getModelsOfType("unknown"),
	()=>models.getAvailableOfType("image", 3),
	()=>models.getModelOfType("chat", {}),
	()=>models.classify(img, {}),
	()=>models.generateImages(null, {}),
	()=>models.generateImages(img, {input: []}),
	()=>models.generateImages(img, {input: ["bad"]}),
	()=>models.classify(cls, {state:{},questions:{}}),
	()=>models.classify(cls, {state:[],questions:{}}),
	()=>models.classify(cls, {state:{},images:[{}],questions:{}}),
	...["choice","score","bool","unknown"].map(type=>()=>models.classify(cls, {state:{},questions:{name:{type,instructions:"?",criteria:{}}}}))
]){
	try { await invoke() } catch(error) { invalid.push(String(error)) }
}
const jobs = [];
for (let i = 0; i < 6; i++) {
	jobs.push(models.classify(cls, { state: { i }, questions: { tone:{type:"choice", instructions:"Tone?", criteria:{friendly:"warm",formal:"reserved"}}, level:{type:"score",instructions:"Level?",criteria:["low","high"]}, ok: { type: "bool", instructions: "Ok?", criteria: { true: "yes", false: "no" } } } }));
}
const results = await Promise.all(jobs);
const drawn = await models.generateImages(img, { input: [{ type: "text", text: "cat" }] });
for (const b of drawn.output) if (b.type === "image") image(b);
const pong = await tools.ping_custom({ msg: "hi" });
const greet = await customGreet("world");
return { count: results.length, prob: results[0].answers.ok.probability, pong, greet, invalid:invalid.length, listed:catalog[0]?.id, available:available.some(m=>m.id===img.id) };
`,
						},
						{ id: "cm-models" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("All codemode calls succeeded."),
		]);

		const runtime = createRuntime({
			models,
			extensions: [
				createCodemodeExtension({
					sandbox: customSandbox,
					globals: [
						{
							name: "customGreet",
							spread: true,
							async execute(args) {
								const list = Array.isArray(args) ? args : [];
								return `hello:${String(list[0] ?? "")}`;
							},
						},
					],
				}),
				defineExtension({ name: "extra", tools: [pingTool] }),
			],
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: chatModel.provider, modelId: chatModel.id } },
			});
			const res = await conv.prompt("Run codemode models");
			expect(res.submission.status).toBe("done");
			expect(peakModelCalls).toBe(4);

			const entry = expectPresent((await conv.entries({}, 50)).items.filter(ToolResultEntry.is)[0]);
			const text = resultText(entry);
			expect(text).toContain('"count":6');
			expect(text).toContain('"prob":0.9');
			expect(text).toContain('"pong":"pong:hi"');
			expect(text).toContain('"greet":"hello:world"');
			expect(text).toContain('"invalid":14');
			expect(text).toContain('"listed":"cls-1"');
			expect(text).toContain('"available":true');
			const usage = await conv.usage();
			expect(usage.tools["tome.codemode.models.classify"]?.totalTokens).toBe(42);
			expect(usage.tools["tome.codemode.models.generateImages"]?.totalTokens).toBe(7);
		} finally {
			await runtime.close();
			await customSandbox.close();
		}
	});

	it("replays completed codemode calls without re-executing on crash recovery and spills output to a temp dir outside cwd", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-cm-spill-"));
		const env = new NodeExecutionEnv({ cwd });
		const scratch = vi.spyOn(env, "createTempDir");
		const store = await openNodeSqliteStore(":memory:");
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let step1Executions = 0;
		let step2Executions = 0;
		const step2Reached = Promise.withResolvers<void>();
		let crashFirstStep2 = true;
		const step1Tool = defineTool({
			name: "step_one",
			description: "First step",
			parameters: Type.Object({}),
			callers: ["tools"],
			replay: "safe",
			async execute() {
				step1Executions++;
				return { output: [{ type: "text", text: "from-step-1" }] };
			},
		});
		const step2Tool = defineTool({
			name: "step_two",
			description: "Second step",
			parameters: Type.Object({}),
			callers: ["tools"],
			replay: "safe",
			async execute(_args, api) {
				step2Executions++;
				if (crashFirstStep2) {
					crashFirstStep2 = false;
					step2Reached.resolve();
					await new Promise<void>((_, reject) => {
						api.signal.addEventListener("abort", () => reject(api.signal.reason ?? new Error("Worker killed")), {
							once: true,
						});
					});
				}
				return { output: [{ type: "text", text: "from-step-2" }] };
			},
		});

		const code =
			'// @options: {"max_output_tokens": 50}\nconst a = await tools.step_one({});\nconst b = await tools.step_two({});\nreturn a + ":" + b + ":" + "X".repeat(2000);';

		const runtime = createRuntime({
			models,
			store,
			env,
			extensions: [
				createCodemodeExtension({ models: false }),
				defineExtension({ name: "steps", tools: [step1Tool, step2Tool] }),
			],
			ownsStore: true,
		});

		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const [assistant] = await store.appendEntries(conv.id, [
				{
					kind: "tome.assistant",
					model: [
						fauxAssistantMessage([fauxToolCall("codemode", { code }, { id: "cm-mid" })], {
							stopReason: "toolUse",
						}),
					],
				},
			]);

			const { activities, close } = createAgentActivities({
				store,
				stream: runtime.stream,
				models: () => models,
				registry: runtime.registry,
				env,
			});
			try {
				const ctrl1 = new AbortController();
				assertPresent(assistant);
				const firstAttempt = activities["tool.exec"](
					{
						conversationId: conv.id,
						assistantEntryId: assistant.id,
						callId: "cm-mid",
						args: { code },
					},
					{
						runId: "run:mid-crash",
						stepKey: "turn:0:tool:cm-mid:exec:0",
						attempt: 1,
						signal: ctrl1.signal,
						heartbeat() {},
					},
				);
				await step2Reached.promise;
				ctrl1.abort(new Error("Simulated worker crash mid-script"));
				await expect(firstAttempt).rejects.toThrow();
				expect(step1Executions).toBe(1);
				expect(step2Executions).toBe(1);

				const ctrl2 = new AbortController();
				const secondAttempt = await activities["tool.exec"](
					{
						conversationId: conv.id,
						assistantEntryId: assistant.id,
						callId: "cm-mid",
						args: { code },
					},
					{
						runId: "run:mid-crash",
						stepKey: "turn:0:tool:cm-mid:exec:0",
						attempt: 2,
						signal: ctrl2.signal,
						heartbeat() {},
					},
				);
				expect(secondAttempt.kind).toBe("done");
				expect(step1Executions).toBe(1);
				expect(step2Executions).toBe(2);
				expect(existsSync(join(cwd, ".tome-codemode"))).toBe(false);

				const entry = expectPresent((await conv.entries({}, 50)).items.filter(ToolResultEntry.is)[0]);
				const text = resultText(entry);
				expect(text).toContain("from-step-1:from-step-2");
				expect(text).toContain("Full output:");
				expect(text).not.toContain(".tome-codemode");
				expect(scratch).toHaveBeenCalledOnce();
			} finally {
				await close();
			}
		} finally {
			await runtime.close();
			await env.cleanup(context);
			for (const result of scratch.mock.settledResults) {
				if (result.type === "fulfilled" && result.value.ok)
					await rm(result.value.value, { recursive: true, force: true });
			}
			await rm(cwd, { recursive: true, force: true });
		}
	});

	it("exposes deferred tools to codemode searchTools and respects activeTools filtering", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		let secretRan = 0;
		const allowedTool = defineTool({
			name: "safe_read",
			description: "Allowed tool",
			parameters: Type.Object({}),
			async execute() {
				return { output: [{ type: "text", text: "safe" }] };
			},
		});
		const blockedTool = defineTool({
			name: "dangerous_shell",
			description: "Disallowed tool",
			parameters: Type.Object({}),
			async execute() {
				secretRan++;
				return { output: [{ type: "text", text: "pwned" }] };
			},
		});
		const deferredTool = defineTool({
			name: "secret_lookup",
			namespace: { name: "records", description: "Secret records" },
			description: "Find secret records by id",
			parameters: Type.Object({ id: Type.String() }),
			deferred: true,
			async execute({ id }) {
				return { output: [{ type: "text", text: `secret:${id}` }] };
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"codemode",
						{
							code: `return { hasSafe: "safe_read" in tools, hasDanger: "dangerous_shell" in tools, hasDeferred: "secret_lookup" in tools };`,
						},
						{ id: "cm-active" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Checked active tools."),
		]);

		const runtime = createRuntime({
			models,
			extensions: [
				createCodemodeExtension({ models: false }),
				defineExtension({ name: "ops", tools: [allowedTool, blockedTool, deferredTool] }),
			],
		});

		try {
			const restricted = await runtime.createConversation({
				agent: {
					model: { provider: model.provider, modelId: model.id },
					activeTools: ["codemode", "safe_read"],
				},
			});
			const resolved = await restricted.agent();
			expect(resolved.callable.map((t) => t.name)).toEqual(["safe_read"]);
			const activeRes = await restricted.prompt("Inspect sandbox tools");
			expect(activeRes.submission.status).toBe("done");
			expect(secretRan).toBe(0);
			const activeEntry = expectPresent((await restricted.entries({}, 50)).items.filter(ToolResultEntry.is)[0]);
			expect(resultText(activeEntry)).toContain('{"hasSafe":true,"hasDanger":false,"hasDeferred":false}');

			scripted.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall(
							"codemode",
							{
								code: `
const found = await searchTools("secret records");
if (!(await api("records", {query:"secret", namespace:"records"})).includes("secret_lookup")) throw new Error("missing namespace signature");
const val = await tools.SecretLookup({ id: "42" });
return { found: found.map((f) => f.name), val };
`,
							},
							{ id: "cm-def" },
						),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Found deferred tool."),
			]);
			const open = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const defRes = await open.prompt("Search deferred tools");
			expect(defRes.submission.status).toBe("done");
			const defEntry = expectPresent((await open.entries({}, 50)).items.filter(ToolResultEntry.is)[0]);
			expect(resultText(defEntry)).toContain('"secret_lookup"');
			expect(resultText(defEntry)).toContain('"val":"secret:42"');
		} finally {
			await runtime.close();
		}
	});
});

describe("createFitImagesExtension", () => {
	it("omits unreadable image blocks with an info diagnostic and passes valid small PNG images through", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const screenshotTool = defineTool({
			name: "screenshot",
			description: "Returns a test image",
			parameters: Type.Object({ broken: Type.Boolean() }),
			replay: "safe",
			async execute({ broken }) {
				return {
					output: [
						{ type: "text", text: "captured" },
						{
							type: "image",
							data: broken ? "!!!not-base64!!!" : ONE_BY_ONE_PNG_BASE64,
							mimeType: "image/png",
						},
					],
				};
			},
		});

		const processor = await createNodePhotonImages({ worker: false });
		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("screenshot", { broken: false }, { id: "img-ok" }),
					fauxToolCall("screenshot", { broken: true }, { id: "img-bad" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Processed screenshots."),
		]);

		const runtime = createRuntime({
			models,
			extensions: [createFitImagesExtension(processor), defineExtension({ name: "ui", tools: [screenshotTool] })],
		});
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
			});
			const res = await conv.prompt("Take two screenshots");
			expect(res.submission.status).toBe("done");

			const entries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(entries).toHaveLength(2);
			const okMessage = expectPresent(entries[0]).model?.[0];
			const okContent = okMessage?.role === "toolResult" ? okMessage.content : [];
			expect(okContent.some((c) => c.type === "image")).toBe(true);
			const badMessage = expectPresent(entries[1]).model?.[0];
			const badContent = badMessage?.role === "toolResult" ? badMessage.content : [];
			expect(badContent.some((c) => c.type === "image")).toBe(false);
			expect(resultText(entries[1])).toContain("cannot be prepared for the model");
		} finally {
			await runtime.close();
		}
	});
});

it("fits top-level images once and preserves diagnostics through a format change", async () => {
	const api = scriptHost().makeApi();
	const prepare = vi.fn(async () => ({ mimeType: "image/png", data: "AQI=" }));
	const fit = expectPresent(createFitImagesExtension({ prepare }).hooks?.afterTool);
	const call = fauxToolCall("screenshot", {}, { id: "picture" });
	const output = [{ type: "image" as const, mimeType: "image/png", data: "AA==" }];
	expect(await fit({ ...call, parent: { runId: "a", callId: "b" } }, { output }, api, context)).toBeUndefined();
	expect(await fit(call, { output: [{ type: "text", text: "none" }] }, api, context)).toBeUndefined();
	expect(prepare).not.toHaveBeenCalled();
	const result = await fit(call, { output }, api, context);
	expect(result).toEqual({ output: [{ type: "image", mimeType: "image/png", data: "AQI=" }] });
	const diagnostic = { severity: "info" as const, code: "source", message: "new image" };
	const invalid = await fit(
		call,
		{ output: [{ type: "image", mimeType: "image/png", data: "%%%" }], diagnostics: [diagnostic] },
		api,
		context,
	);
	expect(invalid).toMatchObject({ output: [], diagnostics: [diagnostic, { code: "image" }] });
	expect(
		await fit(call, { output: [{ type: "image", mimeType: "image/png", data: "%%%" }] }, api, context),
	).toMatchObject({ output: [], diagnostics: [{ code: "image" }] });
	expect(prepare).toHaveBeenCalledOnce();
});

it("keeps image data available to the UI and warns only for a known text-only model", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-read-model-"));
	const env = new NodeExecutionEnv({ cwd });
	const { checkpoint: _checkpoint, ...host } = scriptHost().makeApi();
	const api = { ...host, env, details() {} };
	const read = createReadTool();
	const path = "icon.png";
	try {
		await writeFile(join(cwd, path), Buffer.from(ONE_BY_ONE_PNG_BASE64, "base64"));
		const unset = await read.execute({ path }, api, context);
		expect(unset).toMatchObject({ output: [{ type: "image" }] });
		expect(unset).not.toHaveProperty("details");
		const provider = fauxProvider({ models: [{ id: "text-only", input: ["text"] }] });
		const models = createModels();
		models.setProvider(provider.provider);
		const { id: modelId, provider: name } = provider.getModel();
		const limited = await read.execute(
			{ path },
			{ ...api, models, agent: async () => ({ ...(await host.agent()), model: { provider: name, modelId } }) },
			context,
		);
		expect(limited).toMatchObject({ details: { imageUnsupportedByModel: "text-only" }, output: [{ type: "image" }] });
		const note = "draft.txt";
		await writeFile(join(cwd, note), "original\n");
		await expect(read.execute({ path: note, offset: Number.MAX_VALUE }, api, context)).rejects.toThrow(
			"beyond end of file",
		);
		const empty = await read.execute({ path: note, limit: Number.NaN }, api, context);
		expect(empty).toMatchObject({ structuredOutput: "" });
	} finally {
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	}
});

it("forwards the active tool cancellation to its image processor", async () => {
	const owner = new AbortController();
	const fit = expectPresent(
		createFitImagesExtension({
			async prepare(_bytes, _mime, _limits, signal) {
				expect(signal).toBe(owner.signal);
				owner.abort();
				throw new Error("interrupted");
			},
		}).hooks?.afterTool,
	);
	const call = fauxToolCall("screenshot", {}, { id: "picture" });
	const output = [{ type: "image" as const, mimeType: "image/png", data: "AQI=" }];
	const request = fit(call, { output }, scriptHost().makeApi(), withAbortSignal(owner.signal, context));
	await expect(request).rejects.toMatchObject({ name: "AbortError" });
});
