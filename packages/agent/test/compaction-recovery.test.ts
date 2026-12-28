import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { expectPresent } from "../../../test/expect-present.ts";
import { expect, it, onTestFinished } from "vitest";
import { createRuntime, defineExtension, defineTool, submissionId, UserEntry, type AgentHooks } from "../src/index.ts";
import { CONTEXT_COMPACTION_ID } from "../src/execution/workflow-steps.ts";

async function example(beforeCompact?: AgentHooks["beforeCompact"]) {
	const provider = fauxProvider();
	const models = createModels();
	const model = provider.getModel();
	const logged: string[] = [];
	models.setProvider({
		...provider.provider,
		streamSimple(m, ctx, opts) {
			logged.push(JSON.stringify(ctx.messages.map((message) => message.content)));
			return provider.provider.streamSimple(m, ctx, opts);
		},
	});
	const hold = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const runtime = createRuntime({
		models,
		settings: { retry: { enabled: true, baseDelayMs: 1, maxRetries: 1, maxDelayMs: 2 } },
		extensions: [
			defineExtension({
				name: "handover",
				hooks: beforeCompact ? { beforeCompact } : {},
				tools: [
					defineTool({
						name: "lookup",
						description: "Open the selected item",
						parameters: Type.Object({ item: Type.String() }),
						replay: "safe",
						async execute({ item }) {
							if (item === "busy") {
								entered.resolve();
								await hold.promise;
							}
							if (item === "snapshot")
								return { output: [{ type: "image", data: "YWJj", mimeType: "image/png" }] };
							if (item === "none") return { output: [] };
							if (item === "long") return { output: [{ type: "text", text: `${"x".repeat(1999)}🍏end` }] };
							return { output: [{ type: "text", text: "found" }], isError: item === "error" };
						},
					}),
				],
			}),
		],
	});
	onTestFinished(async () => {
		hold.resolve();
		await runtime.close();
	});
	const chat = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id }, compaction: { keepRecentTokens: 1 } },
	});
	const lookup = (item: string) => fauxAssistantMessage([fauxToolCall("lookup", { item })], { stopReason: "toolUse" });
	provider.setResponses([lookup("manual"), fauxAssistantMessage("Open the folder.")]);
	await chat.prompt("Locate the manual.");
	return { chat, logged, hold, entered, models, model, provider, lookup, runtime };
}

it("retries a transient summary failure with the same conversation including tool arguments", async () => {
	const { chat, logged, provider } = await example();
	provider.setResponses([
		fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 rate limit exceeded" }),
		fauxAssistantMessage("Manual found."),
	]);
	await expect(chat.compact()).resolves.toMatchObject({ status: "completed", value: { status: "compacted" } });
	expect(logged.at(-2)).toEqual(logged.at(-1));
	expect(logged.at(-1)).toContain('lookup(item=\\"manual\\")');
});

it("summarizes tool outcomes even without text and truncates at a Unicode boundary", async () => {
	const { chat, logged, provider, lookup } = await example();
	provider.setResponses([
		lookup("error"),
		lookup("snapshot"),
		lookup("none"),
		lookup("long"),
		fauxAssistantMessage("End of inspection."),
		fauxAssistantMessage("Recorded results."),
	]);
	await chat.prompt("Check the other items.");
	await expect(chat.compact()).resolves.toMatchObject({ value: { status: "compacted" } });
	const prompt = logged.at(-1);
	expect(prompt).toContain("[Tool lookup succeeded]: found");
	expect(prompt).toContain("[Tool lookup failed]: found");
	expect(prompt).toContain("[Tool lookup succeeded]: [image omitted]");
	expect(prompt).not.toContain("YWJj");
	expect(prompt).toContain("[Tool lookup succeeded]: [no output]");
	expect(prompt).toContain("x".repeat(1999));
	expect(prompt).not.toMatch(/\\u[dD][89a-bA-B][0-9a-fA-F]{2}/);
	expect(prompt).not.toContain("🍏");
});

it("does not replace history with a blank extension summary", async () => {
	const { chat } = await example(() => ({ kind: "summary", summary: "   " }));
	const entries = async () => (await chat.entries({ order: "ascending" })).items;
	const original = await entries();
	await expect(chat.compact()).resolves.toMatchObject({
		value: { status: "failed", error: expect.stringMatching(/empty|no text/) },
	});
	expect(await entries()).toEqual(original);
});

