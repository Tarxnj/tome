import { assert, describe, expect, it } from "vitest";
import { classify as systemOne } from "../src/api/typesafe/system-one.ts";
import { classify as cloudflare } from "../src/api/cloudflare/workers-ai-system-one.ts";
import { cloudflareWorkersAISystemOneApi } from "../src/api/cloudflare/workers-ai-system-one.lazy.ts";
import { classify as decisions } from "../src/api/openai/decisions.ts";
import { classify as llama } from "../src/api/llama-cpp/classify.ts";
import { envApiKeyAuth } from "../src/auth/methods.ts";
import { createModels, createProvider } from "../src/model-registry.ts";
import type { ClassifierApi, ClassifierContext, ClassifierModel, ClassifierOptions } from "../src/types.ts";
import { builtinModels } from "../src/providers/all.ts";
const context: ClassifierContext = {
	state: { message: "approved" },
	questions: { ok: { type: "bool", instructions: "Approved?", criteria: { true: "Approval", false: "No approval" } } },
};

it("routes the Copilot classifier through the account endpoint with its version prefix", async () => {
	const models = builtinModels();
	const selected = models.getModelOfType("classifier", "github-copilot", "microsoft-decision-1");
	if (!selected) throw new Error("Missing classifier");
	const urls: string[] = [];
	const result = await models.classify({ ...selected, baseUrl: "https://account.invalid/" }, context, {
		apiKey: "local-token",
		fetch: async (input) => {
			urls.push(String(input));
			return Response.json({ answers: { ok: { type: "noul", noul: 0.9 } } });
		},
	});
	expect(urls).toEqual(["https://account.invalid/v1/systemone"]);
	expect(result.stopReason).toBe("stop");
});
function model<A extends ClassifierApi>(api: A): ClassifierModel<A> {
	return {
		type: "classifier",
		api,
		provider: "classifiers",
		id: "test",
		name: "Test",
		baseUrl: "https://provider.invalid/v1/",
		input: ["text", "image"],
		contextWindow: 100000,
		cost: {
			input: 2,
			output: 8,
			cacheRead: 0,
			cacheWrite: 0,
			tiers: [{ inputTokensAbove: 200, input: 4, output: 16, cacheRead: 0, cacheWrite: 0 }],
		},
	};
}

it.each([
	{ api: "typesafe-system-one", run: systemOne },
	{ api: "cloudflare-workers-ai-system-one", run: cloudflare },
	{ api: "openai-decisions", run: decisions },
	{ api: "llama-cpp-classify", run: llama },
])("serializes $api result fields in the public result order", async ({ api, run }) => {
	const result = await run(
		model(api),
		{ state: {}, questions: {} },
		{
			apiKey: "fixture",
			fetch: async () =>
				Response.json(api === "openai-decisions" ? { answers: [] } : { answers: {}, result: { answers: {} } }),
		},
	);
	expect(result.stopReason).toBe("stop");
	expect(Object.keys(result)).toEqual(["api", "provider", "model", "answers", "stopReason", "timestamp"]);
});

