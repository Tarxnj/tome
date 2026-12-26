import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { visitPage } from "../../../test/browser/browser-host.mjs";
import { fauxAssistantMessage } from "@tome/ai";

export async function checkReports({ page, server, faux }) {
	const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
	const host = async () => {
		await visitPage(page, `${server.url}/settings/extensions`);
		await page.getByRole("switch", { name: "Enable host plugin Reports" }).waitFor();
	};
	const reports = () => page.getByRole("switch", { name: "Enable host plugin Reports" });
	const view = () => page.getByRole("heading", { name: "Reports", exact: true });
	async function expectVisibleResult(result) {
		await result.waitFor();
		assert.ok(
			await result.evaluate((node) => {
				const box = node.getBoundingClientRect();
				return node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
			}),
			"Show the response to Preview results above the dialog buttons without a second scroll",
		);
	}
	const project = await server.db.createProject({ name: "Personal", projectMachine: "" });
	const work = await server.runtime.createChannel({ agentId: project.id });
	faux.setResponses([fauxAssistantMessage("Project reviewed.")]);
	await server.runtime.sendMessage(work.id, { content: "Check the project's open chats" });
	await visitPage(page, `${server.url}/channel/${work.id}`);
	await page.getByText("Project reviewed.", { exact: true }).waitFor();
	const designs = [];
	for (const answer of ["One", "Two"]) {
		const design = await server.db.createProject({ name: "Design" });
		designs.push(design.id);
		const channel = await server.runtime.createChannel({ agentId: design.id });
		faux.setResponses([fauxAssistantMessage(answer)]);
		await server.runtime.sendMessage(channel.id, { content: "Review open chats" });
		await visitPage(page, `${server.url}/channel/${channel.id}`);
		await page.getByText(answer, { exact: true }).waitFor();
	}
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	faux.setResponses([
		fauxAssistantMessage(
			"A local report.\n\n```tome-report\nreturn { columns: ['Topic', 'Count'], rows: [['=cmd', chats.length]] };\n```",
		),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Make a report for my open chats" });
	await host();
	assert.equal(await reports().getAttribute("aria-checked"), "false");
	await reports().press("Space");
	await button("Open reports").click();
	await view().waitFor();
	await button("New report").click();
	const start = page.getByRole("combobox", { name: "Start with" });
	await start.selectOption({ label: "Usage by project" });
	assert.equal(await page.getByLabel("Report name").inputValue(), "Usage by project");
	await page.getByRole("combobox", { name: "Period" }).selectOption("7");
	await page.getByLabel("Messages containing").fill("open chats");
	await button("Preview results").click();
	await page.getByRole("table").waitFor();
	const totals = page.getByRole("table").locator("tbody tr");
	assert.equal(await totals.count(), 4);
	for (const name of ["Personal", "Personal (no project)", ...designs.map((id) => `Design (${id})`)]) {
		const group = totals.filter({ has: page.getByRole("cell", { name, exact: true }) });
		assert.equal(await group.getByRole("cell").nth(1).innerText(), "1");
	}
	const download = page.waitForEvent("download");
	await button("Export CSV").click();
	const csv = await readFile(await (await download).path(), "utf8");
	assert.match(csv, /^"Personal \(no project\)",1,/m);
	assert.match(csv, /^"Personal",1,/m);
	for (const id of designs) assert.ok(csv.includes(`"Design (${id})",1,`));
	await page.keyboard.press("Escape");
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	await button("New report").click();
	await page.getByLabel("Report name").fill("Weekly overview");
	await page.getByRole("combobox", { name: "Period" }).selectOption("90");
	await page.getByLabel("Messages containing").fill("open chats");
	await button("Preview results").click();
	await page.getByRole("table").waitFor();
	await page.getByRole("switch", { name: "Refresh automatically" }).click();
	await button("Save report").click();
	await page.getByRole("heading", { name: "Weekly overview" }).waitFor();
	const history = page.getByLabel("Saved result");
	const original = await history.inputValue();
	await page.setViewportSize({ width: 360, height: 780 });
	const row = page.getByRole("table").locator("tbody tr").first();
	await row.waitFor();
	assert.equal(
		await row.evaluate((el) =>
			[...el.querySelectorAll("td")]
				.map((td) => td.getBoundingClientRect().top)
				.every((y, i, list) => !i || y > list[i - 1]),
		),
		true,
		"Stack narrow report values with their labels",
	);
	await page.setViewportSize({ width: 1360, height: 850 });
	await button("Run now").click();
	await history.locator("option").nth(1).waitFor({ state: "attached" });
	await history.selectOption(original);
	await button("Edit report").click();
	await page.getByText("Report code", { exact: true }).click();
	await page.setViewportSize({ width: 360, height: 780 });
	await page.getByLabel("JavaScript", { exact: true }).fill("return undefined;");
	await button("Preview results").click();
	await expectVisibleResult(page.getByRole("alert").filter({ hasText: "Return columns" }));
	await button("Cancel").click();
	await button("Edit report").click();
	await start.selectOption({ label: "Usage by project" });
	await page.getByRole("combobox", { name: "Period" }).selectOption("7");
	await page.getByLabel("Messages containing").fill("");
	await button("Save report").click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	assert.equal(
		await history.evaluate((el) => el.selectedIndex),
		0,
		"Show the newly saved result after editing a report while viewing an older run",
	);
	await page.getByRole("table").getByText("Tokens", { exact: true }).filter({ visible: true }).first().waitFor();
	await page.getByText("Last 7 days", { exact: true }).waitFor();
	await history.selectOption(original);
	await page.getByText("Revision 1", { exact: true }).waitFor();
	assert.equal(await page.getByText("Last 90 days · “open chats”", { exact: true }).isVisible(), true);
	assert.equal(await page.getByText("Last 7 days", { exact: true }).isVisible(), false);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await button("Review report").click();
	await button("Cancel").click();
	await button("Review report").click();
	await button("Save report").waitFor();
	assert.equal(
		await button("Save report").evaluate(
			(el) => el.getBoundingClientRect().bottom <= el.closest('[role="dialog"]').getBoundingClientRect().bottom,
		),
		true,
		"Keep actions visible while reviewing a long report",
	);
	await page.getByLabel("Report name").fill("From the agent");
	await button("Preview results").click();
	await expectVisibleResult(page.getByRole("cell", { name: "=cmd" }));
	await page.setViewportSize({ width: 1360, height: 850 });
	await button("Save report").click();
	await page.getByRole("status").filter({ hasText: "Report saved" }).waitFor();
	await visitPage(page, `${server.url}/reports`);
	await page.getByRole("heading", { name: "From the agent" }).waitFor();
	// An automatic refresh of another report must not switch the open result.
	await server.runtime.createChannel({ agentId: "agent-tome" });
	const firstChoice = page.getByLabel("Choose a report").locator("option").first();
	await firstChoice.filter({ hasText: "Weekly overview" }).waitFor({ state: "attached", timeout: 13000 });
	assert.equal(
		await page.getByLabel("Choose a report").evaluate((el) => el.selectedOptions[0]?.text),
		"From the agent",
	);
	const downloading = page.waitForEvent("download");
	await button("Export CSV").click();
	const exported = await readFile(await (await downloading).path(), "utf8");
	assert.match(exported, /"'=cmd"/);
	await page.setViewportSize({ width: 360, height: 780 });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
	const choose = page.getByLabel("Choose a report");
	await choose.selectOption({ label: "Weekly overview" });
	await page.getByRole("heading", { name: "Weekly overview" }).waitFor();
	await choose.selectOption({ label: "From the agent" });
	await page.getByRole("heading", { name: "From the agent" }).waitFor();
	await button("Delete report").click();
	await button("Cancel").click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	await button("Delete report").click();
	await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
	await page.getByRole("heading", { name: "Weekly overview" }).waitFor();
	await host();
	await reports().click();
	await button("Open reports").waitFor({ state: "hidden" });
}
