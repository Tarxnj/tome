import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkHomeProgress(page, host, model) {
	const project = await host.db.createProject({ name: "Steps", projectMachine: "" });
	const approval = await host.runtime.createChannel({ agentId: project.id, approvalMode: "ask_always" });
	const busy = await host.runtime.createChannel({ agentId: "agent-tome" });
	const release = Promise.withResolvers();
	const button = (name) => page.getByRole("button", { name, exact: true });
	const request = "Make a calculation";
	const task = "Write the summary";
	model.setResponses([
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return 2+3" }, { id: "sum" })], {
			stopReason: "toolUse",
		}),
		async () => {
			await release.promise;
			return fauxAssistantMessage("Summary complete.");
		},
		fauxAssistantMessage("Skipped the calculation."),
	]);
	try {
		await visitPage(page, `${host.url}/channel/${approval.id}`);
		const decline = page.getByRole("button", { name: /Decline/ }).first();
		await host.runtime.sendMessage(approval.id, { content: request });
		await decline.waitFor();
		await page.evaluate(() => localStorage.setItem("tome.archived", "{unreadable"));
		await host.runtime.sendMessage(busy.id, { content: task });
		await visitPage(page, host.url);
		const work = page.getByRole("region", { name: "In progress" });
		await work.getByText("Working", { exact: true }).waitFor();
		const rows = work.getByRole("button");
		assert.equal(await rows.count(), 2);
		assert.match(await rows.first().innerText(), /Make a calculation.*Needs approval/s);
		assert.match(await rows.last().innerText(), /Write the summary.*Working/s);
		await rows.first().click();
		await page.waitForURL(`**/channel/${approval.id}`);
		await decline.click();
		await page.getByText("Skipped the calculation.", { exact: true }).first().waitFor();
		if (await button("Thread sidebar").isVisible()) {
			await button("Thread sidebar").click();
			await button("Project settings").click();
			await page.waitForURL(`**/agent/${project.id}`);
			await page.getByLabel("Project instructions", { exact: true }).waitFor();
		}
	} finally {
		release.resolve();
		await page.evaluate(() => localStorage.removeItem("tome.archived"));
	}
	await visitPage(page, `${host.url}/channel/${busy.id}`);
	await page.getByText("Summary complete.", { exact: true }).first().waitFor();
}
