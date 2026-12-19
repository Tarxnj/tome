import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkFirstRun(page, server) {
	const button = (name) => page.getByRole("button", { name, exact: true });
	await server.db.updateSettings({ onboardingCompleted: false });
	const firstRun = async (route) => {
		const response = await route.fetch();
		const json = await response.json();
		json.catalogue.needsSetup = true;
		json.catalogue.connections = [];
		await route.fulfill({ response, json });
	};
	await page.route("**/api/bootstrap", firstRun);
	try {
		await visitPage(page, `${server.url}/onboarding`);
		assert.equal(await page.title(), "tome");
		const search = page.getByRole("searchbox", { name: "Find a provider" });
		await search.fill("ollama", { timeout: 4000 });
		await page
			.getByRole("button", { name: /Ollama/ })
			.first()
			.waitFor({ timeout: 3000 });
		assert.equal(await page.getByText("Sign in with your account", { exact: true }).count(), 0);
		await search.fill("missing-provider");
		await page.getByText("No providers found.", { exact: true }).waitFor({ timeout: 3000 });
		await search.fill("");
		await page.route(
			"**/api/settings",
			(route) => route.fulfill({ status: 503, json: { error: "Settings temporarily unavailable" } }),
			{ times: 1 },
		);
		await button("Skip for now").click();
		await page
			.getByRole("alert")
			.filter({ hasText: /could not save/i })
			.waitFor({ timeout: 3500 });
		assert.equal((await server.db.getSettings()).onboardingCompleted, false);
		await visitPage(page, server.url);
		await button("Connect AI").waitFor();
		assert.equal(await page.getByRole("button", { name: /^Connect AI/ }).count(), 1);
		await button("Connect AI").click();
		await page.getByRole("heading", { name: "Welcome to tome" }).waitFor({ timeout: 3500 });
		await button("Skip for now").click();
		await page.waitForURL(`${server.url}/`);
		assert.equal((await server.db.getSettings()).onboardingCompleted, true);
		await button("Connect AI").click();
		await page.waitForURL("**/settings/providers");
	} finally {
		await page.unroute("**/api/bootstrap", firstRun);
	}
}
