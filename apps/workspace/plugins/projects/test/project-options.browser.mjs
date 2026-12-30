import assert from "node:assert/strict";
import { visitPage, expectActionFailure } from "../../../test/browser/browser-host.mjs";

export async function checkProjectOptions(page, host) {
	const studio = await host.db.createProject({ name: "Project defaults" });
	const project = await host.db.createProject({
		name: "Winter draft",
		defaults: { parentId: studio.id, model: false, instructions: false },
	});
	const remote = await host.db.createProject({ name: "Remote draft", projectMachine: "studio" });
	const button = (name) => page.getByRole("button", { name, exact: true });
	await visitPage(page, `${host.url}/projects/deleted`);
	await page.getByText("This project may have been removed.").waitFor();
	await visitPage(page, `${host.url}/projects`);
	const row = page.getByRole("button", { name: /Remote draft.*studio/ });
	await row.waitFor();
	assert.ok(!(await row.innerText()).includes(remote.workspaceDir), "A remote project must not show a local path");
	await row.click();
	await page.getByRole("heading", { name: "Remote draft" }).waitFor();
	assert.equal(await page.getByText(remote.workspaceDir).count(), 0);
	await button("Project settings").click();
	await page.getByLabel("Project name", { exact: true }).waitFor();
	assert.equal(await page.getByLabel("Project folder", { exact: true }).count(), 0);
	await button("Work location, SSH · studio").waitFor();
	await page.getByLabel("Project instructions").fill("Check for new drafts.");
	const saving = page.waitForRequest(
		(request) => request.method() === "PATCH" && request.url().endsWith(`/api/agents/${remote.id}`),
	);
	await button("Save changes").click();
	assert.deepEqual((await saving).postDataJSON(), { instructions: "Check for new drafts." });
	await button("Saved").waitFor();
	await page.keyboard.press("Control+k");
	const palette = page.getByRole("dialog", { name: "Command palette" });
	await palette.getByRole("combobox").fill(remote.name);
	const result = await palette.getByRole("option").filter({ hasText: remote.name }).innerText();
	assert.ok(result.includes("studio"));
	assert.ok(!result.includes(remote.workspaceDir));
	await page.keyboard.press("Escape");
	await visitPage(page, `${host.url}/projects`);
	await page.getByRole("button", { name: /Winter draft.*This computer/ }).click();
	const model = button("Use Project defaults model");
	await expectActionFailure(page, model, `**/api/agents/${project.id}`, "No permission to change this project.");
	await model.click();
	await model.waitFor({ state: "hidden" });
	assert.equal((await host.db.getAgent(project.id)).defaults.model, true);
	const instructions = button("Use Project defaults instructions");
	await instructions.click();
	await instructions.waitFor({ state: "hidden" });
	assert.equal((await host.db.getAgent(project.id)).defaults.instructions, true);
	await page.route("**/api/machines", (route) =>
		route.fulfill({ json: { machines: ["studio"], work: {}, workspaces: ["studio"], forwards: [] } }),
	);
	await visitPage(page, `${host.url}/projects`);
	await button("New project").click();
	const dialog = page.getByRole("dialog", { name: "New project" });
	const name = dialog.getByLabel("Project name");
	const folder = dialog.getByLabel("Project folder", { exact: true });
	for (const length of [78, 79]) {
		const prefix = "a".repeat(length);
		await folder.fill(`/projects/${prefix}📚draft`);
		assert.equal(await name.inputValue(), length === 78 ? `${prefix}📚` : prefix);
	}
	const machine = dialog.getByLabel("Machine");
	await machine.selectOption("studio");
	await dialog.getByText("File tools and shell commands run together", { exact: false }).waitFor();
	await name.fill("A new draft");
	const pending = Promise.withResolvers();
	const path = "**/api/projects";
	await page.route(
		path,
		async (route) => {
			await pending.promise;
			await route.fulfill({ status: 409, json: { error: "Machine unavailable." } });
		},
		{ times: 1 },
	);
	try {
		const request = page.waitForRequest(path);
		await button("Create project").click();
		assert.equal((await request).postDataJSON().machine, "studio");
		assert.ok(await machine.isDisabled(), "Change of machine must wait for the host to finish");
		assert.ok(await name.isDisabled());
	} finally {
		pending.resolve();
	}
	await dialog.getByText("Machine unavailable.").waitFor();
	await machine.selectOption("");
	assert.equal(await name.inputValue(), "A new draft");
	assert.equal(await dialog.getByRole("alert").count(), 0, "Previous machine failure must clear after switching");
	await page.keyboard.press("Escape");
}

export async function checkPausedProject(page, host) {
	const agent = await host.db.createProject({ name: "Trip project", projectMachine: "" });
	await host.db.skills.upsert(
		{
			slug: "holiday",
			title: "Itinerary",
			summary: "Local itinerary",
			instructions: "Check travel times.",
			agentIds: [agent.id],
		},
		"agent-tome",
	);
	await visitPage(page, `${host.url}/`);
	const button = (name) => page.getByRole("button", { name, exact: true });
	await button("Choose project").click();
	await page.getByRole("menuitem", { name: "Trip project", exact: true }).click();
	const input = page.getByLabel("Message", { exact: true });
	const draft = "Add a hotel to the itinerary";
	await input.fill(draft);
	const pause = await fetch(`${host.url}/api/agents/${agent.id}`, {
		method: "PATCH",
		headers: { "x-tome-token": host.token, "content-type": "application/json" },
		body: JSON.stringify({ paused: true }),
	});
	assert.equal(pause.status, 200);
	await button("Project unavailable").waitFor();
	await input.press("Enter");
	await page.getByText("That project is unavailable. Choose a different project or clear the selection.").waitFor();
	assert.equal(await input.inputValue(), draft);
	assert.equal(
		(await host.runtime.listChannels({})).some((c) => c.agentId === agent.id || c.opening === draft),
		false,
	);
	await button("Project unavailable").click();
	await page.getByRole("menuitem", { name: "No project" }).click();
	await button("Choose project").waitFor();
	assert.equal(await input.inputValue(), draft);
}
