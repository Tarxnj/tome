import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFile, readFile, unlink } from "node:fs/promises";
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
				...Array.from({ length: 7 }, (_, i) => ({ id: `alt-${i}`, name: `Other ${i}` })),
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
		await page.addInitScript(() => {
			if (!localStorage.getItem("tome.archived"))
				localStorage.setItem("tome.archived", JSON.stringify({ previous: "saved", malformed: { time: 1 } }));
		});
		let reads = 0;
		page.on("request", (r) => {
			if (r.url().includes("/git?channel=")) reads++;
		});
		await fixture.open(page, `/channel/${thread.id}`);
		assert.equal(await button("Browse files").count(), 0);
		const gitMenu = button("Git actions");
		await gitMenu.waitFor();
		assert.equal(reads, 0, "The header does not read the repository before the menu opens.");
		await gitMenu.press("Enter");
		await page.getByTitle("Open repository changes").click();
		await page.getByText("Working tree clean").waitFor();
		await page.keyboard.press("Escape");
		await page.getByText("Working tree clean").waitFor({ state: "hidden" });
		if (await page.getByTitle("Open repository changes").isVisible()) await page.keyboard.press("Escape");
		await page.getByTitle("Open repository changes").waitFor({ state: "hidden" });
		const repo = `**/api/projects/${project.id}/git?channel=${thread.id}`;
		await page.route(repo, (route) => route.fulfill({ status: 503, json: { error: "Git unavailable." } }), {
			times: 1,
		});
		await button("Thread sidebar").click();
		await button("Retry Git status").click();
		const refreshed = page.waitForResponse(repo);
		await button("Refresh repository").click();
		await refreshed;
		await page.getByTitle("Open repository changes").click();
		await page.getByText("Working tree clean").waitFor();
		await page.keyboard.press("Escape");
		await button("Browse files").click();
		await page.getByRole("button", { name: /sample.txt/ }).click();
		await button("Edit file").click();
		await page.getByLabel("File text").fill("after\n");
		await button("Save file").click();
		await page.getByLabel("File contents").getByText("after").first().waitFor();
		await button("Close computer panel").click();
		await button("Git changes 1").click();
		const dialog = page.getByRole("dialog");
		await dialog.getByRole("button", { name: /^M sample\.txt$/ }).click();
		await dialog.getByText("after", { exact: false }).first().waitFor();
		const hold = Promise.withResolvers();
		const fail = async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			await hold.promise;
			await route.fulfill({ status: 409, json: { error: "Changes need another review." } });
		};
		await page.route(repo, fail);
		try {
			const sent = page.waitForRequest((r) => r.url().includes("/git?channel=") && r.method() === "POST");
			await button("Mark reviewed").click();
			await sent;
			await dialog.getByRole("button", { name: "Refresh", exact: true, disabled: true }).waitFor({ timeout: 1600 });
		} finally {
			hold.resolve();
		}
		const notice = dialog.getByRole("alert").filter({ hasText: "Changes need another review." });
		await notice.waitFor();
		await page.unroute(repo, fail);
		await notice.getByRole("button", { name: "Refresh" }).click();
		await notice.waitFor({ state: "hidden" });
		await button("Mark reviewed").click();
		await dialog.getByText("Reviewed", { exact: true }).waitFor();
		await button("Stage").click();
		await dialog.getByText("Not reviewed", { exact: true }).waitFor();
		const draft = dialog.getByRole("textbox", { name: "Commit message" });
		await draft.fill("Keep while reviewing");
		await button("Unstage").press("Enter");
		await button("Stage").waitFor();
		assert.equal(git("diff", "--cached", "--name-only"), "");
		assert.equal(await readFile(join(cwd, "sample.txt"), "utf8"), "after\n");
		await button("Stage").press("Enter");
		await button("Unstage").waitFor();
		assert.equal(await draft.inputValue(), "Keep while reviewing");
		await button("Mark reviewed").press("Enter");
		await dialog.getByText("Reviewed", { exact: true }).waitFor();
		assert.equal(await draft.inputValue(), "Keep while reviewing");
		await page.keyboard.press("Escape");
		await button("Commit 1").click();
		await page.getByRole("heading", { name: "Commit staged files" }).waitFor();
		const message = dialog.getByRole("textbox", { name: "Commit message" });
		await message.fill("Change sample");
		await page.setViewportSize({ width: 390, height: 844 });
		await page.waitForFunction(() => !matchMedia("(min-width: 1152px)").matches);
		await message.press("End");
		assert.equal(await message.inputValue(), "Change sample", "A narrower window must preserve the commit draft");
		await page.setViewportSize({ width: 1400, height: 850 });
		await button("Commit locally").click();
		await button("Git changes 0").waitFor();
		assert.equal(git("show", "HEAD:sample.txt"), "after");
		await button("Git changes 0").click();
		await writeFile(join(cwd, "new draft.txt"), "Unstaged draft\n");
		await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
		await dialog.getByRole("button", { name: /^\? new draft\.txt$/ }).click();
		await dialog.getByText("Unstaged draft", { exact: false }).first().waitFor();
		assert.equal(git("diff", "--cached", "--name-only"), "");
		await unlink(join(cwd, "new draft.txt"));
		await writeFile(join(cwd, "preview.dat"), Buffer.from([1, 0, 2, 0, 3]));
		await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
		await dialog.getByRole("button", { name: /^\? preview\.dat$/ }).click();
		await dialog
			.locator("pre")
			.filter({ hasText: /Binary files .*preview.dat differ/ })
			.waitFor();
		assert.equal(git("diff", "--cached", "--name-only"), "");
		await unlink(join(cwd, "preview.dat"));
		await dialog.getByRole("button", { name: "Refresh", exact: true }).click();
		await dialog.getByText("Working tree clean").waitFor();
		await dialog.getByText("Recent commits", { exact: true }).click();
		await dialog.getByRole("button", { name: /Change sample/ }).click();
		await dialog.getByText(/after/).first().waitFor();
		await page.keyboard.press("Escape");
		await checkMergeConflict({ cwd, git, page, button, dialog });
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
		await page.route(repo, (route) => route.fulfill({ status: 503, json: { error: "Git unavailable." } }), {
			times: 1,
		});
		await workspace.getByRole("button", { name: "Refresh", exact: true }).click();
		await workspace.getByText("Revision unavailable").waitFor();
		assert.equal(await workspace.getByText("node --test · Passed").count(), 0);
		await writeFile(join(cwd, "sample.txt"), "revised again");
		await workspace.getByRole("button", { name: "Refresh", exact: true }).click();
		await workspace.getByText("node --test · Out of date").waitFor();
		await writeFile(join(cwd, "sample.txt"), "after\n");
		await page.keyboard.press("Escape");
		await button("Git changes 0").waitFor();
		models.setResponses([fauxAssistantMessage("First result"), fauxAssistantMessage("Second result")]);
		await button("Run in parallel").click();
		await dialog.getByLabel("Shared prompt").fill("Describe this project");
		const search = dialog.getByRole("searchbox", { name: "Filter models" });
		await search.fill("First");
		const first = dialog.getByLabel(/First model/);
		await first.check();
		await first.uncheck();
		await first.check();
		await search.fill("Second");
		await dialog.getByLabel(/Second model/).check();
		const offline = (route) =>
			route.request().method() === "POST"
				? route.fulfill({ status: 503, json: { error: "No worktree available." } })
				: route.continue();
		await page.route(repo, offline);
		await button("Start 2 threads").click();
		await dialog.getByText("Started 0 of 2 threads").waitFor();
		assert.equal(await dialog.getByText("No worktree available.").count(), 2);
		await page.unroute(repo, offline);
		await page.keyboard.press("Escape");
		await button("Run in parallel").click();
		assert.equal(
			await dialog.getByLabel("Shared prompt").inputValue(),
			"Describe this project",
			"An unsuccessful launch must keep the user's prompt",
		);
		await button("Start 2 threads").click();
		await dialog.getByText("Started 2 of 2 threads").waitFor();
		const threads = (await host.runtime.listChannels({})).filter(
			(thread) => thread.id !== new URL(page.url()).pathname.split("/").at(-1),
		);
		assert.deepEqual(threads.map((thread) => thread.modelId).sort(), ["one", "two"]);
		assert.equal(new Set(threads.map((t) => t.agentId)).size, 2);
		assert.equal(git("branch", "--show-current"), "main");
		await dialog.getByRole("button", { name: /First model/ }).click();
		await page.waitForURL((url) => url.pathname.endsWith(`/${threads.find((t) => t.modelId === "one").id}`));
		await dialog.waitFor({ state: "hidden" });
		await visitPage(page, `${host.url}/channel/${thread.id}`);
		models.setResponses([fauxAssistantMessage("One"), fauxAssistantMessage("Two")]);
		await button("Run in parallel").click();
		await dialog.getByLabel("Shared prompt").fill("Check the result");
		await first.check();
		await dialog.getByLabel(/Second model/).check();
		await page.route(repo, offline, { times: 1 });
		await button("Start 2 threads").click();
		await dialog.getByText("Started 1 of 2 threads").waitFor();
		await page.keyboard.press("Escape");
		await button("Run in parallel").click();
		assert.equal(await dialog.getByLabel("Shared prompt").inputValue(), "Check the result");
		assert.equal(await first.isChecked(), true);
		assert.equal(await dialog.getByLabel(/Second model/).isChecked(), false);
		await button("Retry thread").click();
		await dialog.getByText("Started 1 of 1 thread").waitFor();
		assert.equal((await host.runtime.listChannels({})).length, 5);
		await page.keyboard.press("Escape");
		await button("New worktree").click();
		await page.getByRole("textbox", { name: "Branch name" }).fill("new-design");
		let opened;
		await page.route(
			"**/api/channels",
			async (route) => {
				const response = await route.fetch();
				opened = (await response.json()).channel.id;
				await route.fulfill({ status: 503, json: { error: "Lost the chat response." } });
			},
			{ times: 1 },
		);
		await button("Create worktree").click();
		await dialog.getByText(/Lost the chat response/).waitFor();
		await button("Retry opening chat").press("Enter");
		await button("new-design").waitFor();
		assert.equal(new URL(page.url()).pathname, `/channel/${opened}`);
		assert.equal((await host.runtime.listChannels({})).length, 6);
		assert.equal(git("branch", "--show-current"), "main");
		await page.getByLabel("Filter by project").selectOption(project.id);
		const list = page.getByLabel("Threads", { exact: true });
		await list.getByRole("button", { name: /^Actions for / }).click();
		await page.getByRole("menuitem", { name: "Archive thread", exact: true }).click();
		await list.getByText("Archived · 1").click();
		assert.equal(await page.evaluate(() => localStorage.getItem("tome.archived")), null);
		assert.equal((await host.db.getChannel(thread.id)).archived, true);
		await list.getByRole("button", { name: /^Actions for / }).click();
		await page.getByRole("menuitem", { name: "Restore thread", exact: true }).click();
		await list.getByRole("heading", { name: "Recent" }).waitFor();
		assert.ok(!(await host.db.getChannel(thread.id)).archived);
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
		await checkCompletedWork({ page, host, project, git, thread, button, models });
		await collectPage(page);
	} finally {
		await page.close();
		await fixture.dispose();
	}
}

