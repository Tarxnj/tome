import { checkRemoteTask } from "../../plugins/a2a/test/remote-task.browser.mjs";
import assert from "node:assert/strict";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall } from "@tome/ai";
import { chromium } from "playwright-core";
import { checkThreads } from "../../plugins/subagents/test/threads.browser.mjs";
import { checkFirstRun } from "../../plugins/home/test/first-run.browser.mjs";
import { checkLiveComputer } from "../../plugins/computer/test/computer.browser.mjs";
import { checkMessageInput } from "../../plugins/chat/test/message-input.browser.mjs";
import { checkDataSettings } from "../../plugins/backups/test/data-settings.browser.mjs";
import { checkWorkspaceActions } from "../../plugins/workspace/test/workspace-actions.browser.mjs";
import { checkWorkspace } from "./workspace-browser.mjs";
import { checkCustomization } from "../../plugins/appearance/test/customization.browser.mjs";
import { checkThemes } from "../../plugins/appearance/test/themes.browser.mjs";
import {
	checkHostViews,
	checkMinimalHost,
	checkAppManagement,
	checkLocalWorkspace,
	checkLayout,
	checkPreview,
	checkUiExtensions,
	checkWallpaper,
} from "../../plugins/extension-manager/test/extensions.browser.mjs";
import { checkWorkspaceOptions, checkCommandPalette } from "../../plugins/workspace/test/workspace-options.browser.mjs";
import { checkBranches } from "../../plugins/chat/test/chat-branches.browser.mjs";
import { checkFileDiff } from "../../plugins/coding/test/file-diff.browser.mjs";
import { checkScriptSteps } from "../../plugins/tools/test/script-steps.browser.mjs";
import { checkToolProgressAndCode } from "../../plugins/tools/test/tool-progress-and-code.browser.mjs";
import { collectPage, chromiumPath, createTomeServer, visitPage, webDistDir } from "./browser-host.mjs";

