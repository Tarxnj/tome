import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const editor = (page) => page.getByRole("textbox", { name: "Document text" });
const interceptChanges = (page) =>
	page.waitForRequest((request) => request.url().includes("/notes?document=") && !!request.postDataJSON().updates, {
		timeout: 6500,
	});
const saved = (page) => page.getByText("Saved", { exact: true }).waitFor();

export async function checkDocuments(browser, host, model) {
	const owner = await browser.newPage({ viewport: { width: 1360, height: 900 } });
	const guest = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 812 } });
	const errors = [];
	for (const page of [owner, guest]) {
		page.setDefaultTimeout(9500);
		page.on("pageerror", (error) => errors.push(error.message));
	}
	try {
		const agentId = "agent-tome";
		await host.db.updateAgent(agentId, {
			enabledTools: ["read_document", "edit_document", "create_document", "codemode"],
		});
		const chat = await host.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const path = `${host.url}/api/channels/${chat.id}`;
		const request = async (route, change) => {
			const reply = await fetch(`${path}/${route}`, {
				headers: { "x-tome-token": host.token, "content-type": "application/json" },
				method: change ? "POST" : "GET",
				body: JSON.stringify(change),
			});
			assert.ok(reply.ok, `${route} returned ${reply.status}`);
			return reply.json();
		};
		const { url } = await request("sharing", { name: "Maya", role: "collaborator" });
		await owner.goto(`${host.url}/channel/${chat.id}`);
		const sidebar = button(owner, "Thread sidebar");
		if ((await sidebar.getAttribute("aria-expanded")) !== "true") await sidebar.click();
		await button(owner, "Open notes").click();
		await button(owner, "New document").click();
		await button(owner, "Cancel").click();
		await button(owner, "New document").click();
		await owner.getByLabel("Document title", { exact: true }).fill("Field guide");
		await button(owner, "Create document").click();
		await editor(owner).click();
		await owner.keyboard.insertText("# Field guide");
		await saved(owner);
		await button(owner, "Back to notes").click();
		await owner.getByText("Group settings", { exact: true }).click();
		await owner.getByLabel("Group access").selectOption("edit");
		await owner.waitForFunction(() => document.querySelector('[aria-label="Group access"]')?.value === "edit");
		await button(owner, "Open Field guide").click();
		// The old editor must not accept a draft while the owner changes its audience.
		let resume;
		const accessChange = new Promise((resolve) => {
			resume = resolve;
		});
		await owner.route("**/notes", async (route) => {
			const request = route.request();
			if (request.method() === "POST" && request.postData()?.includes("document-access")) await accessChange;
			await route.continue();
		});
		try {
			const sent = owner.waitForRequest((request) => request.postData()?.includes("document-access") ?? false);
			await owner.getByLabel("Agent access", { exact: true }).selectOption("edit");
			await sent;
			assert.equal(await editor(owner).count(), 0);
		} finally {
			resume();
		}
		await owner.waitForFunction(() => document.querySelector('[aria-label="Agent access"]')?.value === "edit");
		await owner.unroute("**/notes");
		await guest.goto(url);
		await button(guest, "Join discussion").click();
		await guest.getByText("Shared notes", { exact: true }).click();
		const openGuide = button(guest, "Open Field guide");
		await openGuide.focus();
		const notesList = await openGuide.elementHandle();
		const discussion = guest.getByRole("log", { name: "Shared messages", includeHidden: true });
		const room = await discussion.evaluate((node) => node.clientHeight);
		await openGuide.click();
		await editor(guest).getByText("# Field guide", { exact: true }).waitFor();
		assert.ok(
			await notesList.evaluate((node) => node.isConnected),
			"The guest document overlay must keep its opener mounted",
		);
		assert.equal(await discussion.evaluate((node) => node.clientHeight), room);
		await notesList.dispose();
		await owner.getByLabel("People in this document").getByText("Maya").waitFor();
		await guest.getByLabel("People in this document").getByText("Owner").waitFor();

		for (const [level, label] of [
			["helpers-read", "tome and subagents can read"],
			["helpers-edit", "tome and subagents can edit"],
			["edit", "tome can edit"],
		]) {
			await owner.getByLabel("Agent access", { exact: true }).selectOption(level);
			await guest.getByRole("dialog").getByText(label, { exact: true }).waitFor();
			if (level === "helpers-edit") {
				await button(owner, "Back to notes").click();
				const listed = button(owner, "Open Field guide");
				await listed.waitFor();
				assert.ok((await listed.innerText()).includes(label), await listed.innerText());
				await listed.click();
				await editor(owner).waitFor();
			}
		}
		await owner.getByLabel("People in this document").getByText("Maya").waitFor();
		// Hold the first guest change until a concurrent owner change has reached the host.
		let release;
		const barrier = new Promise((resolve) => {
			release = resolve;
		});
		const delivered = Promise.withResolvers();
		let intercepted = false;
		await guest.route("**/notes?document=*", async (route) => {
			const packet = route.request().postDataJSON();
			if (!packet.updates || intercepted) return route.continue();
			intercepted = true;
			await barrier;
			try {
				delivered.resolve(await route.fetch());
			} catch (error) {
				delivered.resolve(error);
			}
			await route.abort();
		});
		try {
			const captured = interceptChanges(guest);
			await editor(guest).press("Control+End");
			await guest.keyboard.insertText(" · By Maya");
			await captured;
			await guest.getByText("Saving…", { exact: true }).waitFor();
			await editor(owner).press("Control+Home");
			await owner.keyboard.press("ArrowRight");
			await owner.keyboard.press("ArrowRight");
			await owner.keyboard.insertText("Evening · ");
			await saved(owner);
		} finally {
			release();
		}
		assert.equal(intercepted, true);
		const result = await delivered.promise;
		if (result instanceof Error) throw result;
		assert.ok(result.ok(), `${result.status()} ${await result.text()}`);
		await editor(owner).getByText("# Evening · Field guide · By Maya", { exact: true }).waitFor();
		await saved(guest);
		await guest.unroute("**/notes?document=*");
		// Local undo must leave the concurrent owner's contribution in place.
		await editor(guest).press("Control+z");
		await saved(guest);
		await editor(owner).getByText("# Evening · Field guide", { exact: true }).waitFor();
		await editor(guest).press("Control+Shift+z");
		await saved(guest);
		await editor(owner).getByText("# Evening · Field guide · By Maya", { exact: true }).waitFor();
		await editor(guest).press("Control+End");
		await guest.keyboard.press("Shift+ArrowLeft");
		await owner.locator(".document-selection").filter({ hasText: "a" }).waitFor();
		await guest.keyboard.press("ArrowRight");
		await owner.locator(".document-selection").waitFor({ state: "hidden" });
		const [group] = await request("notes");
		const doc = group.documents[0];
		const read = () => request(`notes?document=${doc.id}`, { tab: crypto.randomUUID() });
		// Both open editors should receive a large document even when one misses the first delta.
		const replace = async (text) => {
			const tab = crypto.randomUUID();
			const route = `notes?document=${doc.id}`;
			const frame = await request(route, { tab });
			await request(route, {
				tab,
				version: frame.version,
				token: frame.token,
				updates: [[{ from: 0, to: frame.text.length, insert: text }]],
			});
		};
		const title = (await read()).text;
		// The document response can withdraw access before the discussion feed arrives.
		await guest.route(
			"**/notes?document=*",
			(route) => route.fulfill({ status: 404, json: { error: "Document not found." } }),
			{ times: 1 },
		);
		await button(guest, "Reload document").waitFor();
		assert.equal(await editor(guest).count(), 0);
		assert.equal(await guest.getByLabel("Unsaved draft").count(), 0);
		await button(guest, "Reload document").click();
		await editor(guest).getByText(title, { exact: true }).waitFor();
		const section = `${"界".repeat(80)}\n`.repeat(9000);
		await guest.route("**/notes?document=*", (route) => route.abort(), { times: 1 });
		await replace(`Catalogue\n${section}End of catalogue`);
		for (const page of [owner, guest]) {
			await editor(page).press("Control+Home");
			await editor(page).getByText("Catalogue", { exact: true }).waitFor();
		}
		await editor(guest).press("Control+End");
		await editor(guest).getByText("End of catalogue", { exact: true }).waitFor();
		await guest.route("**/notes?document=*", (route) => route.abort());
		await guest.keyboard.insertText(".");
		await guest.getByText(/Edits are not saved yet/).waitFor();
		await guest.unroute("**/notes?document=*");
		await button(guest, "Retry now").click();
		await saved(guest);
		assert.ok((await read()).text === `Catalogue\n${section}End of catalogue.`);
		await replace(title);
		for (const page of [owner, guest]) await editor(page).getByText(title, { exact: true }).waitFor();
		const before = await read();
		const args = {
			id: doc.id,
			version: before.version,
			find: "Field guide",
			replace: "Night sky",
			additional: [{ find: "Evening", replace: "Dusk" }],
		};
		const turn = async (code, id, answer) => {
			model.setResponses([
				fauxAssistantMessage([fauxToolCall("codemode", { code }, { id })], { stopReason: "toolUse" }),
				fauxAssistantMessage(answer),
			]);
			await host.runtime.sendMessage(chat.id, { content: "Help with the observing guide." });
			await owner.getByText(answer, { exact: true }).first().waitFor();
		};
		await turn(`return await tools.edit_document(${JSON.stringify(args)})`, "edit-guide", "I updated the title.");
		for (const page of [guest, owner])
			await editor(page).getByText("# Dusk · Night sky · By Maya", { exact: true }).waitFor();
		assert.equal((await read()).version, before.version + 1);
		await editor(guest).press("Control+End");
		await guest.keyboard.insertText(
			"\n\n## Observations\n\n**Venus** above the trees.\n\nLook west just after sunset.\n\n## Packing list\n\n- Binoculars\n- Warm gloves\n- Red flashlight",
		);
		await saved(guest);
		await editor(owner).getByText(/Venus/).waitFor();
		await button(owner, "Read").click();
		await owner.getByRole("heading", { name: "Observations" }).waitFor();
		await owner.getByText("Red flashlight", { exact: true }).waitFor();
		await editor(guest).press("Control+End");
		await guest.keyboard.insertText("\n\n![Remote image](https://unused.invalid/private.png)\n\nSafety check.");
		await saved(guest);
		await owner.getByRole("paragraph").filter({ hasText: "Safety check." }).waitFor();
		assert.equal(await owner.locator('img[src*="unused.invalid"]').count(), 0);
		await button(owner, "Edit").click();
		await editor(owner).getByText(/Venus/).waitFor();
		assert.ok(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		// Turn off guest editing while a new edit is still on its way. Do not overwrite or silently drop the draft.
		let unblock;
		const hold = new Promise((resolve) => {
			unblock = resolve;
		});
		await guest.route("**/notes?document=*", async (route) => {
			if (route.request().postDataJSON().updates) await hold;
			await route.continue();
		});
		try {
			const captured = interceptChanges(guest);
			await editor(guest).press("Control+End");
			await guest.keyboard.insertText(" Keep this draft");
			await captured;
			const [latest] = await request("notes");
			await request("notes", { id: latest.id, revision: latest.revision, action: "access", access: "read" });
		} finally {
			unblock();
		}
		const draft = guest.getByLabel("Unsaved draft");
		await draft.waitFor();
		assert.match(await draft.inputValue(), /Keep this draft/);
		assert.doesNotMatch((await read()).text, /Keep this draft/);
		guest.once("dialog", (dialog) => dialog.dismiss());
		await button(guest, "Reload document").click();
		await draft.waitFor();
		guest.once("dialog", (dialog) => dialog.accept());
		await button(guest, "Reload document").click();
		await draft.waitFor({ state: "hidden" });
		await guest.unroute("**/notes?document=*");
		await guest.getByText("Read only", { exact: true }).waitFor();
		assert.equal(await editor(guest).getAttribute("contenteditable"), "false");
		await guest.keyboard.press("Escape");
		await button(guest, "Open Field guide").click();
		await guest.getByText("Read only", { exact: true }).waitFor();
		const people = owner.getByLabel("People in this document");
		const guests = await Promise.all(
			["Isla", "Eva", "Max", "Sam", "Noah"].map(async (name) => {
				const { url } = await request("sharing", { name, role: "viewer" });
				const { origin, pathname, hash } = new URL(url);
				const base = `${origin}/api${pathname}`;
				const joined = await guest.request.post(`${base}/join`, {
					headers: { origin },
					data: { token: hash.slice(1) },
				});
				assert.ok(joined.ok(), String(joined.status()));
				return () =>
					guest.request.post(`${base}/notes?document=${doc.id}`, {
						headers: { origin },
						data: { tab: crypto.randomUUID() },
					});
			}),
		);
		for (const response of await Promise.all(guests.map((join) => join())))
			assert.ok(response.ok(), String(response.status()));
		await people.getByText(/^\+[12]$/).waitFor();
		await request("notes", {
			action: "access",
			access: "selected",
			id: group.id,
			revision: (await request("notes"))[0].revision,
		});
		// Revocation can arrive via the discussion feed or the document cursor first.
		await guest.waitForFunction(
			() =>
				!document.body.textContent?.includes("Shared notes") ||
				document.body.textContent?.includes("Document not found."),
		);
		assert.doesNotMatch(await guest.locator("body").innerText(), /Look west just after sunset/);
		assert.equal(await editor(guest).count(), 0);
		await button(owner, "Back to notes").click();
		await turn(
			'return await tools.create_document({title:"Packing list",text:"Bring binoculars."})',
			"create-packing",
			"I drafted a private packing list.",
		);
		await button(owner, "Open Packing list in Notes").click();
		await editor(owner).getByText("Bring binoculars.").waitFor();
		assert.equal(await guest.getByText("Bring binoculars.").count(), 0);
		// If the editor closes while offline, the local draft survives without replacing the saved document.
		const blockWrites = (route) => (route.request().postDataJSON().updates ? route.abort() : route.continue());
		const match = "**/notes?document=*";
		await owner.route(match, blockWrites);
		await editor(owner).press("Control+End");
		await owner.keyboard.insertText(" Unsaved first draft");
		await owner.getByText(/Edits are not saved yet/).waitFor();
		const mayLeave = () =>
			owner.evaluate(() => window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
		assert.equal(await mayLeave(), false);
		await button(owner, "Retry now").click();
		await button(owner, "Back to notes").click();
		assert.equal(await mayLeave(), false, "Keep the tab protected after closing the offline editor");
		await owner.unroute(match, blockWrites);
		await button(owner, "Open Packing list").click();
		const recovery = owner.getByLabel("Unsaved draft");
		await recovery.waitFor();
		assert.match(await recovery.inputValue(), /Unsaved first draft/);
		assert.equal(await mayLeave(), false, "Keep the draft protected while viewing the server copy");
		await editor(owner).getByText("Bring binoculars.", { exact: true }).waitFor();
		assert.equal(await editor(owner).getAttribute("contenteditable"), "false");
		owner.once("dialog", (dialog) => dialog.accept());
		await button(owner, "Reload document").click();
		await editor(owner).getByText("Bring binoculars.", { exact: true }).waitFor();
		assert.equal(await editor(owner).getAttribute("contenteditable"), "true");
		assert.equal(await mayLeave(), true, "Discard releases the tab");
		await button(owner, "Document options").click();
		await button(owner, "Rename document").click();
		await button(owner, "Cancel").click();
		await button(owner, "Document options").click();
		await button(owner, "Rename document").click();
		await owner.getByLabel("Document title", { exact: true }).fill("Checklist");
		await button(owner, "Save title").click();
		await owner.getByRole("heading", { name: "Checklist" }).waitFor();
		// A mismatched response must not trick this editor into treating a pending write as saved.
		await owner.route(match, async (route) => {
			if (!route.request().postDataJSON().updates) return route.continue();
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...(await response.json()), updates: [] } });
		});
		await editor(owner).press("Control+End");
		await owner.keyboard.insertText(" Bring water.");
		await owner.getByText(/could not be merged/).waitFor();
		assert.equal(await recovery.inputValue(), "Bring binoculars. Bring water.");
		await owner.unroute(match);
		owner.once("dialog", (dialog) => dialog.accept());
		await button(owner, "Reload document").click();
		await editor(owner).getByText("Bring binoculars. Bring water.", { exact: true }).waitFor();
		await owner.route(
			match,
			async (route) => {
				const response = await route.fetch();
				const frame = await response.json();
				await route.fulfill({ response, json: { ...frame, version: frame.version + 5 } });
			},
			{ times: 1 },
		);
		await owner.getByText(/could not be merged/).waitFor();
		await button(owner, "Reload document").click();
		await editor(owner).getByText("Bring binoculars. Bring water.", { exact: true }).waitFor();
		await editor(owner).press("Control+End");
		await owner.keyboard.insertText("x".repeat(2 * 1024 * 1024 + 1));
		await owner.getByText(/2,097,152/).waitFor();
		assert.equal(await editor(owner).innerText(), "Bring binoculars. Bring water.");
		await button(owner, "Document options").click();
		owner.once("dialog", (dialog) => dialog.accept());
		await button(owner, "Delete document").click();
		await button(owner, "New document").waitFor();
		assert.equal(await button(owner, "Open Checklist").count(), 0);
		assert.deepEqual(errors, []);
		await collectPage(owner);
		await collectPage(guest);
	} finally {
		await guest.close();
		await owner.close();
	}
}

