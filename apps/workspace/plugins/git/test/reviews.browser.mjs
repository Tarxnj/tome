import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { visitPage } from "../../../test/browser/browser-host.mjs";

async function checkAddedComment(comment) {
	const ratio = await comment.evaluate((element) => {
		const pixel = document.createElement("canvas").getContext("2d");
		const paint = (color) => {
			pixel.fillStyle = color;
			pixel.fillRect(0, 0, 1, 1);
		};
		const brightness = () => {
			const [r, g, b] = Array.from(pixel.getImageData(0, 0, 1, 1).data, (value) => {
				const c = value / 255;
				return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
			});
			return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
		};
		const layers = [];
		for (let node = element; node; node = node.parentElement) layers.push(getComputedStyle(node).backgroundColor);
		for (const color of layers.reverse()) paint(color);
		const background = brightness();
		paint(getComputedStyle(element).color);
		const foreground = brightness();
		return Math.max(foreground, background) / Math.min(foreground, background);
	});
	assert.ok(ratio >= 4.5, `Expected readable comment text on an added line, got ${ratio}:1`);
}

async function openReviewProject(page, server) {
	const project = await server.db.createProject({ name: "Review studio", projectMachine: "" });
	const cwd = project.workspaceDir;
	const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
	git("init", "-b", "main");
	git("config", "user.name", "Test");
	git("config", "user.email", "local@example.invalid");
	git("config", "core.filemode", "false");
	await writeFile(join(cwd, "notes.txt"), "before\nkept\n");
	await writeFile(join(cwd, "other.txt"), "other before\n");
	git("add", "notes.txt", "other.txt");
	git("commit", "-m", "First");
	const base = git("rev-parse", "HEAD");
	await writeFile(join(cwd, "notes.txt"), "after\nkept\n");
	await writeFile(join(cwd, "other.txt"), "other after\n");
	git("add", "notes.txt", "other.txt");
	git("update-index", "--chmod=+x", "other.txt");
	git("commit", "-m", "Second");
	const head = git("rev-parse", "HEAD");
	git("update-ref", "refs/remotes/origin/main", base);
	const chat = await server.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	async function open() {
		const sidebar = page.getByRole("button", { name: "Thread sidebar", exact: true });
		await sidebar.waitFor();
		const git = page.getByRole("button", { name: "Git actions", exact: true });
		if (await git.isVisible()) await git.click();
		else if ((await sidebar.getAttribute("aria-expanded")) !== "true") await sidebar.click();
		await page.getByTitle("Open repository changes").click();
	}
	await open();
	const dialog = page.getByRole("dialog", { name: "Git changes", exact: true });
	const button = (name) => dialog.getByRole("button", { name, exact: true });
	await dialog.getByText("Working tree clean", { exact: true }).waitFor();
	return { project, cwd, git, chat, base, head, open, dialog, button };
}

export async function checkLargeReview({ page, server }) {
	const { cwd, git, dialog, button } = await openReviewProject(page, server);
	const files = Array.from({ length: 29 }, (_, i) => `print-${String(i + 1).padStart(2, "0")}.txt`);
	await Promise.all(files.map((file) => writeFile(join(cwd, file), `Review ${file}\n`)));
	await button("Refresh").click();
	await dialog.getByText("Unstaged · 29").waitFor();
	const rows = dialog.getByRole("button", { name: /^\? print-/ });
	assert.equal(await rows.count(), 8);
	await button("Next page").click();
	await button("Next page").press("Enter");
	await button("Next page").press("Enter");
	await dialog.getByText("Page 4 / 4").waitFor();
	assert.equal(await rows.count(), 5);
	await button("Previous page").click();
	const find = dialog.getByRole("searchbox", { name: "Search files" });
	await find.fill("nothing");
	await dialog.getByText("No matching files").waitFor();
	await find.fill("PRINT-29");
	await button("? print-29.txt").click();
	await dialog.getByRole("region", { name: "File changes for print-29.txt" }).waitFor();
	await button("Stage").click();
	await dialog.getByText("Staged · 1").waitFor();
	assert.equal(git("diff", "--cached", "--name-only"), "print-29.txt");
	git("add", ".");
	git("commit", "-m", "Print pages");
	await button("Refresh").click();
	await dialog.getByText("Working tree clean", { exact: true }).waitFor();
	await dialog.getByText("Compare revisions", { exact: true }).click();
	await dialog.getByLabel("Base revision", { exact: true }).fill("HEAD~1");
	await button("Compare").click();
	await dialog.getByText("Compared files · 29").waitFor();
	await find.fill("print-27");
	await button("A print-27.txt").press("Enter");
	await dialog
		.getByRole("region", { name: "File changes for print-27.txt" })
		.getByText("Review print-27.txt")
		.waitFor();
	assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
}

