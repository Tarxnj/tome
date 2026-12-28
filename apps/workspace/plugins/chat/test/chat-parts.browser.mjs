import { workspaceModules } from "../../../test/browser/workspace-modules.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxThinking, fauxToolCall } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

function moduleSource(primary) {
	return `export default function({ React }) {
  const el = React.createElement;
  function marker(slot, label, value) {
    return el("span", {
      "data-chat-part": slot, "data-label": label, "data-value": JSON.stringify(value),
      "data-author": value.author, "data-text": value.text,
      "data-streaming": value.streaming === undefined ? undefined : String(value.streaming),
      "data-phase": value.phase, "data-call": value.tool?.id
    }, label);
  }
  const part = (slot, label, order = 0) => ({ slot, order, render: value => marker(slot, label, value) });
  const parts = ["Message", "ToolCall", "Steps", "ReplyStatus"].map(slot =>
    part(slot, ${primary ? '"Primary"' : '"Addition"'}));
  ${primary ? 'parts.push(part("Message", "Second"), part("Message", "Last", 5));' : 'parts.push(part("Message", "First", -5));'}
  parts.push({ slot: "SettingsRow", render(value) {
    if (value.destination !== "appearance") return null;
    return ${primary ? 'marker("SettingsRow", "Primary", { destination: value.destination, active: value.active })' : 'el("button", { type: "button", onClick: value.open }, "Open appearance from addition")'};
  }});
  parts.push({ slot: "Setting", render(value) {
    if (value.field !== "conversationView") return null;
    return ${primary ? 'marker("Setting", "Primary", { field: value.field, value: value.value, saving: value.saving })' : 'el("button", { type: "button", disabled: value.saving, onClick: () => value.onChange(!value.value) }, "Toggle spacing from addition")'};
  }});
  return { parts${
		primary
			? `,
    Message: ({ children, author }) => el("div", { "data-primary-message": author }, children),
    ToolCall: ({ children }) => el("div", { "data-primary-tool": "" }, children),
    ReplyStatus: ({ children, phase }) => el("span", { "data-primary-status": phase }, children)`
			: ""
  } };
}`;
}

