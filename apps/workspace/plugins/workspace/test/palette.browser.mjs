import { fauxAssistantMessage } from "@tome/ai";
import { UserEntry, conversationId } from "@tome/agent";
import assert from "node:assert/strict";
import { collectPage, createTestHost, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkSearch(page, server, model) {
	const project = await server.db.createProject({ name: "Graphite garden", projectMachine: "" });
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", opening: "Paint the fence" });
	await visitPage(page, `${server.url}/`);
	const nav = page.getByRole("complementary", { name: "Threads" });
	const button = (where, name) => where.getByRole("button", { name, exact: true });
	const open = async () => {
		if (page.viewportSize().width < 768 && !(await nav.isVisible())) await button(page, "Open navigation").click();
		await button(nav, "Search").click();
	};
	const palette = page.getByRole("dialog", { name: "Command palette" });
	const search = palette.getByRole("combobox");
	const endpoint = `${server.url}/api/search?*`;
	const match = "Amber pencil";
	await page.route(endpoint, async (route) => {
		const q = new URL(route.request().url()).searchParams.get("q");
		if (q === "amber")
			return route.fulfill({
				json: { messages: [], skills: [{ slug: "amber", title: match, summary: "A study in colour" }] },
			});
		if (q === "ebony") return route.fulfill({ status: 503, json: { error: "Search is unavailable" } });
		await route.continue();
	});
	try {
		await open();
		assert.equal(await palette.getAttribute("aria-modal"), "true");
		await search.press("Tab");
		assert.ok(
			await palette.getByRole("button", { name: "Close search" }).evaluate((el) => el === document.activeElement),
			"Tab leaves the combobox without focusing a result that differs from its selection",
		);
		await page.keyboard.press("Shift+Tab");
		await search.press("ArrowDown");
		assert.equal(
			await palette.getByRole("option", { selected: true }).getAttribute("id"),
			await search.getAttribute("aria-activedescendant"),
		);
		if (page.viewportSize().width < 768) {
			const size = page.viewportSize();
			await page.setViewportSize({ width: 540, height: 310 });
			await search.fill("Z".repeat(480));
			await palette.getByText(/No matches/).waitFor();
			assert.ok(await palette.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
			await palette.getByRole("button", { name: "Close search" }).tap();
			await palette.waitFor({ state: "hidden" });
			await page.setViewportSize(size);
			await open();
		}
		const currentMode = await page.evaluate(() => document.documentElement.style.colorScheme);
		for (const mode of [currentMode === "dark" ? "light" : "dark", currentMode]) {
			await search.fill(`Switch to ${mode} mode`);
			await search.press("Enter");
			await page.waitForFunction((preferred) => document.documentElement.style.colorScheme === preferred, mode);
			await palette.waitFor({ state: "hidden" });
			await open();
		}
		await search.fill("amber");
		await palette.getByText(match).waitFor();
		await search.fill("ebony");
		assert.equal(await palette.getByText(match).count(), 0, "A previous match must not answer a new query.");
		await palette
			.getByText("Couldn’t search history. Local commands and recent chats are still available.")
			.waitFor();
		assert.equal(await palette.getByText(/No matches/).count(), 0);
		await search.fill("amber");
		await palette.getByText(match).click();
		await page.waitForURL(`${server.url}/skills`);
		await open();
		await search.fill(project.name);
		await search.press("Enter");
		await page.waitForURL(`${server.url}/projects/${project.id}`);
		await open();
		await search.fill("Paint the fence");
		await search.press("Enter");
		await page.waitForURL(`${server.url}/channel/${chat.id}`);
		const line = "Start the sound check.";
		const entries = await server.runtime.store.appendEntries(
			conversationId(chat.runtimeConversationId),
			Array.from({ length: 186 }, (_, i) => ({
				kind: UserEntry.kind,
				data: { displayText: i === 8 || i === 172 ? line : `Cue number ${i}` },
				timestamp: 1700000000000 + i * 60_000,
			})),
		);
		await visitPage(page);
		const draft = page.getByLabel("Message", { exact: true });
		const history = page.getByRole("region", { name: "Conversation history" });
		const matched = history.getByRole("region", { name: "Search match" });
		await draft.fill("Unsent question");
		const choose = async (index) => {
			await open();
			await search.fill("sound check");
			const options = palette.getByRole("option").filter({ hasText: line });
			await options.nth(1).waitFor();
			await options.nth(index).click();
			await palette.waitFor({ state: "hidden" });
		};
		const through = `${server.url}/api/channels/${chat.id}/history?through=${entries[8].id}`;
		await page.route(through, (route) => route.fulfill({ status: 503, json: { error: "Offline" } }), { times: 1 });
		await choose(1);
		await page.getByText("Couldn’t load this message.").waitFor();
		await button(page, "Retry").click();
		await matched.getByText(line, { exact: true }).waitFor();
		await history.getByText("Cue number 7", { exact: true }).waitFor();
		const olderUrl = page.url();
		assert.equal(new URL(olderUrl).hash, `#entry-${entries[8].id}`);
		await visitPage(page);
		await matched.getByText(line, { exact: true }).waitFor();
		assert.equal(await draft.inputValue(), "Unsent question");
		await choose(0);
		await history.getByText("Cue number 171", { exact: true }).waitFor();
		assert.equal(new URL(page.url()).hash, `#entry-${entries[172].id}`);
		await page.goBack();
		await history.getByText("Cue number 7", { exact: true }).waitFor();
		await button(page, "Jump to latest").click();
		await history.getByText("Cue number 185", { exact: true }).waitFor();
		assert.equal(await draft.inputValue(), "Unsent question");
		await visitPage(page, `${server.url}/channel/${chat.id}#entry-${entries[185].id + 1}`);
		await page.getByText("Message no longer available.").waitFor();
		assert.equal(await matched.count(), 0, "A missing item must not select a nearby message");
		await button(page, "Jump to latest").click();
		await choose(1);
		await matched.getByText(line, { exact: true }).waitFor();
		model.setResponses([fauxAssistantMessage("Sound check confirmed.")]);
		await button(page, "Send message").click();
		await page.waitForURL(`${server.url}/channel/${chat.id}`);
		await history.getByText("Sound check confirmed.", { exact: true }).waitFor();
		assert.equal(await history.getByText("Unsent question", { exact: true }).count(), 1);
		assert.equal(await draft.inputValue(), "");
		await open();
		await search.fill("New conversation");
		await search.press("Enter");
		await page.waitForURL(`${server.url}/`);
	} finally {
		await page.unroute(endpoint);
	}
}

export async function checkLongSidebar(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage({ viewport: { width: 1360, height: 842 } });
	page.setDefaultTimeout(4500);
	try {
		const { host } = fixture;
		await host.db.updateSettings({ onboardingCompleted: true });
		const title = "Gravure de Montréal";
		const oldest = await host.runtime.createChannel({ agentId: "agent-tome", opening: title });
		for (let i = 1; i <= 100; i++)
			await host.runtime.createChannel({ agentId: "agent-tome", opening: `${title} ${i}` });
		await fixture.open(page, "/");
		const nav = page.getByRole("complementary", { name: "Threads" });
		const latest = nav.getByTitle(`${title} 100`, { exact: true });
		await latest.waitFor();
		const visible = nav.getByTitle(/^Gravure de Montréal/);
		const pageSize = await visible.count();
		const first = nav.getByTitle(title, { exact: true });
		const initial = await first.count();
		await nav.getByRole("button", { name: "Search", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: "Command palette" });
		await dialog.getByRole("combobox").fill("Gravure de Montreal");
		const result = dialog.getByRole("option").filter({ has: page.getByText(title, { exact: true }) });
		await result.waitFor();
		assert.equal(initial, 0, "A long sidebar should not eagerly render every row.");
		await result.click();
		await page.waitForURL(`**/channel/${oldest.id}`);
		await first.waitFor();
		assert.equal(await nav.locator("[aria-current=page]").getByText(title, { exact: true }).count(), 1);
		const more = nav.getByRole("button", { name: /Show more chats/ });
		const previous = await visible.allTextContents();
		const focused = page.locator(":focus").getByTitle(/^Gravure de Montréal/);
		await more.press("Enter");
		assert.ok(!previous.includes(await focused.innerText()), "Loading more moves focus to a newly shown chat.");
		await nav.getByTitle(`${title} 48`, { exact: true }).waitFor();
		await more.click();
		await more.waitFor({ state: "detached" });
		assert.equal(await first.count(), 1);
		await latest.waitFor();
		const [boundary, next] = (await host.db.listChannels()).slice(pageSize);
		await visitPage(page, `${host.url}/channel/${boundary.id}`);
		await nav.locator("[aria-current=page]").getByText(boundary.opening, { exact: true }).waitFor();
		await more.press("Enter");
		assert.equal(
			await focused.innerText(),
			next.opening,
			"Show more skips the selected chat already visible at the page boundary.",
		);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
