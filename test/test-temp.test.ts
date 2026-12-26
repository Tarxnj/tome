import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { socketTempDir } from "../scripts/test-temp.ts";

test.skipIf(process.platform === "win32")(
	"the browser fixture leaves room for a Unix socket even under a multibyte directory",
	() => {
		const folder = mkdtempSync(join(tmpdir(), "測".repeat(22)));
		try {
			expect(socketTempDir(folder)).toBe(realpathSync("/tmp"));
			expect(socketTempDir("/tmp")).toBe(realpathSync("/tmp"));
		} finally {
			rmSync(folder, { recursive: true });
		}
	},
);
