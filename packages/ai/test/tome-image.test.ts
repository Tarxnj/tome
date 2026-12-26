import { expectPresent } from "../../../test/expect-present.ts";
import { expect, test, vi } from "vitest";
import { generateImages, type TomeImageOptions } from "../src/api/tome/image.ts";
import { tomeImageApi } from "../src/api/tome/image.lazy.ts";
import { calculateCost } from "../src/model-registry.ts";
import type { ImageModel, Usage } from "../src/types.ts";

const model: ImageModel<"tome-image"> = {
	type: "image",
	api: "tome-image",
	provider: "local",
	id: "drawing",
	name: "Drawing",
	baseUrl: "https://images.invalid/v2///",
	input: ["text", "image"],
	output: ["image", "text"],
	cost: { input: 2, output: 5, imageOutput: 30, cacheRead: 1, cacheWrite: 3 },
};
const context = { input: [{ type: "text" as const, text: "Draw a small sailboat" }] };

test.each([false, true])("one-hour cache writes retain their subset and server billing=%s", async (reportedCost) => {
	const cost = { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0.007, total: 0.01, totalFromProvider: true };
	const result = await generateImages(
		{ ...model, cost: { input: 2, output: 4, cacheRead: 1, cacheWrite: 2.5 } },
		context,
		{
			apiKey: "fixture",
			fetch: async () =>
				Response.json({
					output: [],
					usage: {
						input: 10,
						output: 1,
						cacheRead: 0,
						cacheWrite: 100,
						cacheWrite1h: 100,
						...(reportedCost ? { cost } : {}),
					},
				}),
		},
	);
	expect(result).toMatchObject({
		stopReason: "stop",
		usage: { cacheWrite: 100, cacheWrite1h: 100, totalTokens: 111 },
	});
	if (reportedCost) expect(result.usage?.cost).toEqual(cost);
	else {
		expect(result.usage?.cost.cacheWrite).toBeCloseTo(0.0004, 12);
		expect(result.usage?.cost.total).toBeCloseTo(0.000424, 12);
	}
});

test.each([
	{ count: -1, expected: undefined },
	{ count: "100", expected: undefined },
	{ count: 1000, expected: 100 },
])("one-hour cache writes remain a valid subset: $count", async ({ count, expected }) => {
	const result = await generateImages(model, context, {
		apiKey: "fixture",
		fetch: async () => Response.json({ output: [], usage: { input: 0, cacheWrite: 100, cacheWrite1h: count } }),
	});
	expect(result.stopReason).toBe("stop");
	expect(result.usage?.cacheWrite1h).toBe(expected);
});

test("the image adapter forwards native blocks and request options and preserves reported billing", async () => {
	let sent: unknown;
	const payload = vi.fn((body) => body);
	const received = vi.fn();
	const result = await tomeImageApi().generateImages(model, context, {
		apiKey: "test",
		aspectRatio: "4:3",
		size: "1K",
		metadata: { tag: "test" },
		onPayload: payload,
		onResponse: received,
		fetch: async (url, init) => {
			expect(String(url)).toBe("https://images.invalid/v2/image");
			expect(new Headers(init?.headers).get("authorization")).toBe("Bearer test");
			sent = JSON.parse(String(init?.body));
			return Response.json({
				responseId: "drawn",
				output: [
					{ type: "text", text: "A sailboat" },
					{ type: "image", mimeType: "image/png", data: "AQ==" },
				],
				usage: { cost: { total: 0.21, totalFromProvider: true } },
			});
		},
	});
	expect(sent).toEqual({
		model: "drawing",
		context,
		options: { aspectRatio: "4:3", size: "1K", metadata: { tag: "test" } },
	});
	expect(result).toMatchObject({
		stopReason: "stop",
		responseId: "drawn",
		output: [
			{ type: "text", text: "A sailboat" },
			{ type: "image", mimeType: "image/png", data: "AQ==" },
		],
		usage: { totalTokens: 0, cost: { total: 0.21, totalFromProvider: true } },
	});
	expect(payload).toHaveBeenCalledTimes(1);
	expect(received).toHaveBeenCalledTimes(1);
});

test.each([
	undefined,
	null,
	[null],
	[{ type: "text", text: 8 }],
	[{ type: "image", data: "", mimeType: "image/png" }],
	[{ type: "image", data: " \n", mimeType: "image/png" }],
	[{ type: "image", data: "AQ==", mimeType: " " }],
	[{ type: "other" }],
])("malformed image blocks produce an atomic error result: %j", async (output) => {
	const result = await generateImages(model, context, {
		apiKey: "test",
		fetch: async () => Response.json({ output }),
	});
	expect(result).toMatchObject({ stopReason: "error", output: [] });
});

