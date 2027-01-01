import { clickToReload, collectPage, visitPage } from "../../../test/browser/browser-host.mjs";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { fauxAssistantMessage } from "@tome/ai";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const panel = (page) => page.getByText("Manage invitations", { exact: true });

async function checkCopy(page, url) {
	const input = page.getByLabel("New invitation link");
	await input.focus();
	assert.equal(await input.evaluate((el) => el.selectionEnd - el.selectionStart), url.length);
	const manual = page.getByText("Select the link and copy it manually.");
	await page.evaluate(() => {
		let blocked = true;
		let value = "";
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: {
				async writeText(text) {
					if (blocked) {
						blocked = false;
						throw new Error("Clipboard unavailable");
					}
					value = text;
				},
				async readText() {
					return value;
				},
			},
		});
	});
	try {
		await button(page, "Copy link").click();
		await manual.waitFor();
		await button(page, "Copy link").click();
		await button(page, "Copied").waitFor();
		assert.equal(await manual.count(), 0, "Remove the manual copy warning after a successful retry");
		assert.equal(await page.evaluate(() => navigator.clipboard.readText()), url);
	} finally {
		await page.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
	}
}

async function checkSpentLinks(browser, host, channelId, guest) {
	const api = `${host.url}/api/channels/${channelId}/sharing/management/invitations`;
	const headers = { "x-tome-token": host.token, "content-type": "application/json" };
	const issue = async (name) => {
		const reply = await fetch(api, { method: "POST", headers, body: JSON.stringify({ name, role: "viewer" }) });
		assert.equal(reply.status, 201);
		return new URL((await reply.json()).url);
	};
	const claim = (page, link) =>
		page.request.post(`${link.origin}/api${link.pathname}/join`, {
			headers: { origin: link.origin },
			data: { token: link.hash.slice(1) },
		});
	const used = await issue("Claimed");
	const expired = await issue("Expired");
	const closed = await issue("Closed");
	assert.equal((await claim(guest, used)).status(), 200);
	await host.db.sqlite.run(
		"UPDATE tome_app_invitation_tokens SET expires=0 WHERE id=?",
		expired.pathname.split("/").at(-1),
	);
	const response = await fetch(`${api}/${closed.pathname.split("/").at(-1)}`, {
		method: "DELETE",
		headers,
		body: JSON.stringify({ removeAccess: false }),
	});
	assert.equal(response.status, 200);
	const other = await browser.newPage({ ignoreHTTPSErrors: true });
	try {
		const attempts = [guest, other].flatMap((page) => [used, expired, closed].map((link) => claim(page, link)));
		for (const result of await Promise.all(attempts)) assert.equal(result.status(), 401);
	} finally {
		await other.close();
	}
}

