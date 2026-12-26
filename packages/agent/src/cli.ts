import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { validateSqliteSchemaPrefix } from "@tome/spine/sqlite";
import { backupNodeSqliteDatabase, openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import {
	exportConversationStore,
	importConversationStore,
	parseStoreArchive,
	serializeStoreArchive,
	serializeStoreArchiveJsonl,
} from "./store/archive.ts";
import { SqliteConversationStore } from "./store/sqlite/conversation-store.ts";
import { conversationId as parseConversationId, type ConversationId } from "./conversations/record-ids.ts";

const HELP = `Usage: tome-store <command> [options]

Commands:
  backup <source.sqlite> <dest.sqlite>   Create a consistent SQLite snapshot (VACUUM INTO + integrity check)
    --overwrite                          Replace destination if it already exists
    --no-verify                          Skip PRAGMA integrity_check on the backup

  export <source.sqlite>                 Export conversations, entries, state, and usage
    --out <file>                         Write archive to a new file (defaults to stdout)
    --format <json|jsonl>                Archive format (default: json)
    --pretty                             Pretty-print JSON output
    --conversation <id>                  Export only a specific conversation ID (repeatable)
    --prefix <table_prefix>              SQLite store table prefix (default: tome_)

  import <dest.sqlite> <archive>         Import a tome store JSON/JSONL archive idempotently
    --prefix <idempotency_prefix>        Override idempotency prefix (default: archive checksum)
    --table-prefix <table_prefix>        SQLite store table prefix (default: tome_)
    --no-verify                          Skip archive SHA-256 checksum verification

  inspect <db.sqlite>                    Inspect conversations, active runs, engine runs, and schedules
    --json                               Output machine-readable JSON
    --store-prefix <prefix>              SQLite store table prefix (default: tome_)
    --engine-prefix <prefix>             SQLite engine table prefix (default: tome_engine_)

  help, --help, -h                       Show this help text
`;

function nextFlagValue(args: Iterator<string>, flag: string): string {
	const next = args.next();
	if (next.done || next.value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
	return next.value;
}

export async function runCli(argv: readonly string[]): Promise<number> {
	const [command, ...rest] = argv;
	if (!command || command === "help" || command === "--help" || command === "-h") {
		process.stdout.write(HELP);
		return 0;
	}

	if (command === "backup") {
		let overwrite = false;
		let verifyIntegrity = true;
		const positional: string[] = [];
		for (const arg of rest) {
			if (arg === "--overwrite") overwrite = true;
			else if (arg === "--no-verify") verifyIntegrity = false;
			else if (arg.startsWith("-")) throw new Error(`Unknown backup flag: ${arg}`);
			else positional.push(arg);
		}
		const [source, destination] = positional;
		if (source === undefined || destination === undefined || positional.length !== 2) {
			throw new Error("Usage: tome-store backup <source.sqlite> <dest.sqlite> [--overwrite] [--no-verify]");
		}
		const result = await backupNodeSqliteDatabase(source, destination, { overwrite, verifyIntegrity });
		process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
		return 0;
	}

	if (command === "export") {
		let outPath: string | undefined;
		let format: "json" | "jsonl" = "json";
		let pretty = false;
		let tablePrefix = "tome_";
		const conversationIds: ConversationId[] = [];
		const positional: string[] = [];
		const args = rest.values();
		for (const arg of args) {
			if (arg === "--out") {
				outPath = nextFlagValue(args, arg);
			} else if (arg === "--format") {
				const value = nextFlagValue(args, arg);
				if (value !== "json" && value !== "jsonl") throw new Error(`Invalid format "${value}" (use json or jsonl)`);
				format = value;
			} else if (arg === "--pretty") {
				pretty = true;
			} else if (arg === "--prefix") {
				tablePrefix = nextFlagValue(args, arg);
			} else if (arg === "--conversation") {
				const raw = Number(nextFlagValue(args, arg));
				if (!Number.isSafeInteger(raw) || raw < 1) throw new Error(`Invalid conversation ID: ${raw}`);
				conversationIds.push(parseConversationId(raw));
			} else if (arg.startsWith("-")) {
				throw new Error(`Unknown export flag: ${arg}`);
			} else {
				positional.push(arg);
			}
		}
		const [source] = positional;
		if (source === undefined || positional.length !== 1) {
			throw new Error(
				"Usage: tome-store export <source.sqlite> [--out <file>] [--format json|jsonl] [--conversation <id>]",
			);
		}
		const db = await openNodeSqliteDatabase(source, { mode: "read-only" });
		try {
			const store = await SqliteConversationStore.open(db, { prefix: tablePrefix, readOnly: true });
			try {
				const archive = await exportConversationStore(store, {
					...(conversationIds.length > 0 ? { conversationIds } : {}),
				});
				const payload =
					format === "jsonl"
						? serializeStoreArchiveJsonl(archive)
						: `${serializeStoreArchive(archive, { pretty })}\n`;
				if (outPath) {
					await writeFile(resolve(outPath), payload, { encoding: "utf8", mode: 0o600, flag: "wx" });
					process.stdout.write(
						`${JSON.stringify({ out: resolve(outPath), conversations: archive.conversations.length, checksum: archive.checksum })}\n`,
					);
				} else {
					process.stdout.write(payload);
				}
			} finally {
				await store.close();
			}
		} finally {
			await db.close();
		}
		return 0;
	}

	if (command === "import") {
		let idempotencyPrefix: string | undefined;
		let tablePrefix = "tome_";
		let verifyChecksum = true;
		const positional: string[] = [];
		const args = rest.values();
		for (const arg of args) {
			if (arg === "--prefix") {
				idempotencyPrefix = nextFlagValue(args, arg);
			} else if (arg === "--table-prefix") {
				tablePrefix = nextFlagValue(args, arg);
			} else if (arg === "--no-verify") {
				verifyChecksum = false;
			} else if (arg.startsWith("-")) {
				throw new Error(`Unknown import flag: ${arg}`);
			} else {
				positional.push(arg);
			}
		}
		const [destination, archivePath] = positional;
		if (destination === undefined || archivePath === undefined || positional.length !== 2) {
			throw new Error("Usage: tome-store import <dest.sqlite> <archive> [--prefix <key>] [--no-verify]");
		}
		const raw = await readFile(resolve(archivePath), "utf8");
		const archive = parseStoreArchive(raw);
		const db = await openNodeSqliteDatabase(destination);
		try {
			const store = await SqliteConversationStore.open(db, { prefix: tablePrefix });
			try {
				const result = await importConversationStore(store, archive, {
					...(idempotencyPrefix === undefined ? {} : { idempotencyPrefix }),
					verifyChecksum,
				});
				process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
			} finally {
				await store.close();
			}
		} finally {
			await db.close();
		}
		return 0;
	}

	if (command === "inspect") {
		let asJson = false;
		let storePrefix = "tome_";
		let enginePrefix = "tome_engine_";
		const positional: string[] = [];
		const args = rest.values();
		for (const arg of args) {
			if (arg === "--json") asJson = true;
			else if (arg === "--store-prefix") {
				storePrefix = nextFlagValue(args, arg);
			} else if (arg === "--engine-prefix") {
				enginePrefix = nextFlagValue(args, arg);
			} else if (arg.startsWith("-")) throw new Error(`Unknown inspect flag: ${arg}`);
			else positional.push(arg);
		}
		const [source] = positional;
		if (source === undefined || positional.length !== 1) {
			throw new Error("Usage: tome-store inspect <db.sqlite> [--json]");
		}
		validateSqliteSchemaPrefix(storePrefix);
		validateSqliteSchemaPrefix(enginePrefix);
		const db = await openNodeSqliteDatabase(source, { mode: "read-only" });
		try {
			const tables = new Set(
				(await db.all<{ readonly name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map(
					(r) => r.name,
				),
			);
			const summary: {
				path: string;
				conversations: number;
				entries: number;
				activeRuns: number;
				progressCheckpoints: number;
				engineRunsByStatus: Record<string, number>;
				schedules: number;
			} = {
				path: resolve(source),
				conversations: 0,
				entries: 0,
				activeRuns: 0,
				progressCheckpoints: 0,
				engineRunsByStatus: {},
				schedules: 0,
			};
			if (tables.has(`${storePrefix}conversations`)) {
				summary.conversations =
					(await db.get<{ readonly c: number }>(`SELECT COUNT(*) AS c FROM ${storePrefix}conversations`))?.c ?? 0;
				summary.activeRuns =
					(
						await db.get<{ readonly c: number }>(
							`SELECT COUNT(*) AS c FROM ${storePrefix}conversations WHERE active_run_json IS NOT NULL`,
						)
					)?.c ?? 0;
			}
			if (tables.has(`${storePrefix}entries`)) {
				summary.entries =
					(await db.get<{ readonly c: number }>(`SELECT COUNT(*) AS c FROM ${storePrefix}entries`))?.c ?? 0;
			}
			if (tables.has(`${storePrefix}progress`)) {
				summary.progressCheckpoints =
					(await db.get<{ readonly c: number }>(`SELECT COUNT(*) AS c FROM ${storePrefix}progress`))?.c ?? 0;
			}
			if (tables.has(`${enginePrefix}runs`)) {
				const rows = await db.all<{ readonly status: string; readonly c: number }>(
					`SELECT status, COUNT(*) AS c FROM ${enginePrefix}runs GROUP BY status ORDER BY status ASC`,
				);
				for (const row of rows) summary.engineRunsByStatus[row.status] = row.c;
			}
			if (tables.has(`${enginePrefix}schedules`)) {
				summary.schedules =
					(await db.get<{ readonly c: number }>(`SELECT COUNT(*) AS c FROM ${enginePrefix}schedules`))?.c ?? 0;
			}
			if (asJson) {
				process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
			} else {
				process.stdout.write(
					`${[
						`Database: ${summary.path}`,
						`Conversations: ${summary.conversations} (active runs: ${summary.activeRuns})`,
						`Entries: ${summary.entries}`,
						`Progress checkpoints: ${summary.progressCheckpoints}`,
						`Engine runs: ${JSON.stringify(summary.engineRunsByStatus)}`,
						`Schedules: ${summary.schedules}`,
					].join("\n")}\n`,
				);
			}
		} finally {
			await db.close();
		}
		return 0;
	}

	throw new Error(`Unknown command: ${command}. Run "tome-store --help" for usage.`);
}
