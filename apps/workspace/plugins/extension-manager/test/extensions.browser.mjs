import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import {
	clickInsideFrame,
	clickToReload,
	collectPage,
	createTomeServer,
	dragDivider,
	visitPage,
	webDistDir,
} from "../../../test/browser/browser-host.mjs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadExtensionModule } from "@tome/agent/hot-reload/node";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { checkLiveWorkspace } from "./device-work.browser.mjs";

export async function checkLocalWorkspace({ page, server, faux }) {
	const settings = `${server.url}/settings/extensions`;
	const go = () => visitPage(page, settings);
	const choose = page.getByLabel("Workspace module file");
	const button = (name) => page.getByRole("button", { name, exact: true });
	const selected = page.getByRole("combobox", { name: "Chat workspace" });
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["read"] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "ask_always" });
	const chatUrl = `${server.url}/channel/${chat.id}`;
	const file = fileURLToPath(new URL("../../../examples/studio.mjs", import.meta.url));
	await go();
	const ports = page
		.locator("section")
		.filter({ has: page.getByRole("heading", { name: "Remote machines" }) })
		.last();
	await ports.getByLabel("Remote port").fill("4321");
	await ports.getByLabel("Forward name").fill("Web preview");
	await ports.getByRole("button", { name: "Forward port" }).click();
	await ports.getByText("Web preview", { exact: true }).waitFor();
	assert.match(await ports.locator("code").textContent(), /^127\.0\.0\.1:\d+$/);
	await ports.getByLabel("Remote port").fill("4321");
	await ports.getByLabel("Forward name").fill("Different label");
	await ports.getByRole("button", { name: "Forward port" }).click();
	const reused = ports.getByRole("status").filter({ hasText: "already forwarded" });
	await reused.waitFor();
	assert.equal(await ports.locator("code").count(), 1);
	await ports.getByText("Web preview", { exact: true }).waitFor();
	page.once("dialog", (dialog) => dialog.accept("Preview"));
	await ports.getByRole("button", { name: "Rename" }).click();
	await ports.getByText("Preview", { exact: true }).waitFor();
	await reused.waitFor({ state: "hidden" });
	await ports.getByRole("button", { name: "Close", exact: true }).click();
	await ports.locator("code").waitFor({ state: "detached" });

	await choose.setInputFiles(file, { timeout: 2300 });
	await page.getByText("Review code", { exact: true }).click();
	await page.getByText(/export default function studio/).waitFor();
	await button("Cancel installation").click();
	assert.equal(await selected.count(), 0);
	await choose.setInputFiles(file);
	await button("Trust and install").click();
	await visitPage(page, server.url);
	await page.locator('[data-studio="home"]').getByPlaceholder("Write a draft…").waitFor();
	await visitPage(page, chatUrl);
	await page.locator('[data-studio="navigation"]').getByRole("region", { name: "Studio transcript" }).waitFor();
	await page.getByPlaceholder("Write a draft…").fill("draft");
	await page.getByText("5 characters", { exact: true }).waitFor();
	const draft = page.getByPlaceholder("Write a draft…");
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "notes.txt" }, { id: "notes" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("I left your files alone."),
	]);
	await draft.fill("Read my notes");
	await draft.press("Enter");
	const approvals = page.getByRole("region", { name: "Needs you" });
	await approvals.waitFor();
	await page.setViewportSize({ width: 390, height: 844 });
	await approvals
		.getByRole("button", { name: /Decline/ })
		.first()
		.click();
	await page.getByText("I left your files alone.", { exact: true }).first().waitFor();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	await page.setViewportSize({ width: 1280, height: 800 });
	await visitPage(page, server.url);
	await page.getByPlaceholder("Write a draft…").waitFor();
	await go();
	await choose.setInputFiles(file);
	await page.getByText("Replace studio.mjs?", { exact: true }).waitFor();
	await button("Cancel installation").click();
	assert.equal(await selected.inputValue(), "local:studio");
	await button("Remove workspace").click();
	assert.equal(await selected.count(), 0);
	await choose.setInputFiles({
		name: "damaged.mjs",
		mimeType: "text/javascript",
		buffer: Buffer.from("export default () => ({ Unexpected: true })"),
	});
	await button("Trust and install").click();
	await visitPage(page, chatUrl);
	await clickToReload(page, button("Use standard workspace"));
	await page.getByLabel("Message", { exact: true }).waitFor();
	await go();
	assert.equal(await selected.inputValue(), "");
	await selected.selectOption({ label: "Damaged (installed)" });
	await button("Remove workspace").click();
	await choose.setInputFiles({ name: "invalid.html", mimeType: "text/html", buffer: Buffer.from("<h1>UI</h1>") });
	await page.getByText(/Choose a .mjs file/).waitFor();
	await choose.setInputFiles({ name: "large.mjs", mimeType: "text/javascript", buffer: Buffer.alloc(256 * 1024 + 1) });
	assert.equal(await button("Trust and install").count(), 0);
}

