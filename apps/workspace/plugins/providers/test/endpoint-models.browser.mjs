import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkEndpointModels({ page, server }) {
	await visitPage(page, `${server.url}/settings/providers`);
	const dialog = page.getByRole("dialog");
	const field = (name) =>
		name === "API format" || name === "Model"
			? dialog.getByRole("combobox", { name, exact: true })
			: dialog.getByLabel(name, { exact: true });
	const button = (name) => dialog.getByRole("button", { name, exact: true });
	const row = page.getByRole("group", { name: "Living room" });
	const edit = row.getByRole("button", { name: "Edit models" });
	const connection = async () => (await server.auth.getCatalogue()).connections.find((c) => c.label === "Living room");
	const secret = "fixture-key";
	await page.getByRole("button", { name: /^Custom server/ }).click();
	await field("Name").fill("Living room");
	await field("Base URL").fill("http://127.0.0.1:9123/v1");
	await field("API format").selectOption("openai-responses", { timeout: 3000 });
	await field("API key (optional)").fill(secret);
	await field("Default model ID").fill("my-model");
	await dialog.getByText("Model settings", { exact: true }).click();
	await field("Display name").fill("Desk");
	await field("Context window").fill("8192");
	await field("Max output").fill("512");
	await field("Image input").uncheck();
	await field("Reasoning").check();
	await field("Input").fill("0.12");
	await field("Output").fill("1.4");
	await field("Cache read").fill("0.07");
	await field("Cache write").fill("0");
	await button("Save endpoint").click();
	await dialog.waitFor({ state: "hidden" });
	await edit.click();
	assert.equal(await field("API format").inputValue(), "openai-responses");
	assert.equal(await field("Context window").inputValue(), "8192");
	assert.equal(await field("Max output").inputValue(), "512");
	assert.equal(await field("Display name").inputValue(), "Desk");
	assert.equal(await field("Input").inputValue(), "0.12");
	assert.equal(await field("Output").inputValue(), "1.4");
	assert.equal(await field("Image input").isChecked(), false);
	assert.equal(await field("Reasoning").isChecked(), true);
	const before = await connection();
	assert.equal(before.models.length, 1);
	assert.ok(!JSON.stringify(before).includes(secret));
	assert.equal(await dialog.locator("input[type=password]").count(), 0);
	const initial = page.viewportSize();
	await page.setViewportSize({ width: 320, height: 640 });
	assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
	await field("API format").selectOption("anthropic-messages");
	await field("Max output").fill("0");
	await button("Save model").click();
	assert.ok(await field("Max output").evaluate((input) => !input.validity.valid));
	await field("Max output").fill("2048");
	await button("Save model").click();
	await dialog.waitFor({ state: "hidden" });
	const after = await connection();
	assert.deepEqual(after.models[0].endpoint, {
		api: "anthropic-messages",
		name: "Desk",
		maxTokens: 2048,
		cost: { input: 0.12, output: 1.4, cacheRead: 0.07, cacheWrite: 0 },
	});
	assert.equal((await server.auth.models.getAuth(before.id)).auth.apiKey, secret);
	await edit.click();
	await field("Model").selectOption({ label: "Add a model" });
	await field("Model ID").fill("my-model");
	assert.ok(await button("Save model").isDisabled());
	await field("Model ID").fill("my-second");
	await field("API format").selectOption("mistral-conversations");
	await button("Save model").click();
	await dialog.waitFor({ state: "hidden" });
	await page.setViewportSize(initial);
	await edit.click();
	await field("Model").selectOption("my-second");
	assert.equal(await field("API format").inputValue(), "mistral-conversations");
	const both = await connection();
	assert.equal(both.defaultModel, "my-model");
	assert.equal(both.models.length, 2);
	await server.auth.saveEndpointModel({
		id: both.id,
		version: both.endpointVersion,
		model: { ...after.models[0].endpoint, id: "my-model", contextWindow: 16000, vision: false, reasoning: true },
	});
	await field("Input").fill("0.25");
	await button("Save model").click();
	await dialog
		.getByRole("alert")
		.filter({ hasText: /connection has changed/ })
		.waitFor();
	await button("Cancel").click();
	await edit.click();
	assert.equal(await field("Context window").inputValue(), "16000");
	await button("Cancel").click();
	await row.getByRole("button", { name: "Disconnect Living room" }).click();
	await row.waitFor({ state: "hidden" });
}
