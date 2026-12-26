import assert from "node:assert/strict";
import { createTestHost, collectPage, reconnectAndReload, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkHostControls(browser) {
	const fixture = await createTestHost({ webDistDir, backgroundHost: "service" });
	const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
	const requests = [];
	try {
		await fixture.host.db.updateSettings({ onboardingCompleted: true });
		await page.route("**/api/installation/background", async (route) => {
			requests.push(route.request().postDataJSON());
			await route.fulfill({ status: 202, json: { restarting: false } });
		});
		await fixture.open(page, "/settings/extensions");
		await page.getByRole("switch", { name: "Enable host plugin Notes" }).click();
		await page
			.getByRole("group", { name: "Notes", exact: true })
			.getByText("Off on this host", { exact: true })
			.waitFor({ timeout: 3000 });
		const showSections = page.getByRole("button", { name: "Back to settings" });
		await showSections.click();
		await page
			.getByRole("navigation", { name: "Settings sections" })
			.getByRole("button", { name: "Workspace defaults" })
			.click();
		const toggle = page.getByRole("switch", { name: "Keep running in background" });
		await toggle.waitFor({ timeout: 10000 });
		assert.equal(await toggle.getAttribute("aria-checked"), "true");
		await toggle.click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("button", { name: "Turn off and stop host" }).waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		assert.deepEqual(requests, []);
		const tabs = page.getByRole("navigation", { name: "Settings sections" });
		await showSections.click();
		await tabs.getByRole("button", { name: "Devices" }).click();
		await toggle.waitFor({ timeout: 5000 });
		assert.equal(await toggle.getAttribute("aria-checked"), "true");
		await toggle.click();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await dialog.waitFor({ state: "hidden" });
		await showSections.click();
		await tabs.getByRole("button", { name: "Workspace defaults" }).click();
		await page.getByRole("button", { name: "Stop host" }).click();
		await dialog.getByRole("button", { name: "Stop host" }).click();
		await dialog.getByText("You can close this window.", { exact: false }).waitFor();
		assert.deepEqual(requests, [{ action: "stop" }]);
		const documentId = await page.evaluate(() => performance.timeOrigin);
		await page.evaluate(() => {
			window.history.pushState({}, "", "/settings/extensions");
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		await dialog.waitFor({ state: "hidden", timeout: 3000 });
		await page.getByRole("switch", { name: "Enable host plugin Notes" }).waitFor({ timeout: 4000 });
		await page.evaluate(() => window.dispatchEvent(new Event("tome:reconnected")));
		await showSections.click();
		await tabs.getByRole("button", { name: "Workspace defaults" }).click();
		assert.equal(
			await page.evaluate(() => performance.timeOrigin),
			documentId,
			"Leaving the stop dialog must detach its reload handler.",
		);
		await page.getByRole("button", { name: "Stop host" }).click();
		await dialog.getByRole("button", { name: "Stop host" }).click();
		await dialog.getByText("You can close this window.", { exact: false }).waitFor();
		assert.deepEqual(requests, [{ action: "stop" }, { action: "stop" }]);
		await reconnectAndReload(page);
		await toggle.waitFor();
		assert.equal(await dialog.count(), 0);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
