import assert from "node:assert/strict";
import { expectActionFailure, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkAgentSettings(page, server) {
	const id = "agent-tome";
	const prior = await server.db.getAgent(id);
	const api = `${server.url}/api/agents/${id}`;
	await page.route(api, (route) => route.fulfill({ status: 503, json: { error: "Settings unavailable" } }));
	await visitPage(page, `${server.url}/agent`);
	const title = page.getByLabel("Title", { exact: true });
	const button = (name) => page.getByRole("button", { name, exact: true });
	await page.getByText("Settings unavailable", { exact: true }).waitFor();
	await page.unroute(api);
	await button("Retry").click();
	const name = page.getByLabel("Name", { exact: true });
	const directory = page.getByLabel("Workspace directory", { exact: true });
	const save = button("Save changes");
	const palette = page.getByRole("group", { name: "Profile color" });
	await name.fill("   ");
	await directory.fill("");
	assert.equal(await save.isDisabled(), true);
	assert.equal(await name.getAttribute("aria-invalid"), "true");
	assert.equal(await directory.getAttribute("aria-invalid"), "true");
	await name.fill(prior.name);
	assert.equal(await save.isDisabled(), true);
	await directory.fill(prior.workspaceDir);
	assert.equal(await save.isDisabled(), true, "Restoring both values leaves no changes");
	await button("Ocean").click();
	assert.equal(await button("Ocean").getAttribute("aria-pressed"), "true");
	await button("Lavender").click();
	assert.equal(await palette.getByRole("button", { pressed: true }).count(), 1);
	assert.equal(await button("Lavender").getAttribute("aria-pressed"), "true");
	assert.equal(await button("Ocean").getAttribute("aria-pressed"), "false");
	const approvals = page.getByRole("combobox", { name: "Tool approvals" });
	assert.equal(await approvals.inputValue(), prior.toolPolicy);
	await approvals.selectOption({ label: "Auto-approve workspace" });
	await page.getByText(/Connected apps can still ask/).waitFor();
	await approvals.selectOption({ label: "Ask each time" });
	for (const name of ["Allow subagent spawning", "Delegate to projects"])
		await page.getByRole("switch", { name }).click();
	await title.fill("First draft");
	await page.getByLabel("Summary", { exact: true }).fill("Writes release notes");
	await page.getByLabel("System instructions").fill("Ask before publishing.");
	await page.getByRole("switch", { name: "Expose via A2A protocol" }).click();
	const release = Promise.withResolvers();
	await page.route(api, async (route) => {
		if (route.request().method() === "PATCH") {
			await release.promise;
		}
		await route.continue();
	});
	try {
		await Promise.all([
			page.waitForRequest((request) => request.url() === api && request.method() === "PATCH"),
			button("Save changes").click(),
		]);
		await title.fill("Next draft");
		release.resolve();
		await button("Saving…").waitFor({ state: "hidden" });
		assert.equal((await server.db.getAgent(id)).title, "First draft");
		assert.equal(await title.inputValue(), "Next draft");
		assert.equal(await button("Saved").count(), 0);
	} finally {
		release.resolve();
		await page.unroute(api);
	}
	await button("Save changes").click();
	await button("Saved").waitFor();
	const saved = await server.db.getAgent(id);
	assert.equal(saved.title, "Next draft");
	assert.equal(saved.a2aExposed, !prior.a2aExposed);
	assert.equal(saved.avatarSeed, "lavender");
	assert.equal(saved.toolPolicy, "ask_always");
	assert.equal(saved.allowSubagents, false);
	assert.equal(saved.allowDelegation, false);
	assert.equal(saved.instructions, "Ask before publishing.");
	assert.equal(saved.roleDescription, "Writes release notes");
	await expectActionFailure(page, button("Pause"), api, "Pause failed");
	assert.equal((await server.db.getAgent(id)).paused, saved.paused);
	await button("Pause").click();
	await button("Resume").click();
	await button("Pause").waitFor();
	assert.equal(await button("Delete").count(), 0);
	const {
		title: originalTitle,
		roleDescription,
		instructions,
		avatarSeed,
		toolPolicy,
		a2aExposed,
		allowDelegation,
		allowSubagents,
	} = prior;
	await server.db.updateAgent(id, {
		title: originalTitle,
		roleDescription,
		instructions,
		avatarSeed,
		toolPolicy,
		a2aExposed,
		allowDelegation,
		allowSubagents,
	});
	const project = await server.db.createProject({ name: "Editor" });
	await visitPage(page, `${server.url}/agent/${project.id}`);
	const selectModel = page.getByRole("button", { name: /Choose model, currently/ });
	await selectModel.click();
	const picker = page.getByRole("dialog", { name: "Choose model" });
	await picker.getByRole("button", { pressed: true }).first().click();
	await picker.getByRole("button", { pressed: true }).last().click();
	await picker.waitFor({ state: "hidden" });
	const folder = page.getByLabel("Project folder", { exact: true });
	await folder.fill(" ");
	assert.equal(await save.isDisabled(), true);
	await page.getByText("Choose a folder.", { exact: true }).waitFor();
	await folder.fill(prior.workspaceDir);
	await folder.fill(project.workspaceDir);
	await page.getByLabel("Project name", { exact: true }).fill("Renamed editor");
	await page.getByText("Delegation and sharing", { exact: true }).click();
	const delegate = page.getByRole("switch", { name: "Delegate to projects" });
	await delegate.click();
	await delegate.click();
	await server.db.updateAgent(project.id, {
		toolPolicy: "ask_always",
		a2aExposed: false,
		allowSubagents: false,
		allowDelegation: false,
		enabledTools: ["read"],
	});
	await button("Save changes").click();
	await button("Saved").waitFor();
	const changed = await server.db.getAgent(project.id);
	assert.equal(changed.workspaceDir, project.workspaceDir);
	assert.equal(changed.name, "Renamed editor");
	assert.equal(changed.a2aExposed, false, "Saving a name must not reopen remote access");
	assert.equal(changed.toolPolicy, "ask_always");
	assert.equal(changed.allowSubagents, false);
	assert.equal(changed.allowDelegation, false, "Returning a switch to its original position must not resubmit it");
	assert.deepEqual(changed.enabledTools, ["read"]);
	await selectModel.click();
	await picker.getByRole("button", { name: "Manage providers" }).click();
	await page.waitForURL("**/settings/providers");
	await visitPage(page, `${server.url}/agent/${project.id}`);
	const remove = button("Delete");
	const confirmation = page.getByRole("dialog", { name: "Delete Renamed editor?" });
	const confirm = confirmation.getByRole("button", { name: "Delete", exact: true });
	await remove.click();
	await confirmation.waitFor();
	await page.keyboard.press("Escape");
	await confirmation.waitFor({ state: "hidden" });
	assert.equal((await server.db.getAgent(project.id)).id, project.id);
	const draft = page.getByLabel("Project instructions", { exact: true });
	await draft.fill("Keep my unsaved draft");
	await remove.click();
	await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
	await confirmation.waitFor({ state: "hidden" });
	assert.equal(await draft.inputValue(), "Keep my unsaved draft");
	assert.equal((await server.db.getAgent(project.id)).instructions, changed.instructions);
	await remove.click();
	await expectActionFailure(page, confirm, `${server.url}/api/agents/${project.id}`, "Delete failed");
	assert.equal((await server.db.getAgent(project.id)).id, project.id);
	await confirm.click();
	await page.waitForURL("**/projects");
	assert.equal(await server.db.getAgent(project.id), undefined);
}
