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
		await page.routeWebSocket("**/ws/events?sequence=1*", (socket) => {
			let sequence = 0;
			events = (event) => socket.send(JSON.stringify({ sequence: ++sequence, event }));
			socket.connectToServer().onMessage((data) => {
				const frame = JSON.parse(String(data));
				if (frame.heartbeat) socket.send(data);
				else events(frame.event);
			});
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
			if (length === 8) {
				json.earlierThrough = 1;
				json.usage.totalTokens = 120;
				json.messages[7].usage = { input: 11, output: 9, cacheRead: 0, cacheWrite: 0, totalTokens: 20, cost: 0 };
			}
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
		await page.getByRole("button", { name: "Conversation details", exact: true }).click();
		const usage = page.getByRole("region", { name: "Token usage" });
		await usage.getByText("Usage by response", { exact: true }).click();
		assert.match(await usage.innerText(), /Only loaded replies/);
		assert.equal(await usage.getByText("Response 1", { exact: true }).count(), 0);
		assert.ok(Number.isFinite(Date.parse(await usage.locator("time").getAttribute("datetime"))));
		assert.ok(await usage.locator("ol").evaluate((list) => list.scrollWidth <= list.clientWidth + 1));
		await usage.getByText("20 tokens", { exact: true }).waitFor();
		await usage.getByText("120", { exact: true }).waitFor();
		await page.keyboard.press("Escape");
		await usage.waitFor({ state: "hidden" });
		const catchUp = async (count) => {
			length = count;
			events({ type: "stream.end", channelId: chat.id, runId: "catch-up" });
			await item(count - 1).waitFor();
		};
		await catchUp(195);
		assert.equal(await page.locator("[data-message]").count(), 80);
		assert.equal(await item(0).count(), 0);
		const atEnd = () => {
			const list = document.querySelector("[data-transcript-column]").parentElement;
			return list.scrollHeight - list.scrollTop - list.clientHeight < 2;
		};
		await page.waitForFunction(atEnd);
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
		events({ type: "stream.end", channelId: older.id, runId: "refresh" });
		await page.getByText("Milestone 503", { exact: true }).waitFor();
		assert.equal(await rows.count(), 504);
		assert.equal(await page.getByText("Milestone 0", { exact: true }).count(), 1);

		const live = { channelId: older.id, runId: "lookup" };
		events({ type: "stream.start", ...live });
		events({
			type: "stream.tool_start",
			...live,
			toolCall: { id: "lookup", name: `mcp__${"workspace".repeat(5)}__lookup`, status: "running", arguments: {} },
		});
		const running = page.locator(".tool-header").getByText("Running", { exact: true });
		await running.waitFor();
		const status = await running.boundingBox();
		assert.ok(status.x + status.width <= page.viewportSize().width, "Long server names must leave room for status.");

		events({ type: "stream.text_delta", ...live, delta: "## Estimate\n\nA total of three." });
		const heading = page.getByRole("heading", { name: "Estimate", exact: true });
		await heading.waitFor();
		const styles = "**/assets/formulas-*.css";
		const loading = page.waitForRequest(styles);
		const release = Promise.withResolvers();
		await page.route(
			styles,
			async (route) => {
				await release.promise;
				await route.continue();
			},
			{ times: 1 },
		);
		try {
			events({ type: "stream.text_delta", ...live, delta: "\n\n$$1+2=3$$\n\nThe estimate is ready." });
			await loading;
			await page.getByText("The estimate is ready.", { exact: true }).waitFor();
			assert.ok(await heading.isVisible(), "Loading a formula must keep the rest of the reply visible.");
		} finally {
			release.resolve();
		}
		await page.locator(".katex").first().waitFor();
		await collectPage(page);

		await fixture.open(page, `/channel/${older.id}`);
		await page.getByText("Milestone 503", { exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelector("[data-transcript-column]").parentElement.scrollTop > 0);
		await earlier.evaluate((button) => button.scrollIntoView());
		const latest = page.getByRole("button", { name: "Jump to latest" });
		await latest.waitFor();
		const reading = page.getByText("Milestone 424", { exact: true });
		const place = await reading.boundingBox();
		await fixture.host.runtime.store.appendEntries(id, [append("Milestone 504")]);
		events({ type: "stream.end", channelId: older.id, runId: "new-message" });
		await page.getByText("Milestone 504", { exact: true }).waitFor();
		assert.equal(await reading.count(), 1, "A new reply must not evict the page being read");
		assert.equal((await reading.boundingBox()).y, place.y);

		// Reconnect after more than two pages of work on another device.
		await fixture.host.runtime.store.appendEntries(
			id,
			Array.from({ length: 165 }, (_, i) => append(`Milestone ${505 + i}`)),
		);
		events({ type: "stream.end", channelId: older.id, runId: "catch-up" });
		await page.getByText("Milestone 669", { exact: true }).waitFor();
		assert.equal(await reading.count(), 1, "Reading position should survive a disjoint latest page");
		assert.equal((await reading.boundingBox()).y, place.y);
		assert.deepEqual(
			await rows.evaluateAll((items) => items.map((item) => item.textContent.match(/Milestone (\d+)/)?.[1])),
			Array.from({ length: 246 }, (_, i) => String(424 + i)),
		);
		await latest.press("Enter");
		await latest.waitFor({ state: "hidden" });
		assert.equal(await rows.count(), 80);
		await page.keyboard.press("PageUp");
		await latest.waitFor();
		await latest.press("Enter");
		await latest.waitFor({ state: "hidden" });
		await page.keyboard.press("Tab");
		assert.ok(await input.evaluate((field) => field === document.activeElement), "Tab continues to the draft");
		await page.getByText("End of conversation", { exact: true }).evaluate((end) => {
			window.endVisibility = [];
			new IntersectionObserver(([entry]) => window.endVisibility.push(entry.isIntersecting)).observe(
				end.parentElement,
			);
		});
		const reply = "The next milestone is ready. ".repeat(70).trim();
		events({ type: "stream.start", ...live });
		events({ type: "stream.text_delta", ...live, delta: reply });
		await page.getByText(reply, { exact: true }).waitFor();
		await page.waitForFunction(atEnd);
		assert.deepEqual(await page.evaluate(() => window.endVisibility), [true], "Follow each part of a new reply.");
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}

// A tab can outlive a host update which replaced its lazy formatting bundle.
export async function checkMissingFormatter(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage();
	page.setDefaultTimeout(5000);
	try {
		await fixture.host.db.updateSettings({ onboardingCompleted: true });
		const chat = await fixture.host.runtime.createChannel({ agentId: "agent-tome" });
		const markup = "**Saved answer** with <button>untrusted HTML</button>";
		const formatting = Promise.withResolvers();
		const requested = page.waitForRequest("**/assets/message-markdown-*.js");
		await page.route("**/assets/message-markdown-*.js", async (route) => {
			await formatting.promise;
			return route.fulfill({ status: 404 });
		});
		await page.route(`**/api/channels/${chat.id}?history=page`, async (route) => {
			const response = await route.fetch();
			const json = await response.json();
			json.messages = [
				{
					id: "1",
					createdAt: new Date().toISOString(),
					role: "assistant",
					thinking: "**Checking the draft**\n\n**Revising the introduction**",
					content: [
						markup,
						"~~~tome-ui",
						'<panel title="Sample"></panel>',
						"~~~",
						"The last paragraph is still readable.",
					].join("\n"),
				},
			];
			await route.fulfill({ response, json });
		});
		await fixture.open(page, `/channel/${chat.id}`);
		try {
			await page.getByRole("button", { name: "Copy reply" }).waitFor();
			await requested;
			assert.doesNotMatch(
				await page.locator("[data-transcript-column]").innerText(),
				/\*\*Saved answer|<button>|<panel/,
			);
		} finally {
			formatting.resolve();
		}
		await page.getByText("Plain text only", { exact: true }).waitFor();
		const transcript = await page.locator("body").innerText();
		assert.ok(transcript.includes(markup));
		assert.ok(transcript.includes("The last paragraph is still readable."));
		assert.ok(!transcript.includes("<panel"));
		assert.equal(await page.getByRole("button", { name: "untrusted HTML" }).count(), 0);
		const release = Promise.withResolvers();
		await page.route("**/assets/*.js", async (route) => {
			await release.promise;
			await route.continue();
		});
		const summary = page.locator("details").filter({ has: page.getByText("Reasoning summary", { exact: true }) });
		try {
			await summary.locator("summary").click();
			await summary.getByText("Checking the draft").waitFor();
			assert.doesNotMatch(await summary.innerText(), /\*\*/);
		} finally {
			release.resolve();
		}
		await summary.locator("strong").filter({ hasText: "Revising the introduction" }).waitFor();
		const input = page.getByLabel("Message", { exact: true });
		await input.fill("Next question");
		assert.equal(await input.inputValue(), "Next question");
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
