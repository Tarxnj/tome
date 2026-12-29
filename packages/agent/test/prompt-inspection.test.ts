import { createModels, fauxProvider, fauxAssistantMessage, type Message } from "@tome/ai";
import { it, expect, vi } from "vitest";
import {
	createRuntime,
	defineAgent,
	describePrompt,
	redactPromptSecrets,
	type PromptObservation,
} from "../src/index.ts";

it("reports only active sections and tool declarations and preserves valid JSON after masking", () => {
	const messages: Message[] = [
		{ role: "system", content: "Host note", timestamp: 0, sections: { draft: "obsolete", greeting: "Try this" } },
		{ role: "user", content: "Private user text", timestamp: 1 },
		{
			role: "system",
			content: "",
			timestamp: 2,
			sections: { draft: null, greeting: "Hello 💬", intro: "API_KEY=example-secret-value" },
			toolsAdded: [
				{
					name: "read",
					description: 'Use a value like token="internal-test-value".',
					parameters: {
						type: "object",
						properties: {
							password: { type: "string", default: "hidden-password", examples: ["hidden-example"] },
							token: { type: "string", description: "Your value" },
							path: { type: "string", default: "chapter1" },
						},
						required: ["token"],
						default: { token: "test-placeholder-value" },
					},
				},
			],
		},
	];
	const result = describePrompt(messages);
	expect(result.sections.map((s) => s.text)).toEqual(["Host note", "Hello 💬", "API_KEY=[redacted]"]);
	expect(result.sections[1]?.bytes).toBe(10);
	expect(JSON.stringify(result)).not.toMatch(
		/hidden-password|hidden-example|test-placeholder-value|obsolete|example-secret-value|internal-test-value|Private user text/,
	);
	expect(result.tools[0]?.redacted).toBe(true);
	expect(JSON.parse(result.tools[0]?.declaration ?? "")).toMatchObject({
		parameters: {
			type: "object",
			properties: { password: { type: "string" }, token: { type: "string" }, path: { default: "chapter1" } },
			required: ["token"],
		},
	});
	expect(JSON.stringify(messages)).toContain("hidden-password");
});

it("keeps masks bounded and preserves long noncredential instructions", () => {
	const text = "a".repeat(256 * 1024);
	expect(redactPromptSecrets(text)).toBe(text);
	for (const s of [
		"example: API_KEY=example-secret-value",
		"Authorization: Bearer example-secret-value",
		'password = "example-secret-value"',
		"https://person:example-secret-value@provider.example",
		"-----BEGIN PRIVATE KEY-----\nexample-secret-value\n-----END PRIVATE KEY-----",
		'{"api_token":"example-secret-value"}',
	]) {
		expect(redactPromptSecrets(s)).not.toContain("example-secret-value");
	}
});

it("keeps model delivery independent from the optional prompt observer", async () => {
	const provider = fauxProvider();
	provider.setResponses([fauxAssistantMessage("Once")]);
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const onPrompt = vi.fn(async (_event: PromptObservation) => {
		throw new Error("Observer failure");
	});
	const onReport = vi.fn();
	const rt = createRuntime({ models, onPrompt, onReport });
	try {
		const agent = defineAgent({
			name: "answer",
			instructions: "Be brief.",
			model: { provider: model.provider, modelId: model.id },
		});
		const { answer } = await rt.run(agent, "private user message");
		expect(answer?.content).toEqual([{ type: "text", text: "Once" }]);
		expect(onPrompt).toHaveBeenCalledOnce();
		expect(onPrompt.mock.calls[0]?.[0]).toMatchObject({
			composition: {
				sections: expect.arrayContaining([
					expect.objectContaining({ key: "instructions", extension: "agent", text: "Be brief." }),
				]),
			},
		});
		expect(JSON.stringify(onPrompt.mock.calls)).not.toContain("private user message");
		expect(onReport.mock.calls[0]?.[1]).toMatchObject({ kind: "host_error", callback: "onPrompt" });
	} finally {
		await rt.close();
	}
});