export async function checkHostViews({ page, server, faux }) {
	const modulePath = fileURLToPath(new URL("../../../examples/word-count.mjs", import.meta.url));
	const extensions = await loadExtensionModule(modulePath);
	server.runtime.reloadExtensions(extensions);
	const agentId = "agent-tome";
	await server.db.updateAgent(agentId, { enabledTools: ["count_words"] });
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const frame = (name) => page.frameLocator(`iframe[title="${name}"]`);
	await visitPage(page, `${server.url}/panels/host/words`);
	const panel = frame("Word counter panel");
	await panel.getByRole("textbox").fill("First second third");
	await panel.getByText("3 words", { exact: true }).waitFor({ timeout: 5000 });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	const input = page.getByLabel("Message", { exact: true });
	await input.waitFor();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("count_words", { text: "four words to count" }, { id: "four" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Counted four words."),
		fauxAssistantMessage([fauxToolCall("count_words", { text: "five words here this time" }, { id: "five" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Counted five words."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Count my first draft." });
	await page.getByText("Counted four words.", { exact: true }).first().waitFor();
	await page.getByRole("button", { name: "Open Word counts", exact: true }).click();
	const pane = frame("Word counts session");
	await pane.getByText("4", { exact: true }).waitFor({ timeout: 5000 });
	await server.runtime.sendMessage(chat.id, { content: "Count my second draft." });
	await pane.getByText("5", { exact: true }).waitFor({ timeout: 5000 });
	assert.equal(await pane.locator("section").count(), 2);
	await page.setViewportSize({ width: 390, height: 844 });
	await input.waitFor({ state: "hidden" });
	await pane.getByText("5", { exact: true }).waitFor();
	await page.setViewportSize({ width: 1300, height: 860 });
	await input.waitFor();
	const drafts = (name) =>
		server.runtime.reloadExtensions([
			{
				...extensions[0],
				contextSource: {
					tool: "count_words",
					list: () => [{ id: "outline", name, revision: "1", includesImage: false }],
					read: () => undefined,
				},
			},
		]);
	drafts("First outline");
	await input.fill("Count @outline");
	const option = (name) => page.getByRole("option", { name });
	await option(/First outline/).waitFor();
	for (const enabled of [false, true]) {
		const response = await fetch(`${server.url}/api/agents/${agentId}/tools`, {
			method: "PATCH",
			headers: { "x-tome-token": server.token, "content-type": "application/json" },
			body: JSON.stringify({ count_words: enabled }),
		});
		assert.equal(response.status, 200);
		await option(/First outline/).waitFor({ state: enabled ? "visible" : "hidden", timeout: 5000 });
	}
	drafts("Updated outline");
	await option(/Updated outline/).waitFor({ timeout: 5000 });
	assert.equal(await option(/First outline/).count(), 0);
	server.runtime.reloadExtensions([]);
	await page.locator('iframe[title="Word counts session"]').waitFor({ state: "detached", timeout: 5000 });
	await option(/Updated outline/).waitFor({ state: "hidden", timeout: 5000 });
	assert.equal(await input.inputValue(), "Count @outline");
	await checkLiveWorkspace(page, server);
	await input.fill("");
	await page.getByText("Counted five words.", { exact: true }).first().waitFor();
	await server.db.updateAgent(agentId, { enabledTools: ["read"] });
}

export async function checkPreview(page, server, chat) {
	await page.setViewportSize({ width: 1320, height: 880 });
	await visitPage(page, `${server.url}/settings/appearance`);
	const theme = page.getByLabel("Theme file");
	await theme.setInputFiles({
		name: "bad.json",
		mimeType: "application/json",
		buffer: Buffer.from('{"light":"none"}'),
	});
	await page.getByText(/Choose a small JSON theme/).waitFor();
	await theme.setInputFiles({
		name: "lagoon.json",
		mimeType: "application/json",
		buffer: Buffer.from('{"name":"Lagoon","light":"#006876","dark":"#7de8db"}'),
	});
	await page.getByRole("button", { name: "Remove Lagoon", exact: true }).waitFor();
	assert.equal(await page.getByLabel("Theme name", { exact: true }).inputValue(), "Lagoon");
	const file = await fetch(`${server.url}/api/attachments`, {
		method: "POST",
		headers: { "x-tome-token": server.token, "content-type": "application/json" },
		body: JSON.stringify({
			filename: "guide.md",
			mimeType: "text/markdown",
			dataBase64: Buffer.from(
				'# Field guide\n\nRelease notes and milestones\n\n![Logo](/unused-artwork)\n\n<img src="/unused-image">',
			).toString("base64"),
		}),
	});
	assert.equal(file.status, 201);
	const attachment = await file.json();
	const html = await fetch(`${server.url}/api/attachments`, {
		method: "POST",
		headers: { "x-tome-token": server.token, "content-type": "application/json" },
		body: JSON.stringify({
			filename: "report.html",
			mimeType: "text/html",
			dataBase64: Buffer.from(
				'<h1>Weekly report</h1><details><summary>Totals</summary>42 projects</details><script>document.body.replaceChildren()</script><img alt="Chart" src="/external-report-image"><img alt="Swatch" src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=">',
			).toString("base64"),
		}),
	});
	assert.equal(html.status, 201);
	const report = await html.json();
	await server.runtime.sendMessage(chat.id, {
		content: "Review the guide",
		attachmentIds: [attachment.id, report.id],
	});
	const open = page.getByRole("button", { name: "Preview guide.md" });
	const preview = page.getByRole("complementary", { name: "Document preview" });
	const divider = page.getByLabel("Resize document panel");
	for (const broken of [
		{ across: "horizontal", split: "files" },
		{ across: false, split: { first: "files" } },
	]) {
		await page.evaluate(
			([id, bad]) => localStorage.setItem(`tome.panels.${id}`, JSON.stringify(bad)),
			[chat.id, broken],
		);
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await open.click();
		await preview.getByRole("button", { name: "Split workspace", exact: true }).waitFor();
		await page.keyboard.press("Escape");
		await preview.waitFor({ state: "hidden" });
	}
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await open.click();
	await preview
		.getByText(/Release notes and milestones/)
		.first()
		.waitFor();
	assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue("--ink")), "#006876");
	await preview.getByRole("heading", { name: "Field guide" }).waitFor();
	const more = preview.getByLabel("More panels");
	await more.click();
	await page.keyboard.press("Escape");
	assert.ok(await more.evaluate((element) => element === document.activeElement && !element.parentElement.open));
	await preview.getByRole("button", { name: "Split workspace" }).click();
	const lower = preview.getByLabel("Lower panel");
	await lower.selectOption("files");
	assert.equal(await lower.inputValue(), "files");
	const split = preview.getByLabel("Resize split");
	const handle = await split.boundingBox();
	const center = handle.x + handle.width / 2;
	const top = handle.y + handle.height / 2;
	await page.mouse.move(center, top);
	await split.evaluate((element) =>
		element.addEventListener(
			"gotpointercapture",
			(e) => {
				element.dataset.pointer = String(e.pointerId);
			},
			{ once: true },
		),
	);
	await page.mouse.down();
	await page.mouse.move(center, top + 42, { steps: 3 });
	assert.ok(Number(await split.getAttribute("aria-valuenow")) > 50);
	await split.evaluate((element) => element.releasePointerCapture(Number(element.dataset.pointer)));
	await page.mouse.up();
	await split.and(page.locator('[aria-valuenow="50"]')).waitFor();
	await dragDivider(page, split, 44);
	assert.ok(Number(await split.getAttribute("aria-valuenow")) > 50);
	await dragDivider(page, split, -44);
	await split.press("ArrowDown");
	assert.equal(await split.getAttribute("aria-valuenow"), "55");
	const panelAction = (name) => preview.getByRole("button", { name, exact: true }).click();
	await panelAction("Expand workspace");
	assert.equal(await divider.isVisible(), false);
	await panelAction("Side by side");
	assert.equal(await split.getAttribute("aria-orientation"), "vertical");
	await split.press("ArrowLeft");
	assert.equal(await split.getAttribute("aria-valuenow"), "50");
	await dragDivider(page, split, -56);
	assert.ok(Number(await split.getAttribute("aria-valuenow")) < 50);
	await panelAction("Split below · Files");
	const nested = preview.getByLabel("Resize nested split");
	await nested.press("ArrowUp");
	assert.equal(await nested.getAttribute("aria-valuenow"), "45");
	await preview.getByLabel("Panel · Activity", { exact: true }).waitFor();
	await preview.getByRole("heading", { name: "Field guide" }).waitFor();
	await panelAction("Restore workspace");
	await preview.getByLabel("Panel · Files", { exact: true }).selectOption("activity");
	const order = () => preview.getByRole("combobox").evaluateAll((boxes) => boxes.map((b) => b.value));
	assert.deepEqual(await order(), ["activity", "files"]);
	await visitPage(page);
	await open.click();
	await nested.waitFor({ timeout: 4500 });
	assert.deepEqual(await order(), ["activity", "files"]);
	assert.equal(await nested.getAttribute("aria-valuenow"), "45");
	assert.equal(await split.getAttribute("aria-orientation"), "vertical");
	await panelAction("Move panel · Activity");
	await page.keyboard.press("Escape");
	assert.equal(await preview.getByRole("button", { name: "Dock right · Files" }).count(), 0);
	await panelAction("Move panel · Activity");
	await panelAction("Dock right · Files");
	assert.deepEqual(await order(), ["files", "activity"]);
	const grip = preview.getByRole("button", { name: "Move panel · Activity" });
	await grip.dragTo(preview.getByRole("heading", { name: "Field guide" }));
	assert.equal(await grip.getAttribute("aria-pressed"), "false", "Dropping outside the workspace cancels the move.");
	const box = await grip.boundingBox();
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x - 18, box.y + 10, { steps: 4 });
	const other = preview.getByRole("button", { name: "Dock below · Files" });
	const away = await other.boundingBox();
	await page.mouse.move(away.x + away.width / 2, away.y + away.height / 2, { steps: 5 });
	const drop = await preview.getByRole("button", { name: "Dock above · Files" }).boundingBox({ timeout: 4000 });
	await page.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, { steps: 5 });
	assert.equal(await other.getAttribute("data-over"), null);
	await page.mouse.up();
	assert.deepEqual(await order(), ["activity", "files"]);
	await panelAction("Close panel · Files");
	await preview.getByLabel("Right panel").selectOption("files");
	await nested.waitFor({ state: "detached" });
	await panelAction("Stack panels");
	const desktop = page.viewportSize();
	await page.setViewportSize({ width: 390, height: 844 });
	await lower.waitFor({ state: "detached" });
	await preview.getByRole("heading", { name: "Field guide" }).waitFor();
	await page.setViewportSize(desktop);
	await lower.waitFor();
	await preview.getByRole("button", { name: "Close split" }).click();
	await lower.waitFor({ state: "detached" });
	assert.equal(await preview.locator("img").count(), 0);
	await preview.getByRole("button", { name: "Source" }).click();
	await preview
		.getByText(/# Field guide/)
		.first()
		.waitFor();
	await page.keyboard.press("Escape");
	await preview.waitFor({ state: "hidden" });
	const outbound = [];
	page.on("request", (req) => {
		if (req.url().includes("/external-report-image")) outbound.push(req.url());
	});
	await page.getByRole("button", { name: "Preview report.html" }).click();
	const frame = page.frameLocator('iframe[title="Preview report.html"]');
	await frame.getByRole("heading", { name: "Weekly report" }).waitFor({ timeout: 5000 });
	assert.equal(await frame.getByAltText("Chart").getAttribute("src"), null);
	assert.match(await frame.getByAltText("Swatch").getAttribute("src"), /^data:/);
	await frame.getByText("Totals").click();
	await frame.getByText("42 projects").waitFor({ timeout: 3000 });
	await preview.getByRole("button", { name: "Source" }).click();
	await preview
		.getByText(/<h1>Weekly report/)
		.first()
		.waitFor({ timeout: 3000 });
	assert.deepEqual(outbound, []);
	await page.keyboard.press("Escape");
	await preview.waitFor({ state: "hidden" });
	await open.click();
	const oldWidth = Number(await divider.getAttribute("aria-valuenow"));
	await divider.press("ArrowLeft");
	await visitPage(page);
	await open.click();
	assert.equal(Number(await divider.getAttribute("aria-valuenow")), oldWidth + 24);
	const here = page.url();
	await visitPage(page, `${server.url}/settings/layout`);
	await page.getByRole("button", { name: "Panel on left" }).click();
	await visitPage(page, here);
	await open.click();
	await divider.waitFor();
	assert((await preview.boundingBox()).x < (await divider.boundingBox()).x);
	await divider.press("ArrowRight");
	assert.equal(Number(await divider.getAttribute("aria-valuenow")), oldWidth + 48);
	await dragDivider(page, divider, -40);
	assert.equal(Number(await divider.getAttribute("aria-valuenow")), oldWidth + 8);
	await divider.press("End");
	const widest = (await preview.boundingBox()).width;
	assert.ok(
		Math.abs(widest - Number(await divider.getAttribute("aria-valuenow"))) < 1,
		"the reported width must match the visible pane",
	);
	await divider.press("ArrowLeft");
	assert.ok((await preview.boundingBox()).width < widest, "one key press should shrink a maximized left pane");
	await divider.press("Home");
	assert.equal(await divider.getAttribute("aria-valuenow"), "340");
	await page.setViewportSize({ width: 390, height: 844 });
	await preview
		.getByText(/Release notes and milestones/)
		.first()
		.waitFor();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	const swipe = (distance) =>
		preview.evaluate((el, delta) => {
			const touch = (x) => ({ identifier: 5, target: el, clientX: x, clientY: 90 });
			const fire = (type, points) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), points));
			fire("touchstart", { touches: [touch(8)] });
			fire("touchend", { changedTouches: [touch(8 + delta)] });
		}, distance);
	await swipe(40);
	assert.ok(await preview.isVisible());
	await swipe(186);
	await preview.waitFor({ state: "hidden" });
}