export async function checkRevisionReviews({ page, server, faux }) {
	const { project, cwd, git, chat, base, head, open, dialog, button } = await openReviewProject(page, server);
	await dialog.getByText("Recent commits", { exact: true }).click();
	const pickRange = dialog.getByRole("checkbox", { name: "Select range" });
	await page.route(
		"**/git?*history=branch*",
		(route) => route.fulfill({ status: 409, json: { error: "Moved branch" } }),
		{ times: 1 },
	);
	await pickRange.check();
	await dialog.getByRole("alert").filter({ hasText: "Moved branch" }).waitFor();
	await pickRange.uncheck();
	await pickRange.check();
	await button("Since origin/main").waitFor();
	await dialog.getByRole("checkbox", { name: "Include earlier commits" }).check();
	const start = dialog.getByRole("button", { name: /First$/ });
	const end = dialog.getByRole("button", { name: /Second$/ });
	await start.click();
	await end.click();
	assert.equal(await start.getAttribute("aria-pressed"), "true");
	assert.equal(await end.getAttribute("aria-pressed"), "true");
	await button("Compare range").click();
	await dialog.getByText("Compared files · 2", { exact: true }).waitFor();
	assert.equal(await dialog.getByLabel("Head revision", { exact: true }).inputValue(), head);
	assert.match(await dialog.getByLabel("Base revision", { exact: true }).inputValue(), /^[a-f0-9]{40,64}$/);
	await dialog
		.getByRole("region", { name: "File changes for notes.txt" })
		.getByText("kept", { exact: true })
		.waitFor();
	const finish = Promise.withResolvers();
	const replies = "**/reviews?*base=*";
	await page.route(
		replies,
		async (route) => {
			const response = await route.fetch();
			await finish.promise;
			await route.fulfill({ response });
		},
		{ times: 1 },
	);
	const launched = page.waitForRequest(replies);
	await button("Compare").click();
	await launched;
	const delayedReview = page.waitForResponse(replies);
	try {
		await button("Clear comparison").click();
	} finally {
		finish.resolve();
	}
	await delayedReview;
	await page.waitForLoadState("networkidle");
	assert.equal(
		await dialog.getByText("Compare revisions", { exact: true }).evaluate((el) => el.parentElement.open),
		false,
		"A delayed response reopened a cleared comparison",
	);
	await writeFile(join(cwd, "notes.txt"), "uncommitted\nkept\n");
	await button("Refresh").click();
	await dialog
		.getByRole("button", { name: /^M notes\.txt$/ })
		.first()
		.waitFor();
	await dialog.getByText("Recent commits", { exact: true }).click();
	await button("Working tree").click();
	await end.click();
	assert.equal(await button("Working tree").getAttribute("aria-pressed"), "true");
	await button("Since origin/main").click();
	await dialog
		.getByRole("region", { name: "File changes for notes.txt" })
		.getByText("uncommitted", { exact: true })
		.waitFor();
	assert.equal(await dialog.getByLabel("Base revision", { exact: true }).inputValue(), base);
	await button("Clear comparison").click();
	await dialog.getByText("Compare revisions", { exact: true }).click();
	await dialog.getByLabel("Base revision", { exact: true }).fill("--help");
	await button("Compare").click();
	await dialog.getByRole("alert").filter({ hasText: "Choose a commit or branch revision." }).waitFor();
	await dialog.getByLabel("Base revision", { exact: true }).fill("HEAD~1");
	const includeWorktree = dialog.getByRole("checkbox", { name: "Compare with working tree" });
	await includeWorktree.check();
	await writeFile(join(cwd, "notes.txt"), "draft\nkept\n");
	await button("Compare").click();
	const firstFile = dialog.getByRole("region", { name: "File changes for notes.txt", exact: true });
	await firstFile.getByText("draft", { exact: true }).waitFor();
	await writeFile(join(cwd, "notes.txt"), "latest\nkept\n");
	await button("Refresh review").click();
	await firstFile.getByText("latest", { exact: true }).waitFor();
	await writeFile(join(cwd, "notes.txt"), "after\nkept\n");
	await includeWorktree.uncheck();
	await dialog.getByLabel("Head revision", { exact: true }).fill("main");
	await button("Compare").click();
	await dialog.getByText(`${base.slice(0, 8)} → ${head.slice(0, 8)}`, { exact: true }).waitFor();
	await dialog
		.getByRole("region", { name: "File changes for notes.txt", exact: true })
		.getByText("after", { exact: true })
		.waitFor();
	await button(/^M other\.txt$/).click();
	const other = dialog.getByRole("region", { name: "File changes for other.txt", exact: true });
	await other.getByText("other after", { exact: true }).waitFor();
	assert.match(await other.innerText(), /100644[\s\S]*100755/);
	const expand = button("Expand diff");
	const trigger = await expand.elementHandle();
	await expand.click();
	const expandedOther = page.getByRole("dialog", { name: "other.txt", exact: true });
	await expandedOther.getByText("other after", { exact: true }).waitFor();
	assert.match(await expandedOther.innerText(), /100644[\s\S]*100755/);
	// Before focus reaches a new dialog, the first Escape still targets its opener.
	await trigger.dispatchEvent("keydown", { key: "Escape" });
	await expandedOther.waitFor({ state: "hidden" });
	await expand.click();
	await expandedOther.waitFor();
	await page.keyboard.press("Escape");
	await expandedOther.waitFor({ state: "hidden" });
	await button("Comment on new line 1").click();
	await dialog.getByRole("textbox", { name: "Add comment", exact: true }).fill("Only the other file.");
	await button("Add comment").click();
	await dialog
		.getByRole("article", { name: "Thread on new line 1", exact: true })
		.getByText("Only the other file.", { exact: true })
		.waitFor();
	await visitPage(page);
	await open();
	await dialog
		.getByRole("region", { name: "File changes for other.txt", exact: true })
		.getByText("other after", { exact: true })
		.waitFor();
	await dialog
		.getByRole("article", { name: "Thread on new line 1", exact: true })
		.getByText("Only the other file.", { exact: true })
		.waitFor();
	await button(/^M notes\.txt$/).click();
	await dialog.getByRole("region", { name: "File changes for notes.txt", exact: true }).waitFor();
	assert.equal(await dialog.getByText("Only the other file.", { exact: true }).count(), 0);
	await button("Comment on new line 1").press("Enter");
	const commentField = dialog.getByRole("textbox", { name: "Add comment", exact: true });
	await commentField.fill("Unsent comment");
	await button("Cancel").click();
	await commentField.waitFor({ state: "hidden" });
	await button("Comment on new line 1").click();
	assert.equal(await commentField.inputValue(), "");
	await commentField.fill("Could we keep this wording?");
	const endpoint = `**/api/projects/${project.id}/git/reviews?channel=${chat.id}`;
	await page.route(
		endpoint,
		async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			await route.fetch();
			await route.fulfill({ status: 503, json: { error: "Review response lost. Retry the same comment." } });
		},
		{ times: 1 },
	);
	await button("Add comment").click();
	await dialog.getByRole("alert").filter({ hasText: "Review response lost." }).waitFor();
	assert.equal(await commentField.inputValue(), "Could we keep this wording?");
	await button("Add comment").click();
	const newThread = dialog.getByRole("article", { name: "Thread on new line 1", exact: true });
	await newThread.getByText("Could we keep this wording?", { exact: true }).waitFor();
	assert.equal(await newThread.count(), 1, "Retrying a committed comment must not duplicate its thread.");
	await newThread.getByRole("button", { name: "Reply", exact: true }).click();
	const reply = newThread.getByRole("textbox", { name: "Add reply", exact: true });
	await reply.fill("Unsent reply");
	await newThread.getByRole("button", { name: "Cancel", exact: true }).click();
	await reply.waitFor({ state: "hidden" });
	await newThread.getByRole("button", { name: "Reply", exact: true }).click();
	assert.equal(await reply.inputValue(), "");
	await reply.fill("Yes. <img src=x onerror=alert(1)>");
	await newThread.getByRole("button", { name: "Add reply", exact: true }).click();
	await newThread.getByText("Yes. <img src=x onerror=alert(1)>", { exact: true }).waitFor();
	assert.equal(await newThread.locator("img").count(), 0);
	await newThread.getByRole("button", { name: "Resolve thread", exact: true }).click();
	await newThread.getByText("Resolved", { exact: true }).waitFor();
	await newThread.getByRole("button", { name: "Reopen thread", exact: true }).click();
	await newThread.getByText("Open", { exact: true }).waitFor();
	const oldNumber = await button("Comment on old line 1").boundingBox();
	const newNumber = await button("Comment on new line 1").boundingBox();
	const minimum = await page.evaluate(() => (matchMedia("(pointer: coarse)").matches ? 44 : 24));
	assert.ok(oldNumber && newNumber);
	assert.equal(
		oldNumber.x + oldNumber.width,
		newNumber.x + newNumber.width,
		"Thread counts must leave the code column aligned",
	);
	assert.ok(oldNumber.width >= minimum && oldNumber.height >= minimum, "Line actions need a usable target");
	await button("Comment on old line 1").click();
	await commentField.fill("The previous line needs context.");
	await page.route(
		endpoint,
		async (route) => {
			if (route.request().method() !== "POST") return route.continue();
			await route.fetch();
			await route.fulfill({ status: 503, json: { error: "Review response lost before another update." } });
		},
		{ times: 1 },
	);
	await button("Add comment").click();
	await dialog.getByRole("alert").filter({ hasText: "Review response lost before another update." }).waitFor();
	await newThread.getByRole("button", { name: "Resolve thread", exact: true }).click();
	await newThread.getByText("Resolved", { exact: true }).waitFor();
	await newThread.getByRole("button", { name: "Reopen thread", exact: true }).click();
	await newThread.getByText("Open", { exact: true }).waitFor();
	const retried = page.waitForResponse(
		(response) =>
			response.url().includes(`/api/projects/${project.id}/git/reviews?channel=${chat.id}`) &&
			response.request().method() === "POST",
	);
	await button("Add comment").click();
	const retriedReview = await (await retried).json();
	assert.equal(
		retriedReview.threads.filter((thread) => thread.anchor.side === "old" && thread.anchor.line === 1).length,
		1,
		"An intervening thread update must preserve a failed comment's retry identity.",
	);
	await dialog
		.getByRole("article", { name: "Thread on old line 1", exact: true })
		.first()
		.getByText("before", { exact: true })
		.waitFor();
	assert.equal(
		await dialog.getByRole("article", { name: "Thread on old line 1", exact: true }).count(),
		1,
		"An intervening thread update must preserve a failed comment's retry identity.",
	);
	assert.equal(git("status", "--porcelain"), "");
	assert.equal(git("rev-parse", "HEAD"), head);
	if ((page.viewportSize()?.width ?? 0) < 768) await page.setViewportSize({ width: 1280, height: 844 });
	await button("Expand diff").click();
	const expanded = page.getByRole("dialog", { name: "notes.txt", exact: true });
	await expanded.getByRole("button", { name: "Split", exact: true }).click();
	await expanded.getByRole("button", { name: "Comment on old line 2", exact: true }).click();
	await expanded.waitFor({ state: "hidden" });
	await commentField.fill("This context is unchanged.");
	await button("Add comment").click();
	await dialog
		.getByRole("article", { name: "Thread on old line 2", exact: true })
		.getByText("kept", { exact: true })
		.waitFor();
	await visitPage(page);
	await open();
	await dialog.getByText(`${base.slice(0, 8)} → ${head.slice(0, 8)}`, { exact: true }).waitFor();
	await newThread.getByText("Could we keep this wording?", { exact: true }).waitFor();
	await writeFile(join(cwd, "notes.txt"), "third\nkept\n");
	git("commit", "-am", "Third");
	await button("Refresh review").click();
	await dialog.getByText("Out of date", { exact: true }).waitFor();
	await dialog
		.getByRole("region", { name: "File changes for notes.txt", exact: true })
		.getByText("after", { exact: true })
		.waitFor();
	assert.equal(await dialog.getByText("third", { exact: true }).count(), 0, "Pinned head does not follow HEAD.");
	await writeFile(join(cwd, "notes.txt"), "uncommitted\nkept\n");
	await visitPage(page);
	await open();
	await dialog.getByText(`${base.slice(0, 8)} → ${head.slice(0, 8)}`, { exact: true }).waitFor();
	await dialog
		.getByRole("region", { name: "File changes for notes.txt" })
		.getByText("after", { exact: true })
		.waitFor();
	await dialog.getByText("Unstaged · 1").waitFor();
	assert.equal(await dialog.getByText("uncommitted", { exact: true }).count(), 0);
	await button("Clear comparison").click();
	await dialog.getByText("Previous reviews", { exact: true }).click();
	await dialog.getByRole("button", { name: /notes\.txt.*3 open · 3 threads/ }).click();
	await newThread.getByText("Could we keep this wording?", { exact: true }).waitFor();
	await visitPage(page);
	await open();
	await newThread.getByText("Could we keep this wording?", { exact: true }).waitFor();
	await dialog.getByText("Previous reviews", { exact: true }).click();
	await page.setViewportSize({ width: 390, height: 844 });
	assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth));
	await newThread.getByRole("button", { name: "Reply", exact: true }).press("Enter");
	await newThread
		.getByRole("textbox", { name: "Add reply", exact: true })
		.fill("Historical reply from a narrow screen.");
	await newThread.getByRole("button", { name: "Add reply", exact: true }).click();
	await newThread.getByText("Historical reply from a narrow screen.", { exact: true }).waitFor();
	await button("Close previous review").click();
	await dialog.getByText("Previous reviews", { exact: true }).click();
	await writeFile(join(cwd, "notes.txt"), "local draft\nkept\n");
	await button("Refresh").click();
	await dialog.getByRole("button", { name: /^M notes\.txt$/ }).click();
	await button("Comment on new line 1").click();
	await commentField.fill("Working copy comment");
	await button("Add comment").click();
	await newThread.getByText("Working copy comment", { exact: true }).waitFor();
	const repoUrl = `${server.url}/api/projects/${project.id}/git?channel=${chat.id}`;
	const working = await (await fetch(repoUrl, { headers: { "x-tome-token": server.token } })).json();
	assert.equal(git("diff", "--cached", "--name-only"), "");
	const staging = Promise.withResolvers();
	await page.route(
		repoUrl,
		async (route) => {
			await staging.promise;
			await route.continue();
		},
		{ times: 1 },
	);
	const file = button(/^M notes\.txt$/);
	try {
		await button("Stage").click();
		await dialog.getByRole("button", { name: "Stage", exact: true, disabled: true }).waitFor();
		assert.ok(await file.isDisabled(), "The old file row must stay disabled while staging.");
	} finally {
		staging.resolve();
	}
	await button("Unstage").waitFor();
	await file.click();
	await dialog.getByText("Staged revision", { exact: true }).waitFor();
	await button("Comment on new line 1").click();
	await commentField.fill("Staged copy comment");
	await button("Add comment").click();
	await newThread.getByText("Staged copy comment", { exact: true }).waitFor();
	await button("Comment on new line 1").click();
	await dialog.getByLabel("Through line", { exact: true }).fill("2");
	await commentField.fill("Keep these two lines together.");
	await button("Add comment").click();
	const range = dialog.getByRole("article", { name: "Thread on new lines 1–2", exact: true });
	await range.getByText("Keep these two lines together.", { exact: true }).waitFor();
	assert.equal(await range.locator("pre").textContent(), "local draft\nkept");
	assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth));
	assert.equal(git("show", ":notes.txt"), "local draft\nkept");
	await button("Unstage").click();
	await button("Stage").waitFor();
	await writeFile(join(cwd, "notes.txt"), "changed local draft\nkept\n");
	await button("Refresh").click();
	await page.addInitScript(() => {
		const get = Storage.prototype.getItem;
		Storage.prototype.getItem = function (key) {
			if (key.startsWith("tome.git-")) throw new DOMException("Unavailable", "SecurityError");
			return get.call(this, key);
		};
	});
	await visitPage(page);
	await page.getByRole("button", { name: "Thread sidebar", exact: true }).click();
	await page.getByTitle("Open repository changes").click();
	await dialog.getByText("Previous reviews", { exact: true }).click();
	await dialog
		.getByRole("button", { name: new RegExp(`notes\\.txt.*${working.snapshot.slice(0, 8)}.*1 open`) })
		.click();
	await newThread.getByText("Working copy comment", { exact: true }).waitFor();
	await dialog
		.getByRole("region", { name: "File changes for notes.txt", exact: true })
		.getByText("local draft", { exact: true })
		.waitFor();
	await dialog.getByText("Out of date", { exact: true }).waitFor();
	assert.equal(await dialog.getByText("changed local draft", { exact: true }).count(), 0);
	assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth));
	const { id: review, threads } = await (
		await fetch(
			`${server.url}/api/projects/${project.id}/git/reviews?channel=${chat.id}&file=notes.txt&snapshot=${working.snapshot}`,
			{ headers: { "x-tome-token": server.token } },
		)
	).json();
	const thread = threads[0];
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall(
					"git_review",
					{
						action: "reply",
						thread: thread.id,
						version: thread.version,
						review,
						body: "I checked the saved revision.",
					},
					{ id: "confirm-change" },
				),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Sent to the thread."),
	]);
	assert.equal(await button("Send to agent").isDisabled(), true);
	await newThread.getByRole("checkbox").check();
	await button("Send to agent (1)").click();
	await dialog.getByText("Sent to this chat.", { exact: true }).waitFor();
	await newThread.getByText("I checked the saved revision.", { exact: true }).waitFor();
	assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));

	await button("Close previous review").click();
	const renamed = join(cwd, "renamed.ts");
	const block = "function retries() {\n  const attempts = 3;\n  return attempts;\n}\n";
	await writeFile(renamed, block);
	await button("Refresh").click();
	await button(/^\? renamed\.ts$/).click();
	await button("Comment on new line 2").click();
	await dialog.getByLabel("Through line", { exact: true }).fill("3");
	await commentField.fill("Check the retry limit.");
	await button("Add comment").click();
	const first = dialog.getByRole("article", { name: "Thread on new lines 2–3" });
	await first.getByText("Check the retry limit.").waitFor();
	const initial = await (await fetch(repoUrl, { headers: { "x-tome-token": server.token } })).json();
	await writeFile(renamed, `// Retry policy\n${block}`);
	await button("Refresh review").press("Enter");
	const move = button("Move thread");
	await dialog.getByText("Suggested location").waitFor();
	const earlier = dialog.getByRole("button", { name: /Earlier comment.*Check the retry limit/ });
	await earlier.waitFor();
	await earlier.press("Enter");
	await first.waitFor();
	assert.ok(await first.evaluate((node) => node === document.activeElement));
	await button("Close previous review").click();
	await button(/^\? renamed\.ts$/).click();
	await earlier.waitFor();
	await checkAddedComment(dialog.locator("code span").filter({ hasText: "// Retry policy" }).first());
	assert.equal(await dialog.getByRole("article").count(), 0);
	await move.press("Enter");
	const moved = dialog.getByRole("article", { name: "Thread on new lines 3–4" });
	await moved.getByText("Check the retry limit.").waitFor();
	await earlier.waitFor({ state: "hidden" });
	assert.ok(await moved.evaluate((node) => node === document.activeElement));
	await moved.getByText("Original patch").click();
	const original = moved.getByRole("region", { name: "File changes for renamed.ts" });
	await original.waitFor();
	assert.doesNotMatch(await original.innerText(), /Retry policy/);
	await writeFile(renamed, `// first\n${block}// second\n${block}`);
	await button("Refresh review").click();
	await dialog.getByText("Choose a matching location").waitFor();
	assert.ok(await move.isDisabled());
	assert.equal(await dialog.getByRole("radio", { checked: true }).count(), 0);
	assert.equal(await dialog.getByRole("radio").count(), 2);
	assert.equal(await dialog.getByRole("article").count(), 0);
	assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
	await dialog.getByRole("radio", { name: "New lines 8–9" }).check();
	await move.click();
	const chosen = dialog.getByRole("article", { name: "Thread on new lines 8–9" });
	await chosen.getByText("Check the retry limit.").waitFor();
	await chosen.getByText("Original patch").press("Enter");
	await chosen.getByText("New lines 2–3", { exact: true }).waitFor();
	await button("Refresh review").click();
	await chosen.getByText("Check the retry limit.").waitFor();
	assert.equal(await dialog.getByRole("article").count(), 1);
	assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
	const history = dialog.getByText("Previous reviews", { exact: true });
	if (!(await history.evaluate((summary) => summary.parentElement.open))) await history.click();
	await dialog
		.getByRole("button", { name: new RegExp(`renamed\\.ts.*${initial.snapshot.slice(0, 8)}.*0 open`) })
		.click();
	await button("Open current thread").press("Enter");
	await chosen.getByText("Check the retry limit.").waitFor();
	assert.ok(await chosen.evaluate((node) => node === document.activeElement));
}
