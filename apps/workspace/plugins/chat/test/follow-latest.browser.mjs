import assert from "node:assert/strict";
import { conversationId, UserEntry } from "@tome/agent";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkFollowLatest({ page, server, faux }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const id = conversationId(chat.runtimeConversationId);
	const makeMessage = (content) => ({
		kind: UserEntry.kind,
		model: [{ role: "user", content, timestamp: Date.now() }],
	});
	await server.runtime.store.appendEntries(
		id,
		Array.from({ length: 96 }, (_, i) => makeMessage(`Travel receipt ${i}`)),
	);
	const url = `${server.url}/channel/${chat.id}`;
	const reads = new Set();
	const readPath = `/api/channels/${chat.id}/read`;
	page.on("request", (request) => {
		const url = new URL(request.url());
		if (url.pathname === readPath) reads.add(url.searchParams.get("at"));
	});
	const input = page.getByLabel("Message", { exact: true });
	const jump = page.getByRole("button", { name: "Jump to latest" });
	const list = page.getByRole("region", { name: "Conversation history" });
	const checkScrollBoundary = async () => {
		const scroll = await page.locator("[data-chat-column]").evaluate((column) => {
			column.scrollTop = column.scrollHeight;
			return column.scrollTop;
		});
		assert.equal(scroll, 0, "Scrolling past the last message must not move the whole chat into blank space.");
	};
	const end = () =>
		page.waitForFunction(
			() => {
				const column = document.querySelector("[data-transcript-column]");
				const list = column?.parentElement;
				if (!list) return false;
				const bottom = list.scrollTop + list.clientHeight;
				return list.scrollHeight - bottom < 2 && bottom - Math.max(list.clientHeight, column.offsetHeight) < 2;
			},
			undefined,
			{ timeout: 3500 },
		);
	const revealUnread = async (reveal) => {
		const { lastMessageAt } = await server.db.getChannel(chat.id);
		assert.ok(lastMessageAt);
		assert.equal(reads.has(lastMessageAt), false, "An offscreen reply should stay unread.");
		const seen = page.waitForRequest(
			(request) => {
				const url = new URL(request.url());
				return url.pathname === readPath && url.searchParams.get("at") === lastMessageAt;
			},
			{ timeout: 3500 },
		);
		await Promise.all([seen, reveal()]);
		await end();
	};
	const scrollUp = async () => {
		await list.evaluate((el) => {
			el.scrollTop = 0;
		});
		await jump.waitFor({ timeout: 3000 });
	};
	for (const { width, height } of [
		{ width: 1360, height: 860 },
		{ width: 320, height: 620 },
	]) {
		await page.setViewportSize({ width, height });
		await visitPage(page, url);
		await input.waitFor();
		await end();
		await checkScrollBoundary();
		// Clearing and replacing a draft can resize the message box twice before the next paint.
		await list.evaluate((el) => {
			el.style.minHeight = `${el.clientHeight + 44}px`;
			void el.scrollTop;
			el.style.removeProperty("min-height");
			el.firstElementChild.style.paddingBottom = "80px";
		});
		await end();
		await list.evaluate((el) => {
			el.firstElementChild.style.removeProperty("padding-bottom");
		});
		await end();
		// A streamed row can grow, collapse and be replaced again before the next frame.
		await list.evaluate(async (el) => {
			const column = el.firstElementChild;
			await new Promise(requestAnimationFrame);
			column.style.paddingBottom = "120px";
			await new Promise(requestAnimationFrame);
			column.style.removeProperty("padding-bottom");
			void el.scrollTop;
			column.style.paddingBottom = "180px";
		});
		await end();
		await list.evaluate((el) => el.firstElementChild.style.removeProperty("padding-bottom"));
		await end();
		await list.evaluate((el) => {
			el.scrollTop -= 110;
		});
		await jump.waitFor({ timeout: 2500 });
		// A new row can arrive after hiding the jump button but before the next scroll event.
		await list.evaluate((el) => {
			const observer = new MutationObserver(() => {
				observer.disconnect();
				void el.scrollTop;
				el.firstElementChild.style.paddingBottom = "72px";
			});
			observer.observe(el.parentElement, { childList: true });
		});
		await jump.click();
		await end();
		assert.equal(await list.evaluate((el) => el.firstElementChild.style.removeProperty("padding-bottom")), "72px");
		await end();
		// A trackpad gesture can start with a small move just before another line renders.
		const reading = await list.evaluate(async (el) => {
			el.scrollTop -= 24;
			const top = el.scrollTop;
			await new Promise(requestAnimationFrame);
			el.firstElementChild.style.paddingBottom = "140px";
			return top;
		});
		await jump.waitFor({ timeout: 2500 });
		assert.equal(await list.evaluate((el) => el.scrollTop), reading, "Let the user scroll up while a reply grows.");
		await list.evaluate((el) => el.firstElementChild.style.removeProperty("padding-bottom"));
		await jump.click();
		await end();
		await scrollUp();
		const pending = Promise.withResolvers();
		const reply = `Expense summary for ${width}. ${"All costs are included. ".repeat(90)}Final total ${width}.`;
		faux.setResponses([() => pending.promise]);
		try {
			await input.fill(`Total the receipts for ${width}`);
			await input.press("Enter");
			await page
				.locator('[data-chat-message="user"]')
				.filter({ hasText: `Total the receipts for ${width}` })
				.waitFor();
			await end();
			assert.equal(await jump.count(), 0, "Sending from the history should resume following the chat.");
			await page.setViewportSize({ width, height: height - 145 });
			await end();
		} finally {
			pending.resolve(fauxAssistantMessage(reply));
		}
		await page.getByText(`Final total ${width}.`, { exact: false }).last().waitFor();
		await end();
		// A new layout can land just before or just after the reader moves.
		await list.evaluate((el, scrollFirst) => {
			const move = () => {
				el.scrollTop = 0;
			};
			const grow = () => {
				el.firstElementChild.style.paddingBottom = "100px";
			};
			if (scrollFirst) {
				move();
				grow();
			} else {
				requestAnimationFrame(() => {
					requestAnimationFrame(move);
					grow();
				});
			}
		}, width === 320);
		await jump.waitFor({ timeout: 2500 });
		const before = await list.evaluate((el) => el.scrollTop);
		faux.setResponses([
			fauxAssistantMessage([fauxThinking("**Comparing totals**"), fauxText(`I have more details for ${width}.`)]),
		]);
		await server.runtime.sendMessage(chat.id, { content: "Another device added a note." });
		await page.getByText(`I have more details for ${width}.`, { exact: true }).last().waitFor();
		assert.equal(await list.evaluate((el) => el.scrollTop), before, "An incoming reply should not move a reader.");
		// A rejected receipt must refresh the chat, including changes already saved by another device.
		const updatedTitle = `Travel receipts for ${width}`;
		await page.route(
			`${server.url}${readPath}?**`,
			async (route) => {
				const at = new URL(route.request().url()).searchParams.get("at");
				await server.db.updateChannel(chat.id, { summary: updatedTitle, lastReadAt: at });
				await route.fulfill({ status: 409, json: { error: "Refresh this conversation." } });
			},
			{ times: 1 },
		);
		await revealUnread(() => jump.click());
		await page.getByRole("heading", { name: updatedTitle }).waitFor({ timeout: 5000 });
		// Collapsing a detail can return to the bottom without dispatching another scroll event.
		const summary = page.getByText("Reasoning summary", { exact: true }).last();
		await summary.click();
		await page.getByText("Comparing totals", { exact: true }).last().waitFor();
		await summary.click();
		await page.getByText("Comparing totals", { exact: true }).last().waitFor({ state: "hidden" });
		await end();
		faux.setResponses([fauxAssistantMessage(`All receipts match. ${"Paid in full. ".repeat(60)}Checked ${width}.`)]);
		await server.runtime.sendMessage(chat.id, { content: "Check once more." });
		await page.getByText(`Checked ${width}.`, { exact: false }).last().waitFor();
		await end();
		await page.getByRole("button", { name: "Computer", exact: true }).click();
		if (width === 1360) {
			const expand = page.getByRole("button", { name: "Expand workspace" });
			await expand.waitFor();
			await end();
			await checkScrollBoundary();
			await expand.click();
		}
		await list.waitFor({ state: "hidden" });
		const hiddenReply = `Your trip to Lisbon for ${width} is confirmed.`;
		faux.setResponses([fauxAssistantMessage(hiddenReply)]);
		await server.runtime.sendMessage(chat.id, { content: "Confirm the trip." });
		await page.getByText(hiddenReply, { exact: true }).first().waitFor({ state: "attached" });
		await revealUnread(() => page.getByRole("button", { name: "Close computer panel" }).click());
		if (width === 320) {
			await page.getByRole("button", { name: "Open navigation" }).click();
			const sidebar = page.getByRole("complementary", { name: "Threads" });
			await sidebar.waitFor();
			const behindMenu = "Your new flight leaves from gate 14.";
			faux.setResponses([fauxAssistantMessage(behindMenu)]);
			await server.runtime.sendMessage(chat.id, { content: "Which gate?" });
			await page.getByText(behindMenu, { exact: true }).last().waitFor({ state: "attached" });
			await revealUnread(() => sidebar.getByRole("button", { name: "Collapse sidebar" }).click());
		}
		await visitPage(page);
		await input.waitFor();
		await end();
	}
}