async function checkChatLimit(owner, guest, host) {
	const chat = await host.runtime.createChannel({ agentId: "agent-tome", opening: "Review a shared draft" });
	const other = await host.runtime.createChannel({ agentId: "agent-tome", opening: "Other draft" });
	const api = (channel, suffix, method, body) =>
		fetch(`${host.url}/api/channels/${channel}/sharing${suffix}`, {
			method,
			headers: { "x-tome-token": host.token, "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	for (const channel of [chat.id, other.id]) {
		assert.equal(
			(await api(channel, "/audience", "PUT", { extension: "reports", id: "draft", access: "edit" })).status,
			200,
		);
	}
	const target = { scope: "project" };
	const response = await api(chat.id, "/management/invitations", "POST", {
		name: "Rae",
		role: "viewer",
		accessRole: "editor",
		target,
	});
	assert.equal(response.status, 201);
	const link = new URL((await response.json()).url);
	await visitPage(owner, `${host.url}/channel/${chat.id}`);
	await button(owner, "Share").click();
	await visitPage(guest, link.href);
	await button(guest, "Join discussion").click();
	await guest.getByLabel("Shared message", { exact: true }).waitFor();
	const resource = (path = "") => `${link.origin}/api${link.pathname}${path}/resources/reports/draft`;
	const headers = { origin: link.origin };
	const read = async (path) => (await guest.request.get(resource(path), { headers })).json();
	const edit = (path, revision, text) => guest.request.put(resource(path), { headers, data: { revision, text } });
	const current = await read();
	assert.equal(current.access, "edit");
	await owner.getByRole("button", { name: /^Permissions for Rae\b/ }).press("Enter");
	const access = owner.getByRole("region", { name: "Effective access for Rae" });
	const limit = button(access, "Make read-only in this chat");
	await limit.click();
	await button(access, "Save changes").waitFor();
	await button(access, "Cancel").press("Enter");
	assert.equal((await read()).access, "edit");
	assert.equal((await edit("", current.revision, "Reviewed")).status(), 200);
	const pending = await read();
	await limit.press("Enter");
	const endpoint = "**/management/access/*";
	const save = button(access, "Save changes");
	await save.waitFor();
	let attempts = 0;
	await owner.route(endpoint, (route) => {
		if (route.request().method() !== "PUT") return route.continue();
		attempts++;
		if (attempts > 1) return route.continue();
		return route.fulfill({ status: 409, json: { error: "Conflict" } });
	});
	try {
		await save.click();
		await access.getByText(/Access changed. Review again/).waitFor();
		assert.ok(await save.isDisabled());
		const preview = owner.waitForResponse(
			(response) => response.request().method() === "POST" && response.url().includes("/management/access/"),
		);
		await button(access, "Retry").press("Enter");
		assert.equal((await preview).status(), 200);
		await save.and(owner.locator(":enabled")).waitFor();
		assert.ok(await access.evaluate((region) => region.contains(document.activeElement)));
		assert.equal((await read()).access, "edit");
		assert.equal(attempts, 1);
		await save.press("Enter");
		await button(access, "Remove this chat’s limit").waitFor();
		assert.equal(attempts, 2);
	} finally {
		await owner.unroute(endpoint);
	}
	await guest.getByLabel("Shared message", { exact: true }).waitFor({ state: "detached" });
	await visitPage(guest);
	await guest.getByText("View only. Ask the owner to let you post.").waitFor();
	assert.equal((await read()).access, "read");
	assert.equal((await edit("", pending.revision, "Rejected")).status(), 403);
	assert.equal((await read()).text, "Reviewed");
	const second = `/in/${other.id}`;
	assert.equal((await edit(second, (await read(second)).revision, "Accepted")).status(), 200);
	assert.equal((await read(second)).text, "Accepted");
	const member = link.pathname.split("/").at(-1);
	assert.equal((await api(chat.id, `/members/${member}`, "DELETE")).status, 200);
	assert.equal((await guest.request.get(resource(second), { headers })).status(), 404);
	assert.ok(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

export async function checkTeamInvitations(browser, host, model) {
	const owner = await browser.newPage();
	const guest = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 360, height: 740 } });
	const errors = [];
	for (const page of [owner, guest]) {
		page.on("pageerror", (error) => errors.push(error.message));
		page.setDefaultTimeout(10000);
	}
	try {
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		model.setResponses([fauxAssistantMessage("This stays on the host.")]);
		await host.runtime.sendMessage(chat.id, { content: "Personal." });
		await visitPage(owner, `${host.url}/channel/${chat.id}`);
		await owner.getByText("This stays on the host.", { exact: true }).first().waitFor();
		await button(owner, "Share").click();
		await owner.route(
			"**/sharing/management",
			(route) => route.fulfill({ status: 503, json: { error: "Temporarily offline" } }),
			{ times: 1 },
		);
		await panel(owner).click();
		await button(owner, "Retry").click();
		await button(owner, "Groups").click();
		await owner.getByLabel("Group name", { exact: true }).fill("Session leads");
		await button(owner, "Save group").click();
		await button(owner, "Roles").click();
		await owner.getByLabel("Assigned role for Session leads").selectOption("admin");
		await button(owner, "Links").click();
		await owner.getByLabel("Invitation group").selectOption({ label: "Session leads" });
		await owner.getByLabel("Invitation role").selectOption("participant");
		await owner.getByLabel("Maximum joins").fill("3");
		await owner.getByLabel("Link lifetime (hours)").fill("5");
		await owner.getByLabel("Guest access (hours)").fill("8");
		await owner.getByLabel("Link name", { exact: true }).fill("Testers");
		await button(owner, "Create invitation").click();
		const url = await owner.getByLabel("New invitation link").inputValue();
		await checkCopy(owner, url);
		await guest.goto(url);
		await guest.getByLabel("Your name").fill("Owner");
		await button(guest, "Join discussion").click();
		await guest.getByText("Choose another name and try again.").waitFor();
		await guest.getByLabel("Your name").fill("Sunny");
		await clickToReload(guest, button(guest, "Join discussion"));
		await panel(guest).click();
		assert.equal(new URL(guest.url()).hash, "");
		assert.notEqual(new URL(guest.url()).pathname, new URL(url).pathname);
		await guest.getByLabel("Name on invitation").fill("Jae");
		assert.equal(await button(guest, "Roles").count(), 0);
		assert.equal(await guest.getByText("This stays on the host.").count(), 0);
		assert.equal(await guest.locator('option[value="admin"]').count(), 0);
		assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await button(guest, "Create invitation").click();
		const link = guest.getByLabel("New invitation link");
		await link.waitFor();
		await guest.route(
			"**/management",
			(route) =>
				route.fulfill({
					status: 403,
					json: { error: "Invitation access changed" },
				}),
			{ times: 1 },
		);
		await button(guest, "Refresh").last().click();
		await guest.getByText("Invitation access changed").waitFor();
		assert.equal(await link.count(), 0);
		await button(guest, "Retry").click();
		await button(guest, "Links").waitFor();
		assert.equal(await link.count(), 0, "A stale link must stay hidden after access is restored.");
		await button(owner, "Refresh").last().click();
		await owner.getByText(/1 of 3 joins/).waitFor();
		await owner.getByLabel("Invitation group").selectOption("");
		await owner.getByLabel("Maximum joins").fill("1");
		await owner.getByLabel("Name on invitation").fill("Pat");
		await button(owner, "Create invitation").click();
		await owner.getByText("Pat", { exact: true }).waitFor();
		await button(owner, "Roles").click();
		const sunny = owner.getByLabel("Assigned role for Sunny");
		await sunny.locator("..").getByText("Via link · Participant", { exact: true }).waitFor();
		const accessRoute = "**/sharing/management/access/*";
		await owner.route(
			accessRoute,
			(route) => route.fulfill({ status: 503, json: { error: "Access temporarily unavailable" } }),
			{ times: 1 },
		);
		await sunny.selectOption("viewer");
		await owner
			.getByRole("alert")
			.filter({ hasText: "Could not refresh access." })
			.getByRole("button", { name: "Retry" })
			.click();
		const access = owner.getByRole("region", { name: "Effective access for Sunny" });
		await access.getByText("Viewer is only one role. Another grant still allows editing.").waitFor();
		assert.ok(await access.evaluate((region) => region.contains(document.activeElement)));
		await access.getByText(/Session leads/).waitFor();
		await access.getByText(/Manage invitations/).waitFor();
		await button(access, "Save changes").press("Enter");
		await button(access, "Save changes").waitFor({ state: "detached" });
		await access.getByText(/Session leads/).waitFor();
		const details = owner.getByRole("button", { name: "Effective access for Sunny" });
		await details.click();
		await access.waitFor({ state: "detached" });
		await details.click();
		await access.getByText(/Session leads/).waitFor();
		await sunny.selectOption("admin");
		await button(access, "Save changes").click();
		await access
			.getByText("Viewer is only one role. Another grant still allows editing.")
			.waitFor({ state: "detached" });
		const manageGroups = owner.getByLabel("Manage groups and see guests in this scope");
		const manageLinks = owner.getByLabel("Close other people’s links and withdraw their grants in this scope");
		assert.equal(await manageGroups.isChecked(), false);
		assert.equal(await manageLinks.isChecked(), false);
		// Let the access summary finish loading between pointer down and up on the second permission.
		const summary = Promise.withResolvers();
		const holdSummary = async (route) => {
			await summary.promise;
			await route.continue();
		};
		await owner.route(accessRoute, holdSummary);
		try {
			await manageGroups.click();
			await owner.getByRole("checkbox", { name: /Manage groups/, checked: true, disabled: false }).waitFor();
			await manageLinks.hover();
			await owner.mouse.down();
			summary.resolve();
			await access.getByText(/Session leads/).waitFor();
			await owner.mouse.up();
		} finally {
			summary.resolve();
			await owner.unroute(accessRoute, holdSummary);
		}
		await owner.getByRole("checkbox", { name: /Close other people/, checked: true, disabled: false }).waitFor();
		await button(guest, "Refresh").last().click();
		const pat = guest.getByText("Pat", { exact: true }).locator("../..");
		await button(pat, "Close link").click();
		await pat.getByText(/Closed/).waitFor();
		await button(guest, "Groups").click();
		await guest.getByLabel("Group name", { exact: true }).fill("Helpers");
		await guest.getByRole("checkbox", { name: "Sunny" }).check();
		await button(guest, "Save group").click();
		await button(guest, "Roles").click();
		await guest.getByLabel("Assigned role for Helpers").selectOption("participant");
		await guest.getByRole("combobox", { name: "Assigned role for Helpers", disabled: false }).waitFor();
		assert.equal(await guest.getByLabel("Assigned role for Sunny").count(), 0);
		assert.equal(await guest.getByLabel("Assigned role for Session leads").count(), 0);
		assert.equal(await guest.locator('option[value="blocked"]').count(), 0);
		assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await button(guest, "Groups").click();
		await guest.getByLabel("Edit group").selectOption({ label: "Helpers" });
		guest.once("dialog", (dialog) => dialog.accept());
		await button(guest, "Delete group").click();
		await button(guest, "Delete group").waitFor({ state: "detached" });
		await guest.getByLabel("Group name", { exact: true }).fill("Pending edit");
		await manageGroups.click();
		await owner.getByRole("checkbox", { name: /Manage groups/, checked: false, disabled: false }).waitFor();
		const change = guest.waitForResponse(
			(response) => response.url().endsWith("/management/groups") && response.request().method() === "POST",
		);
		await button(guest, "Save group").click();
		assert.equal((await change).status(), 403);
		await button(guest, "Groups").waitFor({ state: "detached" });
		await button(guest, "Links").waitFor();
		await button(owner, "Refresh").last().click();
		await button(owner.getByRole("dialog", { name: "Share" }), "Activity").click();
		await owner
			.getByRole("listitem")
			.filter({ hasText: /Sunny.*management\.change.*Blocked/ })
			.waitFor();
		await button(owner, "Roles").click();
		await owner.getByLabel("Assigned role for Sunny").selectOption("remove");
		await button(access, "Save changes").click();
		await button(access, "Save changes").waitFor({ state: "detached" });
		await owner.getByLabel("Assigned role for Session leads").selectOption("remove");
		await panel(guest).waitFor({ state: "detached" });
		await button(owner, "Links").click();
		owner.once("dialog", (dialog) => dialog.accept());
		await button(owner, "Withdraw access").click();
		await guest.getByText(/Access ended/).waitFor();
		const diskPath = join(host.db.attachmentsDir, "unlisted.txt");
		await writeFile(diskPath, "Draft");
		const file = await host.db.createAttachment({
			channelId: chat.id,
			filename: "unlisted.txt",
			sizeBytes: 5,
			mimeType: "text/plain",
			modality: "document",
			diskPath,
		});
		await button(owner, "Refresh").last().click();
		await owner.getByLabel("Apply to").selectOption({ label: `file / ${file.id}` });
		await owner.getByLabel("Name on invitation").fill("Review copy");
		await button(owner, "Create invitation").click();
		await owner.getByLabel("New invitation link").waitFor();
		await host.db.sqlite.run("DELETE FROM tome_app_attachments WHERE id=?", file.id);
		await button(owner, "Refresh").last().click();
		await button(owner, "Create invitation").waitFor({ state: "detached" });
		await owner.getByText("Review copy", { exact: true }).waitFor();
		await button(owner, "Close link").click();
		await owner.getByText("Review copy", { exact: true }).waitFor({ state: "detached" });
		await checkSpentLinks(browser, host, chat.id, guest);
		await checkChatLimit(owner, guest, host);
		assert.deepEqual(errors, []);
		await collectPage(guest);
		await collectPage(owner);
	} finally {
		await guest.close();
		await owner.close();
	}
}
