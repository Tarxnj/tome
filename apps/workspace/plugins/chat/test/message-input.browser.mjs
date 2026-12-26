import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { visitPage, expectActionFailure } from "../../../test/browser/browser-host.mjs";

export async function checkFileMentions(page, server) {
	const agent = await server.db.getAgent("agent-tome");
	const folder = join(agent.workspaceDir, "Notes 1");
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, "Annual plan.md"), "First\nSecond");
	await writeFile(join(folder, "Budget.csv"), "Item,Date");
	await writeFile(join(folder, ".private.md"), "Private");
	const input = page.getByLabel("Message", { exact: true });
	const menu = page.getByRole("listbox", { name: "Workspace files" });
	const mixed = page.getByRole("listbox", { name: "Files and names" });
	const collision = await server.runtime.createChannel({ agentId: agent.id });
	await server.db.updateChannel(collision.id, { summary: "Notes for Monday" });
	if (agent.toolPolicy !== "ask_always") {
		await visitPage(page, server.url);
		await input.fill('Check @"note');
		await menu.getByRole("option", { name: /Notes 1/ }).waitFor();
		await input.fill("");
	}
	const visible = await server.runtime.createChannel({ agentId: agent.id });
	await server.db.updateChannel(visible.id, { summary: "Orchard dinner", opening: "Personal recipe" });
	const unsafe = await server.runtime.createChannel({ agentId: agent.id });
	await server.db.updateChannel(unsafe.id, { summary: "/new private @Keys.txt" });
	const separate = await server.db.createProfile({ name: "Orchard Finance" });
	const hidden = await server.runtime.createChannel({ agentId: separate.id });
	await server.db.updateChannel(hidden.id, { summary: "Orchard private" });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const named = page.getByRole("listbox", { name: "Mention by name" });
	await input.fill("About @orchard");
	await named.getByRole("option", { name: /Orchard dinner/ }).waitFor({ timeout: 3500 });
	assert.equal(await named.getByRole("option").count(), 1);
	assert.doesNotMatch(await named.innerText(), /Personal recipe|Orchard private|Finance/);
	await input.press("Tab");
	assert.equal(await input.inputValue(), "About Orchard dinner (chat) ");
	await input.fill("@private");
	await named.getByRole("option", { name: /new private/ }).click();
	assert.equal(await input.inputValue(), "“/new private ＠Keys.txt” (chat) ");
	await input.fill("With @profile");
	await named
		.getByRole("option", { name: /Profile/ })
		.first()
		.click();
	assert.equal(await input.inputValue(), `With ${agent.name} (profile) `);
	await input.fill("@model");
	await named.getByRole("option", { name: /Model/ }).first().waitFor();
	await input.press("Escape");
	assert.equal(await input.inputValue(), "@model");
	await input.fill("Use @note");
	await mixed.getByRole("option", { name: /Notes for Monday/ }).waitFor({ timeout: 2500 });
	await mixed.getByRole("option", { name: /Notes 1/, selected: true }).waitFor({ timeout: 2500 });
	await input.press("Tab");
	await menu.getByRole("option", { name: /Annual plan.md/ }).waitFor();
	assert.equal(await menu.getByRole("option").count(), 2);
	assert.equal(await input.inputValue(), 'Use @"Notes 1/');
	await input.press("ArrowDown");
	await input.press("Enter");
	assert.equal(await input.inputValue(), 'Use @"Notes 1/Budget.csv" ');
	await menu.waitFor({ state: "hidden" });
	await input.fill('Use @"Notes 1/a');
	await menu.getByRole("option", { name: /Annual plan.md/ }).click();
	assert.equal(await input.inputValue(), 'Use @"Notes 1/Annual plan.md" ');
	await input.fill('Use @"Notes 1/b with context');
	await input.press("Home");
	await input.evaluate((el) => el.setSelectionRange(15, 15));
	await input.press("u");
	await menu.getByRole("option", { name: /Budget.csv/ }).waitFor();
	await input.press("Tab");
	assert.equal(await input.inputValue(), 'Use @"Notes 1/Budget.csv" with context');
	await input.fill("Use @note");
	await mixed.waitFor();
	await input.press("Escape");
	await mixed.waitFor({ state: "hidden" });
	assert.equal(await input.inputValue(), "Use @note");
	for (const text of ["foo@note", "> forwarded @note", "Use @../", 'Use @"Notes 1/Annual plan.md"#L2']) {
		await input.fill(text);
		assert.equal(await input.getAttribute("aria-controls"), null);
	}
	await input.fill("");
}

