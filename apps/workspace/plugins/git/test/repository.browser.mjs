import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createTestHost, collectPage, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkRepository(browser) {
	const fixture = await createTestHost({ webDistDir });
	const { host } = fixture;
	const page = await browser.newPage({ viewport: { width: 1400, height: 850 } });
	page.setDefaultTimeout(8000);
	const button = (name) => page.getByRole("button", { name, exact: true });
	try {
		const models = fauxProvider({
			provider: "repo-fixture",
			models: [
				{ id: "one", name: "First model" },
				{ id: "two", name: "Second model" },
			],
		});
		host.auth.models.setProvider(models.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "repo-fixture", defaultModel: "one" });
		const project = await host.db.createProject({ name: "Studio", projectMachine: "", allowSubagents: true });
		const cwd = project.workspaceDir;
		const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
		git("init", "-b", "main");
		git("config", "user.name", "Test");
		git("config", "diff.mnemonicPrefix", "true");
		git("config", "user.email", "local@example.invalid");
		await writeFile(join(cwd, "sample.txt"), "before\n");
		await writeFile(
			join(cwd, "sample.test.cjs"),
			"require('node:assert/strict').equal(require('node:fs').readFileSync('sample.txt','utf8').trim(),'after')",
		);
		git("add", "sample.txt", "sample.test.cjs");
		git("commit", "-m", "First");

		const thread = await host.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
		await fixture.open(page, `/channel/${thread.id}`);
		assert.equal(await button("Browse files").count(), 0);
		await button("Thread sidebar").click();
		await button("Browse files").click();
		await page.getByRole("button", { name: /sample.txt/ }).click();
		await button("Edit file").click();
		await page.getByLabel("File text").fill("after\n");
		await button("Save file").click();
		await page.getByLabel("File contents").getByText("after").first().waitFor();
		await button("Close computer panel").click();
		await button("Git changes 1").click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("button", { name: /sample.txt/ }).click();
		await dialog.getByText("after", { exact: false }).first().waitFor();
		await button("Mark reviewed").click();
		await dialog.getByText("Reviewed", { exact: true }).waitFor();
		await button("Stage").click();
		await dialog.getByText("Not reviewed", { exact: true }).waitFor();
		await button("Unstage").click();
		await button("Stage").click();
		await page.getByRole("textbox", { name: "Commit message" }).fill("Change sample");
		await button("Commit locally").click();
		await button("Git changes 0").waitFor();
		assert.equal(git("show", "HEAD:sample.txt"), "after");
		await button("Git changes 0").click();
		await dialog.getByText("Recent commits", { exact: true }).click();
		await dialog.getByRole("button", { name: /Change sample/ }).click();
		await dialog.getByText(/after/).first().waitFor();
		await page.keyboard.press("Escape");
		models.setResponses([
			fauxAssistantMessage([fauxToolCall("bash", { command: "node --test" }, { id: "check" })]),
			fauxAssistantMessage("Check complete."),
		]);
		await host.runtime.sendMessage(thread.id, { content: "Run the tests." });
		await page.getByText("Check complete.", { exact: true }).first().waitFor();
		await button("Review changes").click();
		const workspace = page.getByRole("complementary", { name: "Workspace" });
		await workspace.getByText("node --test · Passed").waitFor();
		assert.equal(await workspace.getByText("Ran command", { exact: true }).count(), 0);
		await writeFile(join(cwd, "sample.txt"), "revised again");
		await workspace.getByRole("button", { name: "Refresh", exact: true }).click();
		await workspace.getByText("node --test · Out of date").waitFor();
		await writeFile(join(cwd, "sample.txt"), "after\n");
		await page.keyboard.press("Escape");
		await button("Git changes 0").waitFor();
		models.setResponses([fauxAssistantMessage("First result"), fauxAssistantMessage("Second result")]);
		await button("Run in parallel").click();
		await dialog.getByLabel("Shared prompt").fill("Describe this project");
		await dialog.getByLabel(/First model/).check();
		await dialog.getByLabel(/Second model/).check();
		await button("Start 2 threads").click();
		await dialog.getByText("Started 2 of 2 threads").waitFor();
		const threads = (await host.runtime.listChannels({})).filter(
			(thread) => thread.id !== new URL(page.url()).pathname.split("/").at(-1),
		);
		assert.deepEqual(threads.map((thread) => thread.modelId).sort(), ["one", "two"]);
		assert.equal(new Set(threads.map((t) => t.agentId)).size, 2);
		assert.equal(git("branch", "--show-current"), "main");
		await page.keyboard.press("Escape");
		await button("New worktree").click();
		await page.getByRole("textbox", { name: "Branch name" }).fill("new-design");
		await button("Create worktree").click();
		await button("new-design").waitFor();
		assert.equal(git("branch", "--show-current"), "main");
		assert.notEqual(new URL(page.url()).pathname, `/channel/${thread.id}`);
		await page.getByLabel("Filter by project").selectOption(project.id);
		const list = page.getByLabel("Threads", { exact: true });
		await list.getByRole("button", { name: "Archive thread", exact: true }).click();
		await list.getByText("Archived · 1").click();
		await list.getByRole("button", { name: "Restore thread", exact: true }).click();
		await list.getByRole("heading", { name: "Recent" }).waitFor();
		const initialWidth = (await list.boundingBox()).width;
		await page.getByRole("separator", { name: "Resize sidebar" }).press("ArrowRight");
		assert.equal((await list.boundingBox()).width, initialWidth + 16);
		await page.keyboard.press("Control+Backquote");
		await button("Close computer panel").waitFor();
		await page.keyboard.press("Control+Backquote");
		await button("Hide thread sidebar").waitFor();
		await page.setViewportSize({ width: 390, height: 844 });
		await button("Hide thread sidebar").waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 1400, height: 850 });
		await button("Hide thread sidebar").click();
		await visitPage(page);
		await button("Thread sidebar").waitFor();
		assert.equal(await button("Hide thread sidebar").count(), 0);
		assert.equal((await list.boundingBox()).width, initialWidth + 16);
		await checkCompletedWork({ page, host, project, git, thread, button });
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}

