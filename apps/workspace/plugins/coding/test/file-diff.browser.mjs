import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

async function checkUnifiedNumbers(view) {
	const numbers = await view
		.getByText("2", { exact: true })
		.evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().right));
	assert.equal(numbers.length, 2);
	assert.equal(numbers[0], numbers[1], "Removed and added lines should share a number column");
	assert.equal(await view.getByText("1", { exact: true }).count(), 1, "Context lines should be numbered once");
}

export async function checkFileDiff({ page, server, faux }) {
	const agent = await server.db.getAgent("agent-tome");
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "ask_always" });
	const path = "retry.ts";
	const file = join(agent.workspaceDir, path);
	const original = "export function retryLimit(value?: number) {\n  return value || 3;\n}\n";
	await writeFile(file, original);
	const edit = (id) =>
		fauxAssistantMessage(
			[
				fauxToolCall(
					"edit",
					{ path, edits: [{ oldText: "return value || 3;", newText: "return value ?? 3;" }] },
					{ id },
				),
			],
			{ stopReason: "toolUse" },
		);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	const finish = Promise.withResolvers();
	faux.setResponses([
		edit("retry-limit"),
		async () => {
			await finish.promise;
			return fauxAssistantMessage("Zero now disables retries. An omitted value still defaults to three.");
		},
	]);
	await server.runtime.sendMessage(chat.id, { content: "Keep an explicit zero when setting the retry limit." });
	const proposal = page.getByRole("region", { name: "Proposed replacements" });
	await proposal.locator("code").filter({ hasText: "return value ?? 3;" }).locator("span[style]").first().waitFor();
	assert.equal((await proposal.locator("code").last().textContent()).trim(), "return value ?? 3;");
	assert.equal(await readFile(file, "utf8"), original);
	const summary = page.locator("summary").filter({ hasText: "retry.ts" });
	try {
		await page.getByRole("button", { name: "Allow once" }).first().click();
		await summary.getByText("+1", { exact: true }).waitFor();
		assert.equal(await server.runtime.isChannelRunning(chat.id), true);
	} finally {
		finish.resolve();
	}
	await page
		.getByText(/Zero now disables retries/)
		.first()
		.waitFor();
	assert.equal(await readFile(file, "utf8"), original.replace("||", "??"));
	await visitPage(page);
	await summary.getByText("+1", { exact: true }).waitFor();
	await summary.getByText("−1", { exact: true }).waitFor();
	const previousY = (await summary.boundingBox()).y;
	await summary.click();
	const diff = page.getByRole("region", { name: "File changes for retry.ts" });
	await diff.getByText("return value || 3;", { exact: true }).waitFor();
	await diff.getByText("return value ?? 3;", { exact: true }).waitFor();
	await checkUnifiedNumbers(diff);
	assert.ok(
		Math.abs((await summary.boundingBox()).y - previousY) < 3,
		"Expanding a diff should keep its header in view",
	);
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.url });
	await diff.getByRole("button", { name: "Copy patch" }).click();
	await diff.getByText("Copied", { exact: true }).waitFor();
	const copied = await page.evaluate(() => navigator.clipboard.readText());
	assert.match(copied, /- {2}return value \|\| 3;\n\+ {2}return value \?\? 3;/);
	assert.ok(!copied.includes(agent.workspaceDir));
	assert.ok(copied.startsWith("--- a/retry.ts\n+++ b/retry.ts\n"));
	await diff.getByRole("button", { name: "Expand diff" }).click();
	const dialog = page.getByRole("dialog", { name: "retry.ts" });
	const split = dialog.getByRole("button", { name: "Split", exact: true });
	await split.click();
	assert.equal(await split.getAttribute("aria-pressed"), "true");
	const left = await dialog.getByText("return value || 3;", { exact: true }).boundingBox();
	const right = await dialog.getByText("return value ?? 3;", { exact: true }).boundingBox();
	assert.ok(left.x < right.x && Math.abs(left.y - right.y) < 2);
	await page.setViewportSize({ width: 370, height: 790 });
	await dialog.getByText("Before", { exact: true }).waitFor({ state: "hidden" });
	await checkUnifiedNumbers(dialog);
	await page.setViewportSize({ width: 1300, height: 860 });
	await split.click();
	await dialog.getByRole("button", { name: "Unified", exact: true }).click();
	await checkUnifiedNumbers(dialog);
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "hidden" });
	const input = page.getByLabel("Message", { exact: true });
	await input.fill("/changes");
	await input.press("Enter");
	const changes = page.getByRole("dialog", { name: "File changes" });
	const shortcut = page.getByRole("button", { name: "1 file changed", exact: true });
	await changes.waitFor();
	assert.equal(await shortcut.getAttribute("aria-expanded"), "true");
	await shortcut.click();
	await changes.waitFor({ state: "hidden" });
	await shortcut.click();
	await changes.waitFor();
	await changes.locator("summary").filter({ hasText: "retry.ts" }).click();
	await changes.getByText("return value ?? 3;", { exact: true }).first().waitFor();
	await page.keyboard.press("Escape");
	await changes.waitFor({ state: "hidden" });
	const toggleView = async () => {
		await visitPage(page, `${server.url}/settings/extensions`);
		await page.getByRole("switch", { name: "Enable File changes" }).click();
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await summary.waitFor();
	};
	await toggleView();
	assert.equal(await summary.getByText("+1", { exact: true }).count(), 0);
	assert.equal(await shortcut.count(), 0);
	await summary.click();
	await page.locator("pre").filter({ hasText: "retry.ts" }).first().waitFor({ timeout: 5000 });
	await toggleView();
	await summary.getByText("+1", { exact: true }).waitFor();
	await writeFile(file, "// later work");
	await page.setViewportSize({ width: 370, height: 790 });
	await visitPage(page);
	await summary.click();
	await diff.getByText("return value ?? 3;", { exact: true }).waitFor();
	await checkUnifiedNumbers(diff);
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	await diff.getByRole("button", { name: "Expand diff" }).click();
	await dialog.waitFor();
	assert.equal(await split.isVisible(), false);
	await checkUnifiedNumbers(dialog);
	await dialog.getByRole("button", { name: "Close", exact: true }).click();
	await page.setViewportSize({ width: 1300, height: 860 });
	const refused = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "ask_always" });
	await visitPage(page, `${server.url}/channel/${refused.id}`);
	faux.setResponses([edit("declined"), fauxAssistantMessage("Left the file alone.")]);
	await server.runtime.sendMessage(refused.id, { content: "Try the edit again." });
	await proposal.waitFor();
	await page.getByRole("button", { name: "Decline" }).first().click();
	await page.getByText("Left the file alone.", { exact: true }).first().waitFor();
	assert.equal(await readFile(file, "utf8"), "// later work");
	await visitPage(page);
	await summary.getByText("Declined", { exact: true }).waitFor({ timeout: 5000 });
	assert.equal(await summary.getByText("Error", { exact: true }).count(), 0);
	assert.equal(await summary.getByText("+1", { exact: true }).count(), 0);
	assert.equal(await shortcut.count(), 0);
}
