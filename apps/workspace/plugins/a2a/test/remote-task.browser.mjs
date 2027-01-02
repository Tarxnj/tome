import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { createTomeServer, expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkRemoteTask(page, sender, dataDir, chatId) {
	const receiver = await createTomeServer({ dataDir, port: 0, useLock: false });
	try {
		const model = fauxProvider({ provider: "remote", models: [{ id: "test", name: "Test" }] });
		receiver.auth.models.setProvider(model.provider);
		await receiver.db.updateSettings({ defaultProvider: "remote", defaultModel: "test", onboardingCompleted: true });
		await receiver.db.updateAgent("agent-tome", {
			a2aExposed: true,
			enabledTools: ["write"],
			toolPolicy: "ask_destructive",
		});
		const reviewer = await receiver.db.createProfile({ name: "Research" });
		await receiver.db.updateAgent(reviewer.id, { a2aExposed: true });
		const peer = await sender.a2a.addPeer({ name: "Test receiver", url: receiver.url, authToken: receiver.token });
		await visitPage(page, `${sender.url}/settings/devices`);
		const map = page.getByLabel("Machine map");
		await map.getByText("Test receiver", { exact: true }).waitFor();
		await map.getByRole("button", { name: "Send task" }).click();
		const dialog = page.getByRole("dialog");
		const click = (name) => dialog.getByRole("button", { name, exact: true }).click();
		await click("Copy chat");
		await dialog.getByLabel("Source chat").selectOption(chatId);
		await dialog.getByLabel("Chat text to copy").waitFor();
		assert.match(
			await dialog.getByLabel("Chat text to copy").textContent(),
			/Save a word counter[\s\S]*I counted three words/,
		);
		assert.equal(await dialog.getByRole("button", { name: "Send reviewed text" }).isDisabled(), true);
		await dialog.getByLabel("Receiving agent").selectOption({ label: "Research" });
		await click("Send reviewed text");
		await dialog.getByText(/Open the shared chat/).waitFor();
		const copied = await receiver.runtime.listChannels();
		assert.equal(copied.length, 1);
		assert.equal(copied[0].agentId, reviewer.id);
		await receiver.db.updateAgent(reviewer.id, { a2aExposed: false });
		await click("New request");
		model.setResponses([
			fauxAssistantMessage([
				fauxToolCall("write", { path: "report.txt", content: "Private draft" }, { id: "write-report" }),
			]),
			fauxAssistantMessage("Saved the report."),
		]);
		await dialog.getByLabel("Remote request").fill("Save the report.");
		await click("Send to agent");
		await dialog.getByLabel("Remote activity").getByText("waiting approval").waitFor({ timeout: 9000 });
		assert.doesNotMatch(await dialog.textContent(), /Private draft|report\.txt/);
		const [pending] = await receiver.db.approvals.list({ status: "pending" });
		await receiver.runtime.decideApproval(pending.id, "allow_once");
		await dialog.getByText("Saved the report.", { exact: true }).waitFor({ timeout: 9000 });
		await page.keyboard.press("Escape");
		await sender.a2a.removePeer(peer.id);
	} finally {
		await receiver.close();
	}
}

export async function checkRemoteRecovery(page, dialog) {
	const button = (name) => dialog.getByRole("button", { name, exact: true });
	const path = "**/api/a2a/peers/*/tasks";
	const status = button("Check status");
	const id = "travel-request";
	const responses = ["working", "offline", "input-required", "working", "canceled"];
	const actions = [];
	await page.route(path, (route) => {
		actions.push(route.request().postDataJSON());
		const state = responses.shift();
		if (state === "offline") return route.fulfill({ status: 503, json: { error: "Remote host offline." } });
		const output = state === "canceled" ? "Task state: canceled" : "";
		return route.fulfill({ json: { state, taskId: id, peerName: "Local test agent", output } });
	});
	try {
		await button("New request").click();
		await button("Copy chat").click();
		await button("Back").click();
		await button("Find by task ID").click();
		const field = dialog.getByLabel("Task ID");
		await field.fill(id);
		await status.click();
		await dialog.getByText("Remote host offline.").waitFor();
		assert.equal(await field.inputValue(), id);
		await status.click();
		await dialog.getByText(/Check the receiving host/).waitFor();
		await status.click();
		await dialog.getByRole("heading", { name: "working" }).waitFor();
		const cancel = button("Cancel task");
		await expectActionFailure(page, cancel, path, "Could not stop the request.");
		await cancel.click();
		await dialog.getByRole("heading", { name: "canceled" }).waitFor();
		await dialog.getByText("Task state: canceled", { exact: true }).waitFor();
		assert.deepEqual(
			actions,
			["status", "status", "status", "status", "cancel"].map((action) => ({ action, taskId: id })),
		);
	} finally {
		await page.unroute(path);
	}
}
