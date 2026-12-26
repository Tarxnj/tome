import { afterEach, expect, it, vi } from "vitest";
import { classify as classifyLlama } from "../src/api/llama-cpp/classify.ts";
import { codexRetryDelay, codexRetryable } from "../src/api/openai/codex-protocol.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import type { ClassifierModel, FetchFunction } from "../src/types.ts";
import { combineAbortSignals } from "../src/utils/abort-signals.ts";
import { retryProviderRequest } from "../src/utils/provider-retry.ts";
import { retryAssistantCall } from "../src/utils/retry.ts";

afterEach(() => {
	vi.useRealTimers();
});

it("ignores empty retry-after-ms header in codexRetryDelay and parses HTTP-date Retry-After without parseFloat truncation", async () => {
	expect(codexRetryDelay(new Headers({ "retry-after-ms": "   " }), {}, 1)).toBe(2000);

	vi.useFakeTimers();
	const base = Date.parse("2026-10-21T07:27:55.000Z");
	vi.setSystemTime(base);
	const dateHeader = "21 Oct 2026 07:28:00 GMT";
	let calls = 0;
	const pending = retryProviderRequest(
		async () => {
			if (++calls === 1) {
				throw Object.assign(new Error("Rate limited"), {
					status: 429,
					headers: new Headers({ "retry-after": dateHeader }),
				});
			}
			return "ok";
		},
		{ maxRetries: 1, maxRetryDelayMs: 10_000 },
	);
	await vi.advanceTimersByTimeAsync(5_000);
	expect(await pending).toBe("ok");
	expect(calls).toBe(2);
});

it("reports a failed refresh to the caller", async () => {
	let attempt = 0;
	let finished: boolean | undefined;
	await expect(
		retryAssistantCall(
			async () => {
				if (attempt++ === 0)
					return { ...fauxAssistantMessage([]), stopReason: "error", errorMessage: "503 overloaded" };
				throw new Error("token refresh failed");
			},
			{ enabled: true, maxRetries: 2, baseDelayMs: 1 },
			undefined,
			{
				onRetryFinished(ok) {
					finished = ok;
				},
			},
		),
	).rejects.toThrow("token refresh failed");
	expect(finished).toBe(false);
});

it("does not retry an exhausted usage quota", () => {
	expect(codexRetryable(429, '{"error":{"type":"usage_limit_reached"}}')).toBe(false);
});

it("detaches a single signal on cleanup", () => {
	const singleAc = new AbortController();
	const singleCombined = combineAbortSignals([undefined, singleAc.signal]);
	singleCombined.cleanup();
	singleAc.abort("late");
	expect(singleCombined.signal?.aborted).toBe(false);
});

it("does not poison concurrent llama.cpp classifier callers when one caller aborts during token discovery", async () => {
	const model: ClassifierModel<"llama-cpp-classify"> = {
		type: "classifier",
		api: "llama-cpp-classify",
		provider: "local",
		id: "concurrent-abort-model",
		name: "Local",
		baseUrl: "https://llama-abort.invalid/v1",
		input: ["text"],
		contextWindow: 4096,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	};
	const tokenIds: Record<string, number> = { Yes: 100, No: 101 };
	const gate = Promise.withResolvers<void>();
	const fetch: FetchFunction = async (url, init) => {
		const path = new URL(String(url)).pathname;
		const body = JSON.parse(String(init?.body));
		if (path === "/tokenize") {
			await new Promise<void>((resolve, reject) => {
				if (init?.signal?.aborted) {
					reject(init.signal.reason);
					return;
				}
				const onAbort = () => reject(init?.signal?.reason);
				init?.signal?.addEventListener("abort", onAbort, { once: true });
				void gate.promise.then(() => {
					init?.signal?.removeEventListener("abort", onAbort);
					resolve();
				});
			});
			const text = String(body.content);
			const label = text.startsWith("\n") ? text.slice(1) : text;
			return Response.json({ tokens: text === "\n" ? [10] : [10, tokenIds[label]] });
		}
		if (path === "/apply-template") return Response.json({ prompt: "ok" });
		return Response.json({
			completion_probabilities: [
				{
					top_logprobs: [
						{ id: 100, logprob: Math.log(0.9) },
						{ id: 101, logprob: Math.log(0.1) },
					],
				},
			],
		});
	};
	const ctx = {
		state: {},
		questions: { ok: { type: "bool" as const, instructions: "Ok?", criteria: { true: "yes", false: "no" } } },
	};
	const acA = new AbortController();
	const callA = classifyLlama(model, ctx, { fetch, signal: acA.signal, maxRetries: 0 });
	const callB = classifyLlama(model, ctx, { fetch, maxRetries: 0 });
	await new Promise((resolve) => setTimeout(resolve, 10));
	acA.abort(new Error("caller A left"));
	gate.resolve();
	const [resA, resB] = await Promise.all([callA, callB]);
	expect(resA.stopReason).toBe("aborted");
	expect(resB.stopReason).toBe("stop");
	expect(resB.answers.ok?.type).toBe("bool");
	if (resB.answers.ok?.type === "bool") expect(resB.answers.ok.probability).toBeCloseTo(0.9, 10);
});
