import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { expect, it, onTestFinished, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import {
	createRuntime,
	defineAgent,
	SubagentContextState,
	entryId,
	submissionId,
	conversationId,
	AssistantEntry,
	listSubagents,
	cancelSubagents,
	type SubagentRecord,
} from "../src/index.ts";
import {
	cancelChildRequest,
	childCancellationTarget,
	delegationPredatesCall,
} from "../src/subagents/subagent-lifecycle.ts";

async function tree() {
	const models = createModels();
	const provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const runtime = createRuntime({ models });
	onTestFinished(() => runtime.close());
	const parent = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id }, cwd: "/project", thinkingLevel: "high" },
	});
	const child = await runtime.createConversation();
	const record: SubagentRecord = { id: "work", conversationId: child.id, status: "running", depth: 1, createdAt: 1 };
	const save = (...children: SubagentRecord[]) => parent.writeState(SubagentContextState, { depth: 0, children });
	return { runtime, provider, child, parent, record, save };
}

it("requires a parent for a fork and a settings override instead of a blueprint", async () => {
	const { runtime, parent } = await tree();
	const task = { forkAt: entryId(1), input: "review" };
	await expect(runtime.spawnSubagent(task)).rejects.toThrow(/requires a parent/);
	await expect(parent.spawnSubagent({ ...task, agent: defineAgent({ name: "reader" }) })).rejects.toThrow(/blueprint/);
	const result = await parent.spawnSubagent({ input: "read", inheritModel: false });
	const agent = await expectPresent(await result.conversation()).agent();
	expect(agent.model).toBeUndefined();
	expect(agent.thinkingLevel).not.toBe("high");
	expect(agent.cwd).toBe("/project");
	await expect(result.wait()).resolves.toMatchObject({ status: "failed", error: "No model is configured" });
});

it.each(["retry", "continuation"])(
	"restores the final failed response after a %s in the same child run",
	async (mode) => {
		const { parent, provider, runtime, save } = await tree();
		provider.setResponses([
			mode === "retry"
				? fauxAssistantMessage("First attempt", { stopReason: "error", errorMessage: "Service unavailable" })
				: fauxAssistantMessage("First draft"),
			fauxAssistantMessage("Last attempt", { stopReason: "error", errorMessage: "Cannot finish" }),
			fauxAssistantMessage("Unrelated reply"),
		]);
		const handle = await parent.spawnSubagent({
			input: "Write",
			agent: defineAgent({ name: "writer", hooks: { onYield: () => ({ continue: "Revise" }) } }),
		});
		const expected = { status: "failed", answerText: "Last attempt", error: "Cannot finish", turns: 2 };
		expect.soft(await handle.wait()).toMatchObject(expected);
		const chat = expectPresent(await handle.conversation());
		if (mode === "retry") {
			await runtime.store.appendEntries(chat.id, [
				{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Unattributed reply")] },
			]);
		} else {
			await chat.configure({ allowedExtensions: [] });
			await chat.prompt("Another task");
		}
		const saved = expectPresent((await parent.subagents())[0]);
		const { answerText, error, turns, ...record } = saved;
		await save({ ...record, status: "running" });
		expect(await parent.subagents()).toMatchObject([expected]);
	},
);

it("only counts responses belonging to the child after a fork", async () => {
	const { runtime, parent, record, save } = await tree();
	const [answer] = await runtime.store.appendEntries(parent.id, [
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("parent")] },
	]);
	const fork = await parent.fork(expectPresent(answer).id);
	await runtime.store.appendEntries(fork.id, [{ kind: AssistantEntry.kind }]);
	await save({ ...record, conversationId: fork.id });
	const list = await listSubagents(runtime, parent);
	expect(list).toMatchObject([{ status: "failed", turns: 1 }]);
	expect(list[0]?.answerText).toBeUndefined();
	expect(await delegationPredatesCall(runtime.store, parent.id, "old", "key", entryId(100), context)).toBe(false);
});

it.each(["error", "aborted"] as const)("reports an %s outcome without a provider explanation", async (stopReason) => {
	const { runtime, child, save, record, parent } = await tree();
	await runtime.store.appendEntries(child.id, [
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("", { stopReason })] },
	]);
	await save(record);
	const result = await parent.subagents();
	expect(result).toMatchObject([
		{
			status: stopReason === "error" ? "failed" : "cancelled",
			error: stopReason === "error" ? "Subagent failed" : "Cancelled",
		},
	]);
});

