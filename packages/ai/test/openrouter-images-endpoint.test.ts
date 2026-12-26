import { expect, test, vi } from "vitest";
import { generateImages } from "../src/images.ts";
import { createModels, createProvider } from "../src/model-registry.ts";
import type { ImageModel, ImagesFunction, ImagesOptions } from "../src/types.ts";
import { generateImages as direct } from "../src/api/openrouter/images.ts";
import { buildOpenRouterCatalog } from "../catalog/sources/openrouter.ts";

const model: ImageModel<"openrouter-images"> = {
	type: "image",
	id: "drawing",
	name: "Drawing",
	provider: "openrouter",
	api: "openrouter-images",
	baseUrl: "https://images.invalid/v1/",
	input: ["text", "image"],
	output: ["image"],
	cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
};
const context = {
	input: [
		{ type: "text" as const, text: "  Draw a" },
		{ type: "image" as const, mimeType: "image/png", data: "AA==" },
		{ type: "text" as const, text: "square  " },
	],
};

test.each(["openrouter-images", "openrouter-chat-images"])(
	"%s does not upload references for a text-only model",
	async (api) => {
		const fetch = vi.fn(async () => Response.json({}));
		const result = await generateImages({ ...model, api, input: ["text"] }, context, { apiKey: "local", fetch });
		expect(fetch).not.toHaveBeenCalled();
		expect(result).toMatchObject({
			stopReason: "error",
			errorMessage: expect.stringContaining("image input"),
			output: [],
		});
	},
);

test("the catalog blocks unsupported image references before dispatching to a custom adapter", async () => {
	const local: ImageModel<"draw"> = { ...model, provider: "local", api: "draw", input: ["text"] };
	const models = createModels();
	const draw = vi.fn<ImagesFunction>().mockRejectedValue(new Error("unexpected request"));
	models.setProvider(
		createProvider({
			id: "local",
			models: [local],
			auth: { apiKey: { name: "local", resolve: async () => ({ auth: {} }) } },
			images: { draw: { generateImages: draw } },
		}),
	);
	const result = await models.generateImages(local, context);
	expect(draw).not.toHaveBeenCalled();
	expect(result).toMatchObject({
		stopReason: "error",
		errorMessage: expect.stringContaining("image input"),
		output: [],
	});
});

test("a header getter listed first cannot change the selected image transport or client", async () => {
	const selected = vi.fn(async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
		expect(new Headers(init?.headers).get("user-agent")).toBe("drawing-client");
		return Response.json({ data: [{ b64_json: "AA==", media_type: "image/png" }] });
	});
	const options: ImagesOptions = {
		get headers() {
			options.fetch = async () => new Response(null, { status: 403 });
			options.identity = { userAgent: { custom: "changed" } };
			return {};
		},
		apiKey: "offline",
		fetch: selected,
		identity: { userAgent: { custom: "drawing-client" } },
	};
	expect((await direct(model, context, options)).stopReason).toBe("stop");
	expect(selected).toHaveBeenCalledOnce();
});

test("the Images API keeps prompts, references, hooks and direct billing on its own endpoint", async () => {
	let request: unknown,
		url = "",
		observed = 0;
	const result = await generateImages(model, context, {
		apiKey: "fixture",
		aspectRatio: "1:1",
		size: "2K",
		sessionId: "agent-session",
		onPayload: (value) => ({ ...(value as object), custom: true }),
		onResponse: (response) => {
			observed = response.status;
		},
		fetch: async (input, init) => {
			url = String(input);
			request = JSON.parse(String(init?.body));
			return Response.json({
				id: "image-run",
				data: [{ b64_json: "AA==", media_type: "image/png" }, { b64_json: "data:image/webp;base64,BB==" }],
				usage: { cost: 0.08, prompt_tokens: 10, completion_tokens: 20, total_tokens: 40 },
			});
		},
	});
	expect(url).toBe("https://images.invalid/v1/images");
	expect(request).toEqual({
		model: "drawing",
		prompt: "Draw a\n\nsquare",
		response_format: "b64_json",
		aspect_ratio: "1:1",
		resolution: "2K",
		input_references: [{ type: "image_url", image_url: { url: "data:image/png;base64,AA==" } }],
		custom: true,
	});
	expect(observed).toBe(200);
	expect(result).toMatchObject({
		stopReason: "stop",
		responseId: "image-run",
		output: [
			{ type: "image", data: "AA==", mimeType: "image/png" },
			{ type: "image", data: "BB==", mimeType: "image/webp" },
		],
		usage: { totalTokens: 40, cost: { total: 0.08, totalFromProvider: true } },
	});
});

test.each([
	[null, "Provider returned an unexpected response"],
	[{ data: [] }, "Provider returned no images"],
	[{ error: { code: 503 } }, "Provider error (503)"],
	[{ data: [null, { b64_json: "" }] }, "Provider returned no inline image data"],
	[{ data: [{ b64_json: " \t", media_type: "image/png" }] }, "Provider returned no inline image data"],
	[
		{ data: [{ b64_json: "data:image/png;base64, \n", media_type: "image/png" }] },
		"Provider returned no inline image data",
	],
	[{ data: [{ b64_json: "AA==" }] }, "Provider returned an image without a media type"],
])("the Images API refuses unusable response data without inventing a MIME type: %j", async (body, errorMessage) => {
	expect(
		await generateImages(model, context, { apiKey: "fixture", fetch: async () => Response.json(body) }),
	).toMatchObject({ stopReason: "error", output: [], errorMessage });
});

test("image generation requires a text prompt and defaults to no automatic retries", async () => {
	let calls = 0;
	const fetch: typeof globalThis.fetch = async () => {
		calls++;
		return Response.json({ error: { message: "busy" } }, { status: 503 });
	};
	expect(
		await generateImages(model, { input: [{ type: "text", text: "   " }] }, { apiKey: "fixture", fetch }),
	).toMatchObject({ stopReason: "error", errorMessage: "Image generation request requires a text prompt" });
	expect(calls).toBe(0);
	expect((await generateImages(model, context, { apiKey: "fixture", fetch })).stopReason).toBe("error");
	expect(calls).toBe(1);
});

test.each([
	[undefined, "openrouter-chat-images"],
	[["/api/v1/images"], "openrouter-images"],
	[["/api/v1/images", "/api/v1/chat/completions"], "openrouter-chat-images"],
])("catalogs choose the provider's supported image endpoint: %j", (endpoints, api) => {
	const catalog = buildOpenRouterCatalog(
		[],
		[
			{
				id: "drawing",
				name: "Drawing",
				...(endpoints !== undefined && { endpoints }),
				architecture: { output_modalities: ["image"] },
			},
		],
		[],
	);
	expect(catalog.images[0]?.api).toBe(api);
});
