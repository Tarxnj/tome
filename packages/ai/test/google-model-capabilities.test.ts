import type { GenerateContentParameters } from "@google/genai";
import { expect, test } from "vitest";
import { Value } from "typebox/value";
import { streamSimple as google } from "../src/api/google/generative-ai.ts";
import { streamSimple as vertex } from "../src/api/google/vertex.ts";
import { convertMessages, usesGoogleThinkingLevel } from "../src/api/google/protocol.ts";
import { CompatSchemasByApi, ProviderCompatSchema } from "../src/providers/compat-schema.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import { GOOGLE_MODELS } from "../src/providers/google.models.ts";
import { GOOGLE_VERTEX_MODELS } from "../src/providers/google-vertex.models.ts";
import type { Model, Tool } from "../src/types.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const tool: Tool = {
	name: "inspect",
	description: "Inspect an item.",
	parameters: { type: "object", properties: { item: { type: "string" } }, required: ["item"] },
	constrainedSampling: { type: "json_schema", strict: "prefer" },
};
const capabilities = [
	{ id: "relay-gemini-4-pro", validated: true, levels: true },
	{ id: "relay-GEMINI-3.1-flash", validated: true, levels: true },
	{ id: "gemini-live-4", validated: true, levels: true },
	{ id: "relay-gemini-live-100-pro", validated: true, levels: true },
	{ id: "relay-gemini-2.5-pro", validated: false, levels: false },
	{ id: "team-latest", validated: false, levels: false },
	{ id: "team-latest", compat: { supportsStrictMode: true }, validated: true, levels: false },
	{ id: "gemini-3-pro", compat: { supportsStrictMode: false }, validated: false, levels: true },
] as const;

for (const api of ["google-generative-ai", "google-vertex"] as const) {
	const base: Model<typeof api> = {
		api,
		id: "unused",
		name: "Local fixture",
		provider: "fixture-google",
		baseUrl: "https://fixture.invalid/v1",
		reasoning: true,
		input: ["text", "image"],
		contextWindow: 32000,
		maxTokens: 1024,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};

	test.each(capabilities)(`${api} sends the selected tool mode for $id with $compat`, async (selection) => {
		const model = { ...base, ...selection };
		let request: GenerateContentParameters | undefined;
		const options = {
			apiKey: "local-fixture",
			onPayload(payload: unknown) {
				request = payload as GenerateContentParameters;
				throw new Error("fixture captured the request");
			},
		};
		const context = normalizeContext({
			messages: [{ role: "user", content: "inspect", timestamp: 0 }],
			tools: [tool],
		});
		const result = await (api === "google-vertex"
			? vertex({ ...model, api }, context, options)
			: google({ ...model, api }, context, options)
		).result();
		expect(result.errorMessage).toContain("fixture captured the request");
		expect(request?.config?.toolConfig?.functionCallingConfig?.mode).toBe(
			selection.validated ? "VALIDATED" : undefined,
		);
		expect(request?.config?.tools?.[0]).toMatchObject({ functionDeclarations: [{ name: "inspect" }] });
		expect(usesGoogleThinkingLevel(model)).toBe(selection.levels);
	});

	test.each(["relay-gemini-2.5-pro", "relay-gemini-4-pro"])(
		`${api} retains the matching call and image-result envelope for %s`,
		(id) => {
			const model = { ...base, id };
			const reply = {
				...fauxAssistantMessage([{ type: "toolCall", id: "call-a", name: "inspect", arguments: { item: "x" } }]),
				api,
				provider: model.provider,
				model: id,
			};
			const wire = convertMessages(
				model,
				normalizeContext({
					messages: [
						reply,
						{
							role: "toolResult",
							toolCallId: "call-a",
							toolName: "inspect",
							isError: false,
							content: [{ type: "image", mimeType: "image/png", data: "AA==" }],
							timestamp: 1,
						},
					],
				}),
			);
			const newer = id.includes("-4-");
			expect(wire[0]?.parts?.[0]?.functionCall?.id).toBe(newer ? "call-a" : undefined);
			expect(wire[1]?.parts?.[0]?.functionResponse?.id).toBe(newer ? "call-a" : undefined);
			if (newer) {
				expect(wire).toHaveLength(2);
				expect(wire[1]?.parts?.[0]?.functionResponse?.parts).toEqual([
					{ inlineData: { mimeType: "image/png", data: "AA==" } },
				]);
			} else {
				expect(wire).toHaveLength(3);
				expect(wire[1]?.parts?.[0]?.functionResponse?.parts).toBeUndefined();
				expect(wire[2]?.parts).toEqual([
					{ text: "Tool result image:" },
					{ inlineData: { mimeType: "image/png", data: "AA==" } },
				]);
			}
		},
	);

	test(`${api} validates the compatibility switch without imposing a static default`, () => {
		const schema = CompatSchemasByApi[api];
		expect(schema).toBeDefined();
		for (const candidate of [schema, ProviderCompatSchema]) {
			expect(Value.Default(candidate, {})).not.toHaveProperty("supportsStrictMode");
			expect(Value.Check(candidate, { supportsStrictMode: true })).toBe(true);
			expect(Value.Check(candidate, { supportsStrictMode: false })).toBe(true);
			expect(Value.Check(candidate, { supportsStrictMode: "true" })).toBe(false);
		}
	});
}

test.each([
	GOOGLE_MODELS["gemini-pro-latest"],
	GOOGLE_MODELS["gemini-flash-latest"],
	GOOGLE_MODELS["gemini-flash-lite-latest"],
	GOOGLE_MODELS["gemini-robotics-er-2-preview"],
	GOOGLE_VERTEX_MODELS["gemini-robotics-er-2-preview"],
])("$provider uses the catalog effort levels and tool call IDs for $id", async (model) => {
	const context = normalizeContext({
		tools: [tool],
		messages: [
			{
				...fauxAssistantMessage([{ type: "toolCall", id: "inspect-a", name: "inspect", arguments: { item: "x" } }]),
				api: model.api,
				provider: model.provider,
				model: model.id,
			},
			{
				role: "toolResult",
				toolCallId: "inspect-a",
				toolName: "inspect",
				content: [{ type: "text", text: "found" }],
				isError: false,
				timestamp: 1,
			},
		],
	});
	let body: unknown;
	const options = {
		apiKey: "fixture",
		reasoning: "high" as const,
		fetch: async (_url: unknown, init?: RequestInit) => {
			body = JSON.parse(String(init?.body));
			return new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]},"finishReason":"STOP"}]}\n\n', {
				headers: { "content-type": "text/event-stream" },
			});
		},
	};
	const result = await (model.api === "google-vertex"
		? vertex(model, context, options)
		: google(model, context, options)
	).result();
	expect(result.stopReason).toBe("stop");
	expect(body).toMatchObject({
		generationConfig: { thinkingConfig: { thinkingLevel: "HIGH" } },
		toolConfig: { functionCallingConfig: { mode: "VALIDATED" } },
		contents: [
			{ parts: [{ functionCall: { id: "inspect-a" } }] },
			{ parts: [{ functionResponse: { id: "inspect-a" } }] },
		],
	});
});
