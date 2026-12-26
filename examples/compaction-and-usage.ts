import assert from "node:assert/strict";
import { CompactionEntry, ConversationTranscript, createRuntime } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";

const scripted = fauxProvider();
scripted.setResponses([
	fauxAssistantMessage([fauxText("Decision 1: use SQLite for single-node durability.")]),
	fauxAssistantMessage([fauxText("Decision 2: keep workflows free of direct I/O.")]),
	fauxAssistantMessage([fauxText("Decision 3: expose snapshot reconnect endpoints.")]),
	fauxAssistantMessage([fauxText("Summary: SQLite durability, pure workflows, snapshot reconnect.")]),
	fauxAssistantMessage([fauxText("Ready to continue from the compacted summary.")]),
]);

const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const runtime = createRuntime({ models });
try {
	const conv = await runtime.createConversation({
		agent: {
			model: { provider: model.provider, modelId: model.id },
			compaction: { keepRecentTokens: 1 },
		},
	});

	await conv.prompt("Let's pick a local durable database.");
	await conv.prompt("How should workflows stay replay-safe?");
	await conv.prompt("How should UI clients reconnect?");

	const compacted = await conv.compact("Preserve all numbered architecture decisions.");
	assert.equal(compacted.status, "completed");
	assert.equal(compacted.value.status, "compacted");

	const initialSnap = await conv.snapshot({ limit: 3 });
	assert.ok(initialSnap.entries.length > 0);
	assert.ok(initialSnap.before !== undefined);

	const transcript = new ConversationTranscript((q, lim, ctx) => conv.entries(q, lim, undefined, ctx), {
		pageSize: 3,
	});
	const view1 = transcript.merge(initialSnap);
	assert.equal(view1.items[0]?.kind, "earlier");

	const viewEarlier = await transcript.loadEarlier(BACKGROUND_CONTEXT);
	const earlierEntries = viewEarlier.items.filter((item) => item.kind === "entry");
	assert.ok(earlierEntries.some((row) => CompactionEntry.is(row.entry)));

	const lastEntry = initialSnap.entries.at(-1);
	assert.ok(lastEntry);
	const lastSeen = lastEntry.id;
	await conv.prompt("Continue from our summary.");
	const deltaSnap = await conv.snapshot({ after: lastSeen, limit: 10 });
	assert.ok(deltaSnap.entries.length >= 2);
	assert.equal(deltaSnap.hasMore, false);

	const viewFinal = transcript.merge(deltaSnap);
	const finalEntries = viewFinal.items.filter((item) => item.kind === "entry");
	assert.equal(finalEntries.length, earlierEntries.length + deltaSnap.entries.length);
	assert.equal(new Set(finalEntries.map((row) => row.entry.id)).size, finalEntries.length);

	const usage = await conv.usage();
	const totalUsage = await runtime.usage();
	assert.ok(Object.keys(usage.models).length > 0);
	assert.deepEqual(totalUsage, usage);

	console.log("Compaction outcome:", compacted.value);
	console.log("Transcript entries after loadEarlier + delta merge:", finalEntries.length);
	console.log("Tracked models in usage:", Object.keys(usage.models));
} finally {
	await runtime.close();
}
