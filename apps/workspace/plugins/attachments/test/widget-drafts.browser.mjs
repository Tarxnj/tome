import assert from "node:assert/strict";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { conversationId } from "@tome/agent";
import { visitPage } from "../../../test/browser/browser-host.mjs";

const suggestion = "Use the flexible plan with two seats.";

async function savedWidget({ page, server, faux }, versions = 1) {
	const agent = await server.db.createProject({ name: "Reviewed widget" });
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const html = `<!-- tome {"id":"plans","name":"Plan chooser","views":["widget"]} -->
<h2>Choose a plan</h2><textarea aria-label="Proposal">${suggestion}</textarea>
<button id="offer">Suggest this message</button><button id="save">Save selection</button><output></output>
<script>
document.querySelector('output').textContent=typeof tome.offerDraft;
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
	assert.equal(await frame.locator("body").evaluate(() => "draft" in tome || "send" in tome), false);
	await frame.getByRole("button", { name: "Suggest this message" }).click();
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
	await frame.getByRole("button", { name: "Save selection" }).click();
	await page.getByText("Saved · 1", { exact: true }).waitFor();
	await button("Stop widget").click();
	await button("Run widget").click();
	await frame.getByRole("button", { name: "Suggest this message" }).click();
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
	await frame.getByRole("button", { name: "Suggest this message" }).click();
	await review.waitFor();
	await button("Stop widget").click();
	assert.equal(await review.count(), 0);
	await button("Close preview").click();
	assert.equal(await input.inputValue(), `Keep my note.\n\n${suggestion}`);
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
	await frame.getByRole("button", { name: "Suggest this message" }).click();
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
	await frame.getByRole("button", { name: "Suggest this message" }).click();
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
	await frame.getByRole("button", { name: "Suggest this message" }).click();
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