export async function checkUiExtensions(page, server) {
	const visit = (path) => visitPage(page, server.url + path);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const input = page.getByLabel("Plugin file");
	const addFile = (html) =>
		input.setInputFiles({ name: "board.html", mimeType: "text/html", buffer: Buffer.from(html) });
	const frame = (name) => page.frameLocator(`iframe[title="${name}"]`);
	await visit("/settings/extensions");
	await button("Install from file").waitFor();
	const board = fileURLToPath(new URL("./fixtures/board.html", import.meta.url));
	assert.equal(await button("Panels").count(), 0);
	const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button("Install from file").click()]);
	await chooser.setFiles({
		name: "board.html",
		mimeType: "text/html",
		buffer: Buffer.from("<html>Missing header</html>"),
	});
	await page.getByText(/extension header/i).waitFor();
	await page.evaluate(() =>
		localStorage.setItem("tome.uiState.device/focus-board", JSON.stringify({ title: "Old private data", items: [] })),
	);
	await input.setInputFiles(board);
	await button("Configure").click();
	const settings = frame("Focus board settings");
	assert.notEqual(
		await settings.getByLabel("Board heading").inputValue(),
		"Old private data",
		"Fresh installations must not inherit leftover panel data.",
	);
	await settings.getByLabel("Board heading").fill("This week");
	await clickInsideFrame(settings.getByRole("button", { name: "Save" }));
	await settings.getByText("Board heading saved").waitFor();
	await button("Open panel").click();
	const panel = frame("Focus board panel");
	await panel.getByText("This week").waitFor();
	const priority = "Review </script> & draft the plan";
	await panel.getByLabel("New priority").fill(priority);
	await clickInsideFrame(panel.getByRole("button", { name: "Add" }));
	await panel.getByText(priority).waitFor();
	await visitPage(page);
	await panel.getByText(priority).waitFor();
	await button("Home").click();
	const widget = frame("Focus board widget");
	await clickInsideFrame(widget.getByRole("checkbox", { name: priority }));
	await widget.getByText("1 of 1 done").waitFor();
	await widget.getByText("All priorities complete.").waitFor();
	await page.waitForFunction(() => document.querySelector('iframe[title="Focus board widget"]')?.offsetHeight < 120);
	await page.setViewportSize({ width: 360, height: 780 });
	await button("Open navigation").click();
	await page
		.getByRole("navigation", { name: "Mobile navigation" })
		.getByRole("button", { name: "More", exact: true })
		.click();
	await button("Panels").click();
	await panel.getByText("This week").waitFor();
	assert.equal(await panel.getByRole("checkbox", { name: priority }).isChecked(), true);
	await button("Plugins").click();
	const toggle = page.getByRole("switch", { name: "Enable Focus board" });
	await toggle.click();
	await visitPage(page);
	assert.equal(await toggle.getAttribute("aria-checked"), "false");
	await button("Remove").click();
	await button("Cancel").click();
	assert.equal(await button("Remove plugin").count(), 0);
	await page.evaluate(() => {
		const remove = Storage.prototype.removeItem;
		Storage.prototype.removeItem = function (key) {
			if (key === "tome.uiState.device/focus-board") {
				Storage.prototype.removeItem = remove;
				throw new DOMException("Blocked", "SecurityError");
			}
			return remove.call(this, key);
		};
	});
	await button("Remove").click();
	await button("Remove plugin").click();
	await page.getByText(/Could not save the plugin/).waitFor();
	await visitPage(page);
	await toggle.waitFor({ timeout: 2200 });
	assert.equal(
		await toggle.getAttribute("aria-checked"),
		"false",
		"Failed cleanup must not reactivate or remove the plugin.",
	);
	await button("Remove").click();
	await button("Remove plugin").click();
	await input.setInputFiles(board);
	await button("Open panel").click();
	await panel.getByText("Today’s priorities").waitFor();
	assert.equal(await panel.getByRole("checkbox").count(), 0);
	await button("Plugins").click();
	await button("Remove").click();
	await button("Remove plugin").click();

	await addFile(`<!-- tome {"id":"local","name":"Notebook","views":["panel","widget"]} -->
 <p>Personal panel</p><script>
 document.body.dataset.isolated = String(window.origin==="null");
 if (tome.view === "widget") {
   const pin = document.createElement("button");
   pin.textContent = "Pin";
   pin.onclick = () => { tome.save({pinned:true}); pin.textContent = "Pinned"; };
   document.body.replaceChildren(pin);
 } else if (tome.state.pinned) document.body.append("Saved pin");
 </script>`);
	await button("Open panel").click();
	await frame("Notebook panel").getByText("Personal panel").waitFor();
	assert.equal(await frame("Notebook panel").locator("body").getAttribute("data-isolated"), "true");
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	await page.setViewportSize({ width: 1240, height: 840 });
	const entry = { id: "agenda", name: "Agenda", views: ["panel", "widget"], html: "<p>Morning plan</p>" };
	server.reloadUiExtensions([entry]);
	await page.getByLabel("Panel", { exact: true }).selectOption({ label: "Agenda" });
	const hosted = frame("Agenda panel");
	await hosted.getByText("Morning plan").waitFor();
	await button("Home").click();
	const notebook = frame("Notebook widget");
	await notebook.getByRole("button", { name: "Pin" }).press("Enter");
	await notebook.getByRole("button", { name: "Pinned" }).waitFor();
	server.reloadUiExtensions([{ ...entry, html: "<p>Evening plan</p>" }]);
	await frame("Agenda widget").getByText("Evening plan").waitFor();
	await page.getByRole("region", { name: "Notebook widget" }).getByRole("button").click();
	await frame("Notebook panel").getByText("Saved pin").waitFor();
	const panelPicker = page.getByLabel("Panel", { exact: true });
	for (const text of ["Updated plan", "Final plan"]) {
		await panelPicker.selectOption({ label: "Agenda" });
		server.reloadUiExtensions([{ ...entry, html: `<p>${text}</p>` }]);
		await hosted.getByText(text, { exact: true }).waitFor();
		await panelPicker.selectOption({ label: "Notebook" });
		await frame("Notebook panel").getByText("Saved pin").waitFor();
	}
	await panelPicker.selectOption({ label: "Agenda" });
	await hosted.getByText("Final plan", { exact: true }).waitFor();
	server.reloadUiExtensions([]);
	await page.getByText("Panel unavailable").waitFor();
	await button("Go home").click();
	await visit("/settings/extensions");
	const installed = page.getByRole("region", { name: "Notebook", exact: true });
	await installed.getByRole("button", { name: "Remove", exact: true }).click();
	await button("Remove plugin").click();
	await installed.waitFor({ state: "detached" });
	assert.equal(await page.getByRole("combobox", { name: "Chat workspace" }).count(), 0);
}