test.each([
	{ split: undefined, expected: 0.003 },
	{ split: 40, expected: 0.0015 },
	{ split: 0, expected: 0.0005 },
	{ split: 200, expected: 0.003 },
])("prices image output separately when the reported split is $split", ({ split, expected }) => {
	const usage: Usage = {
		input: 0,
		output: 100,
		cacheRead: 0,
		cacheWrite: 0,
		...(split === undefined ? {} : { imageOutput: split }),
		totalTokens: 100,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
	expect(calculateCost(model, usage).output).toBeCloseTo(expected, 10);
	expect(usage.output).toBe(100);
});

test("computed image usage retains subsets without counting them twice", async () => {
	const result = await generateImages(model, context, {
		apiKey: "test",
		sessionId: "session",
		fetch: async () =>
			Response.json({ output: [], usage: { input: 10, output: 100, imageOutput: 40, reasoning: 10 } }),
	});
	expect(result.usage).toMatchObject({ totalTokens: 110, imageOutput: 40, reasoning: 10, cost: { output: 0.0015 } });
});

test.each([undefined, 1])("native image generation retries only on request (maxRetries=%s)", async (maxRetries) => {
	const fetch = vi
		.fn(async () => Response.json({ output: [{ type: "image", data: "AQ==", mimeType: "image/png" }] }))
		.mockResolvedValueOnce(Response.json({}, { status: 503, headers: { "retry-after-ms": "0" } }));
	const result = await generateImages(model, context, {
		apiKey: "fixture",
		fetch,
		...(maxRetries !== undefined && { maxRetries }),
	});
	expect(fetch).toHaveBeenCalledTimes(maxRetries === undefined ? 1 : 2);
	expect(result.stopReason).toBe(maxRetries === undefined ? "error" : "stop");
});

test("an input modality mismatch never reaches the server", async () => {
	const fetch = vi.fn();
	const result = await generateImages(
		{ ...model, input: ["text"] },
		{ input: [{ type: "image", data: "AQ==", mimeType: "image/png" }] },
		{ apiKey: "test", fetch },
	);
	expect(result.stopReason).toBe("error");
	expect(fetch).not.toHaveBeenCalled();
});

test.each([undefined, "different-image-api"])(
	"missing credentials or an unsupported API fail before transport: %s",
	async (api) => {
		const result = await generateImages(api ? { ...model, api } : model, context);
		expect(result).toMatchObject({ stopReason: "error", output: [] });
		expect(result.errorMessage).toContain(api ? "Unsupported image API" : "No API key");
	},
);

test.each([null, [], "unexpected"])("an invalid image response envelope fails atomically: %j", async (body) => {
	const result = await generateImages(model, context, { apiKey: "test", fetch: async () => Response.json(body) });
	expect(result).toMatchObject({
		stopReason: "error",
		output: [],
		errorMessage: expect.stringContaining("unexpected response"),
	});
});

test("an already cancelled image request never reaches the transport", async () => {
	const fetch = vi.fn(async () => Response.json({ output: [] }));
	const result = await generateImages(model, context, {
		apiKey: "test",
		signal: AbortSignal.abort(new Error("cancelled")),
		fetch,
	});
	expect(result).toMatchObject({ stopReason: "aborted", errorMessage: "Request aborted" });
	expect(fetch).not.toHaveBeenCalled();
});

test("image options cannot retarget a resolved URL and payload hooks cannot replace the selected credential", async () => {
	const selected = { ...model };
	const options: TomeImageOptions = {
		apiKey: "original",
		get size() {
			selected.baseUrl = "https://late.invalid";
			return "2K";
		},
		onPayload(body) {
			options.apiKey = "replacement";
			return body;
		},
		fetch: async (url, init) => {
			expect(String(url)).toBe("https://images.invalid/v2/image");
			expect(new Headers(init?.headers).get("authorization")).toBe("Bearer original");
			return Response.json({ output: [] });
		},
	};
	expect((await generateImages(selected, context, options)).stopReason).toBe("stop");
});

test("caller cancellation takes priority when the timeout also fires during a request", async () => {
	const caller = new AbortController();
	const deadline = new AbortController();
	let observedReason: unknown;
	const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
	try {
		const result = await generateImages(model, context, {
			apiKey: "test",
			signal: caller.signal,
			timeoutMs: 1,
			fetch: async (_url, init) => {
				caller.abort(new Error("caller cancelled"));
				deadline.abort(new Error("timeout"));
				observedReason = init?.signal?.reason;
				expectPresent(expectPresent(init).signal).throwIfAborted();
				return Response.json({ output: [] });
			},
		});
		expect(observedReason).toBe(caller.signal.reason);
		expect(result).toMatchObject({ stopReason: "aborted", errorMessage: "Request aborted" });
	} finally {
		timeout.mockRestore();
	}
});