export async function checkChatParts({ page, server }) {
	const visit = (path) => visitPage(page, server.url + path);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const part = (slot, scope = page) => scope.locator(`[data-chat-part="${slot}"]`);
	const value = async (node) => JSON.parse(await node.getAttribute("data-value"));
	const order = async (nodes, labels) => {
		await nodes.nth(labels.length - 1).waitFor();
		assert.deepEqual(await nodes.allTextContents(), labels);
	};
	const { upload, accept, install } = workspaceModules(page);
	await visit("/settings/extensions");
	await upload("zulu-chat", moduleSource(true));
	await accept.click();
	await accept.waitFor({ state: "hidden" });
	await install("alfa-chat", moduleSource(false));
	await page.getByRole("checkbox", { name: "Enable alfa-chat.mjs" }).waitFor();
	await visit("/settings/preferences");
	const spacing = page.getByRole("switch", { name: "Compact spacing", exact: true });
	const compact = await spacing.isChecked();
	await button("Toggle spacing from addition").click();
	await page.waitForFunction(
		(checked) =>
			document.querySelector('[role="switch"][aria-label="Compact spacing"]')?.getAttribute("aria-checked") ===
			String(checked),
		!compact,
	);
	assert.equal((await server.db.getSettings()).conversationView, compact ? "detailed" : "compact");
	assert.equal((await value(part("Setting"))).value, !compact);
	await button("Toggle spacing from addition").click();
	await page.waitForFunction(
		(checked) =>
			document.querySelector('[role="switch"][aria-label="Compact spacing"]')?.getAttribute("aria-checked") ===
			String(checked),
		compact,
	);
	assert.equal((await value(part("SettingsRow"))).destination, "appearance");
	await button("Open appearance from addition").click();
	await page.waitForURL("**/settings/appearance");
	await page.getByLabel("Theme name", { exact: true }).waitFor();

	const model = fauxProvider({
		provider: "chat-parts",
		models: [{ id: "reader", name: "Reader", reasoning: true }],
		tokensPerSecond: 20,
		tokenSize: { min: 2, max: 2 },
	});
	server.auth.models.setProvider(model.provider);
	const chat = await server.runtime.createChannel({
		agentId: "agent-tome",
		provider: "chat-parts",
		modelId: "reader",
		approvalMode: "auto_approve",
	});
	const agent = await server.db.getAgent(chat.agentId);
	const prompt = "Write and read my note.";
	const answer = "The note is ready for review.";
	const content = "Workspace parts checked.";
	const path = "parts-note.md";
	const code = `await tools.write({ path: ${JSON.stringify(path)}, content: ${JSON.stringify(content)} }); return await tools.read({ path: ${JSON.stringify(path)} });`;
	const start = Promise.withResolvers();
	const finish = Promise.withResolvers();
	model.setResponses([
		async () => {
			await start.promise;
			return fauxAssistantMessage(
				[
					fauxThinking("Checking the note and preserving the requested text before preparing the final review."),
					fauxToolCall("codemode", { code }, { id: "note-script" }),
				],
				{ stopReason: "toolUse" },
			);
		},
		async () => {
			await finish.promise;
			return fauxAssistantMessage(answer);
		},
	]);
	const messageOrder = ["First", "Primary", "Second", "Addition", "Last"];
	const steps = page.getByRole("region", { name: "Conversation steps" });
	const input = page.getByLabel("Message", { exact: true });
	const savedCall = () => part("ToolCall", steps).and(page.locator('[data-label="Primary"][data-call="note-script"]'));
	const checkTool = async () => {
		const data = await value(savedCall());
		assert.equal(data.tool.id, "note-script");
		assert.equal(data.tool.name, "codemode");
		assert.equal(data.tool.status, "done");
		assert.deepEqual(data.tool.arguments, { code });
		assert.match(data.tool.result, /Workspace parts checked/);
		assert.deepEqual(
			data.steps.map((step) => [step.name, step.status, step.parentCallId]),
			[
				["write", "done", "note-script"],
				["read", "done", "note-script"],
			],
		);
		for (const step of data.steps) assert.equal(step.arguments.path, path);
		assert.deepEqual(
			await value(part("ToolCall", steps).and(page.locator('[data-label="Addition"][data-call="note-script"]'))),
			data,
		);
	};
	try {
		await visit(`/channel/${chat.id}`);
		await input.fill(prompt);
		await input.press("Enter");
		const waiting = part("ReplyStatus").and(page.locator('[data-phase="waiting"]'));
		await order(waiting, ["Primary", "Addition"]);
		assert.ok(Number.isFinite((await value(waiting.first())).seconds));
		const user = part("Message").and(page.locator('[data-author="user"]'));
		await order(user, messageOrder);
		assert.deepEqual(await value(user.first()), { author: "user", text: prompt, streaming: false });
		await page.locator('[data-primary-message="user"]').getByText(prompt, { exact: true }).waitFor();
		await button("Show steps").click();
		await order(part("Steps", steps), ["Primary", "Addition"]);
		const initial = await value(part("Steps", steps).first());
		assert.equal(initial.channelId, chat.id);
		assert.equal(initial.active, true);
		assert.equal(typeof initial.replyId, "string");
		assert.deepEqual(await value(part("Steps", steps).last()), initial);
		start.resolve();
		const thinking = part("ReplyStatus", steps).and(page.locator('[data-phase="summary"]'));
		await order(thinking, ["Primary", "Addition"]);
		await steps.locator('[data-primary-status="summary"]').getByRole("status").waitFor();
		await page.waitForFunction(() => {
			const node = document.querySelector(
				'[aria-label="Conversation steps"] [data-chat-part="ToolCall"][data-label="Primary"][data-call="note-script"]',
			);
			return node && JSON.parse(node.dataset.value).tool.status === "done";
		});
		await order(part("ToolCall", steps).and(page.locator('[data-call="note-script"]')), ["Primary", "Addition"]);
		await checkTool();
		assert.equal(await readFile(join(agent.workspaceDir, path), "utf8"), content);
		finish.resolve();
		const live = part("Message").and(page.locator('[data-author="assistant"][data-streaming="true"]'));
		await live.first().waitFor();
		const text = (await value(live.first())).text;
		assert.ok(text.length > 0 && answer.startsWith(text));
		const saved = part("Message").and(
			page.locator(`[data-author="assistant"][data-streaming="false"][data-text="${answer}"]`),
		);
		await order(saved, messageOrder);
		await page.locator('[data-primary-message="assistant"]').getByText(answer, { exact: true }).waitFor();
		await page.waitForFunction(() => {
			const node = document.querySelector('[data-chat-part="Steps"][data-label="Primary"]');
			return node && !JSON.parse(node.dataset.value).active;
		});
		const detail = await server.runtime.getChannelDetail(chat.id);
		assert.equal((await value(part("Steps", steps).first())).replyId, detail.messages.at(-1).id);
		await order(part("ReplyStatus", steps).and(page.locator('[data-phase="finished"]')), ["Primary", "Addition"]);
		await button("Close steps panel").click();
		await button("Quote reply").click();
		assert.equal(await input.inputValue(), `> ${answer}\n\n`);
		await visitPage(page);
		await order(saved, messageOrder);
		assert.equal(await input.inputValue(), `> ${answer}\n\n`);
		await button("Show steps").click();
		await part("Steps", steps).first().waitFor();
		await checkTool();
		await steps.getByRole("button", { name: "Ran Code Mode", exact: true }).click();
		await steps
			.getByRole("button", { name: `Open ${path} in Files`, exact: true })
			.first()
			.click();
		await page.getByRole("region", { name: "File contents" }).getByText(content, { exact: true }).waitFor();
	} finally {
		start.resolve();
		finish.resolve();
	}
}
