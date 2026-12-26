import { expect, it, vi } from "vitest";
import { classify } from "../src/api/tome/decision.ts";
import { tomeDecisionApi } from "../src/api/tome/decision.lazy.ts";
import type { TomeDecisionRequest, TomeDecisionResponse } from "../src/index.ts";
import type { ClassifierContext, ClassifierModel, FetchFunction } from "../src/types.ts";

const model: ClassifierModel<"tome-decision"> = {
	type: "classifier",
	api: "tome-decision",
	provider: "local",
	id: "judge",
	name: "Judge",
	baseUrl: "https://classifier.invalid/api///",
	input: ["text"],
	contextWindow: 10000,
	cost: { input: 2, output: 4, cacheRead: 1, cacheWrite: 3 },
};
const context: ClassifierContext = {
	state: { ready: true },
	questions: {
		ready: { type: "bool", instructions: "Ready?", criteria: { true: "Ready", false: "Waiting" } },
		category: { type: "choice", instructions: "Choose", criteria: { accepted: "Accepted", rejected: "Rejected" } },
		priority: { type: "score", instructions: "Rate", criteria: ["low", "medium", "high"] },
	},
};
const answers = {
	ready: { type: "bool", probability: 0.8 },
	category: { type: "choice", choice: "accepted", probabilities: { accepted: 0.8, rejected: 0.2 }, confidence: 0.6 },
	priority: { type: "score", score: 1.5, confidence: 0.7 },
} satisfies TomeDecisionResponse["answers"];

it("bills a usage report consisting only of cache reads and writes", async () => {
	const result = await classify(model, context, {
		apiKey: "offline",
		fetch: async () => Response.json({ answers, usage: { cacheRead: 10, cacheWrite: 4, cacheWrite1h: 2 } }),
	});
	expect(result.usage).toMatchObject({ input: 0, output: 0, cacheRead: 10, cacheWrite: 4, totalTokens: 14 });
	expect(result.usage?.cost.total).toBeCloseTo(0.000024, 12);
});

it.each([false, true])("one-hour cache writes retain their subset and server billing=%s", async (reportedCost) => {
	const cost = { input: 0.001, output: 0.002, cacheRead: 0, cacheWrite: 0.007, total: 0.01, totalFromProvider: true };
	const result = await classify({ ...model, cost: { input: 2, output: 4, cacheRead: 1, cacheWrite: 2.5 } }, context, {
		apiKey: "fixture",
		fetch: async () =>
			Response.json({
				answers,
				usage: {
					input: 10,
					output: 1,
					cacheRead: 0,
					cacheWrite: 100,
					cacheWrite1h: 100,
					...(reportedCost ? { cost } : {}),
				},
			}),
	});
	expect(result).toMatchObject({
		stopReason: "stop",
		answers,
		usage: { cacheWrite: 100, cacheWrite1h: 100, totalTokens: 111 },
	});
	if (reportedCost) expect(result.usage?.cost).toEqual(cost);
	else {
		expect(result.usage?.cost.cacheWrite).toBeCloseTo(0.0004, 12);
		expect(result.usage?.cost.total).toBeCloseTo(0.000424, 12);
	}
});

it("posts state, named questions and session options and keeps authoritative usage costs", async () => {
	let url: unknown, request: RequestInit | undefined;
	const result = await classify(model, context, {
		apiKey: "offline",
		sessionId: "session",
		maxRetries: 0,
		fetch: async (target, init) => {
			url = String(target);
			request = init;
			const response: TomeDecisionResponse = {
				answers,
				responseId: "classification-41",
				usage: {
					input: 10,
					output: 2,
					cacheRead: 3,
					cacheWrite: 4,
					totalTokens: 19,
					cost: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, total: 10, totalFromProvider: true },
				},
			};
			return Response.json(response);
		},
	});
	expect(url).toBe("https://classifier.invalid/api/decision");
	expect(request?.method).toBe("POST");
	expect(new Headers(request?.headers).get("authorization")).toBe("Bearer offline");
	const expectedRequest: TomeDecisionRequest = { model: "judge", context, options: { sessionId: "session" } };
	expect(JSON.parse(String(request?.body))).toEqual(expectedRequest);
	expect(result).toMatchObject({
		api: "tome-decision",
		provider: "local",
		model: "judge",
		stopReason: "stop",
		answers,
		responseId: "classification-41",
		usage: { totalTokens: 19, cost: { total: 10, totalFromProvider: true } },
	});
});

it.each([undefined, null, 41, "", " "])("only retains a nonempty string response ID: %j", async (responseId) => {
	const result = await classify(model, context, {
		apiKey: "offline",
		fetch: async () => Response.json({ answers, responseId }),
	});
	expect(result.stopReason).toBe("stop");
	if (responseId === " ") expect(result.responseId).toBe(" ");
	else expect(result).not.toHaveProperty("responseId");
});

it("retains the response ID when answer validation fails", async () => {
	const result = await classify(model, context, {
		apiKey: "offline",
		fetch: async () => Response.json({ answers: {}, responseId: "classification-invalid" }),
	});
	expect(result).toMatchObject({ stopReason: "error", answers: {}, responseId: "classification-invalid" });
});

it("loads the classifier lazily, omits empty image and session options, and prices reported tokens", async () => {
	const fetch = vi.fn<FetchFunction>(async () => Response.json({ answers, usage: { input: 10, output: 2 } }));
	const result = await tomeDecisionApi().classify(model, { ...context, images: [] }, { apiKey: "offline", fetch });
	expect(result.stopReason).toBe("stop");
	expect(result.usage).toMatchObject({ input: 10, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 12 });
	expect(result.usage?.cost.total).toBeCloseTo(0.000028, 12);
	expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({ model: "judge", context });
});

