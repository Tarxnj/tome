import type * as fs from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, test, vi } from "vitest";
import { getOrThrow, ok } from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";

const disk = vi.hoisted((): { fail: boolean; emitOnly: boolean; failure: Error; wroteAfterFailure: boolean } => ({
	fail: false,
	emitOnly: false,
	wroteAfterFailure: false,
	failure: new Error("The spill device failed after its first write"),
}));

vi.mock("node:fs", async (importOriginal) => {
	const original = await importOriginal<typeof fs>();
	return {
		...original,
		createWriteStream(...args: Parameters<typeof fs.createWriteStream>) {
			const stream = original.createWriteStream(...args),
				write = stream.write.bind(stream);
			type Callback = (error?: Error | null) => void;
			function replace(chunk: Uint8Array | string, callback?: Callback): boolean;
			function replace(chunk: Uint8Array | string, encoding: BufferEncoding, callback?: Callback): boolean;
			function replace(
				chunk: Uint8Array | string,
				encoding?: BufferEncoding | Callback,
				callback?: Callback,
			): boolean {
				if (stream.errored) disk.wroteAfterFailure = true;
				const done = typeof encoding === "function" ? encoding : callback;
				const completed: Callback = (error) => {
					done?.(error);
					if (!error && disk.fail) {
						disk.fail = false;
						if (disk.emitOnly) stream.emit("error", disk.failure);
						else stream.destroy(disk.failure);
					}
				};
				return typeof encoding === "string" ? write(chunk, encoding, completed) : write(chunk, completed);
			}
			Object.defineProperty(stream, "write", { value: replace, configurable: true, writable: true });
			return stream;
		},
	};
});

test.each([false, true])(
	"a storage failure reports incomplete output and leaves commands usable (event only %s)",
	async (emitOnly) => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-shell-storage-error-")),
			path = join(cwd, "retained.log"),
			env = new NodeExecutionEnv({ cwd });
		vi.spyOn(env, "createTempFile").mockResolvedValueOnce(ok(path));
		let delivered = 0;
		disk.fail = true;
		disk.emitOnly = emitOnly;
		disk.wroteAfterFailure = false;
		try {
			const result = await env.exec(
				[
					process.execPath,
					"-e",
					"process.stdout.write(Buffer.alloc(1024 * 1024, 88)); setInterval(() => {}, 1000)",
				],
				{
					spill: { afterBytes: 128 * 1024, afterLines: 1000000 },
					timeout: 5,
					onOutput(text) {
						delivered += text.length;
					},
				},
				context,
			);
			expect(disk.wroteAfterFailure).toBe(false);
			expect(result).toMatchObject({ ok: false, error: { code: "unknown", cause: disk.failure } });
			const saved = await readFile(path);
			expect(saved.length).toBeGreaterThan(0);
			expect(saved.length).toBeLessThan(delivered);
			expect(getOrThrow(await env.exec([process.execPath, "-e", ""], undefined, context))).toEqual({ exitCode: 0 });
		} finally {
			disk.fail = false;
			vi.restoreAllMocks();
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		}
	},
);
