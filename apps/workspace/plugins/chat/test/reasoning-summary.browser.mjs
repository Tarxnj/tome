import { assertThreadAlignment } from "../../../test/browser/thread-layout.mjs";
import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxThinking } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkReasoningSummary(page, server) {
	const progress = fauxProvider({
		provider: "progress-fixture",
		models: [{ id: "summary", name: "Summary", reasoning: true }],
		tokenSize: { min: 5, max: 5 },
		tokensPerSecond: 8,
	});
	server.auth.models.setProvider(progress.provider);
	const report = await server.runtime.createChannel({
		agentId: "agent-tome",
		provider: "progress-fixture",
		modelId: "summary",
	});
	const summary =
		"**Checking totals**\n\n**Comparing categories**\nSee `budget.csv` and [notes](/private). ![image](/private) <button>Ignore</button>";
	progress.setResponses([fauxAssistantMessage([fauxThinking(summary), fauxText("Report ready.")])]);
	await visitPage(page, `${server.url}/channel/${report.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	await server.runtime.sendMessage(report.id, { content: "Check the budget" });
	const reasoning = page.locator("details").filter({ hasText: /Thinking…|Reasoning summary/ });
	await reasoning.getByText("Thinking…", { exact: true }).waitFor();
	await reasoning.locator("div").first().waitFor();
	await reasoning.locator("strong").filter({ hasText: "Checking totals" }).waitFor();
	await assertThreadAlignment(page, reasoning.getByRole("status"), reasoning.locator("strong").first());
	assert.equal(await page.getByText("Report ready.", { exact: true }).count(), 0);
	await page.getByText("Report ready.", { exact: true }).first().waitFor();
	await reasoning.locator("div").first().waitFor({ state: "hidden" });
	await reasoning.getByText("Reasoning summary", { exact: true }).click();
	await reasoning.locator("strong").filter({ hasText: "Comparing categories" }).waitFor();
	await reasoning.locator("code").filter({ hasText: "budget.csv" }).waitFor();
	assert.equal(await reasoning.locator("img,a,button").count(), 0);
	await assertThreadAlignment(
		page,
		reasoning.getByText("Reasoning summary", { exact: true }),
		reasoning.locator("strong").first(),
		page.getByText("Report ready.", { exact: true }).first(),
	);
	assert.doesNotMatch(await reasoning.innerText(), /\*\*/);
	await visitPage(page);
	await reasoning.getByText("Reasoning summary", { exact: true }).click();
	await reasoning.locator("strong").filter({ hasText: "Checking totals" }).waitFor();
}