it.each([
	[null, "unexpected response"],
	[{}, "unexpected response"],
	[{ answers: null }, "unexpected response"],
	[{ answers: {} }, "answer for ready"],
	[{ answers: { ...answers, ready: null } }, "invalid answer for ready"],
	[{ answers: { ...answers, ready: { type: "score", probability: 0.8 } } }, "bool answer for ready"],
	[{ answers: { ...answers, ready: { type: "bool", probability: "0.8" } } }, "invalid probability for ready"],
	[{ answers: { ...answers, ready: { type: "bool", probability: 1.1 } } }, "out-of-range probability for ready"],
	[{ answers: { ...answers, category: { ...answers.category, type: "bool" } } }, "choice answer for category"],
	[{ answers: { ...answers, category: { ...answers.category, choice: 1 } } }, "choice answer for category"],
	[{ answers: { ...answers, category: { ...answers.category, choice: "toString" } } }, 'unknown choice "toString"'],
	[
		{ answers: { ...answers, category: { ...answers.category, probabilities: null } } },
		"invalid probabilities for category",
	],
	[
		{ answers: { ...answers, category: { ...answers.category, probabilities: { unknown: 0.8 } } } },
		'unknown choice "unknown"',
	],
	[
		{ answers: { ...answers, category: { ...answers.category, probabilities: { accepted: -0.1 } } } },
		"out-of-range probability for category.accepted",
	],
	[
		{ answers: { ...answers, category: { ...answers.category, confidence: -0.1 } } },
		"out-of-range confidence for category",
	],
	[{ answers: { ...answers, priority: { ...answers.priority, type: "bool" } } }, "score answer for priority"],
	[{ answers: { ...answers, priority: { ...answers.priority, score: "1" } } }, "invalid score for priority"],
	[{ answers: { ...answers, priority: { ...answers.priority, score: 3 } } }, "out-of-range score for priority"],
] as const)("rejects malformed answers without publishing a partial result: %j", async (body, message) => {
	const result = await classify(model, context, { apiKey: "offline", fetch: async () => Response.json(body) });
	expect(result).toMatchObject({ stopReason: "error", answers: {}, errorMessage: expect.stringContaining(message) });
});

it.each([undefined, null, {}, { input: "10", output: "2" }])(
	"omits usage when there are no numeric token counts: %j",
	async (usage) => {
		const result = await classify(model, context, {
			apiKey: "offline",
			fetch: async () => Response.json({ answers, usage }),
		});
		expect(result.stopReason).toBe("stop");
		expect(result.usage).toBeUndefined();
	},
);

it.each([
	{ input: -1, output: 2, cacheRead: -1, cacheWrite: "4", totalTokens: -3 },
	{ output: 2, cost: { total: "invalid" } },
	{ input: null, output: 2, totalTokens: null },
])("normalizes invalid counts and derives missing usage costs: %j", async (usage) => {
	const result = await classify(model, context, {
		apiKey: "offline",
		fetch: async () => Response.json({ answers, usage }),
	});
	expect(result.usage).toMatchObject({
		input: 0,
		output: 2,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 2,
		cost: { total: 0.000008 },
	});
});

it("keeps billed usage when an answer is missing and normalizes malformed provider cost fields", async () => {
	const result = await classify(model, context, {
		apiKey: "offline",
		fetch: async () =>
			Response.json({
				answers: {},
				usage: { input: 0, totalTokens: 0, cost: { total: -1, input: -1, output: null, totalFromProvider: "yes" } },
			}),
	});
	expect(result).toMatchObject({
		stopReason: "error",
		answers: {},
		usage: {
			input: 0,
			output: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
	});
	expect(result.usage?.cost).not.toHaveProperty("totalFromProvider");
});

it("forwards supported images and blocks unsupported image input before making a request", async () => {
	const images = [{ type: "image" as const, data: "AQID", mimeType: "image/png" }];
	const fetch = vi.fn<FetchFunction>(async () => Response.json({ answers }));
	expect(await classify(model, { ...context, images }, { apiKey: "offline", fetch })).toMatchObject({
		stopReason: "error",
		answers: {},
	});
	expect(fetch).not.toHaveBeenCalled();
	const result = await classify(
		{ ...model, input: ["text", "image"] },
		{ ...context, images },
		{ apiKey: "offline", sessionId: "", fetch },
	);
	expect(result.stopReason).toBe("stop");
	expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
		model: "judge",
		context: { ...context, images },
		options: { sessionId: "" },
	});
});

it("reports unsupported APIs, missing credentials, remote errors and cancellation", async () => {
	expect(await classify({ ...model, api: "unknown" }, context)).toMatchObject({
		stopReason: "error",
		errorMessage: "Unsupported classifier API: unknown",
	});
	expect(await classify(model, context)).toMatchObject({
		stopReason: "error",
		errorMessage: "No API key for provider: local",
	});
	expect(
		await classify(model, context, {
			apiKey: "offline",
			maxRetries: 0,
			fetch: async () => Response.json({ error: { message: "Denied" } }, { status: 402 }),
		}),
	).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("Denied") });
	const signal = AbortSignal.abort();
	expect(
		await classify(model, context, {
			apiKey: "offline",
			signal,
			fetch: async () => {
				throw new DOMException("Cancelled", "AbortError");
			},
		}),
	).toMatchObject({ stopReason: "aborted", answers: {} });
});
