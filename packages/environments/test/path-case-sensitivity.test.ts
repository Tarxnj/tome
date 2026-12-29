import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { expect, test } from "vitest";
import { NodeExecutionEnv } from "../src/node/local-environment.ts";
import { readFileResult } from "../src/node/ssh-results.ts";

test.each(["win32", "linux", "darwin"] as const)(
	"defaults to the path case rules of the %s Node host",
	async (platform) => {
		const original = Object.getOwnPropertyDescriptor(process, "platform");
		try {
			Object.defineProperty(process, "platform", { configurable: true, value: platform });
			const env = new NodeExecutionEnv({ cwd: "." });
			expect(await env.pathCaseSensitive("missing.txt", context)).toEqual({ ok: true, value: platform === "linux" });
		} finally {
			if (original) Object.defineProperty(process, "platform", original);
		}
	},
);

test.each([false, true])("can select case-sensitive paths: %s for another local volume", async (caseSensitivePaths) => {
	const env = new NodeExecutionEnv({ cwd: ".", caseSensitivePaths });
	expect(await env.pathCaseSensitive("missing.txt", context)).toEqual({ ok: true, value: caseSensitivePaths });
});

test("rejects non-boolean path comparisons from remote workers", () => {
	expect(() => readFileResult("pathCaseSensitive", { ok: true, value: "false" }, 1)).toThrow("pathCaseSensitive");
});
