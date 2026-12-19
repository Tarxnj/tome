import { expect, it } from "vitest";
import { isWorkspaceCommandList } from "../../web/src/extensions/workspace-commands.ts";

it("rejects ambiguous, malformed and unusable local commands before activating a workspace", () => {
	const command = { slug: "open-panel", title: "Open panel", run() {} };
	expect(isWorkspaceCommandList([command])).toBe(true);
	for (const value of [
		false,
		[],
		[null],
		[command, command],
		[{ ...command, title: " " }],
		[{ ...command, slug: "bad/name" }],
		[{ ...command, run: "code" }],
	]) {
		expect(isWorkspaceCommandList(value)).toBe(false);
	}
});