const dir = await mkdtemp(join(tmpdir(), "tome-browser-"));
let server;
let browser;
let closing;
const cleanup = () => (closing ??= closeTest());
process.once("SIGINT", () => void cleanup().finally(() => process.exit(130)));
process.once("SIGTERM", () => void cleanup().finally(() => process.exit(143)));
try {
	// A tone followed by silence exercises actual microphone capture and utterance detection.
	const rate = 16000;
	const audio = Buffer.alloc(44 + rate * 6);
	audio.write("RIFF");
	audio.writeUInt32LE(audio.length - 8, 4);
	audio.write("WAVEfmt ", 8);
	audio.writeUInt32LE(16, 16);
	audio.writeUInt16LE(1, 20);
	audio.writeUInt16LE(1, 22);
	audio.writeUInt32LE(rate, 24);
	audio.writeUInt32LE(rate * 2, 28);
	audio.writeUInt16LE(2, 32);
	audio.writeUInt16LE(16, 34);
	audio.write("data", 36);
	audio.writeUInt32LE(audio.length - 44, 40);
	for (let i = rate / 2; i < rate * 1.5; i++)
		audio.writeInt16LE(Math.round(10000 * Math.sin((2 * Math.PI * 330 * i) / rate)), 44 + i * 2);
	const wav = join(dir, "microphone.wav");
	await writeFile(wav, audio);
	await writeFile(join(dir, "appearance.css"), ":root { --workspace-accent: #265995; }");
	let transcriptions = 0;
	const offered = join(dir, "word-count.ts");
	await copyFile(new URL("../../examples/word-count.mjs", import.meta.url), offered);
	process.env.TOME_MACHINES = "studio";
	server = await createTomeServer({
		offeredExtensions: [offered],
		port: 0,
		dataDir: dir,
		useLock: false,
		webDistDir,
		voice: {
			label: "Fixture speech",
			async transcribe(sample) {
				assert.equal(sample.type, "audio/wav");
				assert.ok(sample.size > 10000);
				transcriptions++;
				return "Read my project label.";
			},
		},
	});
	const faux = fauxProvider({
		provider: "browser-fixture",
		models: [{ id: "reasoning", name: "Studio Reasoning", reasoning: true }],
	});
	server.auth.models.setProvider(faux.provider);
	await server.db.updateSettings({
		defaultProvider: "browser-fixture",
		defaultModel: "reasoning",
		onboardingCompleted: true,
	});
	const initialProfile = await server.db.getAgent("agent-tome");
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("codemode", { code: "return 6 * 7" }, { id: "calculate" })]),
		fauxAssistantMessage("The answer is 42."),
		fauxAssistantMessage([fauxText("Your project label is Studio.")]),
	]);
	browser = await chromium.launch({
		executablePath: chromiumPath,
		headless: true,
		handleSIGINT: false,
		handleSIGTERM: false,
		args: [
			"--use-fake-device-for-media-stream",
			"--use-fake-ui-for-media-stream",
			`--use-file-for-fake-audio-capture=${wav}%noloop`,
			"--autoplay-policy=no-user-gesture-required",
		],
	});
	const context = await browser.newContext({ permissions: ["microphone"], viewport: { width: 1360, height: 870 } });
	context.setDefaultTimeout(15000);
	const page = await context.newPage();
	const errors = [];
	page.on("pageerror", (error) => {
		console.error(error.message);
		errors.push(error.message);
	});
	const go = (path) => visitPage(page, server.url + path);

	console.log("Checking first run and default agent");
	await checkFirstRun(page, server);
	await go("/agent");
	await page.getByRole("button", { name: "Manage tools" }).waitFor();
	assert.equal(await page.getByRole("button", { name: "New agent" }).count(), 0);
	await go("/");
	await page.getByLabel("Message", { exact: true }).waitFor();
	assert.equal(await page.locator('[data-intro="box"]').getByRole("button", { name: "tome", exact: true }).count(), 0);
	assert.equal(await page.getByRole("button", { name: "Choose agent" }).count(), 0);
	console.log("Checking live approvals, tools and voice");
	// Deliver the first chat response after the live approval it predates.
	const held = Promise.withResolvers();
	const release = Promise.withResolvers();
	await page.route(
		`**/api/channels/${chat.id}?history=page`,
		async (route) => {
			const response = await route.fetch();
			held.resolve();
			await release.promise;
			await route.fulfill({ response });
		},
		{ times: 1 },
	);
	const socket = page.waitForEvent("websocket", { predicate: (ws) => ws.url().includes("/ws/events") });
	await go(`/channel/${chat.id}`);
	const pending = (await socket).waitForEvent("framereceived", {
		predicate: (event) => String(event.payload).includes("approval.pending"),
	});
	await Promise.race([
		held.promise,
		page.waitForTimeout(15000).then(() => {
			throw new Error("The first chat response never reached the test.");
		}),
	]);
	await page.waitForFunction(
		() => getComputedStyle(document.documentElement).getPropertyValue("--workspace-accent").trim() === "#265995",
	);
	await server.runtime.sendMessage(chat.id, { content: "Calculate six times seven in Code Mode." });
	await pending;
	release.resolve();
	await page.getByText("tome wants to run Code Mode", { exact: true }).waitFor();
	const draftInput = page.getByLabel("Message", { exact: true });
	await draftInput.press("4");
	assert.equal(await draftInput.inputValue(), "4");
	await draftInput.fill("");
	const allowOnce = page.getByRole("button", { name: /Allow once/ });
	await allowOnce.press("2");
	await allowOnce.press("Shift+4");
	await page.route(
		"**/api/approvals/*/decide",
		(route) => route.fulfill({ status: 503, json: { error: "Decision unavailable" } }),
		{ times: 1 },
	);
	await allowOnce.press("1");
	await page.getByText("Decision unavailable", { exact: true }).waitFor();
	await page.getByText("What will my approval cover?", { exact: true }).click();
	await page.getByText("this exact script", { exact: true }).waitFor();
	await allowOnce.click();
	await page.getByText("The answer is 42.", { exact: true }).first().waitFor();
	await checkWorkspace({ page, server, chat });
	await go(`/channel/${chat.id}`);
	const effort = page.getByRole("button", { name: /Thinking level/ });
	await effort.press("Enter");
	await page.getByRole("menuitemradio", { name: "High", exact: true }).waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("menu", { name: "Thinking level" }).waitFor({ state: "hidden" });
	await effort.click();
	await page.getByRole("menuitemradio", { name: "High", exact: true }).click();
	await page.getByRole("button", { name: "Thinking level, High" }).waitFor();
	assert.equal(await page.getByLabel("Message", { exact: true }).count(), 1, "One message box survives model updates");
	const approval = page.getByRole("combobox", { name: "Chat approvals" });
	const command = async (text) => {
		const message = page.getByLabel("Message", { exact: true });
		await message.fill(text);
		await message.press("Enter");
	};
	const permissions = async () => {
		await command("/permissions");
		await approval.waitFor();
	};
	assert.equal(await approval.count(), 0);
	await permissions();
	await Promise.all([
		page.waitForResponse((res) => res.request().method() === "PATCH" && res.url().includes("/api/channels/")),
		approval.selectOption("auto_approve"),
	]);
	await visitPage(page);
	await permissions();
	assert.equal(await approval.inputValue(), "auto_approve");
	await page.keyboard.press("Escape");
	assert.equal(await effort.getAttribute("aria-label"), "Thinking level, High");
	await command("/tools");
	const tools = page.getByRole("dialog");
	await tools.getByLabel("Find a tool").fill("code mode");
	const codeMode = tools.getByRole("switch", { name: /code mode/i });
	assert.equal(await codeMode.getAttribute("aria-checked"), "true");
	await codeMode.click();
	await tools.getByLabel("Find a tool").fill("edit");
	const editTool = tools.getByRole("switch", { name: /edit.*file/i });
	const originallyEnabled = (await editTool.getAttribute("aria-checked")) === "true";
	await editTool.click();
	await tools.getByRole("button", { name: "Save tools" }).click();
	await tools.waitFor({ state: "hidden" });
	const updatedAgent = await server.db.getAgent("agent-tome");
	assert.equal(updatedAgent.enabledTools.includes("edit"), !originallyEnabled);
	assert.equal(updatedAgent.enabledTools.includes("codemode"), false);
	await page.getByRole("button", { name: "Voice input" }).click();
	await page.getByRole("button", { name: "Start voice call" }).click();
	await page.getByText("Your project label is Studio.", { exact: true }).first().waitFor();
	await page.getByRole("button", { name: "Mute", exact: true }).click();
	await page.getByText("Microphone muted.").waitFor();
	await page.getByRole("button", { name: "Unmute", exact: true }).click();
	await page.getByRole("button", { name: "End call" }).click();
	await visitPage(page);
	await page.getByText("Read my project label.", { exact: true }).first().waitFor();
	assert.equal(transcriptions, 1);
	const voice = page.getByRole("button", { name: "Voice input", exact: true });
	const dictate = page.getByRole("button", { name: "Dictate a draft" });
	await voice.click();
	await dictate.click();
	await page.waitForFunction(() =>
		document.querySelector('textarea[aria-label="Message"]')?.value.includes("Read my project label."),
	);
	assert.equal(transcriptions, 2);
	await draftInput.fill("");
	await page.evaluate(() => {
		Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
			configurable: true,
			value: async () => {
				throw new DOMException("Denied", "NotAllowedError");
			},
		});
	});
	await voice.click();
	await dictate.click();
	await page.getByText(/Allow microphone access/).waitFor();
	await page.evaluate(() => Reflect.deleteProperty(navigator.mediaDevices, "getUserMedia"));
	await page.keyboard.press("Escape");
	assert.equal(await draftInput.inputValue(), "");

	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall(
				"save_tool",
				{
					name: "word_count",
					description: "Count words in a string.",
					code: "return (input.match(/\\S+/g) || []).length",
					example: "two words",
				},
				{ id: "create-counter" },
			),
		]),
		fauxAssistantMessage([fauxToolCall("custom_word_count", { input: "one two three" }, { id: "use-counter" })]),
		fauxAssistantMessage([fauxText("I counted three words.")]),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Save a word counter and count three words." });
	await page.getByText("I counted three words.", { exact: true }).first().waitFor();
	await page.getByRole("button", { name: "Conversation details" }).click();
	await tools.getByText("Context and spending").click();
	await tools.getByText("Tool results", { exact: true }).waitFor();
	const spending = tools.getByRole("combobox", { name: "Spending by" });
	await spending.selectOption("model");
	await tools.getByText("browser-fixture/reasoning", { exact: true }).waitFor();
	await spending.selectOption("month");
	await tools.getByText(/^\d{4}-\d{2}$/).waitFor();
	await page.keyboard.press("Escape");
	await tools.waitFor({ state: "hidden" });
	await command("/tools");
	await tools.getByLabel("Find a tool").fill("word count");
	const counter = tools.getByRole("switch", { name: "Word count" });
	assert.equal(await counter.getAttribute("aria-checked"), "true");
	await tools.getByText("View definition", { exact: true }).click();
	await tools.getByText("Count words in a string.", { exact: true }).waitFor();
	await counter.click();
	await tools.getByRole("button", { name: "Save tools" }).click();
	await tools.waitFor({ state: "hidden" });
	assert.equal((await server.db.getAgent("agent-tome")).enabledTools.includes("custom_word_count"), false);
	const watched = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_destructive" });
	await go(`/channel/${watched.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	const nextTool = Promise.withResolvers();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "outline.txt", content: "Agenda" }, { id: "outline" })]),
		async () => {
			await nextTool.promise;
			return fauxAssistantMessage([fauxToolCall("ls", {}, { id: "list-after-close" })]);
		},
		fauxAssistantMessage([fauxText("The outline is ready.")]),
	]);
	await server.runtime.sendMessage(watched.id, { content: "Make an outline." });
	await page
		.getByRole("button", { name: /Allow once/ })
		.first()
		.waitFor();
	assert.equal(await page.getByRole("button", { name: "Close computer panel" }).count(), 0);
	await page
		.getByRole("button", { name: /Allow once/ })
		.first()
		.click();
	await page.locator("summary").filter({ hasText: "outline.txt" }).first().waitFor();
	assert.equal(await page.getByRole("button", { name: "Close computer panel" }).count(), 0);
	nextTool.resolve();
	await page.getByText("The outline is ready.", { exact: true }).first().waitFor();
	assert.equal(await page.getByRole("button", { name: "Close computer panel" }).count(), 0);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("computer_snapshot", {}, { id: "observe-browser" })]),
		fauxAssistantMessage([fauxText("I inspected the browser.")]),
	]);
	await server.runtime.sendMessage(watched.id, { content: "Inspect your browser." });
	const screen = page.getByRole("button", { name: "Screen", exact: true });
	await screen.waitFor();
	assert.equal(await screen.getAttribute("aria-pressed"), "true");
	console.log("Checking browser control, file changes and tool progress");
	await checkLiveComputer(page, server);
	await go("/agent");
	await page.getByRole("button", { name: "Manage tools" }).click();
	await page.getByLabel("Find a tool").fill("edit");
	assert.equal((await editTool.getAttribute("aria-checked")) === "true", !originallyEnabled);
	await editTool.click();
	await tools.getByRole("button", { name: "Save tools" }).click();
	await tools.waitFor({ state: "hidden" });
	assert.equal((await server.db.getAgent("agent-tome")).enabledTools.includes("edit"), originallyEnabled);
	await checkFileDiff({ page, server, faux });
	await checkBranches(page, server, faux);
	await checkScriptSteps({ page, server, faux });
	await checkToolProgressAndCode({ page, server, faux });
	console.log("Checking host views, extensions and remote tasks");
	await checkHostViews({ page, server, faux });
	await checkLocalWorkspace({ page, server, faux });
	await checkAppManagement({ page, server, offered, writeFile });
	await checkRemoteTask(page, server, join(dir, "receiver"), chat.id);
	await page.setViewportSize({ width: 390, height: 844 });
	await go(`/channel/${chat.id}`);
	await page.getByText("Your project label is Studio.", { exact: true }).first().waitFor();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
	const draft = page.locator('[data-slot="message-input"] textarea');
	await draft.fill("Is this still the same chat?");
	const port = server.port;
	const oldToken = server.token;
	console.log("Checking host shutdown and draft recovery");
	await server.close();
	const refreshed = page.waitForResponse((res) => res.url().endsWith("/api/bootstrap") && res.ok(), { timeout: 8000 });
	const views = page.waitForResponse((res) => res.url().endsWith("/api/extension-views") && res.ok(), {
		timeout: 8000,
	});
	server = await createTomeServer({
		port,
		dataDir: dir,
		uiExtensions: [{ id: "recovered", name: "Reconnected", views: ["panel"], html: "<p>Reconnected</p>" }],
		useLock: false,
		webDistDir,
	});
	assert.notEqual(server.token, oldToken);
	server.auth.models.setProvider(faux.provider);
	await refreshed;
	assert.equal((await (await views).json()).ui[0]?.id, "recovered");
	assert.equal(await draft.inputValue(), "Is this still the same chat?");
	server.reloadUiExtensions([]);
	faux.setResponses([fauxAssistantMessage("The host is back.")]);
	const sendUrl = `${server.url}/api/channels/${chat.id}/messages`;
	const sendButton = page.getByRole("button", { name: "Send message" });
	let lostReceipt;
	await page.route(
		sendUrl,
		async (route) => {
			const accepted = await route.fetch();
			lostReceipt = await accepted.json();
			await route.fulfill({ status: 503, json: { error: "Reply interrupted" } });
		},
		{ times: 1 },
	);
	await sendButton.click();
	await page.getByText("Reply interrupted", { exact: true }).waitFor();
	assert.equal(await draft.inputValue(), "Is this still the same chat?");
	await page.locator("[data-reply-prose]").getByText("The host is back.", { exact: true }).waitFor({ timeout: 7000 });
	const retry = page.waitForResponse(sendUrl);
	await sendButton.click();
	assert.equal(typeof lostReceipt.submissionId, "number");
	assert.equal((await (await retry).json()).submissionId, lostReceipt.submissionId);
	console.log("Checking workspace options and message input");
	await checkWorkspaceOptions(page, server);
	await checkCommandPalette(page, server);
	await checkDataSettings(page, server);
	await checkMessageInput(page, server, chat);
	await checkWorkspaceActions(page, server, chat);
	console.log("Checking customization, layouts and preview");
	await checkUiExtensions(page, server);
	await checkWallpaper(page, server);
	await checkLayout(page, server);
	await server.db.updateAgent("agent-tome", { enabledTools: initialProfile.enabledTools });
	await checkThreads(page, server);
	await checkCustomization(page, server, faux);
	await checkThemes({ page, server, faux });
	faux.setResponses([fauxAssistantMessage("Review complete.")]);
	await checkPreview(page, server, chat);
	const progress = fauxProvider({
		provider: "progress-fixture",
		models: [{ id: "summary", name: "Summary", reasoning: true }],
		tokenSize: { min: 5, max: 5 },
		tokensPerSecond: 4,
	});
	server.auth.models.setProvider(progress.provider);
	const report = await server.runtime.createChannel({
		agentId: "agent-tome",
		provider: "progress-fixture",
		modelId: "summary",
	});
	const summary = "Checking totals. Comparing each category to the previous month.";
	progress.setResponses([fauxAssistantMessage([fauxThinking(summary), fauxText("Report ready.")])]);
	await go(`/channel/${report.id}`);
	await page.getByLabel("Message", { exact: true }).waitFor();
	await server.runtime.sendMessage(report.id, { content: "Check the budget" });
	const reasoning = page.locator("details").filter({ hasText: /Checking totals/ });
	await reasoning.getByText("Thinking…", { exact: true }).waitFor();
	assert.equal(await reasoning.locator("div").first().isVisible(), true);
	assert.equal(await page.getByText("Report ready.", { exact: true }).count(), 0);
	await page.getByText("Report ready.", { exact: true }).first().waitFor();
	await reasoning.locator("div").first().waitFor({ state: "hidden" });
	await reasoning.getByText("Reasoning summary", { exact: true }).click();
	await reasoning.getByText(summary, { exact: true }).waitFor();
	await checkMinimalHost(page, join(dir, "lean"), faux);
	assert.deepEqual(errors, []);
	await collectPage(page);
	console.log(
		"Browser passed a reduced host, project creation, module updates, skills, host restart with an unsent draft, appearance, device wallpapers, saved layouts, imported colors, document preview, swipe dismissal, extension panels, widgets and settings, resuming recent chats, default Code Mode, script approval, tool opt-out, chat approvals, thinking levels, microphone capture, saved voice turns, tool search, computer auto-open and dismissal, the shared tool dialog, an agent-authored tool, a custom workspace theme, tool preparation, execution and live output, highlighted replies and files, tool-aware suggestions, and mobile layout.",
	);
} finally {
	await cleanup();
}

async function closeTest() {
	try {
		await browser?.close();
	} finally {
		try {
			await server?.close();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	}
}