async function addWriter({ host, project, git, thread }, id, draft) {
	const branch = `tome/${id}`;
	const folder = join(host.db.workspacesDir, `tree-${id}`);
	git("worktree", "add", "-q", "-b", branch, folder);
	await writeFile(join(folder, "notes.md"), draft);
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
	return child.id;
}

async function checkCompletedWork(context) {
	const { page, host, project, git, thread, button, models } = context;
	await addWriter(context, "sub-mobile", "Shared draft");
	const conflict = await addWriter(context, "sub-alternate", "Alternate draft");
	await host.db.updateSubagent("sub-mobile", { status: "completed" });
	await page.clock.install();
	await page.setViewportSize({ width: 390, height: 844 });
	await visitPage(page, `${host.url}/channel/${thread.id}`);
	await button(/^Subagents \d+$/).click();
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
	await dialog.getByRole("alert").filter({ hasText: "its terminals" }).waitFor();
	await button("Cancel").click();
	await button("Discard worktree").click();
	await button("Confirm discard").waitFor();
	const folder = join(host.db.workspacesDir, "tree-sub-mobile");
	await writeFile(join(folder, "notes.md"), "Updated draft");
	git("-C", folder, "commit", "-qam", "New revision");
	await page.clock.fastForward(12000);
	await page.evaluate(() => {
		window.dispatchEvent(new Event("offline"));
		window.dispatchEvent(new Event("online"));
	});
	await dialog.getByText("Updated draft", { exact: true }).waitFor();
	assert.equal(await button("Confirm discard").count(), 0, "A changed revision needs fresh confirmation");
	await button("Discard worktree").click();
	await button("Confirm discard").click();
	await page.getByText("Worktree discarded · branch kept").waitFor();

	await host.db.updateSubagent("sub-alternate", { status: "completed" });
	await visitPage(page);
	await button(/^Subagents \d+$/).click();
	await page.getByRole("region", { name: "Subagent threads" }).locator("summary").click();
	await button("Inspect worktree").click();
	const resolve = button("Ask agent to resolve in worktree");
	await resolve.waitFor();
	await page.keyboard.press("Escape");
	await dialog.waitFor({ state: "hidden" });
	await button("Inspect worktree").click();
	const previous = git("rev-parse", "HEAD");
	models.setResponses([fauxAssistantMessage("I will keep both drafts in the checkout.")]);
	await resolve.click();
	await page.waitForURL((url) => url.pathname.endsWith(`/${conflict}`));
	await page.getByText("I will keep both drafts in the checkout.", { exact: true }).waitFor();
	assert.equal(git("rev-parse", "HEAD"), previous);
	assert.equal(git("status", "--porcelain"), "");
	assert.equal(await readFile(join(project.workspaceDir, "notes.md"), "utf8"), "Shared draft");
}

