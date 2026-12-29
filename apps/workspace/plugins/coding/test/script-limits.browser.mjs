import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkScriptLimits({ page, server: host }) {
	await visitPage(page, `${host.url}/settings/permissions`);
	const time = page.getByLabel("Time limit (seconds)");
	const memory = page.getByLabel("Memory limit (MiB)");
	const save = page.getByRole("button", { name: "Save limits" });
	assert.equal(await time.inputValue(), "30");
	assert.equal(await memory.inputValue(), "64");
	await time.fill("7200");
	await save.click();
	assert.equal((await host.db.getSettings()).codeSeconds, 30);
	await time.fill("300");
	await memory.fill("128");
	await save.click();
	await page.getByRole("button", { name: "Saved", exact: true }).waitFor();
	await visitPage(page);
	assert.equal(await time.inputValue(), "300");
	assert.equal(await memory.inputValue(), "128");
	assert.equal(await save.isDisabled(), true);
}
