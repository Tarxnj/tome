import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/spine/context";
import { DEFAULT_MAX_LINES } from "@tome/spine/output";
import { NodeExecutionEnv, ExecutionError, FileError } from "@tome/environments";
import { expect, it, onTestFinished, vi } from "vitest";
import { createPowerShellTool, createBashTool, createEditTool, createWriteTool } from "../src/index.ts";
import { scriptHost } from "./fixtures/script-host.ts";
import { withFileMutationQueue } from "../src/coding/file-mutation-queue.ts";

function host(truncated = false) {
	const { checkpoint: _checkpoint, ...base } = scriptHost().makeApi();
	const env = new NodeExecutionEnv({ cwd: process.cwd() });
	onTestFinished(() => env.cleanup(context));
	return {
		...base,
		env,
		details() {},
		diagnostic: vi.fn(),
		retainedOutput: () => ({ text: "example", truncated, droppedBytes: 0, droppedLines: 0 }),
	};
}

const command = { command: "Get-Date" };

it("does not dispatch a shell after cancellation while preparing it", async () => {
	const api = host();
	const stop = new AbortController();
	const why = new Error("stop before shell");
	const exec = vi.spyOn(api.env, "exec").mockResolvedValue({ ok: true, value: { exitCode: 0 } });
	const run = createBashTool({ prepare: () => stop.abort(why) });
	await expect(run.execute(command, api, withAbortSignal(stop.signal, context))).rejects.toBe(why);
	expect(exec).not.toHaveBeenCalled();
});

it("stops trying alternate shells when the caller cancels", async () => {
	const api = host();
	const stop = new AbortController();
	const why = new Error("no more attempts");
	const exec = vi.spyOn(api.env, "exec").mockImplementation(async () => {
		stop.abort(why);
		return { ok: false, error: new ExecutionError("spawn_error", "missing") };
	});
	await expect(createPowerShellTool().execute(command, api, withAbortSignal(stop.signal, context))).rejects.toBe(why);
	expect(exec).toHaveBeenCalledOnce();
});

it("preserves shell options across a fallback and labels the partial capture", async () => {
	const api = host(true);
	const exec = vi
		.spyOn(api.env, "exec")
		.mockResolvedValueOnce({ ok: false, error: new ExecutionError("spawn_error", "missing") })
		.mockResolvedValue({ ok: true, value: { exitCode: 0, spillPath: "output", outputDetached: true } });
	const ps = createPowerShellTool({
		commandPrefix: "$test=1",
		prepare(exec) {
			exec.cwd = "/test";
			exec.inheritEnv = false;
		},
	});
	expect(await ps.execute({ ...command, timeout: 4 }, api, context)).toMatchObject({
		structuredOutput: { fullOutputPath: "output", outputDetached: true, truncated: true },
	});
	expect(exec.mock.calls.map(([cmd]) => cmd[0])).toEqual(["pwsh", "powershell"]);
	for (const [cmd, options] of exec.mock.calls) {
		expect(cmd.at(-1)).toContain("$test=1\nGet-Date");
		expect(options).toMatchObject({
			cwd: "/test",
			inheritEnv: false,
			timeout: 4,
			spill: { afterLines: DEFAULT_MAX_LINES },
		});
	}
	expect(api.diagnostic).toHaveBeenCalledWith(expect.objectContaining({ message: "Captured output: output" }));
	await expect(createPowerShellTool({ programs: [] }).execute(command, api, context)).rejects.toThrow("No command");
	await expect(createBashTool().execute(command, { ...api, env: undefined }, context)).rejects.toThrow("environment");
});

it("distinguishes explicit command deadlines from environment timeouts", async () => {
	const api = host();
	vi.spyOn(api.env, "exec").mockResolvedValue({ ok: false, error: new ExecutionError("timeout", "limit") });
	const shell = createBashTool();
	await expect(shell.execute({ ...command, timeout: 3 }, api, context)).rejects.toThrow(
		"Command timed out after 3 seconds",
	);
	await expect(shell.execute(command, api, context)).rejects.toThrow(/^Command timed out$/);
});

it("removes unneeded spill data with a live cleanup context after cancellation", async () => {
	const api = host();
	const stop = new AbortController();
	const error = new ExecutionError("aborted", "cancelled");
	error.spillPath = "/test/partial";
	vi.spyOn(api.env, "exec").mockImplementation(async () => {
		stop.abort();
		return { ok: false, error };
	});
	const remove = vi.spyOn(api.env, "remove").mockResolvedValue({ ok: true, value: undefined });
	await expect(createBashTool().execute(command, api, withAbortSignal(stop.signal, context))).rejects.toBe(error);
	expect(remove).toHaveBeenCalledWith("/test/partial", { force: true }, context);
});

it("serializes exact paths for adapters without canonical names and rejects inaccessible parents", async () => {
	const { env } = host();
	const find = vi.spyOn(env, "canonicalPath");
	const task = vi.fn(async (path: string) => path);
	for (const code of ["not_supported", "not_found"] as const) {
		find.mockResolvedValue({ ok: false, error: new FileError(code, code) });
		const absolute = await withFileMutationQueue(env, "nested/child", task, context);
		expect(absolute).toMatch(/nested[\\/]child$/);
	}
	const denied = new FileError("permission_denied", "not readable");
	find.mockResolvedValue({ ok: false, error: denied });
	await expect(withFileMutationQueue(env, "nested/child", task, context)).rejects.toBe(denied);
	expect(task).toHaveBeenCalledTimes(2);
});

const edit = { path: "draft", edits: [{ oldText: "a", newText: "b" }] };

it("honors cancellation while resolving the displayed path for a file mutation", async () => {
	const api = host();
	const { env } = api;
	env.cwd = ".";
	const absolute = env.absolutePath.bind(env);
	const write = vi.spyOn(env, "writeFile").mockResolvedValue({ ok: true, value: undefined });
	let signal = new AbortController();
	vi.spyOn(env, "absolutePath").mockImplementation((path, ctx) => {
		if (path === ".") signal.abort();
		return absolute(path, ctx);
	});
	await expect(createEditTool().execute(edit, api, withAbortSignal(signal.signal, context))).rejects.toThrow(
		"aborted",
	);
	signal = new AbortController();
	await expect(
		createWriteTool().execute({ path: "draft", content: "b" }, api, withAbortSignal(signal.signal, context)),
	).rejects.toThrow("aborted");
	expect(write).not.toHaveBeenCalled();
});

it("keeps invalid edit envelopes unchanged for schema checks and fails before overwriting an unreadable file", async () => {
	const api = host();
	const tool = createEditTool();
	for (const invalid of [null, 12, []]) expect(tool.prepareArguments?.(invalid)).toBe(invalid);
	vi.spyOn(api.env, "fileInfo").mockResolvedValue({
		ok: true,
		value: { kind: "file", path: "draft", name: "draft", mtimeMs: 1, size: 1 },
	});
	const denied = new FileError("permission_denied", "blocked");
	vi.spyOn(api.env, "readBinaryFile").mockResolvedValue({ ok: false, error: denied });
	const write = vi.spyOn(api.env, "writeFile").mockResolvedValue({ ok: true, value: undefined });
	await expect(tool.execute(edit, api, context)).rejects.toMatchObject({ cause: denied });
	expect(write).not.toHaveBeenCalled();
});
