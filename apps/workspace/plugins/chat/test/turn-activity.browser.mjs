import assert from "node:assert/strict";
import { defineExtension } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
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
		const model = fauxProvider({ provider: "examples", models: [{ id: "reader", name: "Reader" }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "examples", defaultModel: "reader" });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const agent = await host.db.getAgent("agent-tome", chat.id);
		const read = (path) =>
			fauxAssistantMessage([fauxToolCall("read", { path }, { id: "lookup" })], { stopReason: "toolUse" });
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
			finish.resolve();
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
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
