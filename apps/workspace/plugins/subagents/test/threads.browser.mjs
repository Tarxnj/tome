import { insertMention } from "../../chat/test/message-input.browser.mjs";
import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkThreads(page, server) {
	const { id: agentId } = await server.db.createProject({
		name: "Editorial",
		allowSubagents: true,
		enabledTools: ["spawn_subagent"],
	});
	const parent = await server.runtime.createChannel({ agentId });
	await visitPage(page, `${server.url}/channel/${parent.id}`);
	const shortcut = page.getByRole("button", { name: /^Subagents \d+$/ });
	const show = () => shortcut.click({ timeout: 6500 });
	await page.getByRole("button", { name: "Conversation details" }).waitFor();
	assert.equal(await page.getByRole("button", { name: /^Subagents \d+$/ }).count(), 0);
	await page.getByRole("button", { name: "Conversation details" }).click();
	await page
		.getByRole("dialog", { name: "Conversation details" })
		.getByRole("button", { name: "Show subagents", exact: true })
		.click();
	await page.getByText("Ask in chat to delegate", { exact: false }).waitFor();
	await page.getByRole("button", { name: "Close subagents panel", exact: true }).click();
	for (const status of ["waiting_approval", "completed", "failed", "cancelled"]) {
		const child = await server.runtime.createChannel({ agentId, parentChannelId: parent.id, startedBy: "subagent" });
		const row = await server.db.createSubagent({
			parentChannelId: parent.id,
			childChannelId: child.id,
			parentAgentId: agentId,
			targetAgentId: agentId,
			kind: "subagent",
			role: `Check ${status}`,
			task: "Review notes",
			readOnly: true,
		});
		await server.db.updateSubagent(row.id, { status });
	}
	await visitPage(page, `${server.url}/channel/${parent.id}`);
	const group = page.getByRole("region", { name: "Subagent threads" });
	const open = group.getByRole("button", { name: "Open thread" });
	await shortcut.waitFor();
	assert.equal(await page.getByText("Check waiting_approval", { exact: true }).count(), 0);
	await shortcut.getByText("Needs you").waitFor();
	await show();
	await group.getByText("Check waiting_approval", { exact: true }).waitFor();
	await open.first().click();
	const back = page.getByRole("button", { name: "Back to parent conversation" });
	await back.waitFor();
	const initial = page.viewportSize();
	await page.setViewportSize({ width: 320, height: 680 });
	const title = await page.getByTitle("Rename conversation", { exact: true }).boundingBox();
	const project = await page.getByRole("button", { name: "Back to Editorial project" }).boundingBox();
	assert.ok(title.width >= 48 && project.y >= title.y + title.height, "Keep the project under a readable title");
	await back.click();
	await page.setViewportSize(initial);
	await page.waitForURL(`**/channel/${parent.id}`);
	await shortcut.waitFor();
	await insertMention(page, "Check waiting_approval", "subagent");
	assert.equal(await page.getByText("Check completed", { exact: true }).count(), 0);
	await show();
	await group.getByText("Check failed", { exact: true }).waitFor();
	assert.equal(await open.count(), 2);
	await group.getByText("2 threads · 1 completed · 1 cancelled").click();
	await group.getByText("Check completed").waitFor();
	assert.equal(await open.count(), 4);
	await visitPage(page);
	await show();
	await group.getByText("Check waiting_approval").waitFor();
	assert.equal(await open.count(), 2);
	assert.equal(await group.getByRole("searchbox").count(), 0);
	const size = page.viewportSize();
	let target;
	for (let i = 1; i <= 36; i++) {
		const child = await server.runtime.createChannel({ agentId, parentChannelId: parent.id, startedBy: "subagent" });
		if (i === 14) target = child.id;
		const row = await server.db.createSubagent({
			parentChannelId: parent.id,
			childChannelId: child.id,
			parentAgentId: agentId,
			targetAgentId: agentId,
			kind: "subagent",
			role: `Research ${i}`,
			task: `Review section ${i}`,
			readOnly: true,
		});
		await server.db.updateSubagent(row.id, { status: i > 20 ? "completed" : "running" });
	}
	for (const width of [1280, 390]) {
		await page.setViewportSize({ width, height: 820 });
		await visitPage(page, `${server.url}/channel/${parent.id}`);
		await shortcut.waitFor();
		assert.equal(await shortcut.count(), 1);
		assert.equal(await page.getByText(/^Research \d+$/).count(), 0);
		assert.equal(await page.getByRole("button", { name: /Research \d+/ }).count(), 0);
		assert.equal(
			await page.getByRole("complementary", { name: "Threads" }).getByText("Research 14", { exact: true }).count(),
			0,
		);
		await show();
		const active = group.getByRole("searchbox", { name: "Filter active threads" });
		await active.waitFor();
		assert.ok(
			await group.evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientHeight < window.innerHeight * 0.7),
		);
		await active.fill("SOME MISSING TASK");
		await group.getByText("No matching threads").waitFor();
		await active.fill("section 14");
		assert.equal(await open.count(), 1);
		await group.getByText("18 threads · 17 completed · 1 cancelled").click();
		await group.getByRole("searchbox", { name: "Filter past threads" }).fill("research 34");
		await group.getByText("Research 34", { exact: true }).waitFor();
		assert.equal(await open.count(), 2);
		await group.getByText("18 threads · 17 completed · 1 cancelled").click();
		await open.click();
		await page.waitForURL(`**/channel/${target}`);
		await page.getByRole("button", { name: "Back to parent conversation" }).click();
		await page.waitForURL(`**/channel/${parent.id}`);
	}
	if (size) await page.setViewportSize(size);
}
