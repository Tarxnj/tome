import { insertMention } from "../../chat/test/message-input.browser.mjs";
import { checkOfflineNotes } from "../../notes/test/offline.browser.mjs";
import { checkSessionAccess } from "./session.browser.mjs";
import { actAndReload, selectPanel, visitPage, collectPage } from "../../../test/browser/browser-host.mjs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { fauxAssistantMessage } from "@tome/ai";

export async function checkSharing(browser, owner, host, model) {
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	const other = await host.runtime.createChannel({ agentId: "agent-tome", opening: "Separate discussion" });
	const diskPath = join(host.db.attachmentsDir, "share-test.txt");
	await writeFile(diskPath, "Shared attachment");
	await host.db.createAttachment({
		channelId: chat.id,
		filename: "share-test.txt",
		sizeBytes: 17,
		mimeType: "text/plain",
		modality: "document",
		diskPath,
	});
	model.setResponses([fauxAssistantMessage("Private answer with a private detail.")]);
	await host.runtime.sendMessage(chat.id, { content: "Personal notes." });
	await visitPage(owner, `${host.url}/channel/${chat.id}`);
	const privateDraft = owner.getByLabel("Message", { exact: true });
	const button = (page, name) => page.getByRole("button", { name, exact: true });
	await owner.getByText("Private answer with a private detail.", { exact: true }).first().waitFor();
	await privateDraft.fill("Unsent thoughts");
	const sidebar = button(owner, "Thread sidebar");
	if ((await sidebar.getAttribute("aria-expanded")) !== "true") await sidebar.click();
	await button(owner, "Open notes").click();
	await owner.getByLabel("Group name").fill("Design");
	await button(owner, "Create group").click();
	await owner.getByLabel("Note text").fill("Layout draft");
	await button(owner, "Add note").click();
	await owner.getByRole("article").getByText("Layout draft", { exact: true }).waitFor();
	const panel = owner.getByRole("region", { name: "Notes", exact: true });
	const cards = panel.getByRole("article");
	await checkOfflineNotes(owner, host, chat.id);
	await owner.getByLabel("Note text").fill("Second draft");
	await button(owner, "Add note").click();
	await button(cards.filter({ hasText: "Second draft" }), "Edit note").click();
	assert.equal(await owner.getByLabel("Note text").inputValue(), "Second draft");
	await owner.getByLabel("Note text").fill("Revised draft");
	await button(owner, "Save note").click();
	const revised = cards.filter({ hasText: "Revised draft" });
	await button(revised, "Move note up").click();
	await cards.first().getByText("Revised draft").waitFor();
	owner.once("dialog", (dialog) => dialog.accept());
	await button(revised, "Remove").click();
	await revised.waitFor({ state: "detached" });
	await button(owner, "+ New group").click();
	await owner.getByLabel("Group name").fill("Private");
	await button(owner, "Create group").click();
	const groups = owner.getByLabel("Note group", { exact: true });
	await groups.selectOption({ label: "Private" });
	await owner.getByText("Group settings", { exact: true }).click();
	owner.once("dialog", (dialog) => dialog.accept("Research"));
	await button(panel, "Rename").click();
	await groups.selectOption({ label: "Research" });
	owner.once("dialog", (dialog) => dialog.accept());
	await button(panel, "Delete group").click();
	await groups.getByRole("option", { name: "Research" }).waitFor({ state: "detached" });
	await groups.selectOption({ label: "Design" });
	await cards.getByText("Layout draft").waitFor();
	await owner.getByLabel("Note text").fill("Unpublished draft");
	if (!(await owner.getByLabel("Group access").isVisible()))
		await owner.getByText("Group settings", { exact: true }).click();
	await owner.getByLabel("Group access").selectOption("edit");
	await owner.waitForFunction(() => document.querySelector('[aria-label="Group access"]')?.value === "edit");

	await button(owner, "Use current access").waitFor();
	assert.equal(await button(owner, "Add note").isDisabled(), true);
	assert.equal(await owner.getByLabel("Note text").inputValue(), "Unpublished draft");
	await button(owner, "Use current access").click();
	assert.equal(await button(owner, "Add note").isEnabled(), true);
	await owner.getByLabel("Note text").fill("");
	const sharing = `**/api/channels/${chat.id}/sharing`;
	const retryRefresh = async (action, message) => {
		const unavailable = (route) => route.fulfill({ status: 503, json: { error: "Offline" } });
		await owner.route(sharing, unavailable);
		await action();
		const failure = owner.getByRole("alert").filter({ hasText: message });
		await failure.waitFor();
		await owner.unroute(sharing, unavailable);
		await button(failure, "Retry").click();
		await failure.waitFor({ state: "detached" });
	};
	const optionalGuestLinks = async (route) => {
		if (route.request().method() !== "GET") return route.continue();
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), guestLinks: "optional" } });
	};
	await owner.route(sharing, optionalGuestLinks);
	await retryRefresh(() => button(owner, "Share").click(), "Could not refresh access.");
	await button(owner, "Invite people").click();
	await owner.getByLabel("Guest name").fill("Ada");
	await button(owner, "Create link").click();
	await owner.getByLabel("Invitation link").waitFor();
	const temporary = owner.getByRole("checkbox", { name: "Join without a VPN" });
	await temporary.check();
	await owner.getByText(/Cloudflare can read shared traffic/).waitFor();
	assert.equal(await owner.getByLabel("Invitation link").count(), 0);
	await temporary.uncheck();
	await owner.unroute(sharing, optionalGuestLinks);
	await owner.getByLabel("Guest name").fill("Maya");
	await button(owner, "Create link").click();
	const link = await owner.getByLabel("Invitation link").inputValue();
	await button(owner, "Open discussion").click();
	await button(owner, "Manage access").waitFor({ timeout: 4000 });
	await selectPanel(owner, "Notes");
	await owner.getByText("Group settings", { exact: true }).click();
	await owner.getByLabel("Group access").selectOption("selected");
	const notesForGuest = owner.getByLabel("Notes for Maya");
	await notesForGuest.waitFor();
	assert.equal(await notesForGuest.inputValue(), "none");
	await notesForGuest.selectOption("edit");
	await owner.waitForFunction(() => document.querySelector('[aria-label="Notes for Maya"]')?.value === "edit");
	await selectPanel(owner, "Discussion");
	const guest = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 360, height: 740 } });
	guest.setDefaultTimeout(8000);
	const errors = [];
	guest.on("pageerror", (error) => errors.push(error.message));
	try {
		await guest.goto(link);
		await button(guest, "Join discussion").click();
		await guest.getByText(/View only/).waitFor();
		const feedPath = `/api${new URL(link).pathname}`;
		const refresh = await guest.waitForResponse((r) => new URL(r.url()).pathname === feedPath);
		const validator = await refresh.request().headerValue("if-none-match");
		assert.ok(validator);
		assert.equal(await refresh.headerValue("etag"), validator);
		assert.ok(refresh.status() === 304 || refresh.ok());
		assert.equal(await guest.getByText(/Reconnecting/).count(), 0);
		await guest.getByText("Shared notes", { exact: true }).click();
		await guest.getByText("Layout draft", { exact: true }).waitFor();
		assert.equal(await guest.getByLabel("Note text").count(), 0);
		await guest.getByText("Shared notes", { exact: true }).click();
		assert.equal(new URL(guest.url()).hash, "");
		assert.equal(await guest.locator('meta[name="tome-token"],meta[name="tome-device"]').count(), 0);
		assert.equal((await guest.request.get(new URL("/api/bootstrap", link).href)).status(), 401);
		assert.equal(await guest.getByLabel("Shared message", { exact: true }).count(), 0);
		await button(owner, "Draft from last reply").click();
		await owner.getByLabel("Shared message", { exact: true }).fill("The public summary.");
		await selectPanel(owner, "Activity");
		await owner.getByLabel("Shared message", { exact: true }).waitFor({ state: "detached", timeout: 4500 });
		await selectPanel(owner, "Discussion");
		assert.equal(await owner.getByLabel("Shared message", { exact: true }).inputValue(), "The public summary.");
		await retryRefresh(() => button(owner, "Post").click(), "Could not refresh messages.");
		await guest.getByText("The public summary.").waitFor();
		assert.equal(await owner.getByText("The public summary.", { exact: true }).count(), 1);
		await owner.getByText("Here now · Maya", { exact: true }).waitFor({ timeout: 15000 });
		await owner.getByText("Seen by Maya", { exact: true }).waitFor({ timeout: 15000 });
		await owner
			.getByTitle("Here now · Maya", { exact: true })
			.and(button(owner, "Share, 1 here now"))
			.waitFor({ timeout: 12000 });
		assert.doesNotMatch(await guest.locator("body").textContent(), /Personal notes|private detail|Unsent thoughts/);
		const log = guest.getByRole("log", { name: "Shared messages" });
		const receipt = log.getByText("Seen by Owner");
		await receipt.waitFor({ timeout: 15000 });
		const unavailable = (route) => route.fulfill({ status: 503, json: {} });
		await guest.route("**/presence", unavailable);
		await owner.getByLabel("Shared message", { exact: true }).fill("Review notes.\n".repeat(65));
		await button(owner, "Post").click();
		await log.getByText(/Review notes/).waitFor();
		await receipt.waitFor({ state: "detached" });
		assert.ok(await log.evaluate((el) => el.scrollTop > 0));
		const away = guest.waitForRequest(
			(request) => request.url().endsWith("/presence") && request.postDataJSON().through === 0,
		);
		await log.evaluate((el) => {
			el.scrollTop = 0;
		});
		await away;
		await guest.unroute("**/presence", unavailable);
		await log.evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		await receipt.waitFor();
		await button(owner, "Manage access").click();
		const people = owner.getByRole("button", { name: /^Permissions for / });
		await people.first().getByText("Here now", { exact: true }).waitFor();
		assert.match(await people.first().innerText(), /Maya/);
		assert.match(await people.last().innerText(), /Ada/);
		const file = guest.getByRole("link", { name: "Download share-test.txt" });
		assert.equal(await file.count(), 0);
		await owner.getByText("People and groups", { exact: true }).click();
		const audience = owner.getByRole("combobox", { name: "share-test.txt" });
		await audience.selectOption("read");
		await file.waitFor();
		await audience.selectOption("private");
		await file.waitFor({ state: "detached" });
		const person = owner.getByRole("checkbox", { name: /^Maya\b/ });
		await person.check();
		await person.uncheck();
		assert.ok(await button(owner, "Apply").isDisabled());
		await person.check();
		await owner.getByLabel("Access group name").fill("Reviewers");
		await owner.getByLabel("Share scope").selectOption("workspace");
		await owner.getByLabel("Scope role").selectOption("editor");
		await owner.route(
			"**/sharing/access",
			(route) => route.fulfill({ status: 503, json: { error: "Could not save the group." } }),
			{ times: 1 },
		);
		await button(owner, "Apply").click();
		const failure = owner.getByText("Could not save the group.", { exact: true });
		await failure.waitFor();
		assert.ok(await person.isChecked());
		assert.equal(await owner.getByLabel("Access group name").inputValue(), "Reviewers");
		await button(owner, "Apply").click();
		const reviewers = owner.getByText(/^Reviewers ·/);
		await reviewers.waitFor();
		await failure.waitFor({ state: "detached" });
		const discussions = guest.getByRole("combobox", { name: "Shared discussion" });
		await discussions.waitFor();
		const next = other.id;
		await actAndReload(guest, () => discussions.selectOption(next));
		await discussions.waitFor();
		assert.equal(await discussions.inputValue(), next);
		assert.equal(await guest.getByText("The public summary.").count(), 0);
		await actAndReload(guest, () => discussions.selectOption(""));
		await guest.getByText("The public summary.").waitFor();
		assert.equal(await guest.getByLabel("Shared message", { exact: true }).count(), 0);
		await actAndReload(guest, () => discussions.selectOption(next));
		await discussions.waitFor();
		await actAndReload(guest, () => button(owner, "Remove").click());
		await guest.getByText("The public summary.").waitFor();
		assert.equal(new URL(guest.url()).searchParams.has("discussion"), false);
		await reviewers.waitFor({ state: "detached" });
		await discussions.waitFor({ state: "detached" });
		await owner.getByText("People and groups", { exact: true }).click();
		const permissions = owner.getByRole("button", { name: /^Permissions for Maya\b/ });
		assert.equal(await permissions.getAttribute("aria-expanded"), "false");
		await permissions.click();
		await owner.getByText("Files and shared items", { exact: true }).click();
		await owner.getByText(/Files for Maya/).click();
		const grant = owner.getByRole("combobox", { name: "share-test.txt" });
		const rejectChange = async (path, change) => {
			await owner.route(
				`**/sharing/${path}`,
				(route) => route.fulfill({ status: 503, json: { error: "Sharing update failed." } }),
				{ times: 1 },
			);
			await change();
			await owner.getByText("Sharing update failed.", { exact: true }).waitFor();
		};
		await rejectChange("members/*/files/*", () => grant.selectOption("read"));
		assert.equal(await grant.inputValue(), "none");
		assert.equal(await file.count(), 0);
		await grant.selectOption("read");
		await file.waitFor();
		const url = new URL(await file.getAttribute("href"), link);
		const blob = await guest.request.get(url.href, { headers: { origin: url.origin } });
		assert.equal(await blob.text(), "Shared attachment");
		const limits = owner.getByText("Project limits", { exact: true });
		await limits.click();
		await owner.getByLabel("Permission scope").selectOption("workspace");
		const downloads = owner.getByRole("checkbox", { name: "Download shared files" });
		await rejectChange("workspace", () => downloads.click());
		assert.equal(await downloads.isChecked(), true);
		assert.equal((await guest.request.get(url.href, { headers: { origin: url.origin } })).status(), 200);
		const change = owner.waitForRequest("**/sharing/workspace");
		await downloads.uncheck();
		assert.deepEqual((await change).postDataJSON(), { downloads: false });
		await file.waitFor({ state: "detached" });
		assert.equal((await guest.request.get(url.href, { headers: { origin: url.origin } })).status(), 404);
		await downloads.check();
		await file.waitFor();
		await owner.getByLabel("Permission scope").selectOption("project");
		await limits.click();
		await grant.selectOption("blocked");
		await file.waitFor({ state: "detached" });
		assert.equal((await guest.request.get(url.href, { headers: { origin: url.origin } })).status(), 404);
		const history = owner.getByLabel("Chat history for Maya");
		await rejectChange("members/*", () => history.selectOption("answers"));
		assert.equal(await history.inputValue(), "none");
		await history.selectOption("answers");
		await guest.getByText("Shared replies", { exact: true }).click();
		await guest.getByText(/Private answer with a private detail/).waitFor();
		assert.doesNotMatch(await guest.locator("body").textContent(), /Personal notes|Unsent thoughts/);
		await history.selectOption("conversation");
		await guest.getByText(/Personal notes/).waitFor();
		const memberPath = "**/sharing/members/*";
		await owner.route(
			memberPath,
			async (route) => {
				const removed = await route.fetch({ postData: { role: "viewer" } });
				assert.equal(removed.status(), 200);
				await route.continue();
			},
			{ times: 1 },
		);
		const conflict = owner.waitForResponse(memberPath);
		await owner.getByLabel("Task access for Maya").selectOption("status");
		assert.equal((await conflict).status(), 409);
		const changed = owner.getByRole("alert").filter({ hasText: "These permissions changed" });
		await changed.waitFor();
		await owner.waitForFunction(
			() => document.querySelector('[aria-label="Chat history for Maya"]')?.value === "none",
		);
		await guest.getByText(/Personal notes/).waitFor({ state: "detached" });
		await history.selectOption("answers");
		await changed.waitFor({ state: "detached" });
		await history.selectOption("none");
		await owner.getByLabel("Role for Maya").selectOption("collaborator");
		const saveRole = button(owner.getByRole("region", { name: "Effective access for Maya" }), "Save changes");
		await saveRole.waitFor();
		const resource = owner.getByLabel("Project brief for Maya");
		const release = Promise.withResolvers();
		await owner.route(
			"**/sharing/management/access/*",
			async (route) => {
				const response = await route.fetch();
				await release.promise;
				await route.fulfill({ response });
			},
			{ times: 1 },
		);
		try {
			await saveRole.click();
			await guest.getByLabel("Shared message", { exact: true }).waitFor();
			await resource.selectOption("edit");
			await button(guest, "Open Project brief").waitFor();
			await owner.getByRole("combobox", { name: "Project brief for Maya", disabled: false }).waitFor();
		} finally {
			release.resolve();
		}
		await saveRole.waitFor({ state: "detached", timeout: 5000 });
		await button(guest, "Open Project brief").click();
		const editor = guest.getByLabel("Project brief", { exact: true });
		assert.equal(await editor.inputValue(), "Original text");
		await editor.fill("Shared revision");
		await guest.route("**/resources/*/*", (route) => route.abort(), { times: 1 });
		await button(guest, "Save changes").click();
		await guest.getByText("Could not reach the workspace.", { exact: true }).waitFor();
		assert.equal(await editor.inputValue(), "Shared revision");
		await button(guest, "Save changes").click();
		await button(guest, "Close Project brief").click();
		await button(guest, "Open Project brief").click();
		assert.equal(await editor.inputValue(), "Shared revision");
		await resource.selectOption("none");
		await editor.waitFor({ state: "detached" });
		const budget = owner.getByLabel("Budget for Maya");
		assert.equal(await budget.locator("option[value=edit]").count(), 0);
		await budget.selectOption("read");
		const exported = guest.getByRole("link", { name: "Download Budget" });
		await exported.waitFor();
		const savedURL = new URL(await exported.getAttribute("href"), link);
		const download = await guest.request.get(savedURL.href, { headers: { origin: savedURL.origin } });
		assert.equal(await download.text(), "total\n39");
		await budget.selectOption("blocked");
		await exported.waitFor({ state: "detached" });
		assert.equal((await guest.request.get(savedURL.href, { headers: { origin: savedURL.origin } })).status(), 404);
		const totals = owner.getByLabel("Totals for Maya");
		await totals.selectOption("edit");
		await button(guest, "Open Totals").click();
		const record = guest.getByLabel("Totals", { exact: true });
		await record.fill('{"count":false}');
		await button(guest, "Save changes").click();
		await guest.getByText("Check the JSON and field types before saving.").waitFor();
		const exactTotal = '{"count":9007199254740993}';
		await record.fill(exactTotal);
		await button(guest, "Save changes").click();
		await button(guest, "Close Totals").click();
		await button(guest, "Open Totals").click();
		assert.equal(await record.inputValue(), exactTotal, "Reopening the shared record changed its integer.");
		const savedAgain = guest.waitForResponse(
			(response) => response.url().endsWith("/totals") && response.request().method() === "PUT",
		);
		await button(guest, "Save changes").click();
		assert.equal((await (await savedAgain).json()).text, exactTotal);
		await totals.selectOption("none");
		await record.waitFor({ state: "detached" });
		const stage = owner.getByLabel("Milestone for Maya");
		await stage.selectOption("edit");
		await button(guest, "Open Milestone").click();
		const complete = button(guest, "Mark complete");
		const reset = button(guest, "Reset progress");
		await reset.waitFor();
		const allowed = (name) => owner.getByRole("checkbox", { name, exact: true });
		await allowed("Reset progress").click();
		await reset.waitFor({ state: "detached", timeout: 5000 });
		await button(owner, "Allow all current and future actions").click();
		await reset.waitFor();
		await allowed("Reset progress").click();
		await reset.waitFor({ state: "detached" });
		await complete.click();
		await guest.getByText("Milestone complete", { exact: true }).waitFor();
		assert.equal(await button(guest, "Save changes").count(), 0);
		await allowed("Mark complete").click();
		await owner.waitForFunction(() => document.querySelector('[aria-label="Milestone for Maya"]')?.value === "read");
		await complete.waitFor({ state: "detached" });
		await button(guest, "Open Milestone").click();
		await guest.getByText("Milestone complete", { exact: true }).waitFor();
		assert.equal(await complete.count(), 0);
		await owner.keyboard.press("Escape");
		await guest.getByLabel("Shared message", { exact: true }).fill("Please check the tax.");
		await button(guest, "Post").click();
		await owner.getByText("Please check the tax.").waitFor({ timeout: 9000 });
		await owner.getByText("Maya replied", { exact: true }).waitFor({ timeout: 5000 });
		await button(owner, "Add to private draft").click();
		assert.match(
			await privateDraft.inputValue(),
			/^Unsent thoughts\n\n> Guest suggestion from Maya · shared message #\d+\n> Please check the tax\.$/,
		);
		assert.equal((await host.runtime.getChannelDetail(chat.id)).messages.length, 2);
		await visitPage(guest);
		await guest.getByText("Please check the tax.").waitFor();
		await owner.setViewportSize({ width: 390, height: 844 });
		await button(owner, /^Share(?:, \d+ here now)?$/).click();
		await permissions.click();
		assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await checkSessionAccess({ owner, guest, host, model, chat });
		await button(owner, "Remove Maya").click();
		await guest.getByText(/Access ended/).waitFor();
		assert.equal(await guest.getByText("The public summary.").count(), 0);
		await owner.keyboard.press("Escape");
		await insertMention(owner, "Maya", "person");
		assert.deepEqual(errors, []);
		await collectPage(guest);
	} finally {
		await guest.close();
	}
}
