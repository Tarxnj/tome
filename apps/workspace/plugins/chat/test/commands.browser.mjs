import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";
export async function checkCommands({ page, server, faux }) {
	const agentId = "agent-tome";
	const chat = await server.runtime.createChannel({ agentId });
	await server.db.skills.upsert({
		slug: "quick-note",
		title: "Note",
		summary: "Draft",
		instructions: "Use three lines.",
		agentIds: [],
	});
	const input = page.getByLabel("Message", { exact: true });
	const retry = page.getByRole("button", { name: "Retry", exact: true });
	const unavailable = (route) => route.fulfill({ status: 503, json: { error: "Offline in this test" } });
	const boot = `${server.url}/api/bootstrap`;
	const detail = `${server.url}/api/channels/${chat.id}?history=page`;
	await page.route(boot, unavailable);
	await page.route(detail, unavailable);
	try {
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await page.getByText("Could not reach the local tome server").waitFor();
		await page.unroute(boot, unavailable);
		await retry.click();
		await page.getByText("Could not load conversation").waitFor();
		await page.unroute(detail, unavailable);
		await retry.click();
		await input.waitFor();
	} finally {
		await page.unroute(boot, unavailable);
		await page.unroute(detail, unavailable);
	}
	const title = page.getByTitle("Rename conversation", { exact: true });
	await title.click();
	const rename = page.getByLabel("Conversation name", { exact: true });
	await rename.fill("Practice notes");
	await rename.blur();
	await page.getByRole("heading", { name: "Practice notes", exact: true }).waitFor();
	await page.getByRole("button", { name: "Toggle terminal", exact: true }).click();
	const sidebar = page.getByRole("button", { name: "Thread sidebar", exact: true });
	await sidebar.click();
	assert.equal(await sidebar.getAttribute("aria-expanded"), "true");
	await sidebar.click();
	assert.equal(await sidebar.getAttribute("aria-expanded"), "false");
	async function enter(text) {
		await input.fill(text);
		await input.press("Enter");
	}
	await enter("/new unexpected");
	await page.getByText("This command takes no arguments.", { exact: true }).waitFor();
	assert.ok(page.url().endsWith(chat.id));
	await enter("/memory");
	const memory = page.getByRole("dialog", { name: "Memory", exact: true });
	await memory.getByLabel("Saved preferences").waitFor();
	await page.keyboard.press("Escape");
	await memory.waitFor({ state: "hidden" });
	await enter("/tools");
	const tools = page.getByRole("dialog", { name: "Tool access" });
	await tools.waitFor();
	await tools.getByRole("button", { name: "Cancel" }).click();
	await tools.waitFor({ state: "hidden" });
	await input.fill("/");
	await input.press("ArrowUp");
	const selected = page.getByRole("listbox", { name: "Commands and skills" }).getByRole("option", { selected: true });
	await selected.waitFor();
	assert.equal(await input.getAttribute("aria-activedescendant"), await selected.getAttribute("id"));
	assert.ok(
		await selected.evaluate((item) => {
			const rect = item.getBoundingClientRect(),
				menu = item.closest('[role="listbox"]').getBoundingClientRect();
			return rect.top >= menu.top && rect.bottom <= menu.bottom + 1;
		}),
		"Keyboard selection must stay visible.",
	);
	await input.press("ArrowDown");
	await input.press("Enter");
	const help = page.getByRole("dialog", { name: "Commands", exact: true });
	await help.waitFor();
	await page.keyboard.press("Escape");
	await help.waitFor({ state: "hidden" });
	await enter("/status");
	const status = page.getByRole("dialog", { name: "Conversation details", exact: true });
	await status.waitFor();
	await page.keyboard.press("Escape");
	await status.waitFor({ state: "hidden" });
	const compactPath = `**/api/channels/${chat.id}/compact`;
	await page.route(
		compactPath,
		(route) => route.fulfill({ json: { status: "failed", error: "Compaction needs a model." } }),
		{ times: 1 },
	);
	await enter("/compact");
	await page.getByText("Compaction needs a model.", { exact: true }).first().waitFor();
	await page.route(compactPath, (route) => route.fulfill({ json: { status: "compacted" } }), { times: 1 });
	await enter("/compact");
	await page.getByText("Context compacted", { exact: true }).first().waitFor();
	assert.equal(await page.getByText("Compaction needs a model.", { exact: true }).count(), 0);
	await enter("/nonexistent");
	await page
		.getByText(/Unknown command/)
		.first()
		.waitFor();
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, 0);
	let payload = "";
	faux.setResponses([
		(ctx) => {
			payload = JSON.stringify(ctx.messages);
			return fauxAssistantMessage("Draft completed.");
		},
	]);
	await enter("/quick-note for Tuesday");
	await page.getByText("Draft completed.", { exact: true }).first().waitFor();
	assert.match(payload, /Use three lines/);
	assert.match(payload, /for Tuesday/);
	const original = await server.runtime.getChannelDetail(chat.id);
	assert.equal(original.messages[0].skillSlug, "quick-note");
	await enter("/unknown-action");
	await page
		.getByText(/Unknown command/)
		.first()
		.waitFor();
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, original.messages.length);
	await page.keyboard.press("Escape");
	await enter("/fork");
	await page.waitForURL((url) => !url.pathname.endsWith(chat.id));
	await page.getByText("Draft completed.", { exact: true }).first().waitFor();
	await server.db.skills.delete("quick-note");
	const fork = page.url();
	await enter("/new");
	await page.waitForURL((url) => url.href !== fork && url.pathname.startsWith("/channel/"));
	await input.fill("");
	await input.press("Shift+?");
	const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
	assert.equal(await shortcuts.count(), 0);
	await input.fill("");
	await input.blur();
	await page.keyboard.press("Shift+?");
	await shortcuts.waitFor();
	const previousSize = page.viewportSize();
	await page.setViewportSize({ width: 320, height: 690 });
	const close = shortcuts.getByRole("button", { name: "Close", exact: true });
	const target = await close.boundingBox();
	assert.ok(target.width >= 28 && target.height >= 28, "Dialog close button must remain usable on narrow screens");
	await page.setViewportSize(previousSize);
	await page.keyboard.press("Escape");
	await shortcuts.waitFor({ state: "hidden" });
	await page.keyboard.press("Alt+n");
	await page.waitForURL(`${server.url}/`);
	await page.goBack();
	await input.waitFor();
	await enter("/theme");
	await page.waitForURL(`${server.url}/settings/appearance`);
}