export async function checkDocumentPassage({ page, server, faux }) {
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["read_document"] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	await input.fill("Discuss");
	const sidebar = button(page, "Thread sidebar");
	if ((await sidebar.getAttribute("aria-expanded")) !== "true") await sidebar.click();
	await button(page, "Open notes").click();
	await button(page, "New document").click();
	await page.getByLabel("Document title", { exact: true }).fill("Holiday");
	await button(page, "Create document").click();
	const text = editor(page);
	await text.click();
	await page.keyboard.insertText("Late. Late.");
	await saved(page);
	const attach = button(page, "Attach passage");
	const select = async () => {
		await text.press("Control+End");
		await text.press("ArrowLeft");
		for (let i = 0; i < 4; i++) await text.press("Shift+ArrowLeft");
	};
	await select();
	assert.equal(await attach.count(), 0);
	await page.getByLabel("Agent access", { exact: true }).selectOption("read");
	await text.getByText("Late. Late.").waitFor();
	await select();
	await attach.click({ timeout: 4500 });
	const remove = button(page, "Detach context for Holiday");
	await remove.waitFor();
	assert.equal(await input.inputValue(), "Discuss\n\nHoliday (passage)");
	await visitPage(page);
	await remove.waitFor();
	faux.setResponses([fauxAssistantMessage("Passage received.")]);
	const sent = page.waitForResponse((res) => res.url().endsWith("/messages") && res.request().method() === "POST");
	await input.press("Enter");
	const response = await sent;
	assert.ok(response.ok(), String(response.status()));
	const [ref] = response.request().postDataJSON().mentions;
	assert.equal(ref.kind, "Passage");
	assert.deepEqual(ref.passage, { from: 6, to: 10 });
	assert.equal(ref.start, 9);
	await page.getByText("Passage received.", { exact: true }).waitFor();
}
