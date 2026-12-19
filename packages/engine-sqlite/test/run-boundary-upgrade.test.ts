import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { conversationId, createRuntime, defineExtension, submissionId } from "@tome/agent";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { expect, it } from "vitest";
import { openNodeSqliteEngine } from "../src/node.ts";

type Fixture = {
	readonly provenance: { readonly version: string; readonly sourceCommit: string; readonly cut: string };
	readonly metadata: {
		readonly conversationId: number;
		readonly firstId: number;
		readonly runId: string;
		readonly queuedId?: number;
		readonly afterRunIds: readonly string[];
	};
	readonly schema: readonly { readonly sql: string }[];
	readonly tables: Readonly<Record<string, readonly Readonly<Record<string, string | number | null>>[]>>;
};

const cuts = [
	"yield-true",
	"yield-false",
	"yield-appended",
	"drain-placed",
	"drain-reset",
	"settled",
	"chained",
] as const;

for (const cut of cuts) {
	it(`resumes the rc.1 workflow fixture at ${cut} without losing committed work`, async () => {
		const fixture: Fixture = JSON.parse(
			readFileSync(new URL(`./fixtures/rc1-boundaries/${cut}.json`, import.meta.url), "utf8"),
		);
		expect(fixture.provenance).toEqual({
			package: "@tome/agent",
			version: "0.1.0-rc.1",
			sourceCommit: "0f5eabcca5394a684bd6c803a4fbdcf97bae22c0",
			cut,
		});
		const directory = mkdtempSync(join(tmpdir(), "tome-rc1-upgrade-"));
		const databasePath = join(directory, "session.sqlite");
		const db = new DatabaseSync(databasePath);
		for (const { sql } of fixture.schema) db.exec(sql);
		for (const [table, rows] of Object.entries(fixture.tables)) {
			for (const row of rows) {
				const columns = Object.keys(row);
				db.prepare(
					`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
				).run(...Object.values(row));
			}
		}
		db.close();

		const scripted = fauxProvider();
		scripted.setResponses([fauxAssistantMessage("next answer")]);
		const models = createModels();
		models.setProvider(scripted.provider);
		let yieldCalls = 0;
		const afterRunIds: string[] = [];
		const extension = defineExtension({
			name: "rc1-yield",
			hooks: {
				afterRun(summary) {
					afterRunIds.push(summary.runId);
				},
				onYield(answer) {
					yieldCalls++;
					if (
						cut === "yield-appended" &&
						answer.content.some((part) => part.type === "text" && part.text === "first answer")
					)
						return { continue: "automatic continuation" };
					return undefined;
				},
			},
		});
		const store = await openNodeSqliteStore(databasePath);
		const migratedActive = await store.getActiveRun(conversationId(fixture.metadata.conversationId));
		const engine = await openNodeSqliteEngine(databasePath, { leaseMs: 500, pollIntervalMs: 10 });
		await engine.recover({ forceReclaimAll: true });
		const runtime = createRuntime({
			models,
			store,
			engine,
			extensions: [extension],
			ownsStore: true,
			ownsEngine: true,
			pollIntervalMs: 10,
		});
		try {
			const { metadata } = fixture;
			if (cut === "settled" || cut === "chained") {
				expect(migratedActive?.pendingDispatch).toEqual({ parentRunId: metadata.runId });
			} else {
				expect(migratedActive?.pendingDispatch).toBeUndefined();
			}
			expect(metadata.afterRunIds).toEqual(cut === "settled" || cut === "chained" ? [metadata.runId] : []);
			const conv = await runtime.openConversation(conversationId(metadata.conversationId));
			const first = await runtime.submission(submissionId(metadata.firstId));
			if (!conv || !first) throw new Error("Lost rc.1 conversation/submission");
			const original = await first.wait();
			const queued =
				metadata.queuedId === undefined ? undefined : await runtime.submission(submissionId(metadata.queuedId));
			const following = await queued?.wait();
			await conv.waitForIdle();
			const outcome = await engine.waitForRun(metadata.runId);
			expect(outcome).toMatchObject({
				status: "completed",
				value: { status: cut === "drain-reset" ? "unanswered" : "done" },
			});
			expect(original.settlement).toMatchObject(
				cut === "drain-reset" ? { status: "unanswered", reason: "reset" } : { status: "done" },
			);
			if (metadata.queuedId !== undefined) expect(following).toMatchObject({ status: "done" });
			if (cut === "drain-placed") expect(following?.settlement).toEqual(original.settlement);
			if (cut === "settled" || cut === "chained") {
				expect(original.settlement).toMatchObject({ answerEntryId: 2 });
				expect(following?.settlement).not.toEqual(original.settlement);
				const children = (await engine.listRuns({ parentRunId: metadata.runId })).items;
				expect(children).toHaveLength(1);
				expect(await engine.waitForRun(expectPresent(children[0]).runId)).toMatchObject({
					status: "completed",
					value: { status: "done" },
				});
				expect(children[0]?.input).toEqual({ conversationId: conv.id });
				expect(afterRunIds).toEqual([children[0]?.runId]);
			}
			const entries = (await conv.entries({ order: "ascending" })).items;
			const users = entries.flatMap(
				(entry) =>
					entry.model?.filter((message) => message.role === "user").map((message) => message.content) ?? [],
			);
			expect(users).toEqual(
				cut === "yield-true" || cut === "yield-appended"
					? ["first", "automatic continuation"]
					: metadata.queuedId === undefined
						? ["first"]
						: cut === "drain-reset"
							? ["first", "reset context"]
							: ["first", "queued"],
			);
			expect(scripted.state.callCount).toBe(cut === "yield-false" || cut === "drain-reset" ? 0 : 1);
			expect(yieldCalls).toBe(cut === "yield-appended" ? 2 : cut === "yield-false" || cut === "drain-reset" ? 0 : 1);
			expect(await store.getActiveRun(conv.id)).toBeUndefined();
			if (cut !== "settled" && cut !== "chained")
				expect(afterRunIds).toEqual(cut === "drain-reset" ? [] : [metadata.runId]);
			const history = await engine.getRunHistory(metadata.runId);
			for (const recorded of fixture.tables.tome_engine_journal ?? []) {
				if (recorded.run_id !== metadata.runId) continue;
				expect(history.find((entry) => entry.stepKey === recorded.step_key)).toMatchObject({
					status: recorded.status,
					value: JSON.parse(String(recorded.value_json)),
					createdAt: recorded.created_at,
				});
			}
			expect(history.some((entry) => entry.stepKey === "step:settle")).toBe(true);
			expect(history.some((entry) => entry.stepKey === "step:turn:0:settle")).toBe(false);
			if (cut === "drain-reset")
				expect(history.some((entry) => entry.stepKey === "step:turn:0:on-yield")).toBe(false);
		} finally {
			await runtime.close();
			rmSync(directory, { recursive: true, force: true });
		}
	});
}

it("uses the corrected boundary protocol for new rc.2 runs", async () => {
	const scripted = fauxProvider();
	scripted.setResponses([fauxAssistantMessage("answer")]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const store = await openNodeSqliteStore(":memory:");
	const engine = await openNodeSqliteEngine(":memory:");
	const runtime = createRuntime({ models, store, engine, ownsStore: true, ownsEngine: true });
	try {
		const conv = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const first = await conv.submit({ type: "input", content: "first" });
		const settled = await first.wait();
		await conv.waitForIdle();
		if (!settled.runId) throw new Error("Missing run");
		expect((await engine.getRunRecord(settled.runId))?.input).toEqual({
			conversationId: conv.id,
			answerBoundaryVersion: 2,
		});
		await engine.waitForRun(settled.runId);
		const history = await engine.getRunHistory(settled.runId);
		expect(history.some((entry) => entry.stepKey === "step:turn:0:drain-final")).toBe(false);
		expect(history.some((entry) => entry.stepKey === "step:turn:0:settle")).toBe(true);
	} finally {
		await runtime.close();
	}
});