export async function checkWallpaper(page, server) {
	const button = (name) => page.getByRole("button", { name, exact: true });
	const background = (selector) =>
		page.locator(selector).evaluate((element) => getComputedStyle(element).backgroundImage);
	await visitPage(page, `${server.url}/`);
	await button("Settings").click();
	await button("Appearance").click();
	await button("Gradient").click();
	await visitPage(page);
	assert.equal(await button("Gradient").getAttribute("aria-pressed"), "true");
	await button("Close settings").click();
	const home = '.workspace-surface[data-page="home"] > .chat-scene';
	await page.locator(home).waitFor();
	assert.match(await background(home), /linear-gradient/);
	assert.ok(await page.locator(home).evaluate((scene) => Number(getComputedStyle(scene).opacity) > 0));
	const photo = await page.screenshot({ type: "png" });
	await button("Settings").click();
	await button("Appearance").click();
	const input = page.getByLabel("Wallpaper file");
	await input.setInputFiles({ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("invalid") });
	await page.getByText(/Choose a valid/).waitFor();
	assert.equal(await button("Gradient").getAttribute("aria-pressed"), "true");
	await input.setInputFiles({ name: "view.png", mimeType: "image/png", buffer: photo });
	await button("Remove photo").waitFor();
	await visitPage(page);
	await button("Remove photo").waitFor();
	assert.match(await background(".chat-preview .chat-scene"), /blob:/);
	const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.waitForFunction(
		() =>
			document.querySelector(".conversation-wallpaper .chat-scene") &&
			getComputedStyle(document.querySelector(".conversation-wallpaper .chat-scene")).backgroundImage.includes(
				"blob:",
			),
	);
	await page.setViewportSize({ width: 360, height: 780 });
	await visitPage(page, `${server.url}/settings/appearance`);
	await button("Remove photo").click();
	await button("Remove photo").waitFor({ state: "detached" });
	assert.equal(await button("Black").getAttribute("aria-pressed"), "true");
	await button("Gradient").click();
	assert.match(await background(".chat-preview .chat-scene"), /linear-gradient/);
	await page.getByLabel("Horizon color").fill("#045467");
	await button("Reset appearance").click();
	await visitPage(page);
	assert.equal(await button("Black").getAttribute("aria-pressed"), "true");
	assert.equal(await button("Remove photo").count(), 0);
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

export async function checkLayout(page, server) {
	const button = (name) => page.getByRole("button", { name, exact: true });
	const url = `${server.url}/settings/extensions`;
	await page.setViewportSize({ width: 1280, height: 850 });
	const other = await page.context().newPage();
	try {
		await Promise.all([visitPage(page, url), other.goto(url)]);
		await other.getByText("Install from file").waitFor();
		await Promise.all([
			page.getByLabel("Plugin file").setInputFiles(fileURLToPath(new URL("./fixtures/board.html", import.meta.url))),
			other.getByLabel("Plugin file").setInputFiles({
				name: "notes.html",
				mimeType: "text/html",
				buffer: Buffer.from(
					'<!-- tome {"id":"notes","name":"Notes","views":["panel","widget"]} -->\n<p>Notes widget</p>',
				),
			}),
		]);
		await page.getByRole("switch", { name: "Enable Notes" }).waitFor();
		await other.getByRole("switch", { name: "Enable Focus board" }).waitFor();
	} finally {
		await collectPage(other);
		await other.close();
	}
	await visitPage(page);
	await button("Layout").click();
	await page.evaluate(() => {
		const save = Storage.prototype.setItem;
		Storage.prototype.setItem = function (key, value) {
			if (key === "tome.layout") {
				Storage.prototype.setItem = save;
				throw new DOMException("Full", "QuotaExceededError");
			}
			return save.call(this, key, value);
		};
	});
	await button("Panel on left").click();
	const storageFailed = page.getByText("This browser could not save the layout.");
	await storageFailed.waitFor();
	assert.equal(await button("Panel on left").getAttribute("aria-pressed"), "true");
	await button("Move Notes up").click();
	await storageFailed.waitFor({ state: "hidden" });
	await button("Move Notes down").click();
	await button("Move Notes up").click();
	await button("Pin Skills").click();
	await button("Move Chat files up").click();
	await button("Move Chat files up").click();
	await page.getByLabel("Layout name").fill("Writing");
	await button("Save layout").click();
	await button("Panel on right").click();
	await page.getByLabel("Layout name").fill("Writing");
	await button("Replace layout").click();
	assert.equal(await button("Apply Writing").count(), 1);
	await button("Panel on left").click();
	await page.getByLabel("Layout name").fill("Writing");
	await button("Replace layout").click();
	assert.equal(await button("Apply Writing").count(), 1);
	await button("Reset layout").click();
	await button("Apply Writing").click();
	await visitPage(page);
	await button("Unpin Skills").waitFor();
	assert.equal(await button("Panel on left").getAttribute("aria-pressed"), "true");
	await button("Close settings").click();
	await page.getByRole("region", { name: "Notes widget" }).waitFor();
	assert.equal(await page.locator('iframe[title$=" widget"]').first().getAttribute("title"), "Notes widget");
	await page.setViewportSize({ width: 390, height: 844 });
	await button("Open navigation").click();
	assert.equal(
		await page
			.getByRole("navigation", { name: "Mobile navigation" })
			.getByRole("button")
			.first()
			.getAttribute("aria-label"),
		"Files",
	);
	await visitPage(page, `${server.url}/settings/layout`);
	await button("Reset layout").click();
	assert.equal(await button("Panel on right").getAttribute("aria-pressed"), "true");
	await button("Delete Writing").click();
	for (const label of ["Chats", "Activity", "Chat files"]) {
		await button(`Unpin ${label}`).click();
	}
	await button("Open navigation").click();
	const nav = page.getByRole("navigation", { name: "Mobile navigation" });
	assert.deepEqual(await nav.getByRole("button").allTextContents(), ["More"]);
	await button("Collapse sidebar").click();
	await button("Reset layout").click();
	await visitPage(page, url);
	for (const label of ["Focus board", "Notes"]) {
		const row = page
			.locator("section")
			.filter({ has: page.getByRole("switch", { name: `Enable ${label}` }) })
			.last();
		await row.getByRole("button", { name: "Remove", exact: true }).click();
		await button("Remove plugin").click();
	}
}

export async function checkAppManagement({ page, server, offered, writeFile }) {
	await page.setViewportSize({ width: 1280, height: 900 });
	const settings = `${server.url}/settings/extensions`;
	await visitPage(page, settings);
	const section = page.getByRole("heading", { name: "Trusted host plugins" }).locator("..");
	const act = async (action, status) => {
		await section.getByRole("button", { name: action, exact: true }).click();
		await section.getByText(`word-count.ts · ${status}`, { exact: true }).waitFor();
	};
	await act("Install", "Active");
	assert.ok(server.runtime.extensionTools.includes("count_words"));
	await act("Disable", "Disabled");
	assert.ok(!server.runtime.extensionTools.includes("count_words"));
	await act("Enable", "Active");
	await writeFile(offered, 'export default {name:"counts-v2"}');
	await visitPage(page, settings);
	await section.getByRole("button", { name: "Update", exact: true }).click();
	await section.getByRole("button", { name: "Update", exact: true }).waitFor({ state: "hidden" });
	assert.ok(!server.runtime.extensionTools.includes("count_words"));
	await act("Remove", "Available");
	const offer = async (version) => {
		await writeFile(
			offered,
			"export default " +
				JSON.stringify({
					name: "counter",
					bundle: { apiVersion: 1, version },
					ui: { id: "counter", name: "Counter", views: ["panel"], html: `<p>Counter ${version}</p>` },
				}),
		);
		await visitPage(page, settings);
	};
	await offer("1");
	await act("Install", "Active · 1");
	const versions = section.getByText("Running versions", { exact: true });
	await versions.press("Enter");
	await section.getByText("Selected revision", { exact: true }).waitFor();
	const running = section.locator("dl code");
	const selected = await running.first().getAttribute("title");
	assert.match(selected, /^[a-f0-9]{64}$/);
	assert.equal(await running.nth(1).getAttribute("title"), selected);
	await versions.click();
	await section.getByText("Selected revision", { exact: true }).waitFor({ state: "hidden" });
	const viewer = await page.context().newPage();
	try {
		await viewer.goto(`${server.url}/panels/host/counter`);
		const panel = viewer.frameLocator('iframe[title="Counter panel"]');
		await panel.getByText("Counter 1").waitFor();
		const opened = await viewer.evaluate(() => performance.timeOrigin);
		await offer("2");
		const endpoint = `${server.url}/api/host-modules`;
		await page.route(endpoint, async (route) => {
			if (route.request().method() === "POST") {
				const headers = { "x-tome-token": server.token, "content-type": "application/json" };
				const [{ id, sourceRevision }] = await (await fetch(endpoint, { headers })).json();
				const result = await fetch(endpoint, {
					headers,
					method: "POST",
					body: JSON.stringify({ id, action: "update", sourceRevision }),
				});
				assert.ok(result.ok);
			}
			await route.continue();
		});
		const removal = page.waitForResponse((res) => res.url() === endpoint && res.request().method() === "POST");
		await section.getByRole("button", { name: "Remove", exact: true }).click();
		assert.equal((await removal).status(), 409);
		await page.unroute(endpoint);
		await section.getByText("word-count.ts · Active · 2", { exact: true }).waitFor();
		await panel.getByText("Counter 2").waitFor();
		await act("Restore 1", "Active · 1");
		await panel.getByText("Counter 1").waitFor();
		await section.getByText(/Update history · #8/).click();
		await section.getByText("#8 Restore 1", { exact: true }).waitFor();
		await act("Restore 2", "Active · 2");
		await panel.getByText("Counter 2").waitFor();
		await section.getByText("#9 Restore 2", { exact: true }).waitFor();
		await act("Disable", "Disabled · 2");
		await viewer.getByText("Panel unavailable").waitFor();
		await act("Enable", "Active · 2");
		await panel.getByText("Counter 2").waitFor();
		await act("Remove", "Available");
		await viewer.getByText("Panel unavailable").waitFor();
		assert.equal(await viewer.evaluate(() => performance.timeOrigin), opened);
	} finally {
		await viewer.close();
	}
	await visitPage(page, `${server.url}/projects`);
	await page.getByRole("button", { name: "New project", exact: true }).click();
	const projectName = page.getByLabel("Project name", { exact: true });
	const projectOptions = page.getByRole("dialog", { name: "New project" });
	assert.equal(await projectOptions.getByRole("checkbox").count(), 0);
	await projectOptions.getByText("Advanced", { exact: true }).click();
	const follow = projectOptions.getByRole("checkbox", { name: /Follow model and tool restrictions/ });
	assert.ok(await follow.isChecked());
	await projectOptions.getByText("Advanced", { exact: true }).click();
	const projectFolder = page.getByLabel("Project folder", { exact: true });
	await projectFolder.fill("draft");
	const choose = page.getByRole("button", { name: "Choose folder", exact: true });
	await choose.click();
	const picker = page.getByRole("region", { name: "Folders on the host" });
	const pick = (name) => picker.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
	await pick("Cancel");
	assert.equal(await projectFolder.inputValue(), "draft");
	const working = join(server.db.workspacesDir, "daily-notes");
	await mkdir(working, { recursive: true });
	await choose.click();
	await pick("Workspaces");
	await pick("daily-notes");
	await pick("Up one level");
	await pick("daily-notes");
	await pick("Use this folder");
	assert.equal(await projectFolder.inputValue(), working);
	assert.equal(await projectName.inputValue(), "daily-notes");
	await projectName.fill("Daily notes");
	await projectFolder.fill(`${working}/`);
	assert.equal(await projectName.inputValue(), "Daily notes");
	await page.getByRole("button", { name: "Create project", exact: true }).click();
	await page.waitForURL("**/projects/*");
	const project = await server.db.getAgent(new URL(page.url()).pathname.split("/").at(-1));
	assert.equal(project.name, "Daily notes");
	assert.equal(project.defaults?.parentId, "agent-tome");
	assert.equal(project.workspaceDir, working);
	const parent = await server.db.getAgent(project.defaults.parentId);
	await page.getByText("Project defaults", { exact: true }).click();
	await page
		.getByRole("region", { name: "Project defaults" })
		.getByText(`Restricted by ${parent.name}`, { exact: true })
		.waitFor();
	const change = await fetch(`${server.url}/api/agents/${parent.id}/tools`, {
		method: "PATCH",
		headers: { "x-tome-token": server.token, "content-type": "application/json" },
		body: JSON.stringify({ write: false }),
	});
	assert.ok(change.ok);
	try {
		await page.getByRole("button", { name: "Project settings", exact: true }).click();
		await page.getByLabel("Project instructions", { exact: true }).waitFor();
		assert.equal(await page.getByText("Profile color", { exact: true }).isVisible(), false);
		await page.getByRole("button", { name: "Manage tools" }).click();
		const tools = page.getByRole("dialog", { name: "Tool access" });
		await tools.getByText("Restricted", { exact: true }).first().waitFor();
		const write = tools.getByRole("switch", { name: "Write files", exact: true });
		assert.equal(await write.isDisabled(), true);
		assert.equal(await write.getAttribute("aria-checked"), "false");
		await tools.getByRole("button", { name: "Cancel" }).click();
	} finally {
		await server.db.updateAgent(parent.id, { enabledTools: parent.enabledTools });
	}
	await visitPage(page, `${server.url}/projects/${project.id}`);
	await page.getByRole("button", { name: "New chat in Daily notes", exact: true }).click();
	await page.waitForURL("**/channel/*");
	const chatId = new URL(page.url()).pathname.split("/").at(-1);
	assert.equal((await server.db.getChannel(chatId)).agentId, project.id);
	await page.getByPlaceholder("Ask tome anything…").waitFor();
	assert.equal(await page.getByTitle("Rename conversation").textContent(), "Untitled chat");
	await page.locator('button[aria-current="page"]').filter({ hasText: "Untitled chat" }).first().waitFor();
	await page.getByRole("button", { name: "Back to Daily notes project", exact: true }).click();
	await page.getByRole("region", { name: "Project conversations" }).getByRole("button").first().click();
	await page.waitForURL(`${server.url}/channel/${chatId}`);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole("button", { name: "Back to Daily notes project", exact: true }).click();
	await page.getByRole("heading", { name: "Daily notes", exact: true }).waitFor();
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
}

export async function checkMinimalHost(page, dataDir, faux) {
	const server = await createTomeServer({
		port: 0,
		dataDir,
		webDistDir,
		disabledApps: ["skills", "connections", "computer", "execution", "projects", "attachments", "tools"],
	});
	try {
		server.auth.models.setProvider(faux.provider);
		await server.db.updateSettings({
			defaultProvider: "browser-fixture",
			defaultModel: "reasoning",
			onboardingCompleted: true,
		});
		await visitPage(page, server.url);
		const input = page.getByLabel("Message", { exact: true });
		await input.waitFor();
		await page.getByRole("group", { name: "Message input", exact: true }).waitFor();
		for (const name of ["Choose project", "Attach files"])
			assert.equal(await page.getByRole("button", { name, exact: true }).count(), 0);
		await input.fill("/");
		const menu = page.getByRole("listbox", { name: "Commands and skills" });
		await menu.waitFor();
		assert.doesNotMatch((await menu.textContent()) ?? "", /\/(?:mcp|tools|skills)\b/);
		await input.press("Escape");
		await page.keyboard.press("Control+k");
		const search = page.getByRole("combobox", { name: /Search commands/ });
		await search.fill("Skills");
		await page
			.getByRole("status")
			.filter({ hasText: /^No matches$/ })
			.waitFor();
		assert.equal(await page.getByRole("listbox", { name: "Search results" }).getByRole("option").count(), 0);
		await page.keyboard.press("Escape");
		await visitPage(page, `${server.url}/agent`);
		await page.getByText("tome", { exact: true }).first().waitFor();
		assert.equal(await page.getByRole("button", { name: "New project" }).count(), 0);
		const chat = await server.runtime.createChannel({ agentId: "agent-tome" });
		await visitPage(page, `${server.url}/channel/${chat.id}`);
		await input.waitFor();
		assert.equal(await page.getByRole("button", { name: "Computer", exact: true }).count(), 0);
		faux.setResponses([fauxAssistantMessage("Minimal chat works.")]);
		await input.fill("Hello");
		await input.press("Enter");
		await page
			.locator("[data-reply-prose]")
			.getByText("Minimal chat works.", { exact: true })
			.waitFor({ timeout: 7000 });
		await visitPage(page, "about:blank");
	} finally {
		await server.close();
	}
}
