import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/spine/context";
import { expect, test, vi } from "vitest";
import { getOrThrow, ok } from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";

const filesystem = vi.hoisted((): { fail: string; finished: number; bytes: Buffer[]; error: Error } => ({
	fail: "",
	finished: 0,
	bytes: [],
	error: Object.assign(new Error("Spill finalization failed"), { code: "EIO" }),
}));
vi.mock("node:fs", async (original) => {
	const actual = await original<typeof import("node:fs")>();
	const { Writable } = await import("node:stream");
	return {
		...actual,
		createWriteStream(...args: Parameters<typeof actual.createWriteStream>) {
			if (!filesystem.fail) return actual.createWriteStream(...args);
			return new Writable({
				write(bytes, _encoding, callback) {
					filesystem.bytes.push(Buffer.from(bytes));
					callback();
				},
				final(callback) {
					filesystem.finished++;
					setImmediate(() => callback(filesystem.fail === "final" ? filesystem.error : null));
				},
				destroy(error, callback) {
					setImmediate(() => callback(filesystem.fail === "close" ? filesystem.error : error));
				},
			});
		},
	};
});

test.each([
	["final", "unknown"],
	["close", "unknown"],
	["final", "timeout"],
	["close", "aborted"],
] as const)("a spill %s failure returns %s without offering a broken log", async (phase, reason) => {
	const controller = new AbortController();
	const cwd = await mkdtemp(join(tmpdir(), "tome-spill-finish-")),
		env = new NodeExecutionEnv({ cwd }),
		payload = "visible before finalization fails";
	const create = vi.spyOn(env, "createTempFile").mockResolvedValueOnce(ok(join(cwd, "output.log")));
	let output = "";
	try {
		filesystem.fail = phase;
		const result = await env.exec(
			[
				process.execPath,
				"-e",
				`process.stdout.write(${JSON.stringify(payload)});${reason === "unknown" ? "" : "setInterval(() => {}, 1000)"}`,
			],
			{
				spill: { afterBytes: 0, afterLines: 0 },
				timeout: reason === "timeout" ? 1 : 5,
				onOutput(text) {
					output += text;
					if (reason === "aborted") controller.abort();
				},
			},
			withAbortSignal(controller.signal, context),
		);
		expect(result).toMatchObject({ ok: false, error: { code: reason } });
		if (!result.ok) {
			expect(result.error.spillPath).toBeUndefined();
			if (reason === "unknown") expect(result.error.cause).toBe(filesystem.error);
		}
		expect(output).toBe(payload);
		expect(Buffer.concat(filesystem.bytes).toString()).toBe(payload);
		expect(filesystem.finished).toBe(1);
		expect(getOrThrow(await env.exec([process.execPath, "-e", ""], undefined, context))).toEqual({ exitCode: 0 });
	} finally {
		filesystem.fail = "";
		filesystem.bytes = [];
		filesystem.finished = 0;
		create.mockRestore();
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	}
});