it("fails cleanly when the selected provider disappears before summarization", async () => {
	const { chat, models, model } = await example(() => {
		models.deleteProvider(model.provider);
	});
	await expect(chat.compact()).resolves.toMatchObject({
		value: { status: "failed", error: expect.stringContaining("not available") },
	});
});

it.each(["hook", "model"])("preserves a reset when a slow %s returns a stale summary", async (source) => {
	const { chat, provider } = await example(async () => {
		await chat.reset("New conversation.");
		if (source === "hook") return { kind: "summary", summary: "Outdated." };
		return undefined;
	});
	provider.setResponses([fauxAssistantMessage("Outdated.")]);
	await expect(chat.compact()).resolves.toMatchObject({ value: { status: "skipped" } });
	const entries = (await chat.entries({ order: "ascending" })).items;
	expect(JSON.stringify(entries.at(-1))).toContain("New conversation.");
	expect(JSON.stringify(entries)).not.toContain("Outdated.");
});

it.each(["hook", "model"])("discards the %s summary when a selected message is omitted", async (source) => {
	const entered = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const { chat, provider } = await example(async () => {
		entered.resolve();
		await resume.promise;
		if (source === "hook") return { kind: "summary", summary: "Obsolete" };
		return undefined;
	});
	const original = expectPresent((await chat.context()).entries.find(UserEntry.is));
	provider.setResponses([fauxAssistantMessage("Obsolete")]);
	const pending = chat.compact();
	try {
		await entered.promise;
		const hide = await chat.submit({
			type: "write",
			entry: { kind: "hide", edits: [{ target: original.id, action: "omit" }] },
		});
		expect((await hide.wait()).status).toBe("done");
	} finally {
		resume.resolve();
	}
	await expect(pending).resolves.toMatchObject({ value: { status: "skipped" } });
	const context = await chat.context();
	expect(context.head).toBeUndefined();
	expect(JSON.stringify(context.messages)).not.toContain("Locate the manual.");
});

it("rechecks a queued summary after an earlier edit at the tool boundary", async () => {
	const { chat, runtime, provider, lookup, entered, hold, logged } = await example(() => ({
		kind: "summary",
		summary: "Obsolete",
	}));
	const original = expectPresent((await chat.context()).entries.find(UserEntry.is));
	provider.setResponses([lookup("busy"), fauxAssistantMessage("All done.")]);
	const request = await chat.submit({ type: "input", content: "Find the index." });
	await entered.promise;
	const edit = await chat.submit({
		type: "write",
		entry: {
			kind: "correction",
			edits: [
				{
					target: original.id,
					action: "replace",
					messages: [{ role: "user", content: "Corrected", timestamp: 2 }],
				},
			],
		},
	});
	const result = await chat.compact();
	hold.resolve();
	if (result.status !== "completed" || result.value.submissionId === undefined)
		throw new Error("Expected queued summary");
	expect((await request.wait()).status).toBe("done");
	expect((await edit.wait()).status).toBe("done");
	const summary = await runtime.store.getSubmission(submissionId(result.value.submissionId));
	expect(summary?.settlement).toEqual({ status: "unanswered", reason: "stale" });
	expect(logged.at(-1)).toContain("Corrected");
	expect(logged.at(-1)).not.toContain("Obsolete");
});

it("queues a supplied summary behind a running turn", async () => {
	const { chat, provider, lookup, entered, hold } = await example(() => ({
		kind: "summary",
		summary: "Saved the manual.",
	}));
	provider.setResponses([lookup("busy"), fauxAssistantMessage("All done.")]);
	const request = await chat.submit({ type: "input", content: "Find the index." });
	await entered.promise;
	await expect(chat.compact()).resolves.toMatchObject({
		value: { status: "queued", submissionId: expect.anything() },
	});
	hold.resolve();
	await request.wait();
	expect(JSON.stringify(await chat.entries({ order: "ascending" }))).toContain("Saved the manual.");
});

