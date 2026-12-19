import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkDataSettings(page, server) {
	const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
	await visitPage(page, server.url);
	await button("Settings").click();
	await page.getByRole("heading", { name: "General", exact: true }).waitFor({ timeout: 4000 });
	await page.getByText("Automatic compaction", { exact: true }).waitFor();
	const compact = page.getByRole("switch", { name: "Compact spacing" });
	await compact.click();
	await page.getByRole("switch", { name: "Compact spacing", checked: true }).waitFor();
	await visitPage(page);
	assert.equal(await compact.getAttribute("aria-checked"), "true");
	await compact.click();
	await page.getByRole("switch", { name: "Compact spacing", checked: false }).waitFor();
	await button("Data & Backup").click();
	await page.waitForURL("**/settings/data");
	const diagnostics = page
		.getByRole("switch", { name: "Record local diagnostics" })
		.and(page.locator(':not([aria-disabled="true"])'));
	await diagnostics.focus();
	await diagnostics.press("Space");
	await page.getByRole("switch", { name: "Record local diagnostics", checked: true }).waitFor();
	const recorder = server.runtime.diagnostics;
	assert.ok(recorder);
	await recorder.telemetry.startSpan(
		{
			name: "tome.agent.step",
			attributes: { "run.id": "private-run", "step.key": "private-step", attempt: 2, activity: "tool.exec" },
		},
		(span) => span.setStatus({ status: "error" }),
	);
	const timings = page.getByRole("list", { name: "Recent agent timings" });
	await timings.waitFor({ timeout: 10000 });
	assert.match(await timings.innerText(), /Try 2/);
	assert.match(await timings.innerText(), /Failed/);
	assert.doesNotMatch(await timings.innerText(), /private-/);
	await button("Clear timings").click();
	await timings.waitFor({ state: "hidden" });
	assert.equal(recorder.snapshot().count, 0);
	await diagnostics.press("Space");
	await page.getByRole("switch", { name: "Record local diagnostics", checked: false }).waitFor();
	await button("Create backup").click();
	await page.getByText("Backup verified.", { exact: true }).waitFor();
	const fetchDownload = async (name) => {
		const download = page.waitForEvent("download");
		await button(name).click();
		return readFile(await (await download).path());
	};
	const snapshot = await fetchDownload("Download backup");
	assert.equal(snapshot.subarray(0, 15).toString(), "SQLite format 3");
	const archive = await fetchDownload("Export JSON");
	assert.ok(archive.toString().includes("tome-export-v1"));
	const picker = page.getByLabel("Choose JSON archive");
	await picker.setInputFiles({ name: "not-json.json", mimeType: "application/json", buffer: Buffer.from("{") });
	await button("Import archive").click();
	await page.getByText("Choose a valid JSON archive.").waitFor();
	await picker.setInputFiles({ name: "workspace.json", mimeType: "application/json", buffer: archive });
	await button("Import archive").click();
	await page.getByText(/Import complete/).waitFor({ timeout: 6000 });
	await page.setViewportSize({ width: 360, height: 780 });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
	await button("Delete backup").click();
	await button("Cancel").click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	await button("Download backup").waitFor();
	await button("Delete backup").click();
	await page.getByRole("dialog").getByRole("button", { name: "Delete backup", exact: true }).click();
	await page.getByText("No backups yet.").waitFor();
	assert.equal(await page.getByText("Manage installation").count(), 0);
	await page.route("**/api/bootstrap", async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), managedInstallation: true } });
	});
	let sent;
	await page.route("**/api/installation", (route) => {
		sent = route.request().postDataJSON();
		return route.fulfill({ json: { message: "Cancelled. No changes made." } });
	});
	try {
		await visitPage(page);
		await page.getByText("Manage installation", { exact: true }).click();
		await page.getByLabel("Installation action").selectOption("restart");
		await button("Review in terminal").click();
		await page.getByText("Cancelled. No changes made.").waitFor();
		assert.deepEqual(sent, { action: "restart" });
		await page.getByLabel("Installation action").selectOption("backup");
		await button("Review in terminal").click();
		await page.getByText("Cancelled. No changes made.").waitFor();
		assert.deepEqual(sent, { action: "backup" });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	} finally {
		await page.unroute("**/api/installation");
		await page.unroute("**/api/bootstrap");
	}
	await page.setViewportSize({ width: 1300, height: 860 });
}
