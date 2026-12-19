import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const chromiumPath =
	process.env.CHROMIUM_BIN || ["/usr/bin/chromium", "/usr/bin/google-chrome-stable"].find(existsSync);
const scratch = process.env.TOME_TEST_COVERAGE;
export const webDistDir = scratch ? join(scratch, "dist") : fileURLToPath(new URL("../../web/dist", import.meta.url));
export const { createTomeServer } = scratch
	? await import("../../src/http/http-server.ts")
	: await import("../../server/dist/src/http/http-server.js");

export const { createTestHost } = scratch
	? await import("../../src/extensions/testing.ts")
	: await import("@tome/server/v1/testing");

export async function collectPage(page) {
	if (!scratch) return;
	const stats = await page.evaluate(() => JSON.stringify(window.__coverage__));
	if (stats) writeFileSync(join(scratch, `${randomUUID()}.json`), stats);
}

export async function visitPage(page, url) {
	await collectPage(page);
	return url ? page.goto(url) : page.reload();
}

export async function selectPanel(page, name) {
	const panel = page.locator(".workspace-tabs");
	const choice = panel.getByRole("button", { name, exact: true });
	if (!(await choice.isVisible())) await panel.getByLabel("More panels").click();
	await choice.click();
}
