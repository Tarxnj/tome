import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createRuntime,
	defineAgent,
	defineEngineFactory,
	type DurableEngine,
	InProcessEngine,
	SqliteConversationStore,
} from "@tome/agent";
import { contentText, createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

type AuditEngineOptions = {
	readonly base?: DurableEngine;
	readonly onEvent: (event: string) => void;
};

const auditEngineFactory = defineEngineFactory<AuditEngineOptions>({
	name: "custom-audit-engine",
	create({ base = new InProcessEngine(), onEvent }) {
		const inner: DurableEngine = base;
		return {
			...(inner.buffersSignals === undefined ? {} : { buffersSignals: inner.buffersSignals }),
			...(inner.validatesSignals === undefined ? {} : { validatesSignals: inner.validatesSignals }),
			...(inner.supportsSignalBufferCallback && { supportsSignalBufferCallback: true }),
			...(inner.durableStartIds === undefined ? {} : { durableStartIds: inner.durableStartIds }),
			register(definitions) {
				onEvent(`register:${definitions.workflows.map((w) => w.name).join(",")}`);
				inner.register(definitions);
			},
			async startRun(options) {
				onEvent(`startRun:${options.workflow}:${options.runId}`);
				return inner.startRun(options);
			},
			async sendSignal(options) {
				onEvent(`sendSignal:${options.signal}:${options.key}`);
				return inner.sendSignal(options);
			},
			getRun: (runId) => inner.getRun(runId),
			waitForRun: (runId, signal) => inner.waitForRun(runId, signal),
			cancelRun: (runId, reason) => {
				onEvent(`cancelRun:${runId}`);
				return inner.cancelRun(runId, reason);
			},
			close: () => {
				onEvent("close");
				return inner.close();
			},
		};
	},
});

const scripted = fauxProvider();
const expected = "The review is complete.";
scripted.setResponses([fauxAssistantMessage(expected), fauxAssistantMessage(expected)]);
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();
const agent = defineAgent({ name: "reviewer", model: { provider: model.provider, modelId: model.id } });

async function checkReply(runtime: ReturnType<typeof createRuntime>) {
	try {
		const result = await runtime.run(agent, "Confirm the review.");
		assert.equal(result.submission.status, "done");
		assert.equal(contentText(result.answer?.content ?? []), expected);
		return result.conversation.id;
	} finally {
		await runtime.close();
	}
}

await checkReply(createRuntime({ models }));
console.log("In process — reply verified");

const directory = await mkdtemp(join(tmpdir(), "tome-custom-engine-"));
const path = join(directory, "app.sqlite");
try {
	const events: string[] = [];
	const db = await openNodeSqliteDatabase(path);
	const store = await SqliteConversationStore.open(db);
	const base = await SqliteDurableEngine.open(db, { ownsDb: false });
	const engine = await auditEngineFactory.create({ base, onEvent: (event) => events.push(event) });
	assert.equal(engine.durableStartIds, true);
	assert.equal(engine.buffersSignals, base.buffersSignals);
	assert.equal(engine.validatesSignals, base.validatesSignals);
	const conversationId = await checkReply(
		createRuntime({ models, engine, store, ownsEngine: true, ownsStore: true }),
	).finally(() => db.close());
	assert(events.some((event) => event.startsWith("startRun:")));
	assert(events.includes("close"));
	console.log("SQLite factory — same reply verified");

	const reopened = await openNodeSqliteDatabase(path);
	try {
		const saved = await SqliteConversationStore.open(reopened);
		const worker = await SqliteDurableEngine.open(reopened, { ownsDb: false });
		const runtime = createRuntime({ models, store: saved, engine: worker, ownsEngine: true, ownsStore: true });
		try {
			assert(await runtime.openConversation(conversationId));
			console.log("SQLite — conversation reopened");
		} finally {
			await runtime.close();
		}
	} finally {
		await reopened.close();
	}
} finally {
	await rm(directory, { recursive: true, force: true });
}