it("does not overwrite a saved answer with a failed retry", async () => {
	const { parent, provider } = await tree();
	provider.setResponses([fauxAssistantMessage("Done")]);
	const task = { input: "Do once", idempotencyKey: "same" };
	await (await parent.spawnSubagent(task)).wait();
	const previous = await parent.subagents();
	await expect(
		parent.spawnSubagent({
			...task,
			async prepareConversation(chat) {
				vi.spyOn(chat, "submit").mockRejectedValueOnce(new Error("offline"));
			},
		}),
	).rejects.toThrow("offline");
	expect(await parent.subagents()).toEqual(previous);
});

it("does not abort work by an expired or unowned admission receipt", async () => {
	const { runtime, parent, child, record, save } = await tree();
	const abort = vi.spyOn(child, "abort");
	const pending = { ...record, admissionPending: true as const };
	expect(await cancelChildRequest(runtime, child, pending, "stop", context)).toBe(false);
	const claimed = { ...pending, parentConversationId: parent.id };
	expect(await childCancellationTarget(runtime.store, claimed, "stop", context)).toBeUndefined();
	const active = { ...record, submissionId: submissionId(8) };
	await save(active);
	expect(await childCancellationTarget(runtime.store, claimed, "stop", context)).toEqual(active);
	await save({ ...record, conversationId: conversationId(2100) });
	expect(await cancelSubagents(runtime, parent)).toBe(0);
	expect(abort).not.toHaveBeenCalled();
});

it("checks a missing, unassigned or replaced run again before cancellation", async () => {
	const { runtime, parent, child, record, save } = await tree();
	const current = await runtime.store.admitSubmission(
		child.id,
		{ type: "input", content: "Continue" },
		{ now: 1, runIdFactory: () => "new" },
	);
	const active = { ...record, runId: "new" };
	await save(active);
	expect(await parent.subagents()).toMatchObject([{ status: "running" }]);
	const target = { ...record, submissionId: current.submission.id };
	const abort = vi.spyOn(child, "abort");
	const cancel = (item: SubagentRecord) => cancelChildRequest(runtime, child, item, "cancel", context);
	expect(await cancel({ ...target, runId: "earlier" })).toBe(false);
	expect(await cancel({ ...record, runId: "earlier" })).toBe(false);
	const { runId, ...unassigned } = current.submission;
	const read = vi.spyOn(runtime.store, "getSubmission");
	read.mockResolvedValueOnce(unassigned);
	expect(await cancel(target)).toBe(false);
	read.mockResolvedValueOnce({ ...unassigned, status: "queued" });
	vi.spyOn(runtime, "submission").mockResolvedValueOnce(undefined);
	expect(await cancel(target)).toBe(false);
	expect(abort).not.toHaveBeenCalled();
});

it("stops a retry before submission when the original child was cancelled during admission", async () => {
	const { parent, provider, runtime } = await tree();
	const request = { input: "Review", idempotencyKey: "review" };
	vi.spyOn(runtime.store, "admitSubmission").mockRejectedValueOnce(new Error("offline"));
	await expect(parent.spawnSubagent(request)).rejects.toThrow("offline");
	const first = expectPresent((await parent.subagents())[0]);
	const { error, ...saved } = first;
	await parent.writeState(SubagentContextState, { depth: 0, children: [{ ...saved, status: "cancelled" }] });
	const admit = vi.spyOn(runtime.store, "admitSubmission").mockClear();
	provider.setResponses([fauxAssistantMessage("unexpected")]);
	await expect(parent.spawnSubagent(request)).rejects.toMatchObject({ name: "AbortError" });
	expect(admit).not.toHaveBeenCalled();
	expect(provider.state.callCount).toBe(0);
});

it("repairs one pending receipt without disturbing an already completed sibling", async () => {
	const { parent, runtime, provider } = await tree();
	const finish = Promise.withResolvers<void>();
	provider.setResponses([
		fauxAssistantMessage("First answer"),
		async () => {
			await finish.promise;
			return fauxAssistantMessage("Second answer");
		},
	]);
	try {
		await (await parent.spawnSubagent({ id: "done", input: "One" })).wait();
		const save = parent.updateState;
		vi.spyOn(parent, "updateState").mockImplementationOnce(save).mockRejectedValueOnce(new Error("lost receipt"));
		await expect(parent.spawnSubagent({ id: "next", input: "Two" })).rejects.toThrow("lost receipt");
		const children = await parent.subagents();
		expect(children).toMatchObject([
			{ status: "completed", answerText: "First answer" },
			{ status: "running", submissionId: expect.any(Number) },
		]);
		const next = expectPresent(await runtime.openConversation(expectPresent(children[1]).conversationId));
		finish.resolve();
		await next.waitForIdle();
		expect(await parent.subagents()).toMatchObject([
			{ status: "completed", answerText: "First answer" },
			{ status: "completed", answerText: "Second answer" },
		]);
	} finally {
		finish.resolve();
	}
});