it("carries the last summary forward when compacting twice without a new turn", async () => {
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const runtime = createRuntime({ models });
	onTestFinished(() => runtime.close());
	const chat = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id }, compaction: { keepRecentTokens: 2 } },
	});
	for (const content of ["Old transcript", "one", "two"]) {
		await (
			await chat.submit({ type: "write", entry: { kind: "note", model: [{ role: "user", content, timestamp: 1 }] } })
		).wait();
	}
	const requests: string[] = [];
	provider.setResponses(
		["First summary", "Second summary"].map((text) => (request) => {
			requests.push(JSON.stringify(request.messages));
			return fauxAssistantMessage(text);
		}),
	);
	await expect(chat.compact()).resolves.toMatchObject({ value: { status: "compacted" } });
	await chat.configure({ compaction: { keepRecentTokens: 1 } });
	await expect(chat.compact()).resolves.toMatchObject({ value: { status: "compacted" } });
	expect(requests[0]).toContain("Old transcript");
	expect(requests[1]).toContain("First summary");
	expect(requests[1]).not.toContain("Old transcript");
	expect(requests[1]).toContain("[User]: one");
	expect(requests[1]).not.toContain("[User]: two");
	expect(JSON.stringify((await chat.context()).messages)).toContain("Second summary");
});

it("discards a summary returned by a hook after its compaction was cancelled", async () => {
	const entered = Promise.withResolvers<void>();
	const { chat, runtime } = await example(async (_input, api) => {
		entered.resolve();
		await new Promise<void>((resolve) => api.signal.addEventListener("abort", () => resolve(), { once: true }));
		return { kind: "summary", summary: "Cancelled summary" };
	});
	const started = Promise.withResolvers<string>();
	chat.subscribe((event) => {
		if (event.type === "compaction_start") started.resolve(event.runId);
	});
	const before = await chat.context();
	const pending = chat.compact();
	await entered.promise;
	await runtime.engine.cancelRun(await started.promise, "stop");
	await expect(pending).resolves.toMatchObject({ status: "cancelled" });
	expect(await chat.context()).toEqual(before);
});

it.each(["succeeds", "fails"])("rechecks queued background work after the earlier summary %s", async (outcome) => {
	const first = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let attempts = 0;
	const { chat, runtime, provider, lookup } = await example(async () => {
		if (++attempts === 1) {
			first.resolve();
			await release.promise;
			if (outcome === "fails") return { kind: "summary", summary: " " };
		}
		return { kind: "summary", summary: "Current summary" };
	});
	try {
		await chat.configure({ compaction: { keepRecentTokens: 1, backgroundTokens: 200_000 } });
		provider.setResponses([lookup("check"), fauxAssistantMessage("Verified")]);
		const pending = chat.prompt("Check again.");
		await first.promise;
		expect((await pending).submission.status).toBe("done");
		const jobs =
			(await runtime.engine.listRunRecords?.())?.filter((job) => job.workflow === CONTEXT_COMPACTION_ID) ?? [];
		release.resolve();
		await Promise.all(jobs.map((job) => runtime.engine.waitForRun(job.runId)));
		expect(attempts).toBe(outcome === "fails" ? 2 : 1);
		expect(
			(await chat.entries({ order: "ascending" })).items.filter((entry) => entry.head !== undefined),
		).toHaveLength(1);
	} finally {
		release.resolve();
	}
});

it("finishes without scheduling a summary if the provider was disconnected", async () => {
	const { chat, models, model, logged } = await example();
	const prior = logged.length;
	models.deleteProvider(model.provider);
	await expect(chat.compact()).resolves.toMatchObject({
		value: { status: "failed", error: expect.stringContaining("not available") },
	});
	expect(logged).toHaveLength(prior);
});

it("omits blank user sections and reports the stop reason when summarization fails without details", async () => {
	const { chat, provider, logged } = await example();
	await (
		await chat.submit({
			type: "write",
			entry: { kind: "note", model: [{ role: "user", content: [], timestamp: 1 }] },
		})
	).wait();
	provider.setResponses([fauxAssistantMessage("Done."), fauxAssistantMessage("", { stopReason: "error" })]);
	await chat.prompt("End of inspection");
	await expect(chat.compact()).resolves.toMatchObject({
		value: { status: "failed", error: "Summarization failed: error" },
	});
	expect(logged.at(-1)).not.toContain("[User]: \\n");
});
