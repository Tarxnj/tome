import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createRuntime, defineExtension, defineTool, SqliteConversationStore } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

const draft = "Saved while generating";
const output = "Saved while running a tool";
const answer = "Recovered answer";

async function openHost(db, store, kind, writer) {
	const scripted = fauxProvider();
	const models = createModels();
	const calls = { model: 0, tool: 0 };
	scripted.setResponses([
		writer && kind === "tool"
			? fauxAssistantMessage([fauxToolCall("report_progress", {}, { id: "call-1" })], { stopReason: "toolUse" })
			: fauxAssistantMessage(answer),
	]);
	models.setProvider({
		...scripted.provider,
		streamSimple(model, context, options) {
			calls.model++;
			if (!writer || kind !== "model") return scripted.provider.streamSimple(model, context, options);
			const partial = fauxAssistantMessage([fauxText(draft)], { stopReason: "pending" });
			return {
				async *[Symbol.asyncIterator]() {
					yield { type: "start", partial };
					yield { type: "text_delta", contentIndex: 0, delta: draft, partial };
					await new Promise(() => {});
				},
				result: () => new Promise(() => {}),
			};
		},
	});
	const tool = defineTool({
		name: "report_progress",
		description: "Report a durable progress update.",
		parameters: Type.Object({}),
		replay: "unsafe",
		async execute(_args, api) {
			calls.tool++;
			assert.ok(writer, "an interrupted unsafe tool ran a second time");
			api.output(output);
			return new Promise(() => {});
		},
	});
	const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 15, leaseMs: 600, ownsDb: false });
	const runtime = createRuntime({
		models,
		store,
		engine,
		ownsEngine: true,
		extensions: [defineExtension({ name: "fixture", tools: [tool] })],
	});
	const model = scripted.getModel();
	return { runtime, model: { provider: model.provider, modelId: model.id }, calls };
}

async function writeUntilPersisted(kind, file) {
	const db = await openNodeSqliteDatabase(file);
	const store = await SqliteConversationStore.open(db);
	const { runtime, model, calls } = await openHost(db, store, kind, true);
	const conversation = await runtime.createConversation({ agent: { model } });
	const submission = await conversation.submit({ type: "input", content: "Go" });
	const deadline = AbortSignal.timeout(10_000);
	for (;;) {
		deadline.throwIfAborted();
		const progress = await store.listProgress(conversation.id, { runId: submission.runId });
		if (progress.some((row) => hasOutput(kind, row.payload))) break;
		await delay(15);
	}
	process.send({ conversationId: conversation.id, submissionId: submission.id, runId: submission.runId, calls });
}

function hasOutput(kind, payload) {
	return (
		payload.kind === kind &&
		(kind === "tool"
			? payload.output === output
			: payload.message.content.some((part) => part.type === "text" && part.text === draft))
	);
}

async function killAndRecover(kind, file) {
	const worker = fork(new URL(import.meta.url), [kind, file], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
	const exited = once(worker, "exit");
	let ready;
	try {
		[ready] = await Promise.race([
			once(worker, "message", { signal: AbortSignal.timeout(15_000) }),
			exited.then(([status, signal]) => {
				throw new Error(`Writer exited before persisting progress (${status}, ${signal})`);
			}),
		]);
	} finally {
		worker.kill("SIGKILL");
		await exited;
	}
	const db = await openNodeSqliteDatabase(file);
	const store = await SqliteConversationStore.open(db);
	let host;
	try {
		const recovered = await store.listProgress(ready.conversationId, { runId: ready.runId });
		assert.ok(
			recovered.some((row) => hasOutput(kind, row.payload)),
			"persisted batch missing after process death",
		);
		host = await openHost(db, store, kind, false);
		const submission = await host.runtime.submission(ready.submissionId);
		const done = await submission.wait();
		assert.equal(done.status, "done");
		const conversation = await host.runtime.openConversation(ready.conversationId);
		const entries = (await conversation.entries({}, 30)).items;
		const messages = entries.flatMap((entry) => entry.model ?? []);
		assert.ok(messages.some((m) => m.role === "assistant" && m.content.some((p) => p.text === answer)));
		if (kind === "model") {
			assert.ok(
				messages.some(
					(m) => m.role === "assistant" && m.stopReason === "aborted" && m.content.some((p) => p.text === draft),
				),
			);
		} else {
			const result = messages.find((m) => m.role === "toolResult");
			assert.equal(result?.isError, true);
			assert.equal(result?.details?.partialOutput, output);
		}
		assert.deepEqual(await conversation.liveProgress(), []);
		assert.equal(ready.calls.model, 1);
		assert.equal(host.calls.model, 1);
		assert.equal(ready.calls.tool, kind === "tool" ? 1 : 0);
		assert.equal(host.calls.tool, 0);
		return { kind, recoveredBatch: true, status: done.status, writer: ready.calls, reopened: host.calls };
	} finally {
		await host?.runtime.close();
		await store.close();
		await db.close();
	}
}

if (process.send) {
	await writeUntilPersisted(process.argv[2], process.argv[3]);
} else {
	const dir = await mkdtemp(join(tmpdir(), "tome-hard-crash-"));
	const timer = setTimeout(() => {
		throw new Error("Timed out waiting for SQLite crash recovery");
	}, 40_000);
	try {
		for (const kind of ["model", "tool"]) {
			console.log("SQLite process crash", JSON.stringify(await killAndRecover(kind, join(dir, `${kind}.sqlite`))));
		}
	} finally {
		clearTimeout(timer);
		await rm(dir, { recursive: true, force: true });
	}
}
