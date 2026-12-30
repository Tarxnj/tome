import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { contentText, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { conversationId } from "@tome/agent";
import { clickInsideFrame, collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

const suggestion = "Use the flexible plan with two seats.";

async function savedWidget({ page, server, faux }, versions = 1) {
	const agent = await server.db.createProject({ name: "Reviewed widget" });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const html = `<!-- tome {"id":"plans","name":"Plan chooser","views":["widget"]} -->
<h2>Choose a plan</h2><textarea aria-label="Proposal">${suggestion}</textarea>
<input type="file" aria-label="Local plan"><span id="total"></span>
<button id="offer">Suggest this message</button><button id="save">Save selection</button><output></output>
<script>
document.querySelector('output').textContent=typeof tome.offerDraft;
document.querySelector('input').onchange=async event=>{
	const file=event.target.files[0];
	document.querySelector('#total').textContent=await file.slice(-5).text();
};
document.querySelector('#offer').onclick=()=>tome.offerDraft(document.querySelector('textarea').value);
document.querySelector('#save').onclick=()=>tome.save({seats:2});
</script>`;
	faux.setResponses([
		...Array.from({ length: versions }, (_, index) => {
			const path = index ? `plans${index + 1}.html` : "plans.html";
			return [
				fauxAssistantMessage([
					fauxToolCall(
						"write",
						{ path, content: html.replace("Choose a plan", `Choose a plan ${index + 1}`) },
						{ id: `write-${index}` },
					),
				]),
				fauxAssistantMessage([
					fauxToolCall(
						"codemode",
						{ code: `return await tools.send_file(${JSON.stringify({ path })})` },
						{ id: `share-${index}` },
					),
				]),
			];
		}).flat(),
		fauxAssistantMessage("The plan chooser is ready."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Make a plan chooser and share it." });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByText("The plan chooser is ready.", { exact: true }).first().waitFor();
	return { agent, chat };
}

export async function checkWidgetDrafts({ page, server, faux }) {
	const { chat } = await savedWidget({ page, server, faux });
	const button = (name) => page.getByRole("button", { name, exact: true });
	const input = page.getByLabel("Message", { exact: true });
	await input.fill("Keep my note.");
	await page
		.locator('[data-slot="message-input"] input[type="file"]')
		.setInputFiles({ name: "private-note.txt", mimeType: "text/plain", buffer: Buffer.from("Keep this attachment") });
	await button("Remove private-note.txt").waitFor();
	await button("Preview plans.html").click();
	const review = page.getByRole("region", { name: "Widget suggestion", exact: true });
	assert.equal(await review.count(), 0);
	await button("Run widget").click();
	const frame = page.frameLocator('iframe[title="Plan chooser widget"]');
	await frame.getByText("function", { exact: true }).waitFor();
	await frame.locator("body").evaluate(() => {
		window.received = [];
		addEventListener("message", (event) => window.received.push(event.data));
	});
	const count = (await server.runtime.getChannelDetail(chat.id)).messages.length;
	const local = frame.getByLabel("Local plan");
	const plan = Buffer.alloc(1024 * 1024 + 5);
	plan.write("2,140", plan.length - 5);
	await local.setInputFiles({ name: "local.csv", mimeType: "text/csv", buffer: plan });
	await frame.getByText("2,140", { exact: true }).waitFor();
	assert.equal(await button("Remove local.csv").count(), 0);
	assert.equal(await frame.locator("body").evaluate(() => "draft" in tome || "send" in tome), false);
	await clickInsideFrame(frame.getByRole("button", { name: "Suggest this message" }));
	await review.waitFor();
	assert.equal(await review.getByLabel("Suggested message", { exact: true }).inputValue(), suggestion);
	assert.equal(await input.inputValue(), "Keep my note.");
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, count);
	await frame.locator("body").evaluate(() => {
		for (let i = 0; i < 30; i++) parent.postMessage({ type: "tome.offerDraft", text: `Replacement ${i}` }, "*");
	});
	assert.equal(await review.getByLabel("Suggested message", { exact: true }).inputValue(), suggestion);
	await review.getByRole("button", { name: "Add to draft", exact: true }).click();
	assert.equal(await input.inputValue(), `Keep my note.\n\n${suggestion}`);
	assert.equal(await button("Remove private-note.txt").count(), 1);
	assert.equal((await server.runtime.getChannelDetail(chat.id)).messages.length, count);
	assert.equal(await review.count(), 0);
	assert.equal(
		await frame.locator("body").evaluate(() => JSON.stringify(window.received).includes("Keep my note")),
		false,
	);
	await clickInsideFrame(frame.getByRole("button", { name: "Save selection" }));
	await page.getByText("Saved · 1", { exact: true }).waitFor();
	await checkWidgetDownload(page, frame);
	await checkWidgetActions(page, frame, chat, server, faux);
	const large = frame.locator("body");
	assert.deepEqual(
		await large.evaluate(async () => {
			const padding = "\\".repeat(524287);
			return [await tome.save(padding), await tome.save(padding), await tome.save({ seats: 4 })];
		}),
		[true, true, true],
	);
	await page.getByText("Saved · 5", { exact: true }).waitFor();
	await assert.rejects(
		large.evaluate(() => tome.save("多".repeat(350000))),
		/1048576/,
	);
	await button("Stop widget").click();
	await button("Run widget").click();
	assert.equal(await local.inputValue(), "");
	assert.deepEqual(await frame.locator("body").evaluate(() => tome.state), { seats: 4 });
	await clickInsideFrame(frame.getByRole("button", { name: "Suggest this message" }));
	await review.waitFor();
	await review.getByRole("button", { name: "Dismiss widget suggestion", exact: true }).click();
	assert.equal(await page.evaluate(() => document.activeElement?.tagName), "IFRAME");
	await page.waitForTimeout(1_100);
	await frame
		.locator("body")
		.evaluate(() => parent.postMessage({ type: "tome.offerDraft", text: "Ignored after dismiss" }, "*"));
	assert.equal(await review.count(), 0);
	await button("Stop widget").click();
	await button("Run widget").click();
	await clickInsideFrame(frame.getByRole("button", { name: "Suggest this message" }));
	await review.waitFor();
	await button("Stop widget").click();
	assert.equal(await review.count(), 0);
	await button("Close preview").click();
	assert.equal(await input.inputValue(), `Keep my note.\n\n${suggestion}`);
}

async function checkWidgetDownload(page, frame) {
	const body = frame.locator("body");
	const review = page.getByRole("region", { name: "Widget download" });
	const downloads = [];
	page.on("download", (file) => downloads.push(file));
	assert.equal(await body.evaluate(() => tome.offerDownload("../seats.json", 1)), false);
	assert.equal(await body.evaluate(() => tome.offerDownload("seats.json", "x".repeat(16384))), false);
	const data = { seats: Array.from({ length: 100 }, (_, i) => `window ${i}`) };
	const offered = body.evaluate((_, value) => tome.offerDownload("seats.json", value), data);
	await review.waitFor();
	const preview = review.getByLabel("JSON to download");
	assert.equal(await preview.inputValue(), JSON.stringify(data));
	const save = review.getByRole("button", { name: "Download JSON" });
	assert.equal(await save.isDisabled(), true);
	assert.equal(await body.evaluate(() => tome.offerDownload("other.json", 2)), false);
	assert.equal(downloads.length, 0);
	await preview.evaluate((node) => {
		node.scrollTop = node.scrollHeight;
	});
	const [file] = await Promise.all([page.waitForEvent("download"), save.click()]);
	assert.equal(await offered, true);
	assert.equal(file.suggestedFilename(), "seats.json");
	assert.equal(await readFile(await file.path(), "utf8"), JSON.stringify(data));
	await file.delete();
	// Keep file bytes on the device and require a separate decision on every export.
	for (const name of [
		"../sales.csv",
		"sales.csv.txt",
		"sales.html",
		"sales.json",
		"CON.csv",
		"name\u202ereport.csv",
	]) {
		const response = await body.evaluate(
			(_, name) =>
				Promise.race([
					tome.offerDownload(name, new Blob(["bad"])),
					new Promise((resolve) => setTimeout(() => resolve("unanswered"), 3000)),
				]),
			name,
		);
		assert.equal(response, false, name);
		assert.equal(await review.count(), 0);
	}
	const fileRequest = body.evaluate(() => {
		const bytes = new Uint8Array(1024 * 1024);
		bytes.set([0, 3, 4, 0xff], bytes.length - 4);
		return tome.offerDownload("Report 2026.bin", new File([bytes], "ignored.bin", { type: "text/html" }));
	});
	await review.getByText("Report 2026.bin", { exact: true }).waitFor();
	assert.equal(downloads.length, 1);
	assert.equal(await body.evaluate(() => tome.offerDownload("late.txt", new Blob(["late"]))), false);
	assert.equal(await preview.count(), 0);
	const [binary] = await Promise.all([
		page.waitForEvent("download"),
		review.getByRole("button", { name: "Download file" }).click(),
	]);
	assert.equal(await fileRequest, true);
	assert.equal(binary.suggestedFilename(), "Report 2026.bin");
	const saved = await readFile(await binary.path());
	assert.equal(saved.length, 1024 * 1024);
	assert.deepEqual([...saved.subarray(-4)], [0, 3, 4, 255]);
	await binary.delete();

	const dismissed = body.evaluate(() => tome.offerDownload("seats.csv", new Blob(["seat,position\n1,window"])));
	await review.getByRole("button", { name: "Dismiss download" }).click();
	assert.equal(await dismissed, false);
	assert.equal(await body.evaluate(() => tome.offerDownload("seats.json", 4)), false);
	assert.equal(downloads.length, 2);
}

async function checkWidgetActions(page, frame, chat, server, faux) {
	const body = frame.locator("body");
	await body.evaluate(() => {
		window.calls = [];
		window.unregister = tome.registerAction("double", { input: "number", output: "number" }, (value) => {
			window.calls.push(value);
			return 2 * value;
		});
	});
	const button = (name) => page.getByRole("button", { name, exact: true });
	const packet = (action) =>
		page.waitForResponse(
			(res) => res.url().endsWith("/widget/actions") && res.request().postDataJSON().action === action,
		);
	const activate = () => Promise.all([packet("enable"), button("Enable widget actions").click()]);
	const access = { enabledTools: ["write", "send_file", "codemode", "widget_action"] };
	await server.db.updateAgent("agent-tome", access);
	const [blocked] = await activate();
	assert.equal(blocked.status(), 403);
	await page.getByText(/Widget actions stopped/).waitFor();
	await server.db.updateAgent(chat.agentId, access);
	const [enabled] = await activate();
	assert.equal(enabled.status(), 200, await enabled.text());
	const review = page.getByRole("region", { name: "Widget action", exact: true });
	const tool = (id, args) =>
		fauxAssistantMessage([fauxToolCall("widget_action", args, { id })], { stopReason: "toolUse" });
	const result = (ctx) =>
		ctx.messages.findLast((message) => message.role === "toolResult" && message.toolName === "widget_action");
	let listed, denied, accepted;
	const request = { name: "double", value: 4 };
	faux.setResponses([
		tool("list", {}),
		(ctx) => {
			listed = JSON.parse(contentText(result(ctx).content));
			request.widget = listed[0].widget;
			return tool("decline", { request });
		},
		(ctx) => {
			denied = result(ctx);
			return tool("run", { request: { ...request, value: 6 } });
		},
		(ctx) => {
			accepted = result(ctx);
			return fauxAssistantMessage("The widget answered.");
		},
	]);
	await server.runtime.sendMessage(chat.id, { content: "Try the widget twice." });
	const input = review.getByLabel("Requested widget input");
	await input.waitFor();
	assert.deepEqual(listed[0].actions, [{ name: "double", input: "number", output: "number" }]);
	assert.deepEqual(JSON.parse(await input.inputValue()), { name: "double", value: 4 });
	await Promise.all([packet("decline"), button("Decline action").click()]);
	await input.waitFor();
	assert.deepEqual(JSON.parse(await input.inputValue()), { name: "double", value: 6 });
	assert.equal(denied.isError, true);
	assert.deepEqual(await body.evaluate(() => window.calls), []);
	await postOffers(page, frame, ["Do not replace the current action review."]);
	assert.equal(await page.getByRole("region", { name: "Widget suggestion" }).count(), 0);
	await button("Run action").click();
	await page.getByText("The widget answered.", { exact: true }).first().waitFor();
	assert.equal(accepted.isError, false);
	assert.deepEqual(JSON.parse(contentText(accepted.content)), { name: "double", value: 12 });
	assert.deepEqual(await body.evaluate(() => window.calls), [6]);

	const { widget } = request;
	const inspect = (read) => tool(`see-${read}`, { request: { widget, read } });
	const read = (ctx) => JSON.parse(contentText(result(ctx).content));
	const edits = [["set", ["seats"], 3]];
	let display, saved, changed, withheld;
	await body.evaluate(() => window.dispatchEvent(new ErrorEvent("error", { message: "Seat selection incomplete" })));
	faux.setResponses([
		inspect("display"),
		(ctx) => {
			display = read(ctx);
			return inspect("state");
		},
		(ctx) => {
			saved = read(ctx);
			return inspect("source");
		},
		(ctx) => {
			withheld = result(ctx);
			return tool("change", { request: { widget, revision: saved.revision, edits: JSON.stringify(edits) } });
		},
		(ctx) => {
			changed = read(ctx);
			return fauxAssistantMessage("Saved the selection.");
		},
	]);
	await server.runtime.sendMessage(chat.id, { content: "Check that widget and add a seat." });
	const approve = async (label, name = "Send to agent") => {
		await review.getByText(label, { exact: true }).waitFor();
		const text = await input.inputValue();
		await input.evaluate((el) => {
			el.scrollTop = el.scrollHeight;
		});
		await review.getByRole("button", { name, exact: true }).click();
		return JSON.parse(text);
	};
	const report = await approve("Share this view’s size and recent errors with the agent?");
	assert.ok(report.width > 0 && report.height > 0);
	assert.match(report.errors.at(-1), /Seat selection incomplete/);
	const previous = await approve("Share this saved widget data with the agent?");
	assert.deepEqual(display, report);
	assert.deepEqual(JSON.parse(previous.text), { seats: 2 });
	const source = await approve("Share this widget source with the agent?", "Decline action");
	assert.ok(source.text.includes("Choose a plan"));
	assert.deepEqual(saved, previous);
	const proposal = await approve("This will update the saved data for everyone using this widget.", "Save changes");
	assert.deepEqual(proposal, { revision: 1, edits });
	assert.equal(withheld.isError, true);
	await page.getByText("Saved the selection.", { exact: true }).first().waitFor();
	assert.deepEqual(changed, { revision: 2 });
	const [stopped] = await Promise.all([packet("stop"), body.evaluate(() => window.unregister())]);
	assert.equal(stopped.status(), 200);
	assert.equal(await button("Disable widget actions").count(), 0);
	await page.getByText("New changes saved. Reload to see them.").waitFor();
	await button("Reload").click();
	await page.getByText("Saved · 2", { exact: true }).waitFor();
	await frame.getByText("function", { exact: true }).waitFor();
}

async function postOffers(page, frame, values) {
	await page.evaluate(() => {
		window.widgetMessagesSettled = new Promise((resolve) => {
			const done = (event) => {
				if (event.data?.type !== "widget-test-complete") return;
				window.removeEventListener("message", done);
				resolve();
			};
			window.addEventListener("message", done);
		});
	});
	await frame.locator("body").evaluate((_, items) => {
		for (const text of items) parent.postMessage({ type: "tome.offerDraft", text }, "*");
		parent.postMessage({ type: "widget-test-complete" }, "*");
	}, values);
	await page.evaluate(() => window.widgetMessagesSettled);
}

export async function checkWidgetDraftReview({ page, server, faux }) {
	const { chat } = await savedWidget({ page, server, faux });
	const button = (name) => page.getByRole("button", { name, exact: true });
	await page.setViewportSize({ width: 320, height: 640 });
	if (await button("Close preview").isVisible()) await button("Close preview").click();
	await button("Preview plans.html").click();
	await button("Run widget").click();
	const frame = page.frameLocator('iframe[title="Plan chooser widget"]');
	await frame.getByText("function", { exact: true }).waitFor();
	const review = page.getByRole("region", { name: "Widget suggestion", exact: true });
	await postOffers(page, frame, [
		undefined,
		null,
		2,
		{},
		" ",
		"x".repeat(2_001),
		"\t".repeat(600),
		"Safe\u202etext",
		"Safe\u200btext",
		"\u0000hidden",
		"\u034f",
	]);
	assert.equal(await review.count(), 0);
	await page.evaluate(() => {
		window.dispatchEvent(
			new MessageEvent("message", {
				origin: "null",
				source: window,
				data: { type: "tome.offerDraft", text: "Wrong frame" },
			}),
		);
	});
	assert.equal(await review.count(), 0);
	const long = Array.from({ length: 24 }, (_, index) => `Choice ${index + 1}: keep this complete line visible.`).join(
		"\n",
	);
	await frame.getByRole("textbox", { name: "Proposal" }).fill(long);
	await clickInsideFrame(frame.getByRole("button", { name: "Suggest this message" }));
	await review.waitFor();
	const text = review.getByLabel("Suggested message", { exact: true });
	assert.equal(await text.inputValue(), long);
	assert.equal(await page.evaluate(() => document.activeElement?.tagName), "IFRAME", "An offer must not steal focus");
	const add = review.getByRole("button", { name: "Add to draft", exact: true });
	assert.ok(await add.isDisabled());
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	const box = await review.boundingBox();
	assert.ok(box && box.height <= 640 * 0.35 + 1);
	await text.focus();
	await text.evaluate((node) => {
		node.scrollTop = node.scrollHeight;
	});
	await add.click();
	const input = page.getByLabel("Message", { exact: true });
	await input.waitFor({ state: "visible" });
	assert.equal(await input.inputValue(), long);
	assert.equal(await review.count(), 0);
	await input.fill("");
	await button("Preview plans.html").click();
	await button("Run widget").click();
	await frame.getByRole("textbox", { name: "Proposal" }).fill("/compact keep this literal request");
	await clickInsideFrame(frame.getByRole("button", { name: "Suggest this message" }));
	await review.getByRole("button", { name: "Add to draft", exact: true }).click();
	await input.waitFor({ state: "visible" });
	assert.equal(await input.inputValue(), "/compact keep this literal request");
	let compactions = 0;
	page.on("request", (request) => {
		if (request.url().includes("/compact")) compactions++;
	});
	faux.setResponses([fauxAssistantMessage("The literal request arrived.")]);
	await input.press("Enter");
	await page
		.locator('[data-chat-message="user"]')
		.getByText("/compact keep this literal request", { exact: true })
		.waitFor();
	await page.getByText("The literal request arrived.", { exact: true }).first().waitFor();
	assert.equal(compactions, 0);
	assert.equal(
		(await server.runtime.getChannelDetail(chat.id)).messages.some(
			(message) => message.content === "/compact keep this literal request",
		),
		true,
	);
}

export async function checkWidgetDraftIsolation({ page, server, faux }) {
	const { agent, chat } = await savedWidget({ page, server, faux }, 2);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const review = page.getByRole("region", { name: "Widget suggestion", exact: true });
	await button("Preview plans.html").click();
	await button("Run widget").click();
	const frame = page.frameLocator('iframe[title="Plan chooser widget"]');
	await clickInsideFrame(frame.getByRole("button", { name: "Suggest this message" }));
	await review.waitFor();
	await page.getByLabel("Widget version", { exact: true }).selectOption({ label: "Version 2" });
	assert.equal(await review.count(), 0);
	await button("Run widget").click();
	await frame.getByText("function", { exact: true }).waitFor();
	await page.evaluate(
		() =>
			new Promise((resolve) => {
				const other = document.createElement("iframe");
				other.setAttribute("sandbox", "allow-scripts");
				other.hidden = true;
				const complete = (event) => {
					if (event.data?.type !== "widget-other-complete") return;
					window.removeEventListener("message", complete);
					other.remove();
					resolve();
				};
				window.addEventListener("message", complete);
				other.srcdoc =
					'<script>parent.postMessage({type:"tome.offerDraft",text:"Wrong widget"},"*");parent.postMessage({type:"widget-other-complete"},"*")</script>';
				document.body.appendChild(other);
			}),
	);
	assert.equal(await review.count(), 0);
	await postOffers(page, frame, ["<strong>Show every character</strong>\r\n\tKeep the selected plan."]);
	await review.waitFor();
	assert.equal(
		await review.getByLabel("Suggested message", { exact: true }).inputValue(),
		"<strong>Show every character</strong>\n    Keep the selected plan.",
	);
	assert.equal(await review.locator("strong").count(), 1, "Only the parent heading is markup");
	const other = await server.runtime.createChannel({ agentId: agent.id });
	await page.evaluate((path) => history.pushState({}, "", path), `/channel/${other.id}`);
	await review.getByRole("button", { name: "Add to draft", exact: true }).click();
	assert.equal(await page.getByLabel("Message", { exact: true }).inputValue(), "");
	await page.evaluate((path) => history.replaceState({}, "", path), `/channel/${chat.id}`);
	await button("Close preview").click();
	assert.equal(await review.count(), 0);
	await server.runtime.store.updateState(
		conversationId(chat.runtimeConversationId),
		"workspace.context",
		(current) => ({ ...current, readOnly: true }),
	);
	await visitPage(page);
	await button("Preview plans.html").click();
	await button("Run widget").click();
	await frame.getByText("undefined", { exact: true }).waitFor();
	await postOffers(page, frame, ["Read-only chat must not receive this"]);
	assert.equal(await review.count(), 0);
	await button("Stop widget").click();
	await button("Close preview").click();
	await visitPage(page, `${server.url}/files`);
	await page.getByRole("searchbox", { name: "Search files" }).fill("plans.html");
	await button("Preview plans.html").click();
	await button("Run widget").click();
	await frame.getByText("undefined", { exact: true }).waitFor();
	await postOffers(page, frame, ["File browser must not choose a chat"]);
	assert.equal(await review.count(), 0);
	server.reloadUiExtensions([
		{
			id: "installed-plan",
			name: "Installed plan",
			views: ["widget"],
			html: "<output></output><script>document.querySelector('output').textContent=typeof tome.offerDraft</script>",
		},
	]);
	await visitPage(page, `${server.url}/`);
	await page.frameLocator('iframe[title="Installed plan widget"]').getByText("undefined", { exact: true }).waitFor();
}

export async function checkWidgetCollaboration(browser, server, faux) {
	const page = await browser.newPage({ viewport: { width: 1260, height: 824 } });
	const guest = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 375, height: 812 } });
	const errors = [];
	for (const tab of [page, guest]) {
		tab.setDefaultTimeout(9000);
		tab.on("pageerror", (error) => errors.push(error.message));
	}
	const button = (tab, name) => tab.getByRole("button", { name, exact: true });
	const frame = (tab) => tab.frameLocator('iframe[title="Plan chooser widget"]');
	try {
		await server.db.updateAgent("agent-tome", {
			toolPolicy: "auto_approve",
			enabledTools: ["write", "codemode", "send_file"],
		});
		const { chat } = await savedWidget({ page, server, faux });
		const request = async (suffix = "", method = "GET", body) => {
			const res = await fetch(`${server.url}/api/channels/${chat.id}/sharing${suffix}`, {
				method,
				body: JSON.stringify(body),
				headers: { "x-tome-token": server.token, "content-type": "application/json" },
			});
			assert.ok(res.ok, `${method} ${suffix} ${res.status}`);
			return res.json();
		};
		const { url } = await request("", "POST", { name: "Remy", role: "collaborator" });
		const member = new URL(url).pathname.split("/").at(-1);
		const choice = (await request()).resources.find((r) => r.extension === "attachments");
		assert.ok(choice);
		const grant = `/members/${member}/resources/attachments/${choice.id}`;
		await request(grant, "PUT", { access: "edit" });
		await page.getByLabel("Message", { exact: true }).fill("Private owner text");
		await button(page, "Preview plans.html").click();
		await button(page, "Work together").click();
		await frame(page).getByText("function", { exact: true }).waitFor();
		await guest.goto(url);
		await button(guest, "Join discussion").click();
		const open = button(guest, `Run ${choice.title}`);
		await open.waitFor();
		assert.equal(await guest.locator("iframe").count(), 0);
		await guest.route("**/resources/attachments/*/widget", (route) => route.fulfill({ status: 503 }), { times: 1 });
		await open.click();
		const stopped = guest.getByRole("alert").filter({ hasText: "The widget stopped" });
		await stopped.waitFor();
		assert.equal(await guest.locator("iframe").count(), 0);
		await stopped.getByRole("button", { name: "Reload" }).click();
		await frame(guest).getByText("undefined", { exact: true }).waitFor();
		assert.equal(
			await frame(guest)
				.locator("body")
				.evaluate(() => "offerDownload" in tome || "registerAction" in tome),
			false,
		);
		await guest.getByLabel("People in this widget").getByText("Owner").waitFor();
		await page.getByLabel("People in this widget").getByText("Remy").waitFor();
		await frame(guest)
			.locator("body")
			.evaluate(() => {
				const view = document.createElement("div");
				view.id = "watched";
				document.body.append(view);
				window.tome.watch(({ state, people }) => {
					view.textContent = JSON.stringify({ state, people });
				});
				window.tome.setPresence({ data: { seat: "A" }, selection: "window" });
			});
		await frame(guest).getByRole("button", { name: "Save selection" }).hover();
		await page.locator("[data-widget-cursor]").waitFor();
		await frame(page)
			.locator("body")
			.evaluate(() => {
				const output = document.createElement("p");
				document.body.append(output);
				const stop = window.tome.watch(({ people }) => {
					output.textContent = people.find((p) => p.name === "Remy")?.presence.data?.seat || "";
				});
				if (typeof stop !== "function") throw Error("Missing unsubscribe");
			});
		await frame(page).getByText("A", { exact: true }).waitFor();
		await frame(page)
			.locator("body")
			.evaluate(() => {
				window.beforeMovement = tome.state;
			});
		await frame(guest)
			.locator("body")
			.evaluate(() => {
				tome.setPresence({ data: { seat: "B", caption: "é".repeat(2000) } });
			});
		await frame(page).getByText("B", { exact: true }).waitFor();
		assert.equal(
			await frame(page)
				.locator("body")
				.evaluate(() => tome.state === window.beforeMovement),
			true,
		);
		await clickInsideFrame(frame(page).getByRole("button", { name: "Save selection" }));
		await frame(guest).locator("#watched").filter({ hasText: '"seats":2' }).waitFor();
		await clickInsideFrame(frame(page).getByRole("button", { name: "Suggest this message" }));
		await page.getByRole("region", { name: "Widget suggestion" }).waitFor();
		assert.doesNotMatch(
			await frame(guest).locator("#watched").textContent(),
			/Private owner|flexible plan|token|sessionHash/,
		);
		assert.equal(await page.getByLabel("Message", { exact: true }).inputValue(), "Private owner text");
		assert.ok(
			await frame(guest)
				.locator("body")
				.evaluate(() => window.tome.save({ seats: 5 })),
		);
		await page.getByText("Saved · 2", { exact: true }).waitFor();
		const saves = await frame(guest)
			.locator("body")
			.evaluate(() => Promise.all([6, 7, 8, 9].map((seats) => window.tome.save({ seats }))));
		assert.deepEqual(saves, [true, true, true, true]);
		await page.getByText("Saved · 6", { exact: true }).waitFor();
		await frame(guest).locator("#watched").filter({ hasText: '"seats":9' }).waitFor();
		await request(grant, "PUT", { access: "read" });
		await guest.locator("iframe").waitFor({ state: "detached" });
		await page.locator("iframe").waitFor({ state: "detached" });
		await open.click();
		await frame(guest).getByText("undefined", { exact: true }).waitFor();
		assert.equal(
			await frame(guest)
				.locator("body")
				.evaluate(() => window.tome.save({ seats: 9 })),
			false,
		);
		await request(grant, "DELETE");
		await guest.locator("iframe").waitFor({ state: "detached" });
		assert.deepEqual(errors, []);
		await collectPage(page);
		await collectPage(guest);
	} finally {
		await page.close();
		await guest.close();
	}
}
