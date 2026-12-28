import assert from "node:assert/strict";
import { AssistantEntry, UserEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkCompaction({ page, server, faux, browser }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	const other = await server.runtime.createChannel({ agentId: "agent-tome" });
	await server.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: UserEntry.kind, model: [{ role: "user", content: "Friday launch", timestamp: 1 }] },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Please share the report.")] },
		{
			kind: UserEntry.kind,
			model: [{ role: "user", content: "Project update ".repeat(8000), timestamp: 2 }],
			data: { displayText: "Check the report." },
		},
	]);
	const phone = await browser.newPage({ viewport: { width: 320, height: 650 }, hasTouch: true });
	const url = `${server.url}/channel/${chat.id}`;
	const input = page.getByLabel("Message", { exact: true });
	const send = page.getByRole("button", { name: "Send message", exact: true });
	const cancel = (tab) => tab.getByRole("button", { name: "Cancel compaction" });
	const paused = Promise.withResolvers();
	let requests = 0;
	page.on("request", (request) => {
		if (request.url().endsWith(`/channels/${chat.id}/compact`)) requests++;
	});
	faux.setResponses([
		() => paused.promise,
		fauxAssistantMessage(
			"## Goal\nLaunch on Friday.\n\n## Next steps\n1. Test the update.\n2. Confirm support coverage.",
		),
	]);
	try {
		await visitPage(page, url);
		await visitPage(phone, url);
		await phone.getByLabel("Message", { exact: true }).waitFor();
		await input.fill("/compa");
		await input.press("Tab");
		assert.equal(await input.inputValue(), "/compact ");
		await input.pressSequentially("Keep launch dates");
		await input.press("Enter");
		await page.getByText("Compacting context…", { exact: true }).waitFor();
		await cancel(page).waitFor();
		await cancel(phone).waitFor();
		assert.equal(await input.inputValue(), "");
		assert.equal(await page.getByRole("listbox", { name: "Commands and skills" }).count(), 0);
		await input.fill("/compact");
		assert.equal(await send.isDisabled(), true);
		await input.press("Enter");
		await input.fill("/help");
		await input.press("Enter");
		const help = page.getByRole("dialog", { name: "Commands", exact: true });
		await help.waitFor();
		await page.keyboard.press("Escape");
		await help.waitFor({ state: "hidden" });
		await input.fill("My next question");
		assert.equal(await send.isDisabled(), true);
		await input.press("Enter");
		assert.equal(await input.inputValue(), "My next question");
		await visitPage(phone, `${server.url}/channel/${other.id}`);
		await phone.getByLabel("Message", { exact: true }).fill("A different chat");
		assert.equal(await phone.getByRole("button", { name: "Send message" }).isEnabled(), true);
		await visitPage(phone, url);
		await cancel(phone).waitFor();
		await visitPage(phone);
		await cancel(phone).waitFor();
		const bounds = await cancel(phone).boundingBox();
		assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 320 && bounds.y + bounds.height <= 650);
		await cancel(phone).tap();
		await page.getByText("Compaction cancelled.", { exact: true }).waitFor();
		assert.equal(requests, 1);
		assert.equal(await input.inputValue(), "My next question");
		assert.equal(await send.isEnabled(), true);
		paused.resolve(fauxAssistantMessage("Discard this summary."));
		await input.fill("/compact");
		await send.click();
		const summary = page.locator("summary").filter({ hasText: "Context compacted" });
		await summary.click();
		await page.getByRole("heading", { name: "Goal" }).waitFor();
		await page.getByText("Launch on Friday.", { exact: true }).waitFor();
		assert.equal(await page.getByText(/<summary>|Discard this summary/).count(), 0);
		assert.equal(requests, 2);
		await phone.setViewportSize({ width: 320, height: 540 });
		await phone.locator("summary").filter({ hasText: "Context compacted" }).tap();
		const last = phone.getByText("Confirm support coverage.", { exact: true });
		await last.waitFor();
		const bottom = await last.boundingBox();
		const prompt = await phone.getByRole("group", { name: "Message input" }).boundingBox();
		assert.ok(
			bottom && prompt && bottom.y + bottom.height <= prompt.y,
			"Opening a short summary should reveal it above the input.",
		);
	} finally {
		paused.resolve(fauxAssistantMessage("Discard this summary."));
		await collectPage(phone);
		await phone.close();
	}

	await checkAutomaticCompaction(page, server);
}

async function checkAutomaticCompaction(page, server) {
	const model = fauxProvider({
		provider: "test-auto",
		models: [{ id: "small", name: "Small", contextWindow: 24_576 }],
	});
	server.auth.models.setProvider(model.provider);
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", provider: "test-auto", modelId: "small" });
	await server.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{
			kind: UserEntry.kind,
			model: [{ role: "user", content: "report entry\n".repeat(6300), timestamp: 1 }],
			data: { displayText: "Review the private report." },
		},
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("I will keep it private.")] },
	]);
	const summary = Promise.withResolvers();
	model.setResponses([
		() => summary.promise,
		fauxAssistantMessage("Report checked."),
		fauxAssistantMessage("Friday."),
	]);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	const send = page.getByRole("button", { name: "Send message", exact: true });
	await input.waitFor();
	try {
		await server.runtime.sendMessage(chat.id, { content: "Check the report." });
		await page.getByText("The reply will resume automatically.").waitFor();
		assert.equal(await page.getByRole("button", { name: "Cancel compaction" }).count(), 0);
		await input.fill("/compact");
		assert.ok(await send.isDisabled(), "A duplicate command must not turn the Send button into Stop.");
		await input.press("Enter");
		assert.equal(await input.inputValue(), "/compact");
		await input.fill("When is the deadline?");
		await input.press("Alt+Enter");
		await page.getByRole("region", { name: "Waiting messages" }).getByText("When is the deadline?").waitFor();
	} finally {
		summary.resolve(fauxAssistantMessage("## Goal\nCheck the report."));
	}
	await page.getByText("Friday.", { exact: true }).first().waitFor();
	assert.equal(await page.getByText("Compacting context…", { exact: true }).count(), 0);
}
