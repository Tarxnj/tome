import { selectPanel, visitPage } from "../../../test/browser/browser-host.mjs";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { defineExtension, defineTool } from "@tome/agent";
import { Type, fauxProvider, fauxAssistantMessage, fauxToolCall } from "@tome/ai";

async function checkCommandResults({ page, server, faux }) {
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	await page.setViewportSize({ width: 1300, height: 860 });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	const run = (command, id) =>
		fauxAssistantMessage([fauxToolCall("bash", { command }, { id })], { stopReason: "toolUse" });
	faux.setResponses([
		run('i=0; while [ "$i" -lt 40 ]; do echo "check-$i"; i=$((i + 1)); done; exit 7', "failure"),
		run("echo done", "later"),
		fauxAssistantMessage("All checks passed."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Run both commands." });
	await page.getByText("All checks passed.", { exact: true }).first().waitFor();
	assert.equal(await page.getByRole("button", { name: "Close computer panel" }).count(), 0);
	await page.setViewportSize({ width: 390, height: 844 });
	const failed = page.locator(".tool-header").filter({ hasText: "Failed · Exit 7" });
	await failed.getByText("Failed · Exit 7", { exact: true }).waitFor();
	const output = page
		.getByRole("region", { name: "Command output" })
		.filter({ hasText: "check-39" })
		.locator("pre")
		.first();
	const label = failed.getByRole("button").first().locator("span").first();
	await label.waitFor();
	assert.ok(await label.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), "The command label stays readable");
	if (!(await output.isVisible())) await failed.click();
	await output.waitFor();
	await output.evaluate((node) => (node.scrollTop = node.scrollHeight));
	assert.ok(await output.evaluate((node) => node.scrollTop > 0));
	await output.evaluate((node) => (node.scrollTop = 0));
	assert.match(await output.textContent(), /check-0\s+check-1/);
	const finished = page.locator(".tool-header").filter({ hasText: "Ran command" });
	await finished.waitFor();
	assert.equal(await finished.getByText("Exit 0").count(), 0);
	await finished.click();
	await finished.getByText("Exit 0", { exact: true }).waitFor();
	assert.equal(
		await finished.getByText("echo done", { exact: true }).count(),
		0,
		"Show the command once in the open card",
	);
	await page.locator("code").filter({ hasText: "echo done" }).locator("span[style]").first().waitFor();
	await page.getByRole("button", { name: "Computer", exact: true }).click();
	const activity = page.getByRole("complementary", { name: "Workspace" }).getByRole("button", { name: /^Activity/ });
	await activity.waitFor();
	assert.equal(await activity.getAttribute("aria-pressed"), "true");
	await page.getByRole("button", { name: "Close computer panel" }).click();
	await visitPage(page);
	await failed.getByText("Failed · Exit 7", { exact: true }).waitFor();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
}

async function checkFileDrafts(page, server, agent) {
	const provider = fauxProvider({
		provider: "file-drafts",
		models: [{ id: "writer", name: "Writer" }],
		tokenSize: { min: 2, max: 2 },
		tokensPerSecond: 30,
	});
	server.auth.models.setProvider(provider.provider);
	const chat = await server.runtime.createChannel({
		agentId: agent.id,
		provider: "file-drafts",
		modelId: "writer",
		approvalMode: "auto_approve",
	});
	const path = "draft-example.ts";
	const file = join(agent.workspaceDir, path);
	const heading = "const step = 1;";
	const content = `${heading}\n${"// This is the first draft.\n".repeat(10)}`;
	const newText = `const step = 2;\n${"// This is the revised draft.\n".repeat(10)}`;
	const call = (name, args) =>
		fauxAssistantMessage([fauxToolCall(name, { path, ...args }, { id: `draft-${name}` })], { stopReason: "toolUse" });
	provider.setResponses([
		call("write", { content }),
		call("edit", { edits: [{ oldText: heading, newText }] }),
		call("read", { offset: 2, limit: 3 }),
		fauxAssistantMessage("Revision saved."),
	]);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	await server.runtime.sendMessage(chat.id, { content: "Write, revise and read the file." });
	const draft = page.getByRole("region", { name: "Draft changes" });
	await draft
		.getByText(/first draft/)
		.first()
		.waitFor();
	await draft.locator("span[style]").first().waitFor({ timeout: 1200 });
	await assert.rejects(readFile(file), { code: "ENOENT" });
	await draft
		.getByText(/revised draft/)
		.first()
		.waitFor();
	assert.equal(await readFile(file, "utf8"), content);
	await draft.locator("span[style]").filter({ hasText: "const" }).first().waitFor({ timeout: 1200 });
	assert.ok((await draft.textContent()).includes(heading));
	await page.getByText("Revision saved.", { exact: true }).first().waitFor();
	assert.equal(await draft.count(), 0);
	assert.equal(await readFile(file, "utf8"), content.replace(heading, newText));
	const range = page.locator(".tool-header").filter({ hasText: path }).filter({ hasText: "Lines 2–4" }).first();
	await range.locator("button[aria-expanded]").click();
	const result = page.locator("pre").filter({ hasText: "revised draft" }).last();
	await result.locator("span[style]").first().waitFor();
	assert.equal(
		await page.locator(".activity-line").filter({ has: range }).locator(".tool-output pre").count(),
		1,
		"The requested range is already in the read header",
	);
	assert.ok((await result.textContent()).includes("// This is the revised draft."));
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
}

async function checkEmbeddedDraft(page, server, agent) {
	const provider = fauxProvider({
		provider: "embedded-drafts",
		models: [{ id: "writer", name: "Writer" }],
		tokenSize: { min: 20, max: 20 },
		tokensPerSecond: 150,
	});
	server.auth.models.setProvider(provider.provider);
	const chat = await server.runtime.createChannel({
		agentId: agent.id,
		provider: "embedded-drafts",
		modelId: "writer",
		approvalMode: "auto_approve",
	});
	const path = "colors.htm";
	const content = [
		"<style>",
		"/* pad */\n".repeat(125),
		".hero { display: grid; margin: 10px; }\n".repeat(24),
		"</style><script>",
		"// pad\n".repeat(180),
		"console.log(window.innerWidth);\n".repeat(30),
		"</script>",
	].join("\n");
	provider.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path, content }, { id: "colors" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Colors saved."),
	]);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	await server.runtime.sendMessage(chat.id, { content: "Style the page and log its width." });
	for (const token of ["display", "console"]) {
		await page.waitForFunction((value) => {
			const node = document.querySelector('[aria-label="Draft changes"]');
			if (!node || node.textContent.includes("<style>") || node.textContent.includes("<script>")) return false;
			const parts = Array.from(node.querySelectorAll("span[style]"));
			return (
				parts.some((part) => part.textContent.includes(value)) &&
				new Set(parts.map((part) => getComputedStyle(part).color)).size > 1
			);
		}, token);
		await assert.rejects(readFile(join(agent.workspaceDir, path)), { code: "ENOENT" });
	}
	await page.getByText("Colors saved.", { exact: true }).first().waitFor();
	assert.equal(await readFile(join(agent.workspaceDir, path), "utf8"), content);
}

