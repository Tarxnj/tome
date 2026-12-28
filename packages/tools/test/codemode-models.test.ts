import { createModels, createProvider, fauxProvider } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { catalogCall, createModelTools, GENERATE_IMAGES_TOOL } from "../src/codemode/models.ts";
import { modelCall, toolOutcome } from "../src/codemode/script-calls.ts";
import { scriptHost } from "./fixtures/script-host.ts";
import { classifierModel as classifier, imageModel as painter } from "./fixtures/script-models.ts";

function setup() {
	const models = createModels();
	const scripted = fauxProvider();
	const provider = createProvider({
		id: classifier.provider,
		models: [classifier, painter],
		auth: { apiKey: { name: "testing", resolve: async () => ({ auth: { apiKey: "fixture" } }) } },
		api: { stream: scripted.provider.stream, streamSimple: scripted.provider.streamSimple },
	});
	models.setProvider(provider);
	const tools = createModelTools();
	const classify = expectPresent(tools.find((tool) => tool.name.endsWith(".classify")));
	const images = expectPresent(tools.find((tool) => tool.name === GENERATE_IMAGES_TOOL));
	const { checkpoint: _checkpoint, ...host } = scriptHost().makeApi();
	const api = { ...host, models, details() {} };
	return {
		models,
		ask: (model: unknown, input: unknown) => classify.execute({ model, context: input }, api, context),
		draw: (model: unknown, input: unknown) => images.execute({ model, context: input }, api, context),
	};
}

it("projects catalog entries into scripts without headers, absent fields or mutable aliases", async () => {
	const { models } = setup();
	const get = (args: unknown) => catalogCall("models.getModelOfType", args, models, context);
	const selected = Object.assign({ ...classifier, headers: { authorization: "private" } }, { extra: undefined });
	const catalog = vi.spyOn(models, "getAvailableOfType").mockResolvedValue([selected]);
	const entries = await catalogCall("models.getAvailableOfType", ["classifier"], models, context);
	expect(entries).toStrictEqual([classifier]);
	if (Array.isArray(entries)) expect(entries[0]).not.toBe(selected);
	expect(catalog).toHaveBeenCalledWith("classifier", undefined, {});
	expect(await get(["image", painter.provider, "missing"])).toBeUndefined();
	await expect(get(5)).rejects.toThrow("expects three strings");
	await expect(get([false, [], [0], {}, { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: "value" }])).rejects.toThrow(
		"Received (a boolean, an empty array, an array, {}, { a, b, c, d, e, f, ... })",
	);
});

it("rejects malformed model selection and contexts before sending provider data", async () => {
	const { models, ask, draw } = setup();
	const classify = vi.spyOn(models, "classify");
	const images = vi.spyOn(models, "generateImages");
	await expect(ask({ provider: classifier.provider }, {})).rejects.toThrow("a classifier model");
	await expect(draw({ provider: "other", id: painter.id }, {})).rejects.toThrow("Unknown image model");
	await expect(draw(painter, 1)).rejects.toThrow("a context object");
	await expect(ask(classifier, "raw")).rejects.toThrow("a context object");
	for (const [input, message] of [
		[{ images: false }, "images must be an array"],
		[{ images: [{ type: "image", data: 1 }] }, "images[0]"],
		[{ images: [{ type: "image", data: "AQ==" }] }, "images[0]"],
		[{ images: [{ type: "image", data: "AQ==", mimeType: "image/png" }] }, "questions must map"],
		[{ questions: { review: null } }, "review must be a question object"],
		[{ questions: { review: { type: "bool" } } }, "instructions must be a string"],
	] as const)
		await expect(ask(classifier, { state: {}, ...input })).rejects.toThrow(message);
	expect(classify).not.toHaveBeenCalled();
	expect(images).not.toHaveBeenCalled();
});

it("preserves provider errors and missing usage through structured calls", async () => {
	const { models, ask, draw } = setup();
	const fields = { timestamp: 1, provider: painter.provider };
	const classify = vi.spyOn(models, "classify").mockResolvedValue({
		...fields,
		model: classifier.id,
		api: classifier.api,
		answers: {},
		stopReason: "error",
		errorMessage: "no quota",
	});
	const images = vi
		.spyOn(models, "generateImages")
		.mockResolvedValue({ ...fields, model: painter.id, api: painter.api, output: [], stopReason: "aborted" });
	const request = {
		state: {},
		questions: { ok: { type: "bool", instructions: "Check", criteria: { true: "yes", false: "no" } } },
	};
	const failed = await ask(classifier, request);
	expect(failed).toMatchObject({
		isError: true,
		structuredOutput: { errorMessage: "no quota" },
		output: [{ text: expect.stringContaining("no quota") }],
	});
	expect(failed).not.toHaveProperty("usage");
	expect(classify).toHaveBeenCalledWith(classifier, request, { telemetry: context.telemetry });
	const cancelled = await draw(painter, { input: [{ type: "image", data: "AQ==", mimeType: "image/png" }] });
	expect(cancelled).toMatchObject({ isError: true, structuredOutput: { stopReason: "aborted" } });
	expect(images).toHaveBeenCalledOnce();
});

it("preserves failure text in unstructured tool calls without exposing non-text content", () => {
	const failure = { isError: true, diagnostics: [], durationMs: 2, callId: "id" };
	expect(
		toolOutcome("read", false, {
			...failure,
			structuredOutput: [
				{ type: "text", text: "missing" },
				{ type: "image", data: "AA==" },
			],
		}),
	).toEqual({ ok: false, message: "missing", properties: { structuredOutput: "missing" } });
	expect(toolOutcome("read", false, failure)).toMatchObject({ ok: false, message: "Tool read failed" });
	expect(
		toolOutcome("read", true, { ...failure, diagnostics: [{ severity: "error", message: "not found" }] }),
	).toEqual({ ok: false, message: "not found" });
	expect(modelCall({ target: "global", id: 2, name: "models.generateImages", args: {} })).toEqual({
		target: "tool",
		id: 2,
		name: GENERATE_IMAGES_TOOL,
		args: { model: null, context: null },
	});
});
