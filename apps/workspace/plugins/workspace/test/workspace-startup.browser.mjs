import assert from "node:assert/strict";
import { visitPage, clickToReload } from "../../../test/browser/browser-host.mjs";
export async function checkWorkspaceStartup(page, server) {
	await visitPage(page, `${server.url}/`);
	const prompt = page.getByLabel("Message", { exact: true });
	await prompt.waitFor();
	const storage = "tome.workspace.module.drafts";
	const selected = "local:drafts";
	await page.evaluate(
		({ storage, selected }) => {
			localStorage.setItem(
				storage,
				`export default () => ({ SettingsSection({ tab, children }) {
					if (tab === "appearance") throw new Error("Appearance unavailable");
					return children;
				} })`,
			);
			localStorage.setItem("tome.workspace", selected);
		},
		{ storage, selected },
	);
	await visitPage(page);
	await prompt.fill("Keep this draft");
	if (page.viewportSize().width < 768) await page.getByRole("button", { name: "Open navigation" }).click();
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	await page.getByRole("button", { name: /^Appearance/ }).click();
	const failure = page.getByRole("alert").filter({ hasText: "Appearance unavailable" });
	await failure.waitFor();
	await page.goBack();
	await page.getByRole("navigation", { name: "Settings sections" }).waitFor();
	await page.goForward();
	await failure.waitFor();
	await page.getByRole("button", { name: "Close settings" }).click();
	await prompt.waitFor();
	assert.equal(await prompt.inputValue(), "Keep this draft");
	await page.evaluate((key) => localStorage.setItem(key, "export default function(){throw null}"), storage);
	await visitPage(page);
	const retry = page.getByRole("button", { name: "Reload tome" });
	await retry.waitFor();
	await page.getByText("A workspace component failed to load.").waitFor();
	await page.evaluate(
		(storage) => localStorage.setItem(storage, "export const apiVersion = 9000; export default () => ({})"),
		storage,
	);
	await clickToReload(page, retry);
	await page.getByText("Unsupported workspace API version.").waitFor();
	await clickToReload(page, page.getByRole("button", { name: "Use standard workspace" }));
	await prompt.waitFor();
	assert.equal(await page.evaluate(() => localStorage.getItem("tome.workspace")), null);
	assert.ok(
		await page.evaluate((storage) => localStorage.getItem(storage), storage),
		"Recovery must keep the module for inspection.",
	);
}