export async function checkMessageInput(page, server, chat) {
	await checkFileMentions(page, server);
	await server.db.skills.upsert({
		slug: "weekly-report",
		title: "Weekly report",
		summary: "Write a report",
		instructions: "Summarize this week.",
		agentIds: [],
	});
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const input = page.getByLabel("Message", { exact: true });
	const access = await server.db.getChannel(chat.id);
	if (access.approvalMode === "ask_always") {
		await input.fill("Use @note");
		await page
			.getByRole("listbox", { name: "Mention by name" })
			.getByRole("option", { name: /Notes for Monday/ })
			.waitFor({ timeout: 2500 });
		assert.equal(await page.getByRole("option", { name: /Notes 1/ }).count(), 0);
		await input.fill('Use @"note');
		await input.press("ArrowDown");
		assert.equal(await input.getAttribute("aria-controls"), null);
		await input.fill("");
	}
	await button("Conversation details").click();
	const details = page.getByRole("dialog", { name: "Conversation details" });
	await details.getByRole("button", { name: "Scheduled work", exact: true }).click();
	await details.waitFor({ state: "hidden" });
	const schedule = page.getByRole("dialog", { name: "Scheduled work" });
	await schedule.getByLabel("Task").fill("Check the weekly report");
	await schedule.getByLabel("Start").fill("2099-09-23T09:30");
	await schedule.getByLabel("Repeat").selectOption("10080");
	const save = Promise.withResolvers();
	const inbox = `${server.url}/api/channels/${chat.id}/inbox`;
	await page.route(inbox, async (route) => {
		if (route.request().method() === "POST") await save.promise;
		await route.continue();
	});
	try {
		const posted = page.waitForRequest((r) => r.url() === inbox && r.method() === "POST");
		await schedule.getByRole("button", { name: "Schedule", exact: true }).click();
		await posted;
		await schedule.getByLabel("Task").fill("Prepare next week's draft");
		save.resolve();
		await schedule.getByText("Check the weekly report", { exact: true }).waitFor();
		assert.equal(await schedule.getByLabel("Task").inputValue(), "Prepare next week's draft");
	} finally {
		save.resolve();
		await page.unroute(inbox);
	}
	await schedule.locator("p").filter({ hasText: "Every 7 days" }).waitFor();
	await page.keyboard.press("Escape");
	await schedule.waitFor({ state: "hidden" });
	await server.db.sqlite.run(
		"UPDATE tome_app_inbox SET checkAt=NULL,attempts=8 WHERE channel=? AND status='queued'",
		chat.id,
	);
	await input.fill("/schedule");
	await input.press("Enter");
	await schedule.getByText("Check the weekly report", { exact: true }).waitFor();
	await schedule.getByText("Needs attention", { exact: true }).waitFor({ timeout: 4000 });
	await expectActionFailure(
		page,
		schedule.getByRole("button", { name: "Retry", exact: true }),
		"**/inbox/*/retry",
		"Could not retry the scheduled work.",
	);
	await schedule.getByText("Needs attention", { exact: true }).waitFor();
	await schedule.getByRole("button", { name: "Cancel", exact: true }).click();
	await schedule.getByText("Cancelled", { exact: true }).waitFor();
	await schedule.getByLabel("Task").fill("Review the monthly accounts");
	await schedule.getByLabel("Start").fill("2099-10-01T09:30");
	await schedule.getByLabel("Repeat").selectOption("1440");
	await schedule.getByRole("button", { name: "Schedule", exact: true }).click();
	await schedule.getByText("Review the monthly accounts", { exact: true }).waitFor();
	assert.equal(await schedule.getByLabel("Task").inputValue(), "");
	assert.equal(await schedule.getByLabel("Start").inputValue(), "");
	assert.equal(await schedule.getByLabel("Repeat").inputValue(), "0");
	await page.keyboard.press("Escape");
	await schedule.waitFor({ state: "hidden" });
	await input.fill("/weekly");
	await input.press("ArrowDown");
	await input.press("ArrowUp");
	await input.press("Enter");
	await button("Remove skill").click();
	await input.fill("/weekly");
	await input.press("Escape");
	assert.equal(await input.inputValue(), "/weekly");
	await input.fill("");
	await button("Use a skill").click();
	await page.getByText("/weekly-report", { exact: true }).waitFor();
	await page.mouse.click(4, 4);
	await page.getByText("/weekly-report", { exact: true }).waitFor({ state: "hidden" });
	await button("Use a skill").click();
	await page.getByText("/weekly-report", { exact: true }).click();
	await button("Remove skill").click();
	const file = page.locator('[data-slot="message-input"] input[type=file]');
	const files = Array.from({ length: 7 }, (_, i) => ({
		name: `note-${i}.txt`,
		mimeType: "text/plain",
		buffer: Buffer.from(`note ${i}`),
	}));
	await file.setInputFiles(files);
	await page.getByText("Choose up to six files at a time.", { exact: true }).waitFor({ timeout: 3500 });
	assert.equal(await button("Remove note-0.txt").count(), 0);
	const uploads = `${server.url}/api/attachments`;
	await page.route(uploads, (route) =>
		route.request().postDataJSON().filename === "note-1.txt"
			? route.fulfill({ status: 503, json: { error: "Upload interrupted." } })
			: route.continue(),
	);
	try {
		await file.setInputFiles(files.slice(0, 3));
		await button("Remove note-2.txt").waitFor({ timeout: 3500 });
		await page
			.getByRole("alert")
			.filter({ hasText: /note-1.txt.*Upload interrupted/ })
			.waitFor();
		assert.equal(await button("Remove note-1.txt").count(), 0);
		await button("Remove note-0.txt").click();
		await button("Remove note-2.txt").click();
		assert.ok(await input.evaluate((el) => el === document.activeElement));
	} finally {
		await page.unroute(uploads);
	}
	await input.evaluate((el) => {
		const data = new DataTransfer();
		data.items.add(new File(["pasted"], "clipboard.txt", { type: "text/plain" }));
		el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
	});
	await button("Remove clipboard.txt").click();
	await input.evaluate((el) => {
		const data = new DataTransfer();
		data.items.add(new File(["dropped"], "dropped.txt", { type: "text/plain" }));
		for (const type of ["dragover", "drop"])
			el.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
	});
	await button("Remove dropped.txt").click();
	await server.db.skills.delete("weekly-report");
}

