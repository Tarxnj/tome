import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage } from "@tome/ai";
import assert from "node:assert/strict";
import { visitPage, expectActionFailure } from "../../../test/browser/browser-host.mjs";

export async function checkSkillUpdates(page, host, model) {
	const button = (name) => page.getByRole("button", { name, exact: true });
	const path = `${host.url}/api/skills`;
	const slug = "edit-draft";
	const endpoint = `${path}/${slug}`;
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	await visitPage(page, `${host.url}/skills`);
	await button("New skill").waitFor();
	const create = await fetch(path, {
		method: "POST",
		headers,
		body: JSON.stringify({ slug, title: "Remote skill", instructions: "Review for typos", agentIds: [] }),
	});
	assert.equal(create.status, 201);
	await button("Edit Remote skill").waitFor();
	const change = await fetch(endpoint, { method: "PATCH", headers, body: JSON.stringify({ title: "Revised title" }) });
	assert.equal(change.status, 200);
	await button("New skill").click();
	await page.getByRole("dialog").waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	await button("Edit Revised title").click();
	const share = page.getByRole("checkbox", { name: /Share with A2A/ });
	await share.check();
	await expectActionFailure(page, button("Save skill"), endpoint, "Could not update skill.");
	assert.ok(await share.isChecked());
	await button("Cancel").click();
	assert.equal((await host.db.skills.get(slug)).shareWithPeers, false);
	const revise = (body) => fetch(endpoint, { method: "PATCH", headers, body: JSON.stringify(body) });
	assert.ok((await revise({ shareWithPeers: true })).ok);
	await page.getByText("Published to peers").waitFor();
	await button("Edit Revised title").click();
	assert.ok(await share.isChecked());
	const [download] = await Promise.all([page.waitForEvent("download"), button("Download SKILL.md").click()]);
	assert.equal(download.suggestedFilename(), "SKILL.md");
	const markdown = await readFile(await download.path(), "utf8");
	assert.match(markdown, /^---\nname: "edit-draft"\n/);
	assert.ok(markdown.includes("Review for typos"));
	assert.ok(!markdown.includes("shareWithPeers"));
	await page.getByLabel("Short summary").fill("Check capitalization");
	assert.ok((await revise({ shareWithPeers: false, instructions: "Only check titles" })).ok);
	await page.getByText("Published to peers").waitFor({ state: "hidden" });
	await button("Save skill").click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	const edited = await host.db.skills.get(slug);
	assert.equal(edited.summary, "Check capitalization");
	assert.equal(edited.shareWithPeers, false);
	assert.equal(edited.instructions, "Only check titles");
	const remove = button("Delete Revised title");
	await expectActionFailure(page, remove, endpoint, "Could not delete this skill.");
	assert.ok(await host.db.skills.get(slug));
	await remove.click();
	await remove.waitFor({ state: "hidden" });
	assert.equal(await page.getByText("Could not delete this skill.").count(), 0);
	const long = "w".repeat(40);
	const title = "W".repeat(80);
	const added = await fetch(path, {
		method: "POST",
		headers,
		body: JSON.stringify({ slug: long, title, instructions: "Read the file" }),
	});
	assert.equal(added.status, 201);
	const edit = button(`Edit ${title}`);
	await edit.waitFor();
	const bounds = await edit.boundingBox();
	for (const text of [`/${long}`, title]) {
		const box = await page.getByText(text, { exact: true }).boundingBox();
		assert.ok(box.x + box.width <= bounds.x, "A skill name must leave room for its actions");
	}
	await button(`Delete ${title}`).click();
	await edit.waitFor({ state: "hidden" });
	const project = await host.db.createProject({ name: "Portable skills", projectMachine: "" });
	const directory = join(project.workspaceDir, ".agents", "skills", slug);
	await mkdir(directory, { recursive: true });
	await writeFile(join(directory, "SKILL.md"), markdown);
	await visitPage(page);
	await page.getByText("Project skills", { exact: true }).click();
	await page.getByLabel("Project for skills").selectOption(project.id);
	await button("Refresh").click();
	await page.getByText("Manual only", { exact: true }).click();
	await page.getByText(`.agents/skills/${slug}/SKILL.md`, { exact: true }).waitFor();
	assert.equal(
		(await page.locator("details[open] pre").filter({ hasText: "Review for typos" }).innerText()).trim(),
		markdown.trim(),
	);
	await button("Enable this version").click();
	await page.getByText("Enabled", { exact: false }).first().waitFor();
	const chat = await host.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	await visitPage(page, `${host.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	await input.fill(`/${slug}`);
	await page.getByRole("option", { name: new RegExp(slug) }).click();
	await input.fill("First draft");
	let received = "";
	model.setResponses([
		(context) => {
			received = JSON.stringify(context.messages);
			return fauxAssistantMessage("Draft reviewed.");
		},
	]);
	await button("Send message").click();
	await page.getByText("Draft reviewed.", { exact: true }).waitFor();
	assert.match(received, /Review for typos/);
	assert.match(received, /First draft/);
}