export async function checkFollowSteps({ page, server, faux }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const agent = await server.db.getAgent("agent-tome", chat.id);
	await writeFile(join(agent.workspaceDir, "chapter.md"), "Book draft");
	const next = Promise.withResolvers(),
		final = Promise.withResolvers(),
		finish = Promise.withResolvers();
	const step = (name) =>
		fauxAssistantMessage(
			[
				fauxText(`${name}. ${"Reviewing the revised chapter before preparing a new draft. ".repeat(56)}`),
				fauxToolCall("read", { path: "chapter.md" }, { id: name }),
			],
			{ stopReason: "toolUse" },
		);
	faux.setResponses([step("First"), () => next.promise, () => final.promise, () => finish.promise]);
	const steps = page.getByRole("region", { name: "Conversation steps" });
	const events = steps.getByRole("list").first();
	const atEnd = () =>
		page.waitForFunction(() => {
			const list = document.querySelector(".chat-steps");
			const box = list?.parentElement;
			if (!box || box.scrollHeight <= box.clientHeight) return false;
			const bottom = box.getBoundingClientRect().bottom - parseFloat(getComputedStyle(box).paddingBottom);
			return Math.abs(list.getBoundingClientRect().bottom - bottom) < 2;
		});
	const move = (bottom) =>
		events.evaluate((list, bottom) => {
			const frame = list.parentElement;
			return new Promise((resolve) => {
				frame.addEventListener("scroll", () => resolve(frame.scrollTop), { once: true });
				frame.scrollTop = bottom ? frame.scrollHeight : 0;
				// Streaming can grow a step before the browser dispatches this scroll.
				if (bottom) list.style.paddingBottom = "120px";
			});
		}, bottom);
	try {
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await server.runtime.sendMessage(chat.id, { content: "Review the chapter" });
		await page.getByRole("button", { name: "Show steps", exact: true }).click();
		await steps.getByText(/^First\. Reviewing/).waitFor();
		await atEnd();
		assert.equal(await move(false), 0);
		next.resolve(step("Second"));
		await steps.getByText(/^Second\. Reviewing/).waitFor();
		const top = await events.evaluate(async (list) => {
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			return list.parentElement.scrollTop;
		});
		assert.equal(top, 0, "Reading earlier steps must hold position as the agent adds work");
		await move(true);
		await atEnd();
		// A streaming row can collapse and be replaced in one frame before the scroll event arrives.
		await events.evaluate((list) => {
			list.style.removeProperty("padding-bottom");
			void list.parentElement.scrollTop;
			list.style.paddingBottom = "180px";
		});
		await atEnd();
		await events.evaluate((list) => list.style.removeProperty("padding-bottom"));
		final.resolve(step("Third"));
		await steps.getByText(/^Third\. Reviewing/).waitFor();
		await atEnd();
	} finally {
		next.resolve(step("Second"));
		final.resolve(step("Third"));
		finish.resolve(fauxAssistantMessage("Ready."));
	}
	await page.getByRole("button", { name: "Close steps panel" }).click();
	await page
		.getByRole("region", { name: "Conversation history" })
		.getByText("Ready.", { exact: true })
		.first()
		.waitFor();
}
