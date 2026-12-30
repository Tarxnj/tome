import assert from "node:assert/strict";
import { AssistantEntry, ToolResultEntry, UserEntry, conversationId } from "@tome/agent";
import { contentText, fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from "@tome/ai";
import { collectPage, createTestHost, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkStepHistory(browser) {
	const fixture = await createTestHost({ webDistDir });
	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	const { host } = fixture;
	const gate = Promise.withResolvers();
	page.setDefaultTimeout(7000);
	try {
		const model = fauxProvider({ provider: "steps", models: [{ id: "reader", name: "Reader", reasoning: true }] });
		host.auth.models.setProvider(model.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "steps", defaultModel: "reader" });
		const chat = await host.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
		const store = host.runtime.store;
		const conversation = conversationId(chat.runtimeConversationId);
		const runId = "earlier";
		await store.admitSubmission(
			conversation,
			{ type: "input", content: "Check the source." },
			{ now: Date.now(), runIdFactory: () => runId },
		);
		const call = fauxToolCall("read", { path: "source.md" }, { id: "final-read" });
		const [answerEntry] = await store.appendEntries(conversation, [
			{
				kind: AssistantEntry.kind,
				model: [fauxAssistantMessage([fauxText("Source checked."), call], { stopReason: "toolUse" })],
			},
			{
				kind: ToolResultEntry.kind,
				model: [
					{
						role: "toolResult",
						toolCallId: call.id,
						toolName: call.name,
						timestamp: Date.now(),
						content: [fauxText("Source notes.")],
						isError: false,
					},
				],
			},
		]);
		await store.settleRun(conversation, {
			runId,
			settlement: { status: "done", answerEntryId: answerEntry.id },
			afterFailedRun: "drain",
			now: Date.now(),
		});
		await store.appendEntries(
			conversation,
			Array.from({ length: 41 }, (_, i) => [
				{ kind: UserEntry.kind, data: { displayText: `Check draft ${i + 1}.` } },
				{
					kind: AssistantEntry.kind,
					model: [
						fauxAssistantMessage([fauxThinking(`Checked revision ${i + 1}.`), { type: "text", text: "Done." }]),
					],
				},
			]).flat(),
		);
		const answer = "Draft saved.";
		const report = "Ready for review.";
		const correction = "Keep the amounts in CAD.";
		const queued = "Then summarize the estimate.";
		const seen = [];
		model.setResponses([
			fauxAssistantMessage(
				[
					fauxThinking("**Checking the estimate**"),
					fauxToolCall("write", { path: "estimate.md", content: "# Estimate" }, { id: "save" }),
				],
				{ stopReason: "toolUse" },
			),
			({ messages }) => {
				seen.push(messages.at(-1));
				return fauxAssistantMessage(answer);
			},
			async ({ messages }) => {
				seen.push(messages.at(-1));
				await gate.promise;
				return fauxAssistantMessage(report);
			},
		]);
		await fixture.open(page, `/channel/${chat.id}`);
		const field = page.getByLabel("Message", { exact: true });
		const steps = page.getByRole("region", { name: "Conversation steps" });
		const choose = steps.getByRole("combobox", { name: "Steps for reply" });
		const send = async (text, key = "Enter") => {
			await field.fill(text);
			await field.press(key);
		};
		const button = (name) => page.getByRole("button", { name, exact: true });
		const waiting = page.getByRole("region", { name: "Waiting messages" });
		const showReply = button("Steps for this reply");
		await showReply.last().click();
		await steps.getByText("Check draft 41.", { exact: true }).waitFor();
		assert.equal(await choose.inputValue(), "", "Opening the latest reply follows new work");
		await send("Write the estimate.");
		const allow = page.getByRole("button", { name: /Allow once/ });
		await allow.waitFor();
		assert.equal(await choose.inputValue(), "", "The latest view must stay live");
		await steps.getByRole("button", { name: "Review in chat" }).click();
		await steps.waitFor({ state: "hidden" });
		await page.locator('section[aria-label="Needs you"]:focus').waitFor();
		assert.equal(await allow.isEnabled(), true, "Review leaves approval for the user");
		await page.setViewportSize({ width: 320, height: 300 });
		await field.fill("Check the estimate. ".repeat(30));
		const approval = page.getByRole("region", { name: "Needs you" });
		assert.ok(
			(await approval.boundingBox()).height >= (await allow.boundingBox()).height,
			"Keep the full approval button visible while writing a correction.",
		);
		await allow.click({ trial: true });
		await field.fill("");
		await page.setViewportSize({ width: 1440, height: 900 });
		await button("Show steps").click();
		await send(queued, "Alt+Enter");
		await waiting.getByText(queued).waitFor();
		await send(correction);
		await waiting.getByText(correction).waitFor();
		assert.equal(await steps.getByText(correction).count(), 0, "The timeline includes only delivered input");
		await allow.click();
		await page
			.getByRole("region", { name: "Conversation history" })
			.getByText(answer, { exact: true })
			.first()
			.waitFor();
		await steps.getByText(queued, { exact: true }).waitFor();
		await waiting.waitFor({ state: "hidden" });
		const reply = page.locator("[data-message]").filter({ hasText: answer }).last();
		await reply.getByRole("button", { name: "Steps for this reply", exact: true }).click();
		assert.equal(await choose.evaluate((el) => el.selectedOptions[0].text), "Write the estimate.");
		await steps.getByText(correction, { exact: true }).waitFor();
		await steps.getByText("Reasoning summary", { exact: true }).click();
		await steps.locator("strong").getByText("Checking the estimate", { exact: true }).waitFor();
		assert.equal(await steps.getByText(queued, { exact: true }).count(), 0);
		gate.resolve();
		await page.getByText(report, { exact: true }).first().waitFor();
		assert.equal(
			await page
				.locator("[data-message]")
				.filter({ hasText: report })
				.getByRole("button", { name: "Steps for this reply" })
				.count(),
			0,
		);
		assert.ok((await showReply.count()) >= 2);
		assert.deepEqual(
			seen.map((message) => contentText(message.content)),
			[correction, queued],
		);
		assert.equal(await choose.evaluate((el) => el.selectedOptions[0].text), "Write the estimate.");
		await page.route(
			`**/api/channels/${chat.id}/history?*`,
			(route) => route.fulfill({ status: 503, json: { error: "Disconnected" } }),
			{ times: 1 },
		);
		await button("Load earlier steps").click();
		await steps.getByRole("button", { name: "Try loading earlier messages again" }).click();
		await choose.selectOption({ label: "Check the source." });
		await steps.locator("ol").getByText("Check the source.", { exact: true }).waitFor();
		assert.equal(
			await steps.locator("ol").getByText("Check draft 1.", { exact: true }).count(),
			0,
			"A tool that ended a reply must not absorb the next request.",
		);
		await choose.selectOption({ label: "Check draft 1." });
		await steps.getByText("Reasoning summary", { exact: true }).click();
		await steps.getByText("Checked revision 1.", { exact: true }).waitFor();
		await button("Close steps panel").click();
		await button("Show steps").click();
		await choose.waitFor();
		assert.equal(await choose.evaluate((el) => el.selectedOptions[0].text), "Check draft 1.");
		assert.equal(await button("Load earlier steps").count(), 0);
		await page.setViewportSize({ width: 320, height: 685 });
		await choose.selectOption({ label: "Latest reply" });
		await steps.getByText("No steps to show.").waitFor();
		assert.ok(await steps.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
		await collectPage(page);
	} finally {
		gate.resolve();
		await page.close();
		await fixture.dispose();
	}
}
