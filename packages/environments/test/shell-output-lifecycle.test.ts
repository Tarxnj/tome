import { expectPresent } from "../../../test/expect-present.ts";
import { writeFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/spine/context";
import { afterEach, expect, test, vi } from "vitest";
import { err, FileError, getOrThrow, ok } from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});
async function fixture(shellEnv?: NodeJS.ProcessEnv) {
	const cwd = await mkdtemp(join(tmpdir(), "tome-shell-output-"));
	const env = new NodeExecutionEnv({ cwd, ...(shellEnv !== undefined && { shellEnv }) });
	return {
		env,
		cwd,
		async [Symbol.asyncDispose]() {
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		},
	};
}

test.each(["\n", "one\n", "one\n\n"])("a trailing newline counts only complete output lines: %j", async (text) => {
	await using app = await fixture();
	let output = "";
	const result = getOrThrow(
		await app.env.exec(
			[process.execPath, "-e", `process.stdout.write(${JSON.stringify(text)})`],
			{
				spill: { afterBytes: 1024, afterLines: 1 },
				onOutput(chunk) {
					output += chunk;
				},
			},
			context,
		),
	);
	expect(result.exitCode).toBe(0);
	expect(output).toBe(text);
	if (text === "one\n\n") {
		expect(result.spillPath).toBeTypeOf("string");
		expect(await readFile(expectPresent(result.spillPath), "utf8")).toBe(text);
	} else expect(result.spillPath).toBeUndefined();
});

test("flushes both streams while the command is waiting for its output to reach the host", async () => {
	await using app = await fixture();
	const received = new Set<string>();
	const command = `
		const fs = require('node:fs');
		process.stdout.write('ready');
		process.stderr.write('warning');
		const timer = setInterval(() => {
			if (fs.existsSync('received')) clearInterval(timer);
		}, 10);
	`;
	const result = await app.env.exec(
		[process.execPath, "-e", command],
		{
			timeout: 3,
			window: { maxBytes: 1024, maxLines: 10, minIntervalMs: 10, bytesPerSecond: 1024 },
			onOutput(text) {
				received.add(text);
				if (received.has("ready") && received.has("warning")) writeFileSync(join(app.cwd, "received"), "");
			},
		},
		context,
	);
	expect(getOrThrow(result).exitCode).toBe(0);
	expect(received).toEqual(new Set(["ready", "warning"]));
});

test.each([false, true])("inheritEnv=%s selects exactly which environment reaches the command", async (inheritEnv) => {
	vi.stubEnv("TOME_SHELL_PARENT", "parent");
	await using app = await fixture({ TOME_SHELL_HOST: "host", TOME_SHELL_OVERRIDE: "host" });
	let output = "";
	const result = await app.env.exec(
		[
			process.execPath,
			"-e",
			`process.stdout.write(JSON.stringify([
		process.env.TOME_SHELL_PARENT ?? null, process.env.TOME_SHELL_HOST ?? null,
		process.env.TOME_SHELL_OVERRIDE, process.env.TOME_SHELL_COMMAND
	]))`,
		],
		{
			inheritEnv,
			env: { TOME_SHELL_OVERRIDE: "command", TOME_SHELL_COMMAND: "only" },
			onOutput: (text) => {
				output += text;
			},
		},
		context,
	);
	expect(getOrThrow(result).exitCode).toBe(0);
	expect(JSON.parse(output)).toEqual([inheritEnv ? "parent" : null, inheritEnv ? "host" : null, "command", "only"]);
});

test("cancellation during working-directory resolution returns an aborted command", async () => {
	await using app = await fixture();
	const controller = new AbortController();
	expect(
		await app.env.exec(
			[process.execPath, "-e", 'require("node:fs").writeFileSync("cancelled-command", "unexpected")'],
			{
				get cwd() {
					controller.abort();
					return ".";
				},
			},
			withAbortSignal(controller.signal, context),
		),
	).toMatchObject({ ok: false, error: { code: "aborted" } });
	expect(getOrThrow(await app.env.exists("cancelled-command", context))).toBe(false);
});

