import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { UserEntry, conversationId } from "@tome/agent";
import { createTestHost, collectPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkLongConversation(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage({ viewport: { width: 320, height: 844 } });
	page.setDefaultTimeout(5000);
	try {
		await fixture.host.db.updateSettings({ onboardingCompleted: true });
		const chat = await fixture.host.runtime.createChannel({ agentId: "agent-tome" });
		let events;
		await page.routeWebSocket("**/ws/events", (socket) => {
			events = socket;
			socket.connectToServer();
		});
		let length = 8;
		const filename = `${"project-".repeat(14)}spec.md`;
		await page.route(`**/api/channels/${chat.id}?history=page`, async (route) => {
			const response = await route.fetch();
			const json = await response.json();
			const createdAt = new Date().toISOString();
			json.messages = Array.from({ length }, (_, n) => ({
				id: String(n),
				createdAt,
				role: n % 2 ? "assistant" : "user",
				content: n === 197 ? "**Item 197.**" : `Item ${n}.`,
			}));
			json.messages[6].attachments = [
				{
					id: "photo",
					createdAt,
					channelId: chat.id,
					sizeBytes: 100,
					mimeType: "image/png",
					filename: "wide.png",
					modality: "image",
					url: "data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%271200%27%20height=%27300%27/%3E",
				},
				{
					id: "spec",
					createdAt,
					channelId: chat.id,
					sizeBytes: 100,
					mimeType: "text/markdown",
					filename,
					modality: "document",
					url: "/spec.md",
				},
			];
			await route.fulfill({ response, json });
		});
		await fixture.open(page, `/channel/${chat.id}`);
		const item = (n) => page.getByText(`Item ${n}.`, { exact: true });
		await item(7).waitFor();
		const attachment = page.getByRole("link", { name: filename });
		await attachment.waitFor();
		const bounds = await attachment.boundingBox();
		const image = await page.getByRole("img", { name: "wide.png" }).boundingBox();
		assert.ok(image.x >= 0 && image.x + image.width <= page.viewportSize().width, "Image must fit the phone");
		assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width, "File link must fit the phone");
		await page.getByRole("button", { name: `Preview ${filename}` }).waitFor();
		assert.equal(
			await page.evaluate(() =>
				performance.getEntriesByType("resource").some((entry) => entry.name.includes("/assets/message-markdown-")),
			),
			false,
		);
		const catchUp = async (count) => {
			length = count;
			events.send(JSON.stringify({ type: "stream.end", channelId: chat.id, runId: "catch-up" }));
			await item(count - 1).waitFor();
		};
		await catchUp(195);
		assert.equal(await page.locator("[data-message]").count(), 80);
		assert.equal(await item(0).count(), 0);
		await page.waitForFunction(() => {
			const list = document.querySelector("[data-transcript-column]").parentElement;
			return list.scrollHeight - list.scrollTop - list.clientHeight < 2;
		});
		const earlier = page.getByRole("button", { name: /Show earlier messages/ });
		const first = page.locator("[data-message]").first();
		await earlier.evaluate((button) => {
			const list = button.closest("[data-transcript-column]").parentElement;
			return new Promise((resolve) => {
				list.addEventListener("scroll", resolve, { once: true });
				list.scrollTop = 0;
			});
		});
		const anchor = page.getByText((await first.textContent()).match(/Item \d+\./)[0], { exact: true }).first();
		const before = await anchor.boundingBox();
		await catchUp(198);
		const weight = (n) => item(n).evaluate((element) => Number(getComputedStyle(element).fontWeight));
		assert.ok((await weight(197)) > (await weight(195)));
		assert.equal((await anchor.boundingBox()).y, before.y);
		await earlier.click();
		await page.waitForFunction(() => document.querySelectorAll("[data-message]").length > 100);
		const after = await anchor.boundingBox();
		assert.ok(Math.abs(after.y - before.y) < 3);
		await earlier.click();
		await item(0).waitFor();
		assert.equal(await page.locator("[data-message]").count(), 198);
		assert.equal(await earlier.count(), 0);
		await collectPage(page);

		const older = await fixture.host.runtime.createChannel({ agentId: "agent-tome" });
		const id = conversationId(older.runtimeConversationId);
		const append = (displayText) => ({ kind: UserEntry.kind, data: { displayText } });
		await fixture.host.runtime.store.appendEntries(
			id,
			Array.from({ length: 503 }, (_, i) => append(`Milestone ${i}`)),
		);
		await fixture.open(page, `/channel/${older.id}`);
		const rows = page.locator("[data-message]");
		await page.getByText("Milestone 502", { exact: true }).waitFor();
		assert.equal(await rows.count(), 80);
		const input = page.getByLabel("Message", { exact: true });
		const history = `**/api/channels/${older.id}/history?*`;
		await page.route(
			history,
			(route) => {
				const through = new URL(route.request().url()).searchParams.get("through");
				return route.fulfill({ json: { messages: [], earlierThrough: Number(through) } });
			},
			{ times: 1 },
		);
		const downloads = [];
		page.on("download", (file) => downloads.push(file));
		await input.fill("/export");
		await input.press("Enter");
		await page.getByText(/Could not load earlier messages/).waitFor();
		assert.equal(downloads.length, 0);
		assert.equal(await input.inputValue(), "/export");
		const download = page.waitForEvent("download");
		await input.press("Enter");
		const markdown = await readFile(await (await download).path(), "utf8");
		assert.deepEqual(
			markdown.match(/^Milestone \d+$/gm),
			Array.from({ length: 503 }, (_, i) => `Milestone ${i}`),
		);
		assert.equal(await rows.count(), 80);
		await page.route(history, (route) => route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } }), {
			times: 1,
		});
		const top = page.getByText("Milestone 423", { exact: true });
		await earlier.click();
		const retry = page.getByRole("button", { name: "Try loading earlier messages again" });
		await retry.waitFor();
		const y = (await top.boundingBox()).y;
		assert.equal(await rows.count(), 80);
		await retry.click();
		await page.getByText("Milestone 343", { exact: true }).waitFor();
		assert.ok(Math.abs((await top.boundingBox()).y - y) < 3);
		for (const count of [240, 320, 400, 480, 503]) {
			await earlier.click();
			await page.waitForFunction((n) => document.querySelectorAll("[data-message]").length === n, count);
		}
		await page.getByText("Milestone 0", { exact: true }).waitFor();
		assert.equal(await rows.count(), 503);
		assert.equal(await earlier.count(), 0);
		await fixture.host.runtime.store.appendEntries(id, [append("Milestone 503")]);
		events.send(JSON.stringify({ type: "stream.end", channelId: older.id, runId: "refresh" }));
		await page.getByText("Milestone 503", { exact: true }).waitFor();
		assert.equal(await rows.count(), 504);
		assert.equal(await page.getByText("Milestone 0", { exact: true }).count(), 1);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
