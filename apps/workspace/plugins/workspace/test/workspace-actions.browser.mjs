import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkWorkspaceActions(page, server, chat) {
	const go = (path) => visitPage(page, server.url + path);
	const button = (name) => page.getByRole("button", { name, exact: true });
	await page.setViewportSize({ width: 375, height: 812 });
	await go("/settings/permissions");
	await button("Add rule").click();
	const dialog = page.getByRole("dialog");
	const tool = "mcp__engineering_project_management__read_x2e_issue_comments";
	const scope = `remote:studio:${tool}:sha256:${"a".repeat(64)}`;
	await dialog.getByLabel("Tool name").fill(tool);
	await dialog.getByLabel("Scope pattern").fill(scope);
	await dialog.getByLabel("Decision").selectOption("ask");
	await button("Save rule").click();
	const rule = page.getByText(tool, { exact: true });
	await rule.waitFor();
	const remove = button("Delete rule").first();
	const rightEdge = (await remove.boundingBox()).x;
	for (const label of [rule, page.getByText(scope)]) {
		const bounds = await label.boundingBox();
		assert.ok(bounds.x + bounds.width <= rightEdge, "The rule must stay readable beside its delete button");
	}
	await remove.click();
	await rule.waitFor({ state: "hidden" });
	await go("/activity");
	const event = page.locator("tbody tr").first();
	await event.waitFor();
	const cells = await event.locator("td").evaluateAll((items) => items.map((el) => el.getBoundingClientRect().right));
	assert.equal(cells.length, 6);
	assert.ok(
		cells.every((edge) => edge <= 375),
		"A phone fits each activity detail, including the decision",
	);
	await page.setViewportSize({ width: 1300, height: 860 });
	const search = page.getByRole("textbox", { name: "Filter activity" });
	const outcome = page.getByRole("combobox", { name: "Filter by outcome" });
	const agentFilter = page.getByRole("combobox", { name: "Filter by agent" });
	const filtered = page.waitForResponse((r) => r.url().endsWith("/api/audit?agentId=agent-tome"));
	await agentFilter.selectOption("agent-tome");
	assert.ok((await filtered).ok());
	await search.fill("unmatched activity fixture");
	await outcome.selectOption("refused");
	await page.getByText("No matching activity", { exact: true }).waitFor();
	await button("Clear filters").click();
	assert.equal(await search.inputValue(), "");
	assert.equal(await outcome.inputValue(), "all");
	assert.equal(await agentFilter.inputValue(), "all");
	await search.fill("web_fetch");
	await go(`/channel/${chat.id}`);
	const tome = page.getByRole("group", { name: "Message input" });
	await tome.waitFor();
	assert.equal(await tome.getByRole("button", { name: "Tool access" }).count(), 0);
	assert.equal(await page.getByText(/^(Fork here|Edit and fork|Regenerate)$/).count(), 0);
	assert.equal(await tome.getByText(/^[0-9,]+ (tok|tokens)$/).count(), 0);
	await button("Thread sidebar").click();
	await page
		.getByRole("complementary", { name: "Thread sidebar" })
		.getByText(/^[0-9,]+ tokens$/)
		.waitFor();
	await button("Edit and fork").first().click();
	await page.getByLabel("Edited message").fill("Second draft");
	await button("Cancel").click();
	await button("Regenerate").first().waitFor();
	await button("Fork here").first().waitFor();
	const openDetails = button("Conversation details");
	await page.setViewportSize({ width: 360, height: 780 });
	await openDetails.focus();
	await page.keyboard.press("Enter");
	await dialog.getByText("Total tokens", { exact: true }).waitFor();
	assert.equal(
		await dialog
			.getByRole("button", {
				name: /Tool access|Agent settings|Project settings|Notes|Fork conversation|Compact context|Export Markdown/,
			})
			.count(),
		0,
	);
	assert.doesNotMatch(await dialog.textContent(), /Automatic compaction is on/);
	await dialog.getByText("Input", { exact: true }).waitFor();
	await dialog.getByText("Output", { exact: true }).waitFor();
	for (const label of ["Uncached", "Cache read", "Cache write"])
		await dialog.getByText(label, { exact: true }).waitFor();
	await dialog.getByText("Usage by response", { exact: true }).click();
	await dialog.getByText("Response 1", { exact: true }).waitFor();
	assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "hidden" });
	await page.setViewportSize({ width: 1300, height: 860 });
	await page.getByTitle("Rename conversation").click();
	await page.keyboard.press("Control+a");
	await page.keyboard.type("Weekly notes");
	await page.keyboard.press("Enter");
	await page.getByTitle("Rename conversation").filter({ hasText: "Weekly notes" }).waitFor();
	const download = page.waitForEvent("download");
	const message = page.getByLabel("Message", { exact: true });
	await message.fill("/export");
	await message.press("Enter");
	const copy = await readFile(await (await download).path(), "utf8");
	assert.match(copy, /Weekly notes/);
	assert.match(copy, /The answer is 42/);
	await message.fill("/fork");
	await message.press("Enter");
	await page.waitForURL((url) => url.pathname.startsWith("/channel/") && !url.pathname.endsWith(chat.id));
	await page.getByText("The answer is 42.", { exact: true }).first().waitFor();
}
