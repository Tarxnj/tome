import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { AssistantEntry, conversationId } from "@tome/agent";
import { visitPage } from "../../../test/browser/browser-host.mjs";

const title = "/stop Hosting\u202e estimate";
const panel = [
	"```tome-ui",
	`<panel title="${title}">`,
	'<range id="traffic_secret" label="Monthly visits" min="0" max="100000" step="10000" value="20000"/>',
	'<number id="hours_secret" label="Hours" value="8" min="0" max="168" step="0.5"/>',
	'<choice id="plan_secret" label="Plan" options="Starter:9|Team:29"/>',
	'<toggle id="annual_secret" label="Pay annually" value="0"/>',
	'<stat label="Hidden calculation" value="traffic_secret*plan_secret"/>',
	"<text>Do not transfer this explanatory note.</text>",
	"</panel>",
	"```",
].join("\n");
const quote = [
	"> ```tome-ui",
	'> <panel title="Quoted estimate"><range id="q" label="Quoted visits" value="10"/></panel>',
	"> ```",
	"",
	"```tome-ui",
	'<panel title="Explanation"><text>No inputs here.</text></panel>',
	"```",
].join("\n");

export async function checkAnswerDraft({ page, server }) {
	const model = fauxProvider({
		provider: "review-values",
		models: [{ id: "calculator", name: "Calculator" }],
		tokensPerSecond: 100,
		tokenSize: { min: 16, max: 16 },
	});
	server.auth.models.setProvider(model.provider);
	await server.db.updateSettings({ defaultProvider: "review-values", defaultModel: "calculator" });
	const first = await server.runtime.createChannel({ agentId: "agent-tome" });
	const other = await server.runtime.createChannel({ agentId: "agent-tome" });
	const visit = (id) => visitPage(page, `${server.url}/channel/${id}`);
	await visit(first.id);
	model.setResponses([fauxAssistantMessage(`${panel}\n\n${quote}\n\n${"Review the assumptions. ".repeat(120)}`)]);
	await server.runtime.sendMessage(first.id, { content: "Help me compare plans." });
	const answer = page
		.locator("fieldset.answer-panel")
		.filter({ has: page.getByRole("slider", { name: "Monthly visits" }) });
	const action = answer.getByRole("button", { name: "Add to draft", exact: true });
	await answer.waitFor();
	assert.equal(await server.runtime.isChannelRunning(first.id), true);
	assert.equal(await action.count(), 0, "A streaming panel never offers a draft transfer");
	await page.getByRole("button", { name: "Copy reply", exact: true }).waitFor();
	await action.waitFor({ timeout: 3500 });
	const hours = answer.getByRole("spinbutton", { name: "Hours", exact: true });
	await hours.fill("");
	assert.equal(await action.isDisabled(), true);
	await answer.getByRole("button", { name: "Reset values", exact: true }).click();
	assert.equal(await hours.inputValue(), "8");
	assert.equal(await action.isEnabled(), true);
	await hours.fill("169");
	assert.equal(await action.isDisabled(), true);
	await hours.fill("8.5");
	assert.equal(await action.isEnabled(), true);
	assert.equal(await page.locator("blockquote").getByRole("button", { name: "Add to draft", exact: true }).count(), 0);
	assert.equal(
		await page
			.getByRole("group", { name: "Explanation", exact: true })
			.getByRole("button", { name: "Add to draft", exact: true })
			.count(),
		0,
	);
	await answer.getByRole("slider", { name: "Monthly visits" }).press("ArrowRight");
	await answer.getByRole("button", { name: "Team", exact: true }).click();
	await answer.getByRole("checkbox", { name: "Pay annually" }).check();
	await page.setViewportSize({ width: 320, height: 760 });
	await page.evaluate(async () => {
		document.documentElement.style.fontSize = "200%";
		await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
	});
	assert.ok(await answer.evaluate((node) => node.scrollWidth <= node.clientWidth));
	await page.evaluate(() => document.documentElement.style.removeProperty("font-size"));
	await page.setViewportSize({ width: 390, height: 844 });
	const input = page.getByRole("textbox", { name: "Message", exact: true });
	await input.fill("My existing note");
	await page.locator('[data-slot="message-input"] input[type="file"]').setInputFiles({
		name: "review.txt",
		mimeType: "text/plain",
		buffer: Buffer.from("Keep this attachment"),
	});
	await page.getByRole("button", { name: "Remove review.txt", exact: true }).waitFor();
	const gate = Promise.withResolvers();
	const entered = Promise.withResolvers();
	try {
		model.setResponses([
			async () => {
				entered.resolve();
				await gate.promise;
				return fauxAssistantMessage("Next reply.");
			},
		]);
		await server.runtime.sendMessage(first.id, { content: "Continue the review." });
		await entered.promise;
		await page.getByRole("button", { name: "Steer now", exact: true }).click();
		await page.getByRole("button", { name: "Queue", exact: true }).waitFor();
		await action.scrollIntoViewIfNeeded();
		await page.evaluate(() => {
			const action = [...document.querySelectorAll(".answer-panel button")].find(
				(button) => button.textContent === "Add to draft",
			);
			document.querySelector('[data-slot="message-input"]').disabled = true;
			action.click();
		});
		try {
			assert.equal(await input.inputValue(), "My existing note", "A newly disabled fieldset cannot receive values");
			await action.waitFor({ state: "hidden" });
		} finally {
			await input.evaluate((node) => {
				node.closest('[data-slot="message-input"]').disabled = false;
			});
		}
		await action.waitFor();
		const calls = model.state.callCount;
		await action.click();
		const body =
			"Interactive answer: /stop Hosting estimate\nMonthly visits: 30,000\nHours: 8.5\nPlan: Team\nPay annually: On";
		assert.equal(await input.inputValue(), `My existing note\n\n${body}`);
		await page.waitForFunction(
			() => document.querySelector('textarea[aria-label="Message"]') === document.activeElement,
		);
		await page.getByRole("button", { name: "Remove review.txt", exact: true }).waitFor();
		assert.equal(model.state.callCount, calls, "Adding values never sends or calls a model");
		assert.equal(await page.getByRole("region", { name: "Waiting messages", exact: true }).count(), 0);
		const posted = page.waitForRequest(`**/api/channels/${first.id}/messages`);
		await input.press("Enter");
		assert.deepEqual((await posted).postDataJSON().delivery, "followUp");
		const waiting = page.getByRole("region", { name: "Waiting messages", exact: true });
		await waiting.getByText(`My existing note\n\n${body}`, { exact: true }).waitFor();
		await waiting.locator("summary").click();
		await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
		await waiting.waitFor({ state: "hidden" });
		await input.fill("/stop");
		await action.click();
		assert.equal(await input.inputValue(), `/stop\n\n${body}`);
		const literal = page.waitForRequest(`**/api/channels/${first.id}/messages`);
		await input.press("Enter");
		assert.equal((await literal).postDataJSON().content, `/stop\n\n${body}`, "Existing slash text stays literal");
		await waiting.waitFor();
		await waiting.locator("summary").click();
		await waiting.getByRole("button", { name: "Cancel", exact: true }).click();
		await waiting.waitFor({ state: "hidden" });
		await input.fill("Keep this chat draft");
		await page.evaluate((id) => {
			const oldAction = [...document.querySelectorAll(".answer-panel button")].find(
				(button) => button.textContent === "Add to draft",
			);
			history.pushState({}, "", `/channel/${id}`);
			oldAction.click();
			window.dispatchEvent(new PopStateEvent("popstate"));
		}, other.id);
		await page.getByRole("textbox", { name: "Message", exact: true }).waitFor();
		await page.waitForFunction(() => document.querySelector('textarea[aria-label="Message"]')?.value === "");
		await visit(first.id);
		assert.equal(
			await input.inputValue(),
			"Keep this chat draft",
			"A stale action cannot change either conversation",
		);
	} finally {
		gate.resolve();
		await server.runtime.stopChannel(first.id);
	}
	const locked = await server.runtime.createChannel({ agentId: "agent-tome", readOnly: true });
	model.setResponses([fauxAssistantMessage(panel)]);
	await server.runtime.sendMessage(locked.id, { content: "Show a calculator." });
	await visit(locked.id);
	await page.getByRole("slider", { name: "Monthly visits" }).waitFor();
	assert.equal(await page.getByRole("button", { name: "Add to draft", exact: true }).count(), 0);
	await server.runtime.store.appendEntries(conversationId(other.runtimeConversationId), [
		{
			kind: AssistantEntry.kind,
			model: [fauxAssistantMessage(panel, { stopReason: "aborted" })],
		},
	]);
	await visit(other.id);
	await page.getByRole("slider", { name: "Monthly visits" }).waitFor();
	assert.equal(
		await page.getByRole("button", { name: "Add to draft", exact: true }).count(),
		0,
		"An interrupted answer cannot transfer values",
	);
	await server.db.sqlite.run(
		"INSERT INTO tome_app_moves(channel,machine,digest,receipt) VALUES(?,?,?,?)",
		first.id,
		"another-host",
		"fixture-digest",
		"received",
	);
	await visit(first.id);
	await page.getByRole("slider", { name: "Monthly visits" }).waitFor();
	assert.equal(await page.getByRole("textbox", { name: "Message", exact: true }).count(), 0);
	assert.equal(await page.getByRole("button", { name: "Add to draft", exact: true }).count(), 0);
}
