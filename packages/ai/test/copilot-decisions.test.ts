import { afterEach, expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { githubCopilotOAuth } from "../src/auth/oauth/github-copilot.ts";
import { createModels } from "../src/model-registry.ts";
import { githubCopilotProvider } from "../src/providers/github-copilot.ts";

afterEach(() => vi.unstubAllGlobals());

test.each([undefined, [], ["gpt-6-luna-decisions"], ["microsoft-decision-1"], [false], "invalid"])(
	"classifier availability respects a recorded account list: %j",
	async (availableClassifierModelIds) => {
		const credentials = new InMemoryCredentialStore(),
			models = createModels({ credentials });
		models.setProvider(githubCopilotProvider());
		await credentials.modify("github-copilot", async () => ({
			type: "oauth",
			access: "offline",
			refresh: "offline",
			expires: Date.now() + 3_600_000,
			availableModelIds: [],
			availableClassifierModelIds,
		}));
		const classifiers = await models.getAvailableOfType("classifier", "github-copilot");
		const expected =
			Array.isArray(availableClassifierModelIds) && availableClassifierModelIds.every((id) => typeof id === "string")
				? availableClassifierModelIds
				: ["gpt-6-luna-decisions", "microsoft-decision-1"];
		expect(classifiers.map((model) => model.id).sort()).toEqual([...expected].sort());
		expect(await models.getAvailable("github-copilot")).toEqual([]);
		expect(await models.getAllAvailable("github-copilot")).toEqual(classifiers);
	},
);

test.each(["account", "versioned"])(
	"Decisions uses the %s endpoint exactly once and supports image input",
	async (mode) => {
		const credentials = new InMemoryCredentialStore(),
			models = createModels({ credentials });
		models.setProvider(githubCopilotProvider());
		const token = "offline;proxy-ep=proxy.business.githubcopilot.com;";
		if (mode === "account")
			await credentials.modify("github-copilot", async () => ({
				type: "oauth",
				access: token,
				refresh: "offline",
				expires: Date.now() + 3_600_000,
			}));
		const model = models.getModelOfType("classifier", "github-copilot", "gpt-6-luna-decisions");
		if (!model) throw new Error("Missing Decisions model");
		expect(model).toMatchObject({ api: "openai-decisions", input: ["text", "image"], contextWindow: 872000 });
		const requests: { url: string; headers: Headers; body: unknown }[] = [];
		const result = await models.classify(
			mode === "account" ? model : { ...model, baseUrl: "https://api.business.githubcopilot.com/v1/" },
			{
				state: { ready: true },
				images: [{ type: "image", mimeType: "image/png", data: "aW1hZ2U=" }],
				questions: { ready: { type: "bool", instructions: "Ready?", criteria: { true: "Yes", false: "No" } } },
			},
			{
				...(mode === "versioned" && { apiKey: token }),
				fetch: async (url, init) => {
					requests.push({
						url: String(url),
						headers: new Headers(init?.headers),
						body: JSON.parse(String(init?.body)),
					});
					return Response.json({ answers: [{ type: "predicate", name: "ready", probability: 0.75 }] });
				},
			},
		);
		expect(result, JSON.stringify(result)).toMatchObject({
			stopReason: "stop",
			answers: { ready: { type: "bool", probability: 0.75 } },
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]?.url).toBe("https://api.business.githubcopilot.com/v1/decisions");
		expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${token}`);
		expect(requests[0]?.headers.get("copilot-integration-id")).toBe("vscode-chat");
	},
);

test("refresh records enabled decision models separately from the chat picker", async () => {
	vi.stubGlobal("fetch", async (url: unknown) =>
		String(url).endsWith("/token")
			? Response.json({ token: "offline;proxy-ep=proxy.business.githubcopilot.com;", expires_at: 2_000_000_000 })
			: Response.json({
					data: [
						{ id: "chat", model_picker_enabled: true },
						{ id: "gpt-6-luna-decisions", capabilities: { type: "decisions" } },
						{ id: "disabled", capabilities: { type: "decisions" }, policy: { state: "disabled" } },
						{ id: "unsupported", capabilities: { type: "decisions", supports: { tool_calls: false } } },
					],
				}),
	);
	const credential = await githubCopilotOAuth.refresh(
		{ type: "oauth", access: "old", refresh: "offline", expires: 0 },
		new AbortController().signal,
	);
	expect(credential.availableModelIds).toEqual(["chat"]);
	expect(credential.availableClassifierModelIds).toEqual(["gpt-6-luna-decisions"]);
});

test("account allowlists for chat and classifiers leave independently configured image models visible", () => {
	const provider = githubCopilotProvider();
	const image = {
		id: "picture",
		type: "image" as const,
		api: "custom",
		provider: provider.id,
		name: "picture",
		output: ["image" as const],
		input: ["text" as const],
		maxTokens: 5,
		baseUrl: "https://example.invalid",
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	expect(
		provider.filterAllModels?.([image], {
			type: "oauth",
			access: "fixture",
			refresh: "fixture",
			expires: 1,
			availableModelIds: [],
			availableClassifierModelIds: [],
		}),
	).toEqual([image]);
});
