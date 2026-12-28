import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NodeExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT, withCancel } from "@tome/spine/context";
import { expect, it } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { remoteSearch } from "../server/remote-workspace.js";

it.skipIf(process.platform === "win32")(
	"reports that a remote filename or text result limit stopped the search",
	async () => {
		const { dataDir } = await startServer();
		const root = join(dataDir, "studio");
		mkdirSync(root);
		for (const name of ["north.txt", "south.txt"]) writeFileSync(join(root, name), "marker");
		const env = new NodeExecutionEnv({ cwd: root });
		try {
			for (const term of ["*.txt", /marker/]) {
				const result = await remoteSearch(env, root, 1, term, BACKGROUND_CONTEXT);
				expect(result.details.count).toBe(1);
				expect(result.output[0]?.text).toContain("Search incomplete");
				const full = await remoteSearch(env, root, 10, term, BACKGROUND_CONTEXT);
				expect(full.details.count).toBe(2);
				expect(full.output[0]?.text).not.toContain("Search incomplete");
				const exact = await remoteSearch(env, root, 2, term, BACKGROUND_CONTEXT);
				expect(exact.details.count).toBe(2);
				expect(exact.output[0]?.text).not.toContain("Search incomplete");
			}
		} finally {
			await env.cleanup();
		}
	},
);

it.skipIf(process.platform === "win32")("reports a remote line limit inside the requested file", async () => {
	const { dataDir } = await startServer();
	const file = join(dataDir, "report.txt");
	writeFileSync(file, "marker one\nmarker two");
	const env = new NodeExecutionEnv({ cwd: dataDir });
	try {
		const result = await remoteSearch(env, file, 1, /marker/, BACKGROUND_CONTEXT);
		expect(result.details.count).toBe(1);
		expect(result.output[0]?.text).toContain("Search incomplete");
		const exact = await remoteSearch(env, file, 2, /marker/, BACKGROUND_CONTEXT);
		expect(exact.details.count).toBe(2);
		expect(exact.output[0]?.text).not.toContain("Search incomplete");
		expect((await remoteSearch(env, file, 10, /missing/, BACKGROUND_CONTEXT)).output[0]?.text).toBe("No matches.");
	} finally {
		await env.cleanup();
	}
});

it.skipIf(process.platform === "win32")("bounds and cancels remote pattern matching", async () => {
	const { dataDir } = await startServer();
	const file = join(dataDir, "report.txt");
	writeFileSync(file, `${"a".repeat(100_000)}X`);
	const env = new NodeExecutionEnv({ cwd: dataDir });
	try {
		const result = await remoteSearch(env, file, 1, /(a|aa)+$/, BACKGROUND_CONTEXT);
		expect(result.output[0]?.text).toContain("Search incomplete");
		expect(result.output[0]?.text).toContain("pattern exceeded the one second matching limit");
		const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
		const reason = Error("Search cancelled");
		const timer = setTimeout(() => cancel(reason), 50);
		try {
			await expect(remoteSearch(env, file, 1, /(a|aa)+$/, context)).rejects.toBe(reason);
		} finally {
			clearTimeout(timer);
		}
	} finally {
		await env.cleanup();
	}
});
