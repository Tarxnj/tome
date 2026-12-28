import { visitPage } from "./browser-host.mjs";
import assert from "node:assert/strict";

export async function checkWorkspace({ page, server, chat }) {
	const go = (path) => visitPage(page, server.url + path);
	const button = (name, group) => {
		const scope = group ? page.getByRole("group", { name: group, exact: true }) : page;
		return scope.getByRole("button", { name, exact: true });
	};
	const selected = async (name, group) => assert.equal(await button(name, group).getAttribute("aria-pressed"), "true");
	await go("/settings/appearance");
	const color = page.getByLabel("Light accent", { exact: true });
	await color.fill("#1167a8");
	await page.getByLabel("Theme name", { exact: true }).fill("My colors");
	await button("Large", "Chat text size").click();
	await button("Wide", "Reading width").click();
	await button("Expanded", "Chat activity").click();
	await visitPage(page);
	assert.equal(await color.inputValue(), "#1167a8");
	assert.equal(await page.getByLabel("Theme name", { exact: true }).inputValue(), "My colors");
	await selected("Large", "Chat text size");
	await selected("Wide", "Reading width");
	await selected("Expanded", "Chat activity");
	await go(`/channel/${chat.id}`);
	const reply = page.locator("[data-reply-prose]").getByText("The answer is 42.", { exact: true }).first();
	await reply.waitFor();
	assert.equal(await reply.evaluate((node) => getComputedStyle(node).fontSize), "18px");
	assert.equal(
		await page.locator("[data-transcript-column]").evaluate((el) => getComputedStyle(el).maxWidth),
		"960px",
	);
	const submitted = Promise.withResolvers();
	const resume = Promise.withResolvers();
	const messages = `**/api/channels/${chat.id}/messages`;
	await page.route(
		messages,
		async (route) => {
			submitted.resolve();
			await resume.promise;
			await route.fulfill({ json: { channel: chat, runId: null } });
		},
		{ times: 1 },
	);
	const draft = page.locator('[data-slot="message-input"] textarea');
	await draft.fill("First request");
	await button("Send message").click();
	await submitted.promise;
	await draft.fill("My next question");
	resume.resolve();
	await page.waitForFunction(
		() =>
			!document.querySelector('[aria-label="Send message"]')?.disabled ||
			!document.querySelector('[data-slot="message-input"] textarea')?.value,
	);
	assert.equal(await draft.inputValue(), "My next question");
	await page.route(messages, (route) => route.fulfill({ status: 503, json: { error: "Host offline" } }), { times: 1 });
	await button("Send message").click();
	await page.getByText("Host offline", { exact: true }).waitFor();
	assert.equal(await draft.inputValue(), "My next question");
	await page.setViewportSize({ width: 360, height: 780 });
	await go("/");
	const recent = page.getByRole("region", { name: "Recent chats" });
	await recent.getByRole("button").first().click();
	await page.waitForURL(`**/channel/${chat.id}`);
	await reply.waitFor();
	const copy = button("Copy reply").first();
	assert.equal(await copy.evaluate((el) => getComputedStyle(el.closest("[data-reply-actions]")).opacity), "1");
	const actions = button("Message actions").last();
	await actions.click();
	await button("Regenerate").last().waitFor();
	await actions.click();
	await button("Regenerate").last().waitFor({ state: "hidden" });
	await go("/settings/appearance");
	await button("Dark").click();
	await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
	await button("Reset appearance").click();
	await selected("Dark");
	assert.equal(await color.inputValue(), "#171717");
	await selected("Regular", "Chat text size");
	await selected("Standard", "Reading width");
	await selected("Standard", "Chat activity");
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	await page.setViewportSize({ width: 1360, height: 870 });
}
