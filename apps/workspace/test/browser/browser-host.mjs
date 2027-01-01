import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { socketTempDir } from "../../../../scripts/test-temp.ts";

export const chromiumOptions = {
	executablePath: process.env.CHROMIUM_BIN || ["/usr/bin/chromium", "/usr/bin/google-chrome-stable"].find(existsSync),
	env: { ...process.env, TMPDIR: socketTempDir() },
};
const scratch = process.env.TOME_TEST_COVERAGE;
export const webDistDir = scratch ? join(scratch, "dist") : fileURLToPath(new URL("../../web/dist", import.meta.url));
export const { createTomeServer } = scratch
	? await import("../../src/http/http-server.ts")
	: await import("../../server/dist/src/http/http-server.js");

export const { createTestHost } = scratch
	? await import("../../src/extensions/testing.ts")
	: await import("@tome/server/v1/testing");

export function useSshFixture(machine, root) {
	const { TOME_MACHINES, TOME_MACHINE_ROOTS } = process.env;
	process.env.TOME_MACHINES = machine;
	if (root) process.env.TOME_MACHINE_ROOTS = JSON.stringify({ [machine]: root });
	else delete process.env.TOME_MACHINE_ROOTS;
	return () => {
		for (const [key, value] of Object.entries({ TOME_MACHINES, TOME_MACHINE_ROOTS }))
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
	};
}

function savePage(stats) {
	if (stats) writeFileSync(join(scratch, `${randomUUID()}.page.json`), stats);
}

// Source maps stay with the instrumented build. Send just the counters across the browser boundary.
function capturePage(onReload) {
	const snapshot = () => {
		if (!window.__coverage__) return;
		const counters = {};
		for (const [file, { s, f, b }] of Object.entries(window.__coverage__)) counters[file] = { s, f, b };
		return JSON.stringify(counters);
	};
	if (!onReload) return snapshot();
	window.addEventListener("pagehide", () => sessionStorage.setItem("tome.coverage", snapshot()), { once: true });
}

export async function collectPage(page) {
	if (scratch) savePage(await page.evaluate(capturePage, false));
}

export function reconnectAndReload(page) {
	return actAndReload(page, () => page.evaluate(() => window.dispatchEvent(new Event("tome:reconnected"))));
}

export function clickToReload(page, button) {
	return actAndReload(page, () => button.click());
}

// Preserve the last action before a reload replaces the instrumented document.
export async function actAndReload(page, action) {
	// A device marker can appear before the reconnecting document finishes loading.
	await page.waitForLoadState("domcontentloaded");
	if (scratch) await page.evaluate(capturePage, true);
	await Promise.all([page.waitForEvent("domcontentloaded"), action()]);
	if (scratch) {
		const previous = await page.evaluate(() => {
			const data = sessionStorage.getItem("tome.coverage");
			sessionStorage.removeItem("tome.coverage");
			return data;
		});
		if (!previous) throw new Error("Missing coverage before reload.");
		savePage(previous);
	}
}

export async function waitForResult(label, read) {
	const deadline = performance.now() + 10_000;
	do {
		const result = await read();
		if (result) return result;
		await delay(50);
	} while (performance.now() < deadline);
	throw new Error(`Timed out waiting for ${label}`);
}

export async function clickInsideFrame(target, options) {
	// A sandbox can paint before the browser sends pointer events into it. Repeat only the hover.
	await waitForResult("the control inside the frame to receive pointer events", async () => {
		await target.hover();
		return target.evaluate((element) => element.matches(":hover"));
	});
	await target.click(options);
}

export async function visitPage(page, url) {
	await collectPage(page);
	return url ? page.goto(url) : page.reload();
}

export async function expectActionFailure(page, control, url, error) {
	await control.waitFor();
	await page.route(url, (route) => route.fulfill({ status: 503, json: { error } }), { times: 1 });
	await control.click();
	await page.getByText(error, { exact: true }).waitFor();
}

export async function selectPanel(page, name) {
	const panel = page.locator(".workspace-tabs");
	const choice = panel.getByRole("button", { name, exact: true });
	if (!(await choice.isVisible())) await panel.getByLabel("More panels").click();
	await choice.click();
}

// Exercise the same scaled gesture on a running app and on a controlled browser.
export async function swipeScreen(screen) {
	await screen.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const touch = (type, fraction) =>
			el.dispatchEvent(
				new PointerEvent(type, {
					bubbles: true,
					pointerId: 1,
					pointerType: "touch",
					isPrimary: true,
					clientX: box.left + box.width / 2,
					clientY: box.top + box.height * fraction,
				}),
			);
		touch("pointerdown", 0.8);
		touch("pointercancel", 0.8);
		touch("pointerdown", 0.75);
		touch("pointermove", 0.5);
		touch("pointerup", 0.5);
		// Some phones dispatch compatibility mouse events at the end of a drag.
		for (const type of ["mousedown", "mouseup", "click"]) {
			el.dispatchEvent(new MouseEvent(type, { bubbles: true, detail: 1, cancelable: true }));
		}
	});
}

export async function dragDivider(page, handle, offset) {
	const box = await handle.boundingBox();
	if (!box) throw new Error("Divider is hidden");
	const across = (await handle.getAttribute("aria-orientation")) === "vertical";
	const x = Math.round(box.x + box.width / 2) + (across ? 6 : 0);
	const y = Math.round(box.y + box.height / 2) + (across ? 0 : 6);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + (across ? offset : 0), y + (across ? 0 : offset), { steps: 4 });
	await page.mouse.up();
}
