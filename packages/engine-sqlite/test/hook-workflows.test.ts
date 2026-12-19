import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, defineExtension, defineTool, type HookApi } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import type { WorkflowDefinition } from "@tome/core/engine";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

const approval: WorkflowDefinition<{ revision: number }, { revision: number; choice: string }> = {
	name: "release.approval",
	async run(wf, input) {
		const choice = await wf.waitForSignal<{ choice: string }>("decision", [{ signal: "decision", key: "review" }]);
		return { revision: input.revision, choice: choice.kind === "signal" ? choice.value.choice : "stop" };
	},
};

async function requestReview(api: HookApi, revision = 1) {
	if (!api.runWorkflow) throw new Error("Engine does not support durable hook work");
	return api.runWorkflow<{ revision: number }, { revision: number; choice: string }>("approval", {
		workflow: approval.name,
		input: { revision },
	});
}

async function fixture(path: string, phase: "yield" | "tools", revision = 1) {
	const faux = fauxProvider();
	const models = createModels();
	models.setProvider(faux.provider);
	const model = faux.getModel();
	const store = await openNodeSqliteStore(path);
	const engine = await openNodeSqliteEngine(path, { concurrency: 1, pollIntervalMs: 5 });
	const tool = defineTool({
		name: "verify_artifact",
		description: "Record one local verification",
		parameters: Type.Object({}),
		execute: async () => ({ output: [{ type: "text" as const, text: "verified" }] }),
	});
	const extension = defineExtension({
		name: "release.checkpoint",
		tools: [tool],
		hooks:
			phase === "yield"
				? {
						onYield: async (answer, api) => {
							if (answer.content.some((part) => part.type === "text" && part.text === "approved answer")) return;
							const outcome = await requestReview(api, revision);
							if (outcome.status === "completed" && outcome.value.choice === "revise")
								return { continue: "Add verification evidence" };
							return undefined;
						},
					}
				: {
						afterTools: async (_results, api) => {
							const outcome = await requestReview(api, revision);
							return { terminate: outcome.status !== "completed" || outcome.value.choice === "stop" };
						},
					},
	});
	const runtime = createRuntime({
		models,
		store,
		engine,
		workflows: [approval],
		extensions: [extension],
		ownsStore: true,
		ownsEngine: true,
		pollIntervalMs: 5,
	});
	const parked = async () => {
		let id = "";
		await expect
			.poll(async () => {
				const records = (await engine.listRuns({ workflow: approval.name })).items;
				const waiting = records.find((record) => record.status === "suspended");
				id = waiting?.runId ?? "";
				return id;
			})
			.not.toBe("");
		return id;
	};
	return { runtime, faux, model, engine, store, parked };
}

it("reopens a durable reviewer, retains its first input, and lets queued user work win", async () => {
	const directory = mkdtempSync(join(tmpdir(), "tome-hook-review-"));
	const path = join(directory, "session.sqlite");
	let first = await fixture(path, "yield");
	try {
		first.faux.setResponses([fauxAssistantMessage("draft answer")]);
		const conversation = await first.runtime.createConversation({
			agent: { model: { provider: first.model.provider, modelId: first.model.id } },
		});
		const pending = await conversation.submit({ type: "input", content: "Review the release" });
		const childId = await first.parked();
		expect((await pending.status()).status).toBe("placed");
		expect((await conversation.snapshot()).activeRun).toBeDefined();
		const queued = await conversation.followUp("Use the queued question");
		await first.runtime.close();
		first = await fixture(path, "yield", 2);
		first.faux.setResponses([fauxAssistantMessage("approved answer")]);
		await first.runtime.workflow(childId).signal("decision", "review", { choice: "revise" });
		const resumed = await first.runtime.openConversation(conversation.id);
		const original = await first.runtime.submission(pending.id);
		const following = await first.runtime.submission(queued.id);
		expect((await expectPresent(original).wait()).status).toBe("done");
		expect((await expectPresent(following).wait()).status).toBe("done");
		assertPresent(resumed);
		await resumed.waitForIdle();
		expect(first.faux.state.callCount).toBe(1);
		expect(await first.runtime.workflow(childId).result()).toEqual({
			status: "completed",
			value: { revision: 1, choice: "revise" },
		});
		const users = (await resumed.context()).messages
			.filter((message) => message.role === "user")
			.map((message) => message.content);
		expect(users).toContain("Use the queued question");
		expect(users).not.toContain("Add verification evidence");
	} finally {
		await first.runtime.close();
		rmSync(directory, { recursive: true, force: true });
	}
});

