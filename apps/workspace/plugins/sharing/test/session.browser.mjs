import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";

export async function checkSessionAccess({ owner, guest, model, host, chat }) {
	const button = (page, name) => page.getByRole("button", { name, exact: true });
	const steer = owner.getByLabel("Allow Maya to steer");
	const agent = button(guest, "Agent");
	assert.equal(await agent.count(), 0);
	assert.equal(await steer.isEnabled(), false);
	await owner.getByLabel("Chat history for Maya").selectOption("conversation");
	await steer.check();
	await agent.click();
	const input = guest.getByLabel("Message the agent");
	const waiting = Promise.withResolvers();
	model.setResponses([
		async () => {
			await waiting.promise;
			return fauxAssistantMessage("First answer");
		},
		fauxAssistantMessage("New title applied."),
	]);
	try {
		await input.fill("Check the page");
		await guest.route("**/agent", (route) => route.fulfill({ status: 409, json: { error: "Agent is switching" } }), {
			times: 1,
		});
		await button(guest, "Send").click();
		await guest.getByText("Agent is switching").waitFor();
		assert.equal(await input.inputValue(), "Check the page");
		await button(guest, "Send").click();
		await button(guest, "Steer now").waitFor();
		await input.fill("Use a new title");
		await button(guest, "Steer now").click();
		await guest.getByText("Instruction sent.").waitFor();
		await owner.getByText("Last guest instruction · Maya", { exact: true }).waitFor({ timeout: 5500 });
	} finally {
		waiting.resolve();
	}
	await guest.getByText("Maya · Steer", { exact: true }).waitFor();
	await guest.getByText(/New title applied/).waitFor();
	await owner.getByText("Last guest instruction · Maya", { exact: true }).waitFor();
	await steer.uncheck();
	await agent.waitFor({ state: "detached" });
	const workspace = (await host.db.getAgent(chat.agentId)).workspaceDir;
	await writeFile(
		join(workspace, "apply.html"),
		'<title>Try me</title><button style="width:100vw;height:100vh" onclick="document.title=\'Clicked\'">Try</button>',
	);
	const action = async (input) =>
		fetch(`${host.url}/api/channels/${chat.id}/preview/app`, {
			method: "POST",
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify(input),
		});
	assert.equal((await action({ action: "start", entry: "apply.html" })).status, 200);
	const preview = owner.getByLabel("Preview for Maya");
	await preview.selectOption("read");
	await guest.route(/\/preview\/[a-f0-9-]+\?version=/, (route) => route.fulfill({ status: 503, json: {} }), {
		times: 1,
	});
	await button(guest, "Preview").click();
	await button(guest, "Reconnect preview").press("Enter");
	const image = guest.getByRole("img", { name: "Try me" });
	await image.waitFor();
	await image.evaluate((img) => img.decode());
	assert.ok(await image.evaluate((img) => img.naturalWidth > 0));
	assert.equal(await button(guest, "Interact with app").count(), 0);
	await preview.selectOption("edit");
	await button(guest, "Interact with app").click();
	await guest.getByRole("img", { name: "Clicked" }).waitFor();
	assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	const text = guest.getByLabel("Text for preview");
	await text.fill("Keep this");
	await guest.route(/\/preview\/[a-f0-9-]+$/, (route) => route.fulfill({ status: 403, json: {} }), { times: 1 });
	await button(guest, "Insert").click();
	await guest.getByText(/Could not send input/).waitFor();
	assert.equal(await text.inputValue(), "Keep this");
	await preview.selectOption("none");
	await button(guest, "Preview").waitFor({ state: "detached" });
	assert.equal(await guest.getByRole("img", { name: "Clicked" }).count(), 0);
	await action({ action: "stop" });
}
