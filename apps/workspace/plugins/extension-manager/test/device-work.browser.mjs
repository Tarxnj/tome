import { strict as assert } from "node:assert";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkDeviceWork({ page, server, faux }) {
	const author = await server.db.createProfile({ name: "Panel author", enabledTools: ["read", "bash"] });
	const chat = await server.runtime.createChannel({ agentId: author.id });
	const url = `${server.url}/channel/${chat.id}`;
	const source = `const label: string = "Morning brief";
export default {
  name: "morning-brief",
  documentation: "A short summary to start your day.",
  ui: {
    id: "morning-brief", name: label,
    views: ["panel"],
    html: "<h2>Today’s priorities</h2>"
  }
};`;
	const button = (name) => page.getByRole("button", { name, exact: true });
	const access = `${server.url}/api/channels/${chat.id}/device-work`;
	const failCheck = () =>
		page.route(access, (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
	const location = button("Work location, This computer");
	const dialog = page.getByRole("dialog", { name: "Work location" });
	const error = dialog.getByRole("alert").filter({ hasText: "Couldn’t check device access." });
	await failCheck();
	await visitPage(page, url);
	await location.click();
	await error.waitFor();
	assert.equal(await button("Allow access").count(), 0);
	await page.unroute(access);
	await button("Try again").click();
	await button("Allow access").click();
	await button("Revoke access").waitFor();
	await page.keyboard.press("Escape");
	await visitPage(page);
	await page.locator('button[aria-description="Work on this device is allowed"]').waitFor();
	const resume = Promise.withResolvers();
	faux.setResponses([
		fauxAssistantMessage(
			[fauxToolCall("manage_plugin", { action: "disable", plugin: "preview" }, { id: "disable" })],
			{ stopReason: "toolUse" },
		),
		async () => {
			await resume.promise;
			return fauxAssistantMessage(
				[fauxToolCall("manage_plugin", { action: "create", plugin: "morning-brief", source }, { id: "draft" })],
				{ stopReason: "toolUse" },
			);
		},
		fauxAssistantMessage("I queued your morning brief panel."),
	]);
	const input = page.getByLabel("Message", { exact: true });
	try {
		await failCheck();
		await input.fill("Disable Preview and create a morning brief panel.");
		await input.press("Enter");
		await location.click();
		await error.waitFor();
		assert.ok(await button("Revoke access").isEnabled());
		await page.unroute(access);
		await button("Try again").click();
		await dialog.getByText("Disable preview", { exact: true }).waitFor();
		assert.equal(await error.count(), 0);
		await dialog.getByText("Waiting for agents to finish", { exact: true }).waitFor();
		const cancel = button("Cancel change");
		assert.equal(await cancel.getAttribute("aria-description"), "preview");
		await expectActionFailure(page, cancel, access, "Cancellation unavailable");
		await cancel.click();
		await dialog.getByText("Cancelled", { exact: true }).waitFor();
		assert.equal(await cancel.count(), 0);
		assert.equal(await dialog.getByRole("alert").count(), 0);
		await page.keyboard.press("Escape");
	} finally {
		resume.resolve();
	}
	await page.getByText("I queued your morning brief panel.", { exact: true }).waitFor();
	await location.click();
	await dialog.getByText("Applied", { exact: true }).waitFor();
	assert.equal(await dialog.getByText("Cancelled", { exact: true }).count(), 1);
	assert.equal(await dialog.getByText("Install morning-brief").count(), 1);
	await button("Revoke access").click();
	await button("Allow access").waitFor();
	await page.keyboard.press("Escape");
	await visitPage(page, `${server.url}/panels/host/morning-brief`);
	await page.frameLocator('iframe[title="Morning brief panel"]').getByText("Today’s priorities").waitFor();
}