test("failed spill-file acquisition reports the storage failure and leaves the environment usable", async () => {
	await using app = await fixture();
	vi.spyOn(app.env, "createTempFile").mockResolvedValueOnce(err(new FileError("permission_denied", "spill denied")));
	const result = await app.env.exec(
		[process.execPath, "-e", 'process.stdout.write("output"); setInterval(() => {}, 1000)'],
		{
			spill: { afterBytes: 0, afterLines: 0 },
			timeout: 5,
		},
		context,
	);
	expect(result).toMatchObject({ ok: false, error: { code: "unknown", cause: { message: "spill denied" } } });
	expect(getOrThrow(await app.env.exec([process.execPath, "-e", ""], undefined, context)).exitCode).toBe(0);
});

test.each(["timeout", "aborted"] as const)(
	"%s retains the completed spill path and its partial output",
	async (reason) => {
		await using app = await fixture();
		const path = join(app.cwd, "partial.log");
		const controller = new AbortController(),
			retained = Promise.withResolvers<void>();
		vi.spyOn(app.env, "createTempFile").mockImplementationOnce(async () => {
			await writeFile(path, "");
			retained.resolve();
			return ok(path);
		});
		const pending = app.env.exec(
			[process.execPath, "-e", 'process.stdout.write("saved prefix\\n"); setInterval(() => {}, 1000)'],
			{
				spill: { afterBytes: 0, afterLines: 0 },
				timeout: reason === "timeout" ? 1 : 5,
			},
			withAbortSignal(controller.signal, context),
		);
		await retained.promise;
		await vi.waitFor(async () => {
			expect(await readFile(path, "utf8")).toBe("saved prefix\n");
		});
		if (reason === "aborted") controller.abort();
		expect(await pending).toMatchObject({ ok: false, error: { code: reason, spillPath: path } });
		expect(await readFile(path, "utf8")).toBe("saved prefix\n");
	},
);

test("process completion waits for delayed spill creation and writes the full queued output", async () => {
	await using app = await fixture();
	const path = join(app.cwd, "complete.log");
	const entered = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	vi.spyOn(app.env, "createTempFile").mockImplementationOnce(async () => {
		entered.resolve();
		await release.promise;
		await writeFile(path, "");
		return ok(path);
	});
	let finished = false;
	const pending = app.env
		.exec(
			[process.execPath, "-e", 'process.stdout.write("complete output\\n")'],
			{
				spill: { afterBytes: 0, afterLines: 0 },
				timeout: 5,
			},
			context,
		)
		.then((result) => {
			finished = true;
			return result;
		});
	try {
		await entered.promise;
		expect(finished).toBe(false);
		release.resolve();
		expect(getOrThrow(await pending)).toEqual({ exitCode: 0, spillPath: path });
		expect(await readFile(path, "utf8")).toBe("complete output\n");
	} finally {
		release.resolve();
		await pending;
	}
});

test("a slow spill does not cut off buffered foreground output after exit", async () => {
	await using app = await fixture();
	const path = join(app.cwd, "slow.log");
	vi.spyOn(app.env, "createTempFile").mockImplementationOnce(async () => {
		await new Promise<void>((resolve) => setTimeout(resolve, 1250));
		await writeFile(path, "");
		return ok(path);
	});
	const bytes = 160 * 1024;
	const result = getOrThrow(
		await app.env.exec(
			[
				process.execPath,
				"-e",
				`process.stdout.write("a");setTimeout(() => process.stdout.write("b".repeat(${bytes - 1})), 75);`,
			],
			{ spill: { afterBytes: 0, afterLines: 0 }, timeout: 5 },
			context,
		),
	);
	expect((await readFile(path)).length).toBe(bytes);
	expect(result).toEqual({ exitCode: 0, spillPath: path });
});