async function checkMergeConflict({ cwd, git, page, button, dialog }) {
	git("switch", "-q", "-c", "draft");
	await writeFile(join(cwd, "sample.txt"), "proposal\n");
	git("commit", "-qam", "Draft");
	const incoming = git("rev-parse", "HEAD");
	git("switch", "-q", "main");
	await writeFile(join(cwd, "sample.txt"), "local\n");
	git("commit", "-qam", "Local");
	const local = git("rev-parse", "HEAD");
	assert.throws(() => git("merge", "draft"));
	await button("Refresh repository").click();
	await button("Git changes 1").click();
	await dialog.getByRole("heading", { name: "Conflicts · 1" }).waitFor();
	assert.equal(await dialog.getByRole("button", { name: "Unstage" }).count(), 0);
	assert.equal(await dialog.getByRole("button", { name: "Commit locally" }).count(), 0);
	await dialog.getByRole("button", { name: /UU.*sample.txt/ }).click();
	await dialog
		.getByText(/<<<<<<< HEAD/)
		.first()
		.waitFor();
	await button("Stage resolution").click();
	await dialog.getByRole("alert").filter({ hasText: "conflict markers" }).waitFor();
	assert.notEqual(git("ls-files", "-u"), "");
	await button("Open sample.txt in Files").click();
	await button("Edit file").click();
	const editor = page.getByLabel("File text");
	assert.match(await editor.inputValue(), /<<<<<<< HEAD/);
	await editor.fill("after\n");
	await editor.press("Control+s");
	await editor.waitFor({ state: "hidden" });
	await button("Close computer panel").click();
	await button("Git changes 1").click();
	await button("Stage resolution").click();
	await button("Unstage").waitFor();
	await dialog.getByText("Merge in progress").waitFor();
	await dialog.getByRole("textbox", { name: "Commit message" }).fill("Resolve sample");
	await button("Commit locally").click();
	await button("Git changes 0").waitFor();
	assert.equal(git("rev-parse", "HEAD^1"), local);
	assert.equal(git("rev-parse", "HEAD^2"), incoming);
	assert.equal(git("show", "HEAD:sample.txt"), "after");
}
