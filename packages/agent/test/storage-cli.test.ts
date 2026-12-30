import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import { expect, test, vi } from "vitest";
import { runCli } from "../src/cli.ts";
import { SqliteConversationStore } from "../src/store/sqlite/conversation-store.ts";

test("backups preserve a database and imports can restore a selected conversation twice", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-cli-"));
	const source = join(dir, "source.sqlite"),
		backup = join(dir, "backup.sqlite"),
		destination = join(dir, "restored.sqlite"),
		archive = join(dir, "chat.jsonl");
	const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
	async function run(...args: string[]) {
		output.mockClear();
		expect(await runCli(args)).toBe(0);
		return output.mock.calls.map(([line]) => String(line)).join("");
	}
	try {
		expect(await run("--help")).toContain("backup");
		const db = await openNodeSqliteDatabase(source);
		const store = await SqliteConversationStore.open(db);
		const chat = await store.createConversation();
		await store.putState(chat.id, "theme", { color: "blue" });
		await store.createConversation();
		await store.close();
		const engine = await SqliteDurableEngine.open(db, { worker: false });
		try {
			engine.register({
				workflows: [
					{
						name: "report",
						async run() {
							return "done";
						},
					},
				],
				activities: {},
			});
			await engine.createSchedule({
				scheduleId: "report",
				workflow: "report",
				input: null,
				spec: { kind: "cron", expression: "0 9 * * *" },
			});
			await engine.startRun({ runId: "queued", workflow: "report", input: null });
		} finally {
			await engine.close();
			await db.close();
		}
		await run("backup", source, backup);
		await run("backup", source, backup, "--overwrite", "--no-verify");
		await expect(run("export", backup, "--out", "")).rejects.toThrow(/Missing value for --out/);
		expect(output).not.toHaveBeenCalled();
		expect(
			JSON.parse(
				await run("inspect", backup, "--json", "--store-prefix", "tome_", "--engine-prefix", "tome_engine_"),
			),
		).toMatchObject({ conversations: 2, schedules: 1, engineRunsByStatus: { queued: 1 } });
		expect(
			JSON.parse(await run("export", backup, "--pretty", "--prefix", "tome_", "--format", "json")).conversations,
		).toHaveLength(2);
		await run("export", backup, "--out", archive, "--format", "jsonl", "--conversation", String(chat.id));
		expect(await readFile(archive, "utf8")).toContain("blue");
		await run("import", destination, archive, "--prefix", "restore", "--table-prefix", "tome_");
		await run("import", destination, archive, "--prefix", "restore", "--no-verify");
		expect(await run("inspect", destination)).toContain("Conversations: 1");
		await run("import", destination, archive);
		await run("import", destination, archive);
		expect(JSON.parse(await run("inspect", destination, "--json", "--store-prefix", "unused_"))).toMatchObject({
			conversations: 0,
			activeRuns: 0,
			progressCheckpoints: 0,
			entries: 0,
		});
		expect(JSON.parse(await run("inspect", destination, "--json", "--store-prefix", "TOME_"))).toMatchObject({
			conversations: 2,
		});
		expect(JSON.parse(await run("inspect", backup, "--json", "--engine-prefix", "Tome_Engine_"))).toMatchObject({
			schedules: 1,
			engineRunsByStatus: { queued: 1 },
		});
	} finally {
		output.mockRestore();
		await rm(dir, { recursive: true, force: true });
	}
});

test.each([
	"invalid",
	"backup",
	"backup --unknown",
	"export",
	"export --unknown",
	"export --conversation -3",
	"export --format csv",
	"export --out",
	"import",
	"import --unknown",
	"inspect",
	"inspect --unknown",
])("rejects invalid CLI input %s", async (command) => {
	await expect(runCli(command.split(" "))).rejects.toThrow(/usage|unknown|invalid|requires|missing|expected/i);
});
