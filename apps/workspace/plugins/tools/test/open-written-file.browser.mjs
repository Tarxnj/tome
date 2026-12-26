import { assertThreadAlignment } from "../../../test/browser/thread-layout.mjs";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { createTestHost, collectPage, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkWrittenFile(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1320, height: 860 } });
	page.setDefaultTimeout(6000);
	try {
		const model = fauxProvider({ provider: "file-tests", models: [{ id: "test", name: "Test model" }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "file-tests", defaultModel: "test" });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		const agent = await host.db.getAgent("agent-tome", chat.id);
		const path = "drafts/first note.md";
		const button = (name) => page.getByRole("button", { name, exact: true });
		const link = button(`Open ${path} in Files`);
		model.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path, content: "Original draft" }, { id: "save-note" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Saved the note."),
		]);
		await host.runtime.sendMessage(chat.id, { content: "Write a short note." });
		await fixture.open(page, `/channel/${chat.id}`);
		await page.getByText("Saved the note.", { exact: true }).first().waitFor();
		const saved = button("Saved file");
		const reply = page.getByText("Saved the note.", { exact: true }).first();
		await assertThreadAlignment(page, saved, reply);
		await saved.press("Enter");
		assert.equal(await saved.getAttribute("aria-expanded"), "true");
		await assertThreadAlignment(page, saved, reply);
		await saved.press("Space");
		assert.equal(await saved.getAttribute("aria-expanded"), "false");
		await writeFile(join(agent.workspaceDir, path), "Updated on disk");
		await link.press("Enter");
		assert.equal(await saved.getAttribute("aria-expanded"), "false", "Opening the file keeps the result collapsed");
		const preview = page.getByRole("region", { name: "File contents" });
		await preview.getByText("Updated on disk").first().waitFor();
		// A second click must not reuse a recently cached version while Files is visible.
		await writeFile(join(agent.workspaceDir, path), "Another change");
		await link.click();
		await preview.getByText("Another change").first().waitFor();
		assert.equal(await page.getByText(agent.workspaceDir, { exact: true }).count(), 0);
		await button("Edit file").click();
		const field = page.getByLabel("File text");
		assert.equal(await field.inputValue(), "Another change");
		await field.fill("Revised from the chat");
		await button("Save file").click();
		await field.waitFor({ state: "hidden" });
		assert.equal(await readFile(join(agent.workspaceDir, path), "utf8"), "Revised from the chat");
		await button("Back").click();
		await page.getByRole("button", { name: /^first note\.md\b/ }).waitFor();
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 390, height: 844 });
		await visitPage(page);
		await saved.waitFor();
		await assertThreadAlignment(page, saved, reply);
		await link.click();
		await preview.getByText("Revised from the chat").first().waitFor();
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
		await button("Edit file").click();
		await field.fill("Keep this unsaved edit");
		await writeFile(join(agent.workspaceDir, path), "Changed while editing");
		await button("Save file").click();
		await page.getByText(/The file changed/).waitFor();
		assert.equal(await field.inputValue(), "Keep this unsaved edit");
		assert.equal(await readFile(join(agent.workspaceDir, path), "utf8"), "Changed while editing");
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}
