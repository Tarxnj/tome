import assert from "node:assert/strict";
import {
	actAndReload,
	createTestHost,
	collectPage,
	reconnectAndReload,
	webDistDir,
} from "../../../test/browser/browser-host.mjs";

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

export async function checkSourceUpdates(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage({ viewport: { width: 1300, height: 830 } });
	try {
		await fixture.host.db.updateSettings({ onboardingCompleted: true });
		const requests = [];
		const offered = {
			repository: "https://github.com/example/tome.git",
			installed: "ab".repeat(20),
			latest: "cd".repeat(20),
		};
		const offer = (state) => ({ state, ...offered });
		let result = offer("available");
		await page.route("**/api/bootstrap", async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), sourceUpdates: true } });
		});
		await page.route("**/api/installation/updates", async (route) => {
			const action = route.request().postDataJSON();
			if (action?.action === "install") result = offer("waiting");
			if (action?.action === "cancel") result = offer("available");
			if (action && action.action !== "poll") requests.push(action);
			await route.fulfill({ json: result });
		});
		const button = (name) => page.getByRole("button", { name, exact: true });
		await fixture.open(page, "/");
		const draft = page.getByRole("textbox", { name: "Message", exact: true });
		await draft.fill("Save this before restarting");
		await button("Update available").click({ timeout: 5000 });
		await page.getByText("Software update", { exact: true }).waitFor();
		assert.deepEqual(requests, []);
		const install = button("Update and restart");
		await install.click();
		const warning = page.getByRole("dialog", { name: "Restart with unsent drafts?" });
		await warning.waitFor();
		await page.keyboard.press("Escape");
		await warning.waitFor({ state: "hidden" });
		await install.click();
		await warning.getByRole("button", { name: "Cancel" }).click({ timeout: 3000 });
		await warning.waitFor({ state: "hidden" });
		assert.deepEqual(requests, []);
		await page.goBack();
		await draft.waitFor();
		assert.equal(await draft.inputValue(), "Save this before restarting");
		await button("Update available").click();
		await install.click();
		await warning.getByRole("button", { name: "Update and restart" }).click();
		await page.getByText(/Waiting for active work/).waitFor();
		await button("Cancel update").click();
		await install.waitFor();
		await page.goBack();
		await draft.fill("");
		await button("Update available").click();
		const recheck = async () => {
			const checked = page.waitForResponse(
				(response) =>
					response.url().endsWith("/api/installation/updates") &&
					response.request().postDataJSON()?.action === "check",
			);
			await button("Check for updates").click();
			assert.ok((await checked).ok());
		};
		await recheck();
		await install.click();
		await page.getByText(/Waiting for active work/).waitFor();
		assert.equal(await install.count(), 0);
		result = offer("fetching");
		await page.getByText("Downloading update…", { exact: true }).waitFor({ timeout: 4500 });
		result = offer("building");
		await page.getByText(/Building tome/).waitFor({ timeout: 4500 });
		assert.deepEqual(requests, [
			{ action: "install", commit: offered.latest },
			{ action: "cancel" },
			{ action: "check" },
			{ action: "install", commit: offered.latest },
		]);
		result = offer("restarting");
		await page.getByText("Restarting tome…", { exact: true }).waitFor({ timeout: 4500 });
		// A fast host can send its new revision before the reconnect event.
		await actAndReload(page, async () => {
			offered.installed = offered.latest;
			result = offer("current");
		});
		await page.getByText("tome is up to date.", { exact: true }).waitFor();
		await page.route("**/api/installation/updates", (route) => route.fulfill({ status: 503 }), { times: 1 });
		await button("Check for updates").click();
		await page.getByText("Could not reach the host. Try again.", { exact: true }).waitFor();
		result = { state: "checking" };
		await recheck();
		await page.getByText("Checking for updates…", { exact: true }).waitFor();
		result = { state: "failed", reason: "check" };
		await page.getByText(/Could not check GitHub/).waitFor({ timeout: 4500 });
		for (const [reason, message] of [
			["changed", "The commit changed. Check for updates again."],
			["install", "Update failed. Your current version is still active."],
			["restart", "Update installed. Reopen tome to finish."],
		]) {
			result = { state: "failed", reason };
			await recheck();
			await page.getByText(message, { exact: true }).waitFor();
			assert.equal(await install.count(), 0);
		}
		result = offer("current");
		await recheck();
		await page.getByText("tome is up to date.", { exact: true }).waitFor();
		assert.deepEqual(requests.at(-1), { action: "check" });
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
