import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { createTomeServer, visitPage } from "../../../test/browser/browser-host.mjs";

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
		assert.match(await dialog.getByLabel("Chat text to copy").textContent(), /Your project label is Studio/);
		await click("Send reviewed text");
		await dialog.getByText(/Open the shared chat/).waitFor();
		assert.equal((await receiver.runtime.listChannels()).length, 1);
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
		const [pending] = await receiver.db.listApprovals({ status: "pending" });
		await receiver.runtime.decideApproval(pending.id, "allow_once");
		await dialog.getByText("Saved the report.", { exact: true }).waitFor({ timeout: 9000 });
		await page.keyboard.press("Escape");
		await sender.a2a.removePeer(peer.id);
	} finally {
		await receiver.close();
	}
}
