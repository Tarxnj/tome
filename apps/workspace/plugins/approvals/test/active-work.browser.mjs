import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import assert from "node:assert/strict";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkActiveWork({ page, server, faux, browser }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "answer.md", content: "private draft" }, { id: "save" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Finished."),
	]);
	const activity = "**/api/activity/tasks*";
	const offline = (route) => route.fulfill({ status: 503, json: { error: "Unavailable." } });
	await page.route(activity, offline);
	await visitPage(page, `${server.url}/activity`);
	const alert = page.getByRole("alert").filter({ hasText: "Couldn’t load active work." });
	await alert.waitFor();
	await page.unroute(activity, offline);
	await alert.getByRole("button", { name: "Retry" }).press("Enter");
	await alert.waitFor({ state: "hidden" });
	await page.getByRole("button", { name: "Export CSV" }).waitFor();
	await server.runtime.sendMessage(chat.id, { content: "Save the project notes" });
	const list = page.getByRole("list", { name: "Work in progress" });
	await list.getByText("Needs approval").waitFor({ timeout: 7500 });
	assert.doesNotMatch(await list.innerText(), /private draft/);
	await list.getByRole("button", { name: /Save the project notes/ }).waitFor({ timeout: 4500 });
	await page.getByRole("heading", { name: "History", exact: true }).waitFor({ timeout: 3000 });
	await page.getByText("All workspaces", { exact: true }).first().waitFor({ state: "attached", timeout: 3000 });
	const child = await server.runtime.createChannel({
		agentId: chat.agentId,
		parentChannelId: chat.id,
		startedBy: "subagent",
		approvalMode: "ask_always",
	});
	await server.db.createSubagent({
		parentChannelId: chat.id,
		childChannelId: child.id,
		parentAgentId: chat.agentId,
		targetAgentId: child.agentId,
		kind: "subagent",
		role: "Verify",
		task: "Review notes",
		readOnly: false,
	});
	faux.setResponses([
		fauxAssistantMessage(
			[fauxToolCall("write", { path: "check.txt", content: "private verification" }, { id: "check" })],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Stopped."),
		fauxAssistantMessage("Stopped."),
	]);
	await server.runtime.sendMessage(child.id, { content: "Verify the delivery" });
	await list.getByText("Needs approval").nth(1).waitFor({ timeout: 7500 });
	assert.match(await list.getByRole("button").first().innerText(), /Save the project notes/);
	const queued = await server.runtime.sendMessage(child.id, { content: "Follow next.", delivery: "followUp" });
	await server.runtime.sendMessage(child.id, { content: "Change this.", delivery: "steer" });
	const childWork = list.getByRole("button").nth(1);
	await childWork.getByText("1 steering message", { exact: false }).waitFor({ timeout: 4000 });
	await childWork.getByText("1 follow-up", { exact: false }).waitFor({ timeout: 4000 });
	assert.doesNotMatch(await list.innerText(), /private verification|Follow next|Change this/);
	const second = await browser.newPage({ locale: "fr-CA", viewport: { width: 360, height: 780 } });
	try {
		await visitPage(second, `${server.url}/activity`);
		const translated = second.getByRole("list", { name: "Travail en cours" });
		await translated.getByText("Approbation requise", { exact: true }).nth(1).waitFor({ timeout: 6500 });
		await second.getByRole("heading", { name: "Activité", exact: true }).waitFor({ timeout: 3000 });
		await second.getByRole("button", { name: "Exporter le CSV" }).waitFor({ timeout: 3000 });
		assert.equal(await translated.evaluate((n) => n.closest("[lang]")?.lang), "fr");
		assert.ok(await second.locator("[data-page-shell]").evaluate((n) => n.scrollWidth <= n.clientWidth));
		const childLines = translated.getByRole("button").nth(1);
		await childLines.getByText("1 consigne", { exact: false }).waitFor();
		await server.runtime.withdrawMessage(child.id, queued.submissionId);
		await childWork.getByText("1 follow-up", { exact: false }).waitFor({ state: "hidden", timeout: 4000 });
		const title = await childLines.getByText("Verify the delivery", { exact: true }).boundingBox();
		const status = await childLines.getByText("Approbation requise", { exact: true }).boundingBox();
		assert.ok(title && status);
		assert.ok(
			Math.abs(title.x - status.x) < 1,
			`Child title and status are misaligned by ${Math.abs(title.x - status.x)}px`,
		);
		await translated.getByRole("button", { name: /Sous-tâche de Save the project notes/ }).waitFor({ timeout: 2500 });
		const filter = second.getByRole("textbox", { name: "Filtrer l’activité" });
		await filter.fill("introuvable");
		await second.getByRole("button", { name: "Effacer les filtres" }).click({ timeout: 3500 });
		assert.equal(await filter.inputValue(), "");
		await collectPage(second);
	} finally {
		await second.close();
	}
	await page.setViewportSize({ width: 360, height: 780 });
	assert.equal(await list.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
	await list.getByRole("button").first().focus();
	await page.keyboard.press("Enter");
	await page.waitForURL(`**/channel/${chat.id}`);
	const [request] = await server.db.approvals.list({ channelId: chat.id, status: "pending" });
	await server.runtime.decideApproval(request.id, "deny");
	await page.getByText("Stopped.", { exact: true }).first().waitFor();
	await visitPage(page, server.url);
	const home = page.getByRole("region", { name: "In progress" });
	await home.getByText("Needs approval").waitFor();
	assert.equal(await home.getByRole("button").count(), 1);
	await page.keyboard.press("ControlOrMeta+k");
	const palette = page.getByRole("dialog", { name: "Command palette" });
	await palette.getByText("Save the project notes", { exact: true }).waitFor();
	assert.doesNotMatch(await palette.innerText(), /Verify the delivery/);
	await palette.getByRole("combobox").fill("Verify the delivery");
	await palette.getByText("Verify the delivery", { exact: true }).first().waitFor();
	await page.keyboard.press("Escape");
	await palette.waitFor({ state: "hidden" });
	await home.getByRole("button", { name: /Save the project notes/ }).click();
	await page.waitForURL(`**/channel/${chat.id}`);
	await page.getByRole("button", { name: "Subagents 1", exact: true }).click();
	const panel = page.getByRole("region", { name: "Subagent threads" });
	await panel.getByText("Verify", { exact: true }).waitFor();
	await panel.getByRole("button", { name: "Open thread" }).click();
	await page.waitForURL(`**/channel/${child.id}`);
	const [childRequest] = await server.db.approvals.list({ channelId: child.id, status: "pending" });
	await server.runtime.decideApproval(childRequest.id, "deny");
	await visitPage(page, `${server.url}/activity`);
	await page.getByRole("button", { name: "Export CSV" }).waitFor();
	await list.waitFor({ state: "hidden" });
	const elsewhere = await server.runtime.createChannel({ agentId: chat.agentId });
	await page.route(activity, (route) =>
		route.fulfill({
			json: [
				{
					channelId: chat.id,
					agentId: chat.agentId,
					profileId: chat.profileId,
					parentChannelId: null,
					tasks: 2,
					steering: 0,
					followUps: 0,
					state: "timer",
					wakeAt: Date.UTC(2030, 6, 21, 12, 22),
				},
				...["worker", "capacity"].map((state, index) => ({
					channelId: `wait${index}`,
					agentId: chat.agentId,
					profileId: chat.profileId,
					parentChannelId: null,
					tasks: 1,
					steering: 0,
					followUps: 0,
					state,
				})),
				...[child, elsewhere].map((row, index) => ({
					channelId: row.id,
					agentId: row.agentId,
					profileId: row.profileId,
					parentChannelId: row.parentChannelId ?? null,
					tasks: 1,
					steering: 0,
					followUps: 0,
					state: "running",
					runningTools: index + 1,
				})),
			],
		}),
	);
	try {
		await visitPage(page);
		await list.getByText(/Next timer at .*2030/).waitFor({ timeout: 4500 });
		await list.getByText("Waiting for a compatible worker").waitFor();
		await list.getByText("Waiting for another task").waitFor();
		await list.getByText("1 tool running").waitFor();
		await list.getByText("2 tools running").waitFor();
		assert.ok(await list.evaluate((el) => el.scrollWidth <= el.clientWidth));
	} finally {
		await page.unroute(activity);
	}
}
