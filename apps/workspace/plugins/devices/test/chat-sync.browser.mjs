import assert from "node:assert/strict";
import { conversationId, UserEntry } from "@tome/agent";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkChatSync(desk, studio, page, admin) {
	const button = (tab, name) => tab.getByRole("button", { name, exact: true });
	const local = (tab) => tab.getByLabel("Local conversation", { exact: true });
	const panel = (tab) => tab.locator("summary").filter({ hasText: "Sync idle chats" });
	const open = async (tab, host, computer) => {
		await tab.bringToFront();
		await visitPage(tab, `${host.url}/settings/devices`);
		await tab.getByRole("button", { name: computer }).click();
	};
	const grant = async (tab, title) => {
		const access = tab.getByText("Access to this host", { exact: true });
		await access.click();
		await tab.getByRole("group", { name: "Select local chats" }).getByLabel(title, { exact: true }).check();
		await tab.getByLabel("Reply to accessible chats").check();
		await button(tab, "Save access").click();
		await tab.getByText("Access saved.", { exact: true }).waitFor();
		await access.click();
	};
	const append = (host, chat, displayText) =>
		host.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
			{ kind: UserEntry.kind, data: { displayText } },
		]);
	const chat = await desk.runtime.createChannel({ agentId: "agent-tome", opening: "Weekend route" });
	await append(desk, chat, "Which route should we follow?");
	await open(page, desk, /studio\.tome\.test.*Status only/);
	await grant(page, "Weekend route");
	await panel(page).press("Enter");
	await local(page).selectOption(chat.id);
	await button(page, "Offer chat").press("Enter");
	await page.getByText("Accept this chat on studio.tome.test.").waitFor();
	await open(admin, studio, /laptop\.tome\.test.*Browse and reply/);
	await panel(admin).click();
	await button(admin, "New empty chat").click();
	await local(admin).locator("option:checked").filter({ hasText: "Chat copy" }).waitFor({ state: "attached" });
	const copy = await studio.db.getChannel(await local(admin).inputValue());
	assert.ok(copy);
	await grant(admin, "Chat copy");
	await admin.getByLabel("Offered chats", { exact: true }).selectOption({ label: "Weekend route" });
	await button(admin, "Link chats").click();
	await button(admin, "Sync now").waitFor();
	await append(studio, copy, "Walk along the river.");
	await append(desk, chat, "Take the north trail.");
	await button(admin, "Sync now").click();
	await admin.getByText("Both chats changed. Choose which version to continue. Both stay saved.").waitFor();
	await button(admin, "Review versions").press("Space");
	const versions = admin.locator("textarea[readonly]");
	await versions.nth(1).waitFor();
	const texts = await versions.evaluateAll((items) => items.map((item) => item.value));
	assert.equal(texts.length, 2);
	assert.ok(texts.some((text) => text.includes("river")));
	const choice = texts.findIndex((text) => text.includes("north trail"));
	assert.ok(choice >= 0);
	assert.ok(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	await button(admin, "Continue this version").nth(choice).press("Enter");
	const earlier = admin.getByRole("button", { name: "Earlier version", exact: true, disabled: false });
	await earlier.waitFor();
	assert.equal(await versions.count(), 1);
	assert.equal(await admin.getByRole("textbox", { name: /^laptop\.tome\.test ·/ }).count(), 1);
	await earlier.press("Enter");
	await versions.nth(1).waitFor();
	assert.ok(await versions.evaluateAll((items) => items.some((item) => item.value.includes("river"))));
	await earlier.click();
	await versions.nth(1).waitFor({ state: "hidden" });
	for (const [host, item] of [
		[desk, chat],
		[studio, copy],
	]) {
		const detail = await host.runtime.getChannelDetail(item.id);
		assert.deepEqual(
			detail.messages.map((m) => m.content),
			["Which route should we follow?", "Take the north trail."],
		);
		assert.equal(await host.runtime.currentRunId(item.id), undefined);
	}
	await earlier.click();
	await versions.nth(1).waitFor();
	await button(admin, "Review versions").click();
	await versions.first().waitFor({ state: "hidden" });
	await button(admin, "Review versions").click();
	await versions.first().waitFor();
	assert.equal(await earlier.getAttribute("aria-expanded"), "false");
	const stop = button(admin, "Stop syncing");
	const respond = async (accept) => {
		const dialog = admin.waitForEvent("dialog");
		const clicked = stop.click();
		const warning = await dialog;
		assert.match(warning.message(), /Both chats stay saved/);
		if (accept) await warning.accept();
		else await warning.dismiss();
		await clicked;
	};
	await respond(false);
	await admin.getByText(/Earlier version/).waitFor();
	// An enrolled computer can disappear from the directory before its chat is unlinked.
	const directory = "**/api/devices/network";
	await admin.route(directory, async (route) => {
		if (route.request().method() !== "GET") return route.continue();
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), machines: [] } });
	});
	try {
		await visitPage(admin, `${studio.url}/settings/devices`);
		await admin.getByText("Sync paused. Check access and wait for both chats to be idle.").waitFor();
		assert.equal(await button(admin, "Sync now").isDisabled(), true);
		await respond(true);
	} finally {
		await admin.unroute(directory);
	}
	await button(admin, "Sync now").waitFor({ state: "hidden" });
}