it("reviews a yield before settling its input, then revises through the normal continuation boundary", async () => {
	const fixture_ = await fixture(":memory:", "yield");
	try {
		fixture_.faux.setResponses([fauxAssistantMessage("draft answer"), fauxAssistantMessage("approved answer")]);
		const conversation = await fixture_.runtime.createConversation({
			agent: { model: { provider: fixture_.model.provider, modelId: fixture_.model.id } },
		});
		const input = await conversation.submit({ type: "input", content: "Give evidence" });
		const child = await fixture_.parked();
		expect((await input.status()).status).toBe("placed");
		expect(fixture_.faux.state.callCount).toBe(1);
		await fixture_.runtime.workflow(child).signal("decision", "review", { choice: "revise" });
		expect((await input.wait()).status).toBe("done");
		expect(fixture_.faux.state.callCount).toBe(2);
		expect(
			(await conversation.context()).messages.some(
				(message) => message.role === "user" && message.content === "Add verification evidence",
			),
		).toBe(true);
	} finally {
		await fixture_.runtime.close();
	}
});

it("asks after each real tool round, drains steering, and stops without another model request", async () => {
	const fixture_ = await fixture(":memory:", "tools");
	try {
		fixture_.faux.setResponses([
			fauxAssistantMessage(fauxToolCall("verify_artifact", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("verify_artifact", {}), { stopReason: "toolUse" }),
			fauxAssistantMessage("must never be requested"),
		]);
		const conversation = await fixture_.runtime.createConversation({
			agent: { model: { provider: fixture_.model.provider, modelId: fixture_.model.id } },
		});
		const input = await conversation.submit({ type: "input", content: "Verify step by step" });
		const firstChild = await fixture_.parked();
		await conversation.steer("Use the signed artifact");
		await fixture_.runtime.workflow(firstChild).signal("decision", "review", { choice: "continue" });
		const secondChild = await fixture_.parked();
		expect(secondChild).not.toBe(firstChild);
		await fixture_.runtime.workflow(secondChild).signal("decision", "review", { choice: "stop" });
		expect((await input.wait()).status).toBe("done");
		expect(fixture_.faux.state.callCount).toBe(2);
		const messages = (await conversation.context()).messages;
		expect(messages.some((message) => message.role === "user" && message.content === "Use the signed artifact")).toBe(
			true,
		);
		expect(messages.filter((message) => message.role === "toolResult")).toHaveLength(2);
	} finally {
		await fixture_.runtime.close();
	}
});

it("cancels a parked reviewer when its owning conversation is aborted", async () => {
	const fixture_ = await fixture(":memory:", "yield");
	try {
		fixture_.faux.setResponses([fauxAssistantMessage("draft answer")]);
		const conversation = await fixture_.runtime.createConversation({
			agent: { model: { provider: fixture_.model.provider, modelId: fixture_.model.id } },
		});
		const input = await conversation.submit({ type: "input", content: "Review" });
		const child = await fixture_.parked();
		await conversation.abort("operator stop");
		expect((await input.wait()).status).toBe("unanswered");
		expect((await fixture_.runtime.workflow(child).result()).status).toBe("cancelled");
		expect(fixture_.faux.state.callCount).toBe(1);
	} finally {
		await fixture_.runtime.close();
	}
});
