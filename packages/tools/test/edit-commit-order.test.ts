import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, test, vi } from "vitest";
import { generateDiffString, generateUnifiedPatch } from "../src/coding/edit-diff.ts";
import { createEditTool } from "../src/coding/edit.ts";
import { scriptHost } from "./fixtures/script-host.ts";

vi.mock("../src/coding/edit-diff.ts", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../src/coding/edit-diff.ts")>();
	return {
		...actual,
		generateDiffString: vi.fn(actual.generateDiffString),
		generateUnifiedPatch: vi.fn(actual.generateUnifiedPatch),
	};
});

test.each([
	{ name: "display diff", fail: generateDiffString },
	{ name: "patch", fail: generateUnifiedPatch },
])("keeps the original bytes if the $name fails", async ({ fail }) => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-edit-commit-"));
	const env = new NodeExecutionEnv({ cwd });
	const original = "\ufeffbefore\r\nuntouched\n";
	await writeFile(join(cwd, "notes.txt"), original);
	const write = vi.spyOn(env, "writeFile");
	const failure = new Error("Cannot prepare edit details");
	vi.mocked(fail).mockImplementationOnce(() => {
		throw failure;
	});
	try {
		await expect(
			createEditTool().execute(
				{ path: "notes.txt", edits: [{ oldText: "before", newText: "after" }] },
				{ ...scriptHost().makeApi(), env, details: () => undefined },
				context,
			),
		).rejects.toBe(failure);
		expect.soft(await readFile(join(cwd, "notes.txt"), "utf8")).toBe(original);
		expect(write).not.toHaveBeenCalled();
	} finally {
		write.mockRestore();
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	}
});