test.each([false, true])(
	"shell completion drains output without waiting for a descendant's inherited pipe, delayed spill=%s",
	async (delayedSpill) => {
		await using app = await fixture();
		const path = join(app.cwd, "descendant.log");
		if (delayedSpill)
			vi.spyOn(app.env, "createTempFile").mockImplementationOnce(async () => {
				await new Promise<void>((resolve) => setTimeout(resolve, 250));
				await writeFile(path, "");
				return ok(path);
			});
		const descendant = 'process.send("ready"); process.disconnect(); setTimeout(() => {}, 5000)';
		const parent = `
const { spawn } = require("node:child_process");
const child = spawn(process.execPath, ["-e", ${JSON.stringify(descendant)}], {
  cwd: require("node:os").tmpdir(),
  detached: true, windowsHide: true, stdio: ["ignore", "inherit", "inherit", "ipc"]
});
child.once("message", () => { process.stdout.write(String(child.pid) + "\\n"); process.exit(0); });
`;
		let output = "",
			pid: number | undefined;
		try {
			const result = await app.env.exec(
				[process.execPath, "-e", parent],
				{
					timeout: 3,
					...(delayedSpill ? { spill: { afterBytes: 0, afterLines: 0 } } : {}),
					onOutput(text) {
						output += text;
						if (/^\d+\n$/.test(output)) pid = Number(output.trim());
					},
				},
				context,
			);
			expect(getOrThrow(result)).toEqual({
				exitCode: 0,
				outputDetached: true,
				...(delayedSpill ? { spillPath: path } : {}),
			});
			expect(pid).toBeGreaterThan(1);
			if (pid === undefined) throw new Error("The descendant did not announce its PID");
			const descendantPid = pid;
			expect(() => process.kill(descendantPid, 0)).not.toThrow();
			if (delayedSpill) expect(await readFile(path, "utf8")).toBe(output);
		} finally {
			if (pid !== undefined) process.kill(pid, "SIGKILL");
		}
	},
);

test("an active inherited pipe cannot turn an exited command into a timeout", async () => {
	await using app = await fixture();
	const writer = `
process.stdout.on("error", () => process.exit(0));
process.stdout.write("started\\n", () => {
  process.send("ready");
  process.disconnect();
});
setInterval(() => process.stdout.write("."), 15);
setTimeout(() => process.exit(0), 4000);
`;
	const parent = `
const child = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(writer)}], {
  cwd: require("node:os").tmpdir(),
  detached: true, windowsHide: true, stdio: ["ignore", "inherit", "inherit", "ipc"]
});
child.once("message", () => process.exit(17));
`;
	let output = "";
	const result = await app.env.exec(
		[process.execPath, "-e", parent],
		{
			timeout: 2,
			onOutput(text) {
				output += text;
			},
			spill: { afterLines: 0, afterBytes: 0 },
		},
		context,
	);
	const completed = getOrThrow(result);
	expect(completed).toMatchObject({ exitCode: 17, outputDetached: true });
	expect(output).toContain("started");
	expect(await readFile(expectPresent(completed.spillPath), "utf8")).toBe(output);
});

test("cancellation during the final output flush returns an interrupted command with the closed log", async () => {
	await using app = await fixture();
	const controller = new AbortController();
	const command = `
		const fs = require("node:fs");
		process.stdout.write("start");
		const timer = setInterval(() => {
			if (!fs.existsSync("seen")) return;
			clearInterval(timer);
			process.stderr.write("end");
		}, 10);
	`;
	const result = await app.env.exec(
		[process.execPath, "-e", command],
		{
			timeout: 4,
			window: { maxBytes: 128, maxLines: 4, minIntervalMs: 60000, bytesPerSecond: 1024 },
			spill: { afterBytes: 0, afterLines: 0 },
			onOutput(text, _ctx, { stream }) {
				if (stream === "stdout" && text === "start") writeFileSync(join(app.cwd, "seen"), "");
				if (stream === "stderr" && text === "end") controller.abort();
			},
		},
		withAbortSignal(controller.signal, context),
	);
	expect(controller.signal.aborted).toBe(true);
	expect(result).toMatchObject({ ok: false, error: { code: "aborted" } });
	if (!result.ok) expect(await readFile(expectPresent(result.error.spillPath), "utf8")).toBe("startend");
});
