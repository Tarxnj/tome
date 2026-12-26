import { readFileSync, renameSync, symlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { expect, it } from "vitest";
import { sha256Hex } from "../../../src/security.js";
import { useChatHost } from "../../../test/support/chat-host.js";
import { AuthoredPlugins } from "../server/plugin-drafts.js";

const { directory } = useChatHost();

it("keeps the reviewed plugin intact if the replacement bytes or authored folder change", () => {
	const drafts = new AuthoredPlugins(directory());
	const original = 'export default { name: "daily" }';
	const replacement = 'export default { name: "daily", documentation: "Revised" }';
	const path = drafts.save("daily", original, sha256Hex(original));
	expect(drafts.list()).toEqual([path]);
	expect(() => drafts.save("daily", replacement, sha256Hex(original))).toThrow(/revision changed/);
	expect(readFileSync(path, "utf8")).toBe(original);

	const moved = join(directory(), "moved");
	renameSync(dirname(path), moved);
	symlinkSync(moved, dirname(path), process.platform === "win32" ? "junction" : "dir");
	expect(() => drafts.list()).toThrow(/private plugin folder/);
	expect(() => drafts.save("daily", replacement, sha256Hex(replacement))).toThrow(/private plugin folder/);
	expect(readFileSync(join(moved, basename(path)), "utf8")).toBe(original);
});
