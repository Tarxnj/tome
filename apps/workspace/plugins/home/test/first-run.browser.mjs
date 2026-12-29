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
		const guide = page.getByRole("checkbox", { name: "Guide me through a chat and file edit after connecting" });
		assert.equal(await guide.isChecked(), false);
		await guide.check();
		const search = page.getByRole("searchbox", { name: "Find a provider" });
		await search.fill("ollama", { timeout: 4000 });
		const ollama = page.getByRole("button", { name: /^Ollama/ });
		await ollama.waitFor({ timeout: 3000 });
		assert.equal(await page.getByText("Sign in with your account", { exact: true }).count(), 0);
		await search.press("Enter");
		assert.ok(await ollama.evaluate((el) => el === document.activeElement));
		assert.equal(await page.getByRole("dialog").count(), 0, "Searching must not start a connection");
		await search.fill("vLLM");
		await page.getByRole("button", { name: /^Custom server/ }).waitFor();
		await search.fill("anthropic api key");
		await page.getByRole("button", { name: /^Anthropic/ }).waitFor();
		assert.equal(await page.getByRole("button", { name: /^OpenRouter/ }).count(), 0);
		assert.equal(await page.getByRole("button", { name: /^Sign in/ }).count(), 0);
		await search.fill("custom endpoint");
		await page.getByRole("button", { name: /^Custom server/ }).waitFor();
		assert.equal(await ollama.count(), 0);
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
		assert.ok(await guide.isChecked(), "A failed setup must preserve the guide choice.");
		await visitPage(page, server.url);
		await button("Connect AI").waitFor();
		assert.equal(await page.getByRole("button", { name: /^Connect AI/ }).count(), 1);
		const message = page.getByRole("textbox", { name: "Message", exact: true });
		await message.fill("/permissions");
		await message.press("Enter");
		await page.getByRole("combobox", { name: "Chat approvals" }).waitFor();
		await page.keyboard.press("Escape");
		const draft = "Keep this draft until I send it.";
		await message.fill("");
		await message.focus();
		await page.keyboard.type(draft);
		assert.ok(await button("Send message").isDisabled(), "Keep the draft until a chat model is connected");
		await message.press("Enter");
		assert.equal(await message.inputValue(), draft);
		await page.keyboard.press("Shift+Tab");
		assert.ok(await button("Connect AI").evaluate((el) => el === document.activeElement));
		await page.keyboard.press("Enter");
		await page.getByRole("heading", { name: "Welcome to tome" }).waitFor({ timeout: 3500 });
		assert.ok(await search.evaluate((el) => el === document.activeElement));
		await button("Skip for now").click();
		await page.waitForURL(`${server.url}/`);
		assert.equal((await server.db.getSettings()).onboardingCompleted, true);
		assert.equal(await message.inputValue(), draft);
		const file = page.locator('[data-slot="message-input"] input[type=file]');
		await file.setInputFiles({ name: "setup.txt", mimeType: "text/plain", buffer: Buffer.from("notes") });
		await button("Remove setup.txt").waitFor();
		await button("Connect AI").click();
		await page.waitForURL("**/settings/providers");
		await page.goBack();
		await button("Remove setup.txt").waitFor();
		assert.equal(await message.inputValue(), draft);
		await button("Remove setup.txt").click();
		await message.fill("");
		await button("tome menu").click();
		await page.getByRole("menuitem", { name: "Agent settings" }).click();
		await button("Back to home").click();
		assert.equal(await message.inputValue(), "", "Discarded setup text must not reappear");
		assert.equal(await button("Remove setup.txt").count(), 0);
		await message.fill(draft);
		await visitPage(page);
		assert.equal(await message.inputValue(), "", "A new document must not retain an unsent setup draft");
	} finally {
		await page.unroute("**/api/bootstrap", firstRun);
	}
}
