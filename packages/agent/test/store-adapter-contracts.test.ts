import { expect, it } from "vitest";
import { conversationId, entryId, submissionId, MemoryConversationStore } from "../src/index.ts";
import {
	readForkHistory,
	duplicateAdmission,
	isStaleWrite,
	isStaleWriteTx,
	validateSubmissionDraft,
	planQueuedInputs,
	admitNewSubmission,
	submissionFields,
} from "../src/store/submission-admission.ts";

it.each([null, -1, Number.MAX_SAFE_INTEGER + 1])(
	"rejects an invalid fork sequence (%s) before reading parent data",
	async (sequence) => {
		const start = conversationId(2);
		const seen: number[] = [];
		await expect(
			readForkHistory(start, async (id) => {
				seen.push(id);
				return { parentId: 1, boundaryId: 3, ownerId: 1, sequence };
			}),
		).rejects.toThrow(/fork entry/);
		expect(seen).toEqual([start]);
	},
);

it("defaults custom write checks to placement and fails closed without an edit reader", async () => {
	const draft = { type: "write", entry: { kind: "summary", head: entryId(1) }, summaryTail: entryId(2) } as const;
	validateSubmissionDraft(draft);
	expect(isStaleWrite(draft, { id: entryId(3), head: entryId(2) })).toBe(true);
	await expect(isStaleWriteTx({ head: async () => undefined }, draft)).rejects.toThrow(/cannot check edits/);
});

it("recovers an adapter request and only withdraws queued inputs after failure", () => {
	const base = submissionFields(submissionId(1), conversationId(1), { type: "input", content: "saved" }, 1);
	const input = { ...base, status: "queued" } as const;
	expect(duplicateAdmission(input, {})).toMatchObject({ action: "queued", duplicate: true, submission: input });
	const write = {
		...submissionFields(submissionId(2), conversationId(1), { type: "write", entry: { kind: "saved" } }, 1),
		status: "queued",
	} as const;
	expect(
		planQueuedInputs([input, write], {
			now: 2,
			runId: "turn",
			settlement: { status: "unanswered", reason: "aborted" },
			afterFailedRun: "drain",
		}).withdrawn,
	).toMatchObject([{ id: input.id }]);
});

it("ignores a pending continuation when a store already has an input to dispatch", async () => {
	const id = conversationId(1);
	const after = { ...submissionFields(submissionId(1), id, { type: "continue" }, 1), status: "queued" } as const;
	const result = await admitNewSubmission({
		id: submissionId(2),
		conversationId: id,
		draft: { type: "input", content: "next" },
		active: undefined,
		now: 2,
		allocateRunId: "afterInput",
		runIdFactory: () => "next",
		queued: async () => [after],
		head: async () => undefined,
		append: async (draft) => ({ kind: draft.kind, conversationId: id, id: entryId(1), seq: 1, timestamp: 2 }),
		insert: async () => {},
		update: async () => {},
		activate: async () => {},
	});
	expect(result).toMatchObject({ action: "start_run", submission: { id: 2, status: "placed" } });
});

it("separates missing conversations, invisible entries and repeated state requests", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		await expect(store.listStateNamespaces(conversationId(77))).rejects.toThrow(/does not exist/);
		await expect(store.getState(id, "key", { atEntryId: entryId(2) })).rejects.toThrow(/not visible/);
		await store.putState(id, "key", "first", { idempotencyKey: "one" });
		await store.putState(id, "key", "second", { idempotencyKey: "one" });
		expect(await store.getState(id, "key")).toBe("first");
	} finally {
		await store.close();
	}
});
