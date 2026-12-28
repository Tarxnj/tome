import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, test } from "vitest";
import { NodeExecutionEnv } from "../src/node/local-environment.ts";
import { connectEnvironment } from "../src/node/ssh-environment.ts";
import { readFileResult } from "../src/node/ssh-results.ts";

test.each(["win32", "linux"] as const)("defaults to the path case rules of the %s Node host", async (platform) => {
	const original = Object.getOwnPropertyDescriptor(process, "platform");
	try {
		Object.defineProperty(process, "platform", { configurable: true, value: platform });
		const env = new NodeExecutionEnv({ cwd: "." });
		expect(await env.pathCaseSensitive("missing.txt", context)).toEqual({ ok: true, value: platform !== "win32" });
	} finally {
		if (original) Object.defineProperty(process, "platform", original);
	}
});

test.each([false, true])("can select case-sensitive paths: %s for another local volume", async (caseSensitivePaths) => {
	const env = new NodeExecutionEnv({ cwd: ".", caseSensitivePaths });
	expect(await env.pathCaseSensitive("missing.txt", context)).toEqual({ ok: true, value: caseSensitivePaths });
});

test("obtains path case rules from the remote worker and validates its boolean result", async () => {
	const worker = new URL("../src/node/ssh-worker.ts", import.meta.url);
	const env = connectEnvironment({
		cwd: process.cwd(),
		id: "path-case-worker",
		start: () => spawn(process.execPath, ["--conditions=source", fileURLToPath(worker)]),
	});
	try {
		if (!env.pathCaseSensitive) throw new Error("Missing remote path case capability");
		expect(await env.pathCaseSensitive("missing.txt", context)).toEqual({
			ok: true,
			value: process.platform !== "win32",
		});
		expect(() => readFileResult("pathCaseSensitive", { ok: true, value: "false" }, 1)).toThrow("pathCaseSensitive");
	} finally {
		await env.cleanup(context);
	}
});
