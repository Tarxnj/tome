import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkMessageInput(page, server, chat) {
	await server.db.skills.upsert({
		slug: "weekly-report",
		title: "Weekly report",
		summary: "Write a report",
		instructions: "Summarize this week.",
		agentIds: [],
	});
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const input = page.getByLabel("Message", { exact: true });
	await button("Conversation details").click();
	const details = page.getByRole("dialog", { name: "Conversation details" });
	await details.getByRole("button", { name: "Scheduled work", exact: true }).click();
	await details.waitFor({ state: "hidden" });
	const schedule = page.getByRole("dialog", { name: "Scheduled work" });
	await schedule.getByLabel("Task").fill("Check the weekly report");
	await schedule.getByLabel("Start").fill("2099-09-23T09:30");
	await schedule.getByLabel("Repeat").selectOption("10080");
	await schedule.getByRole("button", { name: "Schedule", exact: true }).click();
	await schedule.getByText("Check the weekly report", { exact: true }).waitFor();
	await schedule.locator("p").filter({ hasText: "Every 7 days" }).waitFor();
	await page.keyboard.press("Escape");
	await schedule.waitFor({ state: "hidden" });
	await input.fill("/schedule");
	await input.press("Enter");
	await schedule.getByText("Check the weekly report", { exact: true }).waitFor();
	await schedule.getByRole("button", { name: "Cancel", exact: true }).click();
	await schedule.getByText("Cancelled", { exact: true }).waitFor();
	await page.keyboard.press("Escape");
	await schedule.waitFor({ state: "hidden" });
	await input.fill("/weekly");
	await input.press("ArrowDown");
	await input.press("ArrowUp");
	await input.press("Enter");
	await button("Remove skill").click();
	await input.fill("/weekly");
	await input.press("Escape");
	assert.equal(await input.inputValue(), "/weekly");
	await input.fill("");
	await button("Use a skill").click();
	await page.getByText("/weekly-report", { exact: true }).click();
	await button("Remove skill").click();
	const file = page.locator('[data-slot="message-input"] input[type=file]');
	const files = Array.from({ length: 7 }, (_, i) => ({
		name: `note-${i}.txt`,
		mimeType: "text/plain",
		buffer: Buffer.from(`note ${i}`),
	}));
	await file.setInputFiles(files);
	await page.getByText("Choose up to six files at a time.", { exact: true }).waitFor({ timeout: 3500 });
	assert.equal(await button("Remove note-0.txt").count(), 0);
	await file.setInputFiles(files.slice(0, 2));
	await button("Remove note-0.txt").click();
	await button("Remove note-1.txt").click();
	await input.evaluate((el) => {
		const data = new DataTransfer();
		data.items.add(new File(["pasted"], "clipboard.txt", { type: "text/plain" }));
		el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	});
	await button("Remove clipboard.txt").click();
	await input.evaluate((el) => {
		const data = new DataTransfer();
		data.items.add(new File(["dropped"], "dropped.txt", { type: "text/plain" }));
		for (const type of ["dragover", "drop"])
			el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
	});
	await button("Remove dropped.txt").click();
	await server.db.skills.delete("weekly-report");
}