export async function checkAttachmentCommands(page, server) {
	const channel = await server.runtime.createChannel({ agentId: "agent-tome" });
	const { id } = channel;
	const chat = `${server.url}/channel/${id}`;
	await visitPage(page, chat);
	const input = page.getByLabel("Message", { exact: true });
	const button = (name) => page.getByRole("button", { name, exact: true });
	const command = async (text) => {
		await input.fill(text);
		await input.press("Enter");
	};
	const file = { name: "receipt.txt", mimeType: "text/plain", buffer: Buffer.from("Ticket 17") };
	const attach = async () => {
		const [dialog] = await Promise.all([page.waitForEvent("filechooser"), button("Attach files").click()]);
		await dialog.setFiles(file);
	};
	await input.fill("/help");
	const menu = page.getByRole("listbox", { name: "Commands and skills" });
	await menu.waitFor();
	for (const mode of [{ isComposing: true }, { keyCode: 229 }]) {
		for (const key of ["Enter", "Escape"]) {
			await input.dispatchEvent("keydown", { key, ...mode });
			assert.equal(await input.inputValue(), "/help");
			assert.ok(await menu.isVisible(), "An input method owns its Enter and Escape keys.");
		}
	}
	await input.press("Escape");
	await menu.waitFor({ state: "hidden" });
	await input.press("End");
	await input.press("Space");
	const messages = `${server.url}/api/channels/${id}/messages`;
	const literal = page.waitForRequest(messages);
	await expectActionFailure(page, button("Send message"), messages, "Literal message interrupted.");
	assert.equal((await literal).postDataJSON().content, "/help", "Editing a literal must not run a command.");
	await input.fill("/unknown-action with arguments");
	await button("Send message").click();
	await page.getByText(/Unknown command/).waitFor();
	assert.ok(await button("Use as text").isVisible(), "Allow sending a literal slash without an Escape key.");
	await button("Use as text").click();
	assert.equal(await input.inputValue(), "/unknown-action with arguments");
	assert.equal(await page.getByText(/Unknown command/).count(), 0);
	const posted = page.waitForRequest(messages);
	await expectActionFailure(page, button("Send message"), messages, "Message send interrupted.");
	assert.equal((await posted).postDataJSON().content, "/unknown-action with arguments");
	const release = Promise.withResolvers();
	await page.route(
		messages,
		async (route) => {
			await release.promise;
			await route.fulfill({ json: { channel, runId: null } });
		},
		{ times: 1 },
	);
	const sent = page.waitForRequest(messages);
	try {
		await input.fill("First");
		await button("Send message").click();
		assert.equal((await sent).postDataJSON().content, "First");
		assert.ok(await input.evaluate((el) => el === document.activeElement));
		await page.keyboard.type("Second");
	} finally {
		release.resolve();
	}
	await page.waitForFunction(() => document.querySelector('button[aria-label="Send message"]:enabled'));
	assert.equal(await input.inputValue(), "Second");
	const next = page.waitForRequest(messages);
	await expectActionFailure(page, button("Send message"), messages, "Try sending again.");
	assert.equal((await next).postDataJSON().content, "Second");
	assert.equal(await input.inputValue(), "Second");
	await input.fill("");
	await input.dispatchEvent("dragover");
	await input.dispatchEvent("dragleave");
	await page.route(
		`${server.url}/api/attachments`,
		(route) => route.fulfill({ status: 503, json: { error: "Keep the original receipt." } }),
		{ times: 1 },
	);
	await attach();
	await page.getByText("Keep the original receipt.").waitFor();
	await attach();
	const attached = button("Remove receipt.txt");
	await attached.waitFor();
	for (const path of ["/projects", "/agent", "/fork", "/tasks"]) {
		await command(path);
		await page.getByText("Send or remove attached files and skills before leaving this chat.").waitFor();
		assert.equal(page.url(), chat);
		assert.equal(await attached.count(), 1);
		await input.press("Escape");
	}
	await attached.click();
	await command("/model");
	await button("Manage providers").click();
	await page.waitForURL(`${server.url}/settings/providers`);
	await visitPage(page, chat);
	await command("/tasks");
	await page.waitForURL(`${server.url}/`);
}

export async function insertMention(page, name, kind) {
	const draft = page.getByLabel("Message", { exact: true });
	await draft.fill(`@${name.split(" ")[0]}`);
	const list = page.getByRole("listbox", { name: /Mention by name|Files and names/ });
	await list.getByRole("option").filter({ hasText: name }).click({ timeout: 5500 });
	assert.equal(await draft.inputValue(), `${name} (${kind}) `);
	await draft.fill("");
}