export async function checkToolProgressAndCode({ page, server, faux }) {
	const agentId = "agent-tome";
	const agent = await server.db.getAgent(agentId);
	const allow = Promise.withResolvers();
	const output = Promise.withResolvers();
	const resume = Promise.withResolvers();
	const progress = JSON.stringify({ step: "Checking the introduction", sample: "<b>Hello</b>" });
	const tool = defineTool({
		name: "inspect_outline",
		description: "Count sections in a sample outline.",
		parameters: Type.Object({}),
		outputLimits: { maxLines: 1, retain: "tail" },
		async execute(_args, api) {
			await output.promise;
			api.output(`lead\n${progress}`);
			await resume.promise;
			return {
				output: [{ type: "text", text: "Found two sections." }],
				details: { view: { count: 2 }, privateNote: "not for the card" },
			};
		},
	});
	const html =
		'<output></output><script>document.querySelector("output").textContent=JSON.stringify(tome.calls)</script>';
	const extension = defineExtension({
		name: "outline",
		toolView: { id: "outline", name: "Outline", tool: tool.name, card: html, pane: html },
		tools: [tool],
		hooks: {
			async beforeTool(call) {
				if (call.name === tool.name) await allow.promise;
				return { kind: "allow" };
			},
		},
	});
	server.runtime.reloadExtensions([extension]);
	const card = page.frameLocator('iframe[title="Outline card"]');
	const pane = page.frameLocator('iframe[title="Outline session"]');
	// The scripted replies call the extension and send_file directly, outside Code Mode.
	await server.db.updateAgent(agentId, {
		enabledTools: [...agent.enabledTools.filter((name) => name !== "codemode"), tool.name],
	});
	const code = 'const sectionCount = 2;\nconst example = "<b>Title</b>";';
	await writeFile(join(agent.workspaceDir, "outline.ts"), code);
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const ended = Promise.withResolvers();
	const captured = Promise.withResolvers();
	const preparing = Promise.withResolvers();
	const watchTool = (socket) => {
		if (new URL(socket.url()).pathname !== "/ws/events") return;
		socket.on("framereceived", ({ payload }) => {
			const { event } = JSON.parse(String(payload));
			if (!event) return;
			if (event.type === "stream.tool_preparing" && event.toolCall.id === "outline-progress") preparing.resolve();
			if (event.type === "stream.tool_end" && event.toolCall.id === "outline-progress")
				ended.resolve(event.toolCall);
		});
	};
	page.on("websocket", watchTool);
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	// Deliver the turn's transcript after its first live tool event.
	const route = `**/api/channels/${chat.id}?history=page`;
	const holdTurn = async (request) => {
		const response = await request.fetch();
		if ((await response.json()).streaming.active) {
			captured.resolve();
			await preparing.promise;
		}
		await request.fulfill({ response });
	};
	await page.route(route, holdTurn);
	const finished = "The outline has two sections.";
	faux.setResponses([
		async () => {
			await captured.promise;
			return fauxAssistantMessage([fauxToolCall(tool.name, {}, { id: "outline-progress" })]);
		},
		fauxAssistantMessage(
			finished +
				"\n\n$$x^2 + 1$$\n\n```typescript\n" +
				code +
				"\n```\n\n```cpp\nint main() { return 42; }\n```\n\n```emacs-lisp\n(defun square (x) (* x x))\n```",
		),
	]);
	try {
		await server.runtime.sendMessage(chat.id, { content: "Check the outline and show its source." });
		await page
			.locator('[data-chat-message="user"]')
			.filter({ hasText: "Check the outline" })
			.waitFor({ timeout: 4000 });
		const step = page.locator(".tool-header").filter({ hasText: "Inspect outline" });
		await step.waitFor({ timeout: 4000 });
		assert.equal(await step.count(), 1);
		await step.getByText("Preparing", { exact: true }).waitFor({ timeout: 2500 });
		assert.equal(await step.getByText("Running", { exact: true }).count(), 0);
		allow.resolve();
		await step.getByText("Running", { exact: true }).waitFor({ timeout: 2500 });
		await card.getByText('[{"status":"running","value":null}]', { exact: true }).waitFor({ timeout: 5000 });
		assert.equal(await page.locator('iframe[title="Outline card"]').getAttribute("sandbox"), "allow-scripts");
		assert.equal(await page.getByText(progress, { exact: true }).count(), 0);
		assert.equal(await server.runtime.isChannelRunning(chat.id), true);
		output.resolve();
		await page.getByText(progress, { exact: true }).waitFor({ timeout: 2500 });
		const result = page.locator("pre").filter({ hasText: "Checking the introduction" });
		const inspectProgress = async () => {
			await step.click();
			await result.locator("span[style]").first().waitFor();
			await page.getByText("Partial output · 1 line omitted (5 B)", { exact: true }).waitFor();
			assert.equal(await result.textContent(), progress);
			assert.equal(await result.locator("b").count(), 0);
		};
		await inspectProgress();
		await visitPage(page);
		await inspectProgress();
		assert.equal(await server.runtime.isChannelRunning(chat.id), true);
	} finally {
		captured.resolve();
		preparing.resolve();
		await page.unroute(route, holdTurn);
		allow.resolve();
		output.resolve();
		resume.resolve();
	}
	await page.getByText(finished, { exact: true }).first().waitFor();
	const event = await Promise.race([ended.promise, page.waitForTimeout(5000).then(() => undefined)]);
	assert.equal(event?.result, progress);
	page.off("websocket", watchTool);
	const formula = page.locator("[data-reply-prose] .katex").first();
	await formula.waitFor({ timeout: 5000 });
	assert.match(await formula.evaluate((element) => getComputedStyle(element).fontFamily), /KaTeX_Main/);
	const block = page.locator('[data-streamdown="code-block"]');
	await block.getByText("const", { exact: true }).first().waitFor();
	for (const snippet of ["const", "int main()", "(defun square"]) {
		await block.filter({ hasText: snippet }).locator("code span[style]").first().waitFor({ timeout: 5000 });
	}
	await visitPage(page);
	await page.getByText(finished, { exact: true }).first().waitFor();
	await page.locator(".tool-header").filter({ hasText: "Inspect outline" }).first().click();
	await page.getByText("Found two sections.", { exact: true }).first().waitFor();
	const shown = '[{"status":"done","value":{"count":2}}]';
	await card.getByText(shown, { exact: true }).waitFor({ timeout: 5000 });
	const input = page.getByLabel("Message", { exact: true });
	await input.fill("/view-outline");
	await input.press("Enter");
	await pane.getByText(shown, { exact: true }).waitFor({ timeout: 5000 });
	await page.setViewportSize({ width: 390, height: 844 });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	await page.getByRole("button", { name: "Outline", exact: true }).waitFor();
	server.runtime.reloadExtensions([]);
	await page.locator('iframe[title="Outline session"]').waitFor({ state: "detached", timeout: 5000 });
	await page.locator('iframe[title="Outline card"]').waitFor({ state: "detached", timeout: 5000 });
	await page.getByText("Found two sections.", { exact: true }).first().waitFor();
	server.runtime.reloadExtensions([extension]);
	await card.getByText(shown, { exact: true }).waitFor({ timeout: 5000 });
	await page.getByRole("button", { name: "Open Outline", exact: true }).click();
	await pane.getByText(shown, { exact: true }).waitFor({ timeout: 5000 });
	await page.getByRole("button", { name: "Close outline panel" }).click();
	await page.setViewportSize({ width: 1300, height: 860 });
	await page.getByRole("button", { name: "Computer", exact: true }).click();
	await selectPanel(page, "Files");
	await page.getByRole("button", { name: /outline\.ts/ }).click();
	const preview = page.getByRole("region", { name: "File contents" });
	await preview.getByText("const", { exact: true }).first().waitFor();
	assert.equal(await preview.textContent(), code);
	assert.equal(await preview.locator("b").count(), 0);
	const colors = await preview
		.locator("span[style]")
		.evaluateAll((nodes) => new Set(nodes.map((n) => getComputedStyle(n).color)).size);
	assert.ok(colors > 1);
	const copy = page.getByRole("button", { name: "Copy file contents" });
	await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.url });
	await copy.click();
	await copy.getByText("Copied", { exact: true }).waitFor();
	assert.equal(await page.evaluate(() => navigator.clipboard.readText()), code);
	await page.evaluate(() => {
		Object.defineProperty(navigator.clipboard, "writeText", {
			configurable: true,
			value: () => Promise.reject(new DOMException("Clipboard unavailable", "NotAllowedError")),
		});
	});
	await copy.click();
	await copy.getByText("Could not copy", { exact: true }).waitFor();
	const revised = code.replace("sectionCount = 2", "pageCount = 3");
	await page.getByRole("button", { name: "Edit file", exact: true }).click();
	await page.getByLabel("File text").fill(revised);
	await page.getByRole("button", { name: "Save file", exact: true }).click();
	await preview.getByText("pageCount", { exact: true }).first().waitFor();
	assert.equal(await preview.textContent(), revised);
	assert.equal(await preview.getByText("sectionCount", { exact: true }).count(), 0);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("send_file", { path: "outline.ts" }, { id: "download-outline" })]),
		fauxAssistantMessage("The source file is attached."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Share the outline source file." });
	await page.getByText("The source file is attached.", { exact: true }).first().waitFor();
	await visitPage(page);
	const saveCopy = async (filename, expected) => {
		const panel = page.getByRole("complementary", { name: "Document preview" });
		const [download, response] = await Promise.all([
			page.waitForEvent("download"),
			page.waitForResponse((response) => /\/api\/attachments\/[^/]+$/.test(response.url())),
			panel.getByRole("button", { name: `Download ${filename}`, exact: true }).click(),
		]);
		assert.equal(download.suggestedFilename(), filename);
		assert.equal(await readFile(await download.path(), "utf8"), expected);
		assert.match(response.headers()["content-disposition"], /attachment/);
	};
	await page.getByRole("button", { name: "Preview outline.ts" }).click();
	await saveCopy("outline.ts", revised);
	await page.getByRole("button", { name: "Close preview" }).click();
	const content = "<main><h1>Project summary</h1><details><summary>Budget</summary>$42</details></main>";
	const path = "summary.html";
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path, content }, { id: "write-summary" })]),
		fauxAssistantMessage([fauxToolCall("send_file", { path }, { id: "share-summary" })]),
		fauxAssistantMessage("I attached your summary."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Make a summary page and share it." });
	await page.getByText("I attached your summary.", { exact: true }).first().waitFor();
	await visitPage(page);
	await page.getByRole("button", { name: "Preview summary.html", exact: true }).click();
	const frame = page.frameLocator('iframe[title="Preview summary.html"]');
	await frame.getByText("Budget").click();
	await frame.getByText("$42").waitFor();
	await saveCopy(path, content);
	await page.keyboard.press("Escape");
	await checkCommandResults({ page, server, faux });
	await checkFileDrafts(page, server, agent);
	await checkEmbeddedDraft(page, server, agent);
	await server.db.updateAgent(agentId, { enabledTools: ["read"] });
	const limited = await server.runtime.createChannel({ agentId });
	await visitPage(page, `${server.url}/channel/${limited.id}`);
	await page.getByRole("button", { name: "Help me plan my priorities for today" }).waitFor();
	assert.equal(await page.getByRole("button", { name: /summarize this folder|summarize a web page/i }).count(), 0);
	assert.equal(await page.getByRole("button", { name: /^Subagents \d+$/ }).count(), 0);
	await page.getByRole("button", { name: "Conversation details" }).click();
	assert.equal(await page.getByRole("button", { name: "Show subagents" }).count(), 0);
}