async function checkCompletedWork({ page, host, project, git, thread, button }) {
	const id = "sub-mobile";
	const branch = `tome/${id}`;
	const folder = join(host.db.workspacesDir, `tree-${id}`);
	git("worktree", "add", "-q", "-b", branch, folder);
	await writeFile(join(folder, "notes.md"), "Shared draft");
	git("-C", folder, "add", "notes.md");
	git("-C", folder, "commit", "-qm", "Add notes");
	const child = await host.runtime.createChannel({
		agentId: project.id,
		parentChannelId: thread.id,
		startedBy: "subagent",
	});
	await host.db.sqlite.run("INSERT INTO tome_app_checkouts VALUES(?,?,?)", child.id, folder, branch);
	await host.db.createSubagent({
		id,
		parentChannelId: thread.id,
		childChannelId: child.id,
		parentAgentId: project.id,
		targetAgentId: project.id,
		kind: "subagent",
		role: "Editor",
		task: "Write notes",
		readOnly: false,
	});
	await host.db.updateSubagent(id, { status: "completed" });
	await page.setViewportSize({ width: 390, height: 844 });
	await visitPage(page, `${host.url}/channel/${thread.id}`);
	await button("Show subagents").click();
	await page.getByRole("region", { name: "Subagent threads" }).locator("summary").click();
	await button("Inspect worktree").click();
	const dialog = page.getByRole("dialog", { name: "Review worktree" });
	await dialog
		.getByRole("region", { name: "File changes for notes.md" })
		.getByText("Shared draft", { exact: true })
		.waitFor();
	await button("Refresh").click();
	await button("Integrate").waitFor();
	const method = dialog.getByLabel("Integration method");
	assert.equal(await method.inputValue(), "ff-only");
	await method.selectOption("squash");
	await dialog.getByText(/Combine the changes/).waitFor();
	await method.selectOption("ff-only");
	const actions = await Promise.all(["Discard worktree", "Integrate"].map((name) => button(name).boundingBox()));
	assert.ok(Math.abs(actions[0].y - actions[1].y) < 1);
	assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
	await button("Integrate").click();
	await dialog.getByText("Already integrated.").waitFor();
	const empty = dialog.getByText("No tracked changes since the common commit.");
	assert.ok(await empty.evaluate((el) => el.scrollWidth <= el.clientWidth));
	assert.equal(await readFile(join(project.workspaceDir, "notes.md"), "utf8"), "Shared draft");
	await button("Discard worktree").click();
	await button("Cancel").click();
	await button("Discard worktree").click();
	await button("Confirm discard").click();
	await page.getByText("Worktree discarded · branch kept").waitFor();
}
