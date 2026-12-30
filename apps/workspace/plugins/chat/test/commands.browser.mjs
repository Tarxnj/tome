import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";
export async function checkCommands({ page, server, faux }) {
	const agentId = "agent-tome";
	const chat = await server.runtime.createChannel({ agentId });
	const slug = "w".repeat(40);
	await server.db.skills.upsert({
		slug,
		title: "W".repeat(80),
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
	await rename.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
	assert.ok(await rename.isVisible(), "Let the input method finish before saving the name.");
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
	const desktop = page.viewportSize();
	await page.setViewportSize({ width: 320, height: 530 });
	await input.press("ArrowDown");
	await input.press("Enter");
	const help = page.getByRole("dialog", { name: "Commands", exact: true });
	await help.waitFor();
	assert.ok(await help.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "Command help must fit a phone.");
	await page.keyboard.press("Escape");
	await help.waitFor({ state: "hidden" });
	await enter(`/${slug}`);
	const remove = page.getByRole("button", { name: "Remove skill" });
	await remove.waitFor();
	const history = page.getByRole("region", { name: "Conversation history" });
	const opening = await history.getByRole("heading").boundingBox();
	assert.ok(opening.y >= (await history.boundingBox()).y, "Keep the opening question visible above the skill.");
	const removeBox = await remove.boundingBox();
	assert.ok(removeBox && removeBox.x >= 0 && removeBox.x + removeBox.width <= 320, "Keep Remove skill on screen.");
	await page.setViewportSize({ width: 320, height: 410 });
	assert.ok(
		await history.getByRole("heading").evaluate(async (heading) => {
			await document.fonts.ready;
			await new Promise((ready) => requestAnimationFrame(() => requestAnimationFrame(ready)));
			const box = heading.getBoundingClientRect();
			const viewport = heading.closest("section").getBoundingClientRect();
			return box.top >= viewport.top && box.bottom <= viewport.bottom;
		}),
		"Keep the opening question in view when the keyboard reduces the available height.",
	);
	assert.equal(await page.getByRole("button", { name: "Jump to latest" }).count(), 0);
	await remove.click();
	const useSkill = page.getByRole("button", { name: "Use a skill" });
	const skills = page.getByRole("listbox", { name: "Skills", exact: true });
	await input.fill("/usr/local/bin");
	await useSkill.click();
	await skills.getByRole("option").filter({ hasText: slug }).click();
	assert.equal(await input.inputValue(), "/usr/local/bin", "Attaching a skill must preserve an absolute path.");
	await remove.click();
	await page.setViewportSize(desktop);
	const send = page.getByRole("button", { name: "Send message", exact: true });
	await input.fill("/hel");
	await send.click();
	await help.waitFor();
	await page.keyboard.press("Escape");
	await help.waitFor({ state: "hidden" });
	await input.fill("/help");
	await useSkill.click();
	await skills.waitFor();
	await send.click();
	await help.waitFor();
	await page.keyboard.press("Escape");
	await help.waitFor({ state: "hidden" });
	await enter("/status");
	const status = page.getByRole("dialog", { name: "Conversation details", exact: true });
	await status.waitFor();
	await page.keyboard.press("Escape");
	await status.waitFor({ state: "hidden" });
	const compactPath = `**/api/channels/${chat.id}/compact`;
	await enter("/compact");
	await page.getByText("Nothing to compact yet.", { exact: true }).waitFor();
	assert.equal(await input.inputValue(), "");
	await page.route(
		compactPath,
		(route) => route.fulfill({ json: { status: "failed", error: "Compaction needs a model." } }),
		{ times: 1 },
	);
	await enter("/compact");
	await page.getByText("Compaction needs a model.", { exact: true }).first().waitFor();
	assert.equal(await input.inputValue(), "/compact", "Keep a rejected command ready to retry.");
	await page.route(compactPath, (route) => route.fulfill({ json: { status: "compacted" } }), { times: 1 });
	const goal = "Keep launch dates and unresolved questions.";
	const compact = page.waitForRequest(compactPath);
	await enter(`/compact ${goal}`);
	assert.deepEqual((await compact).postDataJSON(), { instructions: goal });
	await page.getByText("Context compacted", { exact: true }).first().waitFor();
	assert.equal(await page.getByText("Compaction needs a model.", { exact: true }).count(), 0);
	const release = Promise.withResolvers();
	await page.route(
		compactPath,
		async (route) => {
			await release.promise;
			await unavailable(route);
		},
		{ times: 1 },
	);
	try {
		await enter("/compact Keep the deadline.");
		await page.getByText("Compacting context…", { exact: true }).waitFor();
		await input.fill("Who is covering support?");
	} finally {
		release.resolve();
	}
	await page.getByText("Offline in this test", { exact: true }).first().waitFor();
	assert.equal(await input.inputValue(), "Who is covering support?", "A late error must preserve newer text.");
	assert.ok(await send.isEnabled());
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
	await enter(`/${slug} for Tuesday`);
	await page.getByText("Draft completed.", { exact: true }).first().waitFor();
	assert.match(payload, /Use three lines/);
	assert.match(payload, /for Tuesday/);
	const original = await server.runtime.getChannelDetail(chat.id);
	assert.equal(original.messages[0].skillSlug, slug);
	await page.setViewportSize({ width: 320, height: 530 });
	const badge = await page.locator("[data-message]").getByText(`/${slug}`, { exact: true }).boundingBox();
	assert.ok(badge && badge.x >= 0 && badge.x + badge.width <= 320, "Keep the full skill name in the chat.");
	await page.setViewportSize(desktop);
	await enter("/unknown-action");
	await page
		.getByText(/Unknown command/)
		.first()
		.waitFor();
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, original.messages.length);
	await page.keyboard.press("Escape");
	await input.fill("/help");
	await useSkill.press("Enter");
	await skills.waitFor();
	assert.equal(await useSkill.getAttribute("aria-expanded"), "true");
	assert.ok(await input.evaluate((field) => field === document.activeElement), "The field owns the menu keys.");
	await page.keyboard.press("Escape");
	await skills.waitFor({ state: "hidden" });
	await useSkill.press("Enter");
	await page.keyboard.press("Enter");
	await remove.waitFor();
	assert.equal(await input.inputValue(), "/help");
	faux.setResponses([fauxAssistantMessage("I reviewed the literal command.")]);
	await input.press("Enter");
	await page.getByText("I reviewed the literal command.", { exact: true }).first().waitFor();
	const request = (await server.runtime.getChannelDetail(chat.id)).messages.at(-2);
	assert.equal(request.skillSlug, slug);
	assert.equal(request.content, "/help");
	await page.route(`**/api/channels/${chat.id}/fork`, unavailable, { times: 1 });
	await enter("/fork");
	await page.getByText("Offline in this test", { exact: true }).first().waitFor();
	assert.equal(await input.inputValue(), "/fork");
	await enter("/fork");
	await page.waitForURL((url) => !url.pathname.endsWith(chat.id));
	await page.getByText("Draft completed.", { exact: true }).first().waitFor();
	await server.db.skills.delete(slug);
	const fork = page.url();
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	assert.equal(await input.inputValue(), "", "The completed command should not become a draft on return.");
	await visitPage(page, fork);
	// The host can create a chat before the client loses the response.
	const channels = `${server.url}/api/channels`;
	let opened;
	const dropReply = async (route) => {
		if (route.request().method() !== "POST") return route.continue();
		const response = await route.fetch();
		assert.equal(response.status(), 201);
		opened = (await response.json()).channel.id;
		await unavailable(route);
	};
	await page.route(channels, dropReply);
	try {
		await enter("/new");
		await page.getByText("Offline in this test", { exact: true }).first().waitFor();
		assert.equal(await input.inputValue(), "/new");
	} finally {
		await page.unroute(channels, dropReply);
	}
	await enter("/new");
	await page.waitForURL((url) => url.href !== fork && url.pathname.startsWith("/channel/"));
	assert.equal(page.url(), `${server.url}/channel/${opened}`, "Retry must reopen the chat already created.");
	const recovered = page.url();
	await enter("/new");
	await page.waitForURL((url) => url.href !== recovered && url.pathname.startsWith("/channel/"));
	assert.notEqual(page.url(), fork);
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
	await page.goBack();
	assert.equal(await input.inputValue(), "", "A settings command should not be restored on return.");
}
