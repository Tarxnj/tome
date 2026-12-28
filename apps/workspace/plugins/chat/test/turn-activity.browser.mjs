import assert from "node:assert/strict";
import { defineExtension } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider, fauxThinking, fauxToolCall } from "@tome/ai";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { collectPage, createTestHost, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";
import { assertThreadAlignment } from "../../../test/browser/thread-layout.mjs";

export async function checkTurnActivity(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1300, height: 830 } });
	page.setDefaultTimeout(5500);
	try {
		const model = fauxProvider({ provider: "examples", models: [{ id: "reader", name: "Reader", reasoning: true }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "examples", defaultModel: "reader" });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const agent = await host.db.getAgent("agent-tome", chat.id);
		const read = (path) =>
			fauxAssistantMessage(
				[
					...(path === "release.md" ? [fauxThinking("Checking the notes.")] : []),
					fauxToolCall("read", { path }, { id: "lookup" }),
				],
				{ stopReason: "toolUse" },
			);
		const first = "release.md",
			second = "release-checklist-with-an-unusually-long-name-to-read-on-a-phone.md";
		await writeFile(join(agent.workspaceDir, first), "Approved");
		await writeFile(join(agent.workspaceDir, second), "Ready");
		const next = Promise.withResolvers();
		const start = Promise.withResolvers();
		const finish = Promise.withResolvers();
		const pending = Promise.withResolvers();
		host.runtime.reloadExtensions([
			defineExtension({
				name: "hold-second-read",
				hooks: {
					async beforeTool(call) {
						if (call.arguments.path?.endsWith(second)) await start.promise;
					},
					async afterTool(call) {
						if (call.arguments.path?.endsWith(second)) await finish.promise;
					},
				},
			}),
		]);
		model.setResponses([read(first), () => next.promise, () => pending.promise]);
		await fixture.open(page, `/channel/${chat.id}`);
		const file = page.getByRole("button", { name: `Open ${second} in Files`, exact: true });
		const work = page.getByRole("button", { name: /^Worked for/ });
		const steps = page.getByRole("region", { name: "Conversation steps" });
		const show = page.getByRole("button", { name: "Show steps", exact: true });
		const close = page.getByRole("button", { name: "Close steps panel" });
		const openFile = (path) => steps.getByRole("button", { name: `Open ${path} in Files`, exact: true });
		try {
			await host.runtime.sendMessage(chat.id, { content: "Compare my notes." });
			const saved = page.locator("[data-message]").getByRole("button", { name: `Open ${first} in Files` });
			await saved.waitFor();
			next.resolve(read(second));
			const current = page.locator(".tool-header").filter({ hasText: second });
			await current.getByText("Preparing", { exact: true }).waitFor();
			assert.ok(await saved.isVisible());
			start.resolve();
			const reading = current.getByRole("button", { name: "Reading file", exact: true });
			await reading.waitFor();
			assert.ok(await saved.isVisible());
			await visitPage(page);
			await reading.waitFor();
			assert.ok(await saved.isVisible());
			await show.click();
			const step = steps.getByRole("button", { name: "Reading file", exact: true });
			await step.waitFor();
			assert.equal(await step.getAttribute("aria-expanded"), "true", "The active tool opens in Steps");
			assert.equal(await reading.first().getAttribute("aria-expanded"), "false", "Reading in chat stays compact");
			await step.click();
			assert.equal(await step.getAttribute("aria-expanded"), "false");
			await openFile(first).waitFor();
			assert.equal(
				await steps.locator(".tool-header").count(),
				2,
				"Reusing the call ID on the next step must preserve the previous file",
			);
			finish.resolve();
			await openFile(second).waitFor();
			assert.equal(
				await steps.locator(".tool-header").count(),
				2,
				"Streaming into a saved step must not duplicate it.",
			);
			await close.click();
			await file.waitFor();
			assert.equal(await work.count(), 0);
		} finally {
			next.resolve(read(second));
			start.resolve();
			finish.resolve();
			pending.resolve(fauxAssistantMessage("Both drafts are ready."));
		}
		const reply = page.getByText("Both drafts are ready.", { exact: true }).first();
		await reply.waitFor();
		await work.waitFor();
		await assertThreadAlignment(page, work, reply);
		assert.match(await work.innerText(), /2 steps/);
		await work.press("Enter");
		await file.waitFor({ state: "hidden" });
		assert.equal(await work.getAttribute("aria-expanded"), "false");
		assert.ok(await reply.isVisible());
		await page.setViewportSize({ width: 390, height: 844 });
		await work.click();
		await file.waitFor();
		assert.equal(await work.getAttribute("aria-expanded"), "true");
		await assertThreadAlignment(page, work, reply);
		const readRow = page.locator(".tool-line").filter({ has: file }).last();
		await readRow.getByRole("button", { name: "Read file", exact: true }).click();
		assert.ok(
			await file.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
			"Show the full source path on expanding a read",
		);
		const snippets = readRow.locator("pre");
		assert.deepEqual(
			await snippets.allTextContents(),
			["Ready"],
			"A successful read shows its contents without duplicating its file name as JSON",
		);
		model.setResponses([read("unavailable.md"), read("release.md"), fauxAssistantMessage("One file was missing.")]);
		await host.runtime.sendMessage(chat.id, { content: "Check the other note." });
		await page.getByText("One file was missing.", { exact: true }).first().waitFor();
		assert.equal(await work.count(), 1);
		await page
			.locator(".tool-header")
			.filter({ hasText: "unavailable.md" })
			.getByText("Error", { exact: true })
			.waitFor();
		const input = page.getByLabel("Message", { exact: true });
		await input.fill("/steps");
		await input.press("Enter");
		await steps
			.locator(".tool-header")
			.filter({ hasText: "unavailable.md" })
			.getByText("Error", { exact: true })
			.waitFor();
		assert.equal(await openFile(second).count(), 0);
		const selector = steps.getByRole("combobox", { name: "Steps for reply" });
		await selector.selectOption({ label: "Compare my notes." });
		await openFile(second).waitFor();
		assert.ok(
			await steps.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
			"The selected reply's timeline fits the phone.",
		);
		assert.equal(await steps.getByText("Error", { exact: true }).count(), 0);
		await openFile(second).click();
		await page.getByRole("region", { name: "File contents" }).getByText("Ready", { exact: true }).first().waitFor();
		const url = page.url();
		const appearance = new URL("/settings/appearance", url).href;
		const settings = page.getByRole("group", { name: "Chat activity", exact: true });
		const choose = async (label) => {
			await visitPage(page, appearance);
			await settings.waitFor();
			const option = settings.getByRole("button", { name: label, exact: true });
			await option.click();
			await page.waitForFunction((label) => document.documentElement.dataset.chatActivity === label, label);
			assert.equal(await option.getAttribute("aria-pressed"), "true");
			assert.ok(
				await settings.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
				"Activity options must fit a phone",
			);
			await visitPage(page, url);
			await work.first().waitFor();
		};
		await choose("Compact");
		assert.equal(await work.first().getAttribute("aria-expanded"), "false");
		assert.match(await work.last().innerText(), /1 step\b/);
		assert.equal(await file.count(), 0);
		await page
			.locator(".tool-header")
			.filter({ hasText: "unavailable.md" })
			.getByText("Error", { exact: true })
			.first()
			.waitFor();
		await work.first().click();
		await file.waitFor();
		await choose("Summaries");
		await page.getByText("Checking the notes.", { exact: true }).first().waitFor();
		const summaryRead = page
			.locator(".tool-header")
			.filter({ hasText: second })
			.getByRole("button", { name: "Read file", exact: true });
		assert.equal(await summaryRead.getAttribute("aria-expanded"), "false");
		await choose("Expanded");
		const issue = page.locator(".tool-line").filter({ hasText: "unavailable.md" }).last();
		await issue.getByText("File not found.", { exact: true }).waitFor();
		assert.equal(await issue.locator("pre:visible").count(), 0);
		await issue.getByText("Technical details", { exact: true }).click();
		await issue
			.locator("pre")
			.filter({ hasText: /ENOENT/ })
			.waitFor();
		await issue.getByText("Technical details", { exact: true }).click();
		await page.getByText("Checking the notes.", { exact: true }).first().waitFor();
		assert.equal(await summaryRead.getAttribute("aria-expanded"), "true");
		await page.locator("pre").getByText("Ready", { exact: true }).first().waitFor();
		await summaryRead.click();
		assert.equal(
			await summaryRead.getAttribute("aria-expanded"),
			"false",
			"Explicit changes override the initial view",
		);
		await visitPage(page, appearance);
		await page.getByRole("button", { name: "Reset appearance", exact: true }).click();
		await page.waitForFunction(() => document.documentElement.dataset.chatActivity === "Standard");
		await visitPage(page, url);
		await work.waitFor();
		assert.equal(await work.getAttribute("aria-expanded"), "true");
		assert.equal(await summaryRead.getAttribute("aria-expanded"), "false");
		assert.equal(await page.getByText("Checking the notes.", { exact: true }).count(), 0);
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