describe("Classifier protocols", () => {
	it("maps Decisions choices, scores and predicates by name independently of answer order", async () => {
		let payload: unknown;
		const result = await decisions(
			model("openai-decisions"),
			{
				state: { item: "ready" },
				questions: {
					pick: { type: "choice", instructions: "Choose", criteria: { yes: "Accepted", no: "" } },
					rank: { type: "score", instructions: "Rank", criteria: ["low", "high"] },
					ok: { type: "bool", instructions: "Ready?", criteria: { true: "", false: "" } },
				},
			},
			{
				apiKey: "fixture",
				fetch: async (_url, init) => {
					payload = JSON.parse(String(init?.body));
					return Response.json({
						answers: [
							{ name: "ok", type: "predicate", probability: 0.8 },
							{ name: "rank", type: "score", score: 1, confidence: 0.7 },
							{
								name: "pick",
								type: "choice",
								choice: "yes",
								confidence: 0.9,
								probabilities: [
									{ value: "yes", probability: 0.9 },
									{ value: "no", probability: 0.1 },
								],
							},
						],
					});
				},
			},
		);
		expect(payload).toEqual({
			model: "test",
			input: '{"item":"ready"}',
			questions: [
				{
					name: "pick",
					type: "choice",
					instructions: "Choose",
					choices: [{ value: "yes", description: "Accepted" }, { value: "no" }],
				},
				{ name: "rank", type: "score", instructions: "Rank", levels: [{ label: "low" }, { label: "high" }] },
				{ name: "ok", type: "predicate", instructions: "Ready?" },
			],
		});
		expect(result).toMatchObject({
			stopReason: "stop",
			answers: {
				pick: { type: "choice", choice: "yes", probabilities: { yes: 0.9, no: 0.1 }, confidence: 0.9 },
				rank: { type: "score", score: 1, confidence: 0.7 },
				ok: { type: "bool", probability: 0.8 },
			},
		});
	});

	it.each([
		[null, "unexpected response"],
		[{}, "unexpected response"],
		[{ answers: [null, { name: 1 }] }, "did not return an answer"],
		[
			{
				answers: [
					{ name: "ok", type: "refusal" },
					{ name: "ok", type: "predicate", probability: 1 },
				],
			},
			"duplicate answer",
		],
		[{ answers: [{ name: "ok", type: "score", score: 1 }] }, "predicate answer"],
		[{ answers: [{ name: "ok", type: "predicate", probability: "bad" }] }, "invalid probability"],
		[{ answers: [{ name: "ok", type: "predicate", probability: 1.5 }] }, "out-of-range probability"],
	])("rejects malformed Decisions responses atomically: %j", async (body, diagnostic) => {
		const result = await decisions(model("openai-decisions"), context, {
			apiKey: "fixture",
			fetch: async () => Response.json(body),
		});
		expect(result).toMatchObject({
			stopReason: "error",
			answers: {},
			errorMessage: expect.stringContaining(diagnostic),
		});
	});

	it.each([
		[{ type: "predicate" }, "choice answer"],
		[{ type: "choice", choice: "yes" }, "invalid probabilities"],
		[{ type: "choice", choice: "yes", probabilities: [null] }, "invalid probabilities"],
		[{ type: "choice", choice: "yes", probabilities: [{ value: "yes", probability: "bad" }] }, "invalid probability"],
		[
			{
				type: "choice",
				choice: "yes",
				probabilities: [
					{ value: "yes", probability: 2 },
					{ value: "yes", probability: 1 },
				],
				confidence: 1,
			},
			"duplicate probability",
		],
		[{ type: "choice", choice: "yes", probabilities: [], confidence: "bad" }, "invalid confidence"],
		[{ type: "choice", choice: "yes", probabilities: [], confidence: 2 }, "out-of-range confidence"],
		[{ type: "choice", choice: "absent", probabilities: [], confidence: 1 }, "unknown choice"],
	])("rejects malformed Decisions choices without returning a partial answer: %j", async (answer, diagnostic) => {
		const result = await decisions(
			model("openai-decisions"),
			{ state: {}, questions: { pick: { type: "choice", instructions: "Choose", criteria: { yes: "Yes" } } } },
			{
				apiKey: "fixture",
				fetch: async () => Response.json({ answers: [{ name: "pick", ...answer }], usage: { input_tokens: 2 } }),
			},
		);
		expect(result).toMatchObject({
			stopReason: "error",
			answers: {},
			usage: { input: 2 },
			errorMessage: expect.stringContaining(diagnostic),
		});
	});

	it("refuses image input before dispatching to a text-only Decisions adapter", async () => {
		let sent = 0;
		const result = await decisions(
			{ ...model("openai-decisions"), input: ["text"] },
			{ ...context, images: [{ type: "image", mimeType: "image/png", data: "AA==" }] },
			{
				apiKey: "local",
				fetch: async () => {
					sent++;
					return Response.json({ answers: [] });
				},
			},
		);
		expect(sent).toBe(0);
		expect(result).toMatchObject({
			stopReason: "error",
			answers: {},
			errorMessage: expect.stringContaining("image input"),
		});
	});

	it.each([
		[undefined, 128],
		[2, 2],
		[256, 128],
	] as const)(
		"refuses oversized Decisions batches before dispatch with a configured limit of %s",
		async (limit, cap) => {
			let requests = 0;
			const selected = model("openai-decisions");
			if (limit !== undefined) selected.inputLimits = { images: { maxPerRequest: limit } };
			const result = await decisions(
				selected,
				{
					...context,
					images: Array.from({ length: cap + 1 }, () => ({ type: "image", mimeType: "image/png", data: "AA==" })),
				},
				{
					apiKey: "fixture",
					fetch: async () => {
						requests++;
						return Response.json({ answers: [] });
					},
				},
			);
			expect(result).toMatchObject({
				stopReason: "error",
				answers: {},
				errorMessage: expect.stringContaining(`at most ${cap} images`),
			});
			expect(requests).toBe(0);
		},
	);

	it("reads the llama request key after selecting its fetch implementation", async () => {
		const keys: Array<string | null> = [];
		const fetch: typeof globalThis.fetch = async (url, init) => {
			keys.push(new Headers(init?.headers).get("authorization"));
			const path = new URL(String(url)).pathname,
				body = JSON.parse(String(init?.body));
			if (path === "/tokenize")
				return Response.json({ tokens: [...String(body.content)].map((char) => char.charCodeAt(0)) });
			if (path === "/apply-template") return Response.json({ prompt: "ready" });
			return Response.json({
				completion_probabilities: [
					{
						top_logprobs: [
							{ id: 65, logprob: 0 },
							{ id: 66, logprob: -1 },
						],
					},
				],
			});
		};
		const options: ClassifierOptions = {
			apiKey: "before",
			get fetch() {
				options.apiKey = "after";
				return fetch;
			},
		};
		const result = await llama(
			{ ...model("llama-cpp-classify"), baseUrl: "https://fetch-selection.invalid/v1" },
			{
				state: {},
				questions: { pick: { type: "choice", instructions: "Pick", criteria: { one: "First", two: "Second" } } },
			},
			options,
		);
		expect(keys).toEqual(Array(6).fill("Bearer after"));
		expect(result.stopReason).toBe("stop");
	});

	it("keeps llama request headers through a retry", async () => {
		const headers: Array<string | null> = [];
		const options: ClassifierOptions = {
			headers: { "x-attempt": "initial" },
			fetch: async (url, init) => {
				const path = new URL(String(url)).pathname,
					body = JSON.parse(String(init?.body));
				if (path === "/tokenize")
					return Response.json({ tokens: [...String(body.content)].map((char) => char.charCodeAt(0)) });
				if (path === "/apply-template") return Response.json({ prompt: "ready" });
				headers.push(new Headers(init?.headers).get("x-attempt"));
				if (headers.length === 1) {
					options.headers = { "x-attempt": "changed" };
					return new Response("retry", { status: 429, headers: { "retry-after-ms": "0" } });
				}
				return Response.json({
					completion_probabilities: [
						{
							top_logprobs: [
								{ id: 65, logprob: Math.log(0.75) },
								{ id: 66, logprob: Math.log(0.25) },
							],
						},
					],
				});
			},
		};
		const result = await llama(
			{ ...model("llama-cpp-classify"), baseUrl: "https://retry-headers.invalid/v1" },
			{
				state: {},
				questions: { pick: { type: "choice", instructions: "Pick", criteria: { one: "First", two: "Second" } } },
			},
			options,
		);
		expect(headers).toEqual(["initial", "initial"]);
		expect(result.stopReason).toBe("stop");
		expect(result.answers.pick).toMatchObject({ type: "choice", choice: "one", probabilities: { two: 0.25 } });
	});
	it("retains the selected key when the payload callback changes request options", async () => {
		let authorization: string | null = null;
		const options: ClassifierOptions = {
			apiKey: "initial",
			onPayload: () => {
				options.apiKey = "changed";
			},
			fetch: async (_url, init) => {
				authorization = new Headers(init?.headers).get("authorization");
				return Response.json({ answers: { ok: { type: "noul", noul: 0.75 } } });
			},
		};
		const result = await systemOne(model("typesafe-system-one"), context, options);
		expect({ authorization, answer: result.answers.ok, stopReason: result.stopReason }).toEqual({
			authorization: "Bearer initial",
			answer: { type: "bool", probability: 0.75 },
			stopReason: "stop",
		});
	});
	it("runs Cloudflare classification through the model runtime and parses both REST envelopes", async () => {
		const selected = model("cloudflare-workers-ai-system-one"),
			models = createModels();
		models.setProvider(
			createProvider({
				id: "classifiers",
				models: [selected],
				auth: { apiKey: envApiKeyAuth("Classifier key", []) },
				classifiers: { "cloudflare-workers-ai-system-one": cloudflareWorkersAISystemOneApi() },
			}),
		);
		const requests: unknown[] = [];
		for (const wrapped of [true, false]) {
			const result = await models.classify(selected, context, {
				apiKey: "test",
				fetch: async (url, init) => {
					requests.push({ url: String(url), body: JSON.parse(String(init?.body)) });
					const output = {
						answers: { ok: { type: "noul", noul: 0.9 } },
						usage: { input_tokens: 300, output_tokens: 10 },
					};
					return Response.json({
						success: true,
						result: wrapped ? { state: "Completed", result: output } : output,
					});
				},
			});
			expect(result).toMatchObject({
				stopReason: "stop",
				answers: { ok: { type: "bool", probability: 0.9 } },
				usage: { input: 300, output: 10, totalTokens: 310 },
			});
			expect(result.usage?.cost.total).toBeCloseTo(0.00136, 12);
		}
		expect(requests).toEqual(
			Array.from({ length: 2 }, () => ({
				url: "https://provider.invalid/v1/run",
				body: {
					model: "test",
					input: {
						state: { message: "approved" },
						questions: {
							ok: {
								type: "noul",
								instructions: "Approved?",
								criteria: { true: "Approval", false: "No approval" },
							},
						},
					},
				},
			})),
		);
	});
	it("reports Cloudflare service errors and incomplete runs", async () => {
		const failed = await cloudflare(model("cloudflare-workers-ai-system-one"), context, {
			apiKey: "test",
			fetch: async () => Response.json({ success: false, errors: [{ message: "denied" }, { message: "no model" }] }),
		});
		const queued = await cloudflare(model("cloudflare-workers-ai-system-one"), context, {
			apiKey: "test",
			fetch: async () => Response.json({ success: true, result: { state: "Queued" } }),
		});
		expect(failed).toMatchObject({
			stopReason: "error",
			errorMessage: "Cloudflare Workers AI error: denied; no model",
		});
		expect(queued).toMatchObject({
			stopReason: "error",
			errorMessage: "Cloudflare Workers AI run did not complete (state: Queued)",
		});
	});
	it("retains a total-only usage report from a classifier", async () => {
		const result = await systemOne(model("typesafe-system-one"), context, {
			apiKey: "offline",
			fetch: async () =>
				Response.json({
					answers: { ok: { type: "noul", noul: 0.4 } },
					usage: { total_tokens: 18 },
				}),
		});
		expect(result).toMatchObject({ stopReason: "stop", usage: { input: 0, output: 0, totalTokens: 18 } });
	});
	it("keeps billed usage when answers are malformed and preserves prototype-sensitive IDs", async () => {
		const selected = model("typesafe-system-one");
		const failed = await systemOne(selected, context, {
			apiKey: "test",
			fetch: async () =>
				Response.json({
					answers: { ok: { type: "noul", noul: "invalid" } },
					usage: { input_tokens: 10, output_tokens: 2 },
				}),
		});
		expect(failed).toMatchObject({
			stopReason: "error",
			errorMessage: "System One API returned an invalid probability for ok",
			answers: {},
			usage: { input: 10, output: 2 },
		});
		assert(context.questions.ok);
		const proto = await systemOne(
			selected,
			{ state: {}, questions: Object.fromEntries([["__proto__", context.questions.ok]]) },
			{
				apiKey: "test",
				fetch: async () =>
					Response.json({ answers: Object.fromEntries([["__proto__", { type: "noul", noul: 0.75 }]]) }),
			},
		);
		expect(proto.stopReason).toBe("stop");
		expect(Object.hasOwn(proto.answers, "__proto__")).toBe(true);
		expect(JSON.stringify(proto.answers)).toBe('{"__proto__":{"type":"bool","probability":0.75}}');
	});
	it("maps Decisions predicates and images while preserving usage on refusal", async () => {
		let body = "";
		const result = await decisions(
			{ ...model("openai-decisions"), inputLimits: { images: { maxPerRequest: 1 } } },
			{ ...context, images: [{ type: "image", mimeType: "image/png", data: "AA==" }] },
			{
				apiKey: "test",
				fetch: async (_url, init) => {
					body = String(init?.body);
					return Response.json({
						answers: [{ type: "refusal", name: "ok" }],
						usage: { input_tokens: 20, output_tokens: 6, output_tokens_details: { reasoning_tokens: 4 } },
					});
				},
			},
		);
		expect(JSON.parse(body)).toEqual({
			model: "test",
			input: [
				{
					role: "user",
					content: [
						{ type: "input_text", text: '{"message":"approved"}' },
						{ type: "input_image", image_url: "data:image/png;base64,AA==" },
					],
				},
			],
			questions: [
				{
					type: "predicate",
					name: "ok",
					instructions: "Approved?\n\nTrue means: Approval\nFalse means: No approval",
				},
			],
		});
		expect(result).toMatchObject({
			stopReason: "error",
			errorMessage: "OpenAI Decisions refused to answer ok",
			answers: {},
			usage: { input: 20, output: 6, reasoning: 4, totalTokens: 26 },
		});
	});
	it("does not retry Decisions gateway timeouts", async () => {
		let requests = 0;
		const result = await decisions(model("openai-decisions"), context, {
			apiKey: "test",
			fetch: async () => {
				requests++;
				return new Response("<html>timeout</html>", { status: 504, headers: { "retry-after-ms": "0" } });
			},
		});
		expect(result).toMatchObject({
			stopReason: "error",
			errorMessage: expect.stringContaining("OpenAI Decisions error (504): the request timed out at the gateway"),
		});
		expect(requests).toBe(1);
	});
	it.each(["fetch", "onPayload"] as const)(
		"reports an empty failure from the Decisions %s callback without throwing",
		async (where) => {
			for (const failure of [null, undefined]) {
				const options: ClassifierOptions = { apiKey: "test", maxRetries: 0 };
				options[where] = async () => {
					throw failure;
				};
				await expect(decisions(model("openai-decisions"), context, options)).resolves.toMatchObject({
					stopReason: "error",
					answers: {},
					errorMessage: "OpenAI Decisions failed without a reason.",
				});
			}
		},
	);
	it("reports a provider failure even when reading its HTTP status throws", async () => {
		const result = await decisions(model("openai-decisions"), context, {
			apiKey: "test",
			maxRetries: 0,
			fetch: async () => {
				throw Object.defineProperty(new Error("Connection closed"), "status", {
					get() {
						throw new Error("Response disposed");
					},
				});
			},
		});
		expect(result).toMatchObject({ stopReason: "error", answers: {}, errorMessage: "Connection closed" });
	});
	it("recognizes Decisions gateway statuses on callable and array failures", async () => {
		for (const failure of [Object.assign(() => {}, { status: 504 }), Object.assign([], { status: 504 })]) {
			const result = await decisions(model("openai-decisions"), context, {
				apiKey: "test",
				maxRetries: 0,
				fetch: async () => {
					throw failure;
				},
			});
			expect(result).toMatchObject({
				stopReason: "error",
				errorMessage:
					"OpenAI Decisions error (504): the request timed out at the gateway. Retry with less input or fewer questions.",
			});
		}
	});
	it("distinguishes per-request timeout from caller cancellation", async () => {
		const timeout = await systemOne(model("typesafe-system-one"), context, {
			apiKey: "test",
			timeoutMs: 5,
			maxRetries: 0,
			fetch: async (_url, init) =>
				new Promise<Response>((_resolve, reject) =>
					init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true }),
				),
		});
		expect(timeout).toMatchObject({ stopReason: "error", errorMessage: "Request timed out after 5ms" });
		const controller = new AbortController();
		controller.abort();
		const cancelled = await systemOne(model("typesafe-system-one"), context, {
			apiKey: "test",
			signal: controller.signal,
			fetch: async (_url, init) => {
				init?.signal?.throwIfAborted();
				return Response.json({});
			},
		});
		expect(cancelled).toMatchObject({ stopReason: "aborted", errorMessage: expect.stringMatching(/abort/i) });
	});
	it("reads llama label probabilities, escalates incomplete readouts and reuses label tokenization", async () => {
		const requests: Array<{ path: string; body: Record<string, unknown> }> = [];
		const selected = { ...model("llama-cpp-classify"), baseUrl: "https://own-classifier.invalid/v1/" };
		const questions: ClassifierContext["questions"] = {
			pick: { type: "choice", instructions: "Pick one", criteria: { one: "First", two: "Second" } },
		};
		const fetch: typeof globalThis.fetch = async (url, init) => {
			const path = new URL(String(url)).pathname,
				body = JSON.parse(String(init?.body));
			requests.push({ path, body });
			if (path === "/tokenize")
				return Response.json({ tokens: [...String(body.content)].map((char) => char.charCodeAt(0)) });
			if (path === "/apply-template") return Response.json({ prompt: "<think>" });
			return Response.json({
				completion_probabilities: [
					{
						top_logprobs:
							Number(body.n_probs) < 4096
								? [{ id: 65, logprob: Math.log(0.75) }]
								: [
										{ id: 65, logprob: Math.log(0.75) },
										{ id: 66, logprob: Math.log(0.25) },
									],
					},
				],
			});
		};
		for (let call = 0; call < 2; call++) {
			const result = await llama(selected, { state: {}, questions }, { fetch });
			expect(result.stopReason).toBe("stop");
			const answer = result.answers.pick;
			assert(answer?.type === "choice");
			expect(answer.choice).toBe("one");
			expect(answer.probabilities.one).toBeCloseTo(0.75);
			expect(answer.probabilities.two).toBeCloseTo(0.25);
			expect(answer.confidence).toBeCloseTo(0.5);
		}
		expect(requests.filter((request) => request.path === "/tokenize")).toHaveLength(4);
		expect(
			requests.filter((request) => request.path === "/completion").map((request) => request.body.n_probs),
		).toEqual([256, 4096, 256, 4096]);
		expect(requests.find((request) => request.path === "/completion")?.body.prompt).toBe("<think></think>");
	});
});

it("does not publish an unknown classifier variant as a valid answer", async () => {
	const malformed = structuredClone(context);
	const question = malformed.questions.ok;
	if (!question) throw new Error("Missing question");
	Reflect.set(question, "type", "future");
	const result = await systemOne(model("typesafe-system-one"), malformed, {
		apiKey: "local",
		fetch: async () => Response.json({ answers: { ok: { type: "future" } } }),
	});
	expect(result.stopReason).toBe("error");
	expect(result.errorMessage).toContain("unsupported question type for ok");
	expect(result.answers).toEqual({});
});
