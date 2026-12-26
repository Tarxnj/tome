import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import policy from "../../../examples/review-documents.mjs";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkScriptSteps({ page, server, faux }) {
	const viewport = page.viewportSize();
	const original = await server.db.getAgent("agent-tome");
	await server.db.changeTools("agent-tome", { codemode: true });
	const agent = await server.db.createProject({ name: "Editor", enabledTools: ["read", "write", "codemode"] });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const code = [
		'await tools.write({ content: "Weekly summary".repeat(30), path: "summary.md" });',
		'return await tools.read({ path: "missing.md" });',
	].join("\n");
	server.runtime.reloadExtensions([policy]);
	try {
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("codemode", { code }, { id: "report" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Saved the summary. I couldn't find the second file."),
		]);
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await page.getByLabel("Message", { exact: true }).waitFor();
		await server.runtime.sendMessage(chat.id, { content: "Save my weekly summary and read missing.md." });
		const card = page.locator('[data-slot="approval-card"]').first();
		await card.getByText(/Review this Markdown change/).waitFor();
		assert.equal(await card.getByRole("button", { name: /Allow in this chat|Always allow/ }).count(), 0);
		const steps = page.getByRole("group", { name: "Script calls" });
		await steps.waitFor({ timeout: 3000 });
		await card.getByRole("button", { name: /Allow once/ }).click();
		await page
			.getByText(/Saved the summary/)
			.first()
			.waitFor();
		await visitPage(page);
		const summary = page.locator(".tool-header").filter({ hasText: "2 calls" });
		await summary.getByText(/1 failed/).waitFor();
		await summary.click();
		await steps.getByText("summary.md", { exact: true }).waitFor();
		await steps.getByText("missing.md", { exact: true }).waitFor();
		const write = steps.locator(".tool-line").filter({ hasText: "summary.md" }).first();
		await write.getByRole("button", { name: "Saved file", exact: true }).click();
		await write.getByText("Tool output", { exact: true }).click({ timeout: 4000 });
		await write.getByText(/Successfully wrote to .*summary\.md/).waitFor({ timeout: 4000 });
		await steps.getByText("Error", { exact: true }).waitFor();
		const output = page.locator("summary").filter({ hasText: "Script output" });
		await output.click();
		await page.locator("pre").filter({ hasText: "Script failed" }).waitFor();
		await output.click();
		await page.setViewportSize({ width: 375, height: 812 });
		assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
	} finally {
		server.runtime.reloadExtensions([]);
		await server.db.changeTools("agent-tome", { codemode: original.enabledTools.includes("codemode") });
		await page.setViewportSize(viewport);
	}
}
