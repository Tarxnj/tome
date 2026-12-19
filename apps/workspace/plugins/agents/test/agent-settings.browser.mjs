import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkAgentSettings(page, server) {
	const id = "agent-tome";
	const prior = await server.db.getAgent(id);
	const api = `${server.url}/api/agents/${id}`;
	await visitPage(page, `${server.url}/agent`);
	const title = page.getByLabel("Title", { exact: true });
	const button = (name) => page.getByRole("button", { name, exact: true });
	await button("Lavender").click();
	await page.getByRole("button", { name: /^Ask every time/ }).click();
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
	await button("Delete").click();
	await page.waitForURL("**/projects");
	assert.equal(await server.db.getAgent(project.id), undefined);
}
