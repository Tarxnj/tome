import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium, webkit } from "playwright-core";
import { conversationId, UserEntry } from "@tome/agent";
import { fauxProvider, fauxAssistantMessage } from "@tome/ai";
import { checkLinkedSignOut } from "../../plugins/devices/test/sign-out.browser.mjs";
import { checkChatSync } from "../../plugins/devices/test/chat-sync.browser.mjs";
import { grantHost, serveRelay } from "@tome/tunnel";
import {
	useSshFixture,
	collectPage,
	chromiumOptions,
	createTomeServer,
	visitPage,
	webDistDir,
} from "./browser-host.mjs";

const root = await mkdtemp(join(tmpdir(), "tome-browser-machines-"));
const hosts = [];
let browser, relay;
const restoreMachines = useSshFixture("demo-ssh");
try {
	const cert = join(root, "cert"),
		key = join(root, "key");
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-days",
			"1",
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=DNS:localhost,DNS:*.tome.test",
			"-keyout",
			key,
			"-out",
			cert,
		],
		{ stdio: "ignore" },
	);
	const ca = await readFile(cert);
	relay = await serveRelay({ dir: root, cert, key, port: 0, control: 0, bind: "127.0.0.1" });
	async function start(name, replies) {
		const origin = `https://${name}.tome.test:${relay.port}`;
		const file = join(root, `${name}.json`);
		grantHost(root, origin, file, relay.control, { group: "home", gateway: `https://localhost:${relay.control}` });
		const host = await createTomeServer({
			dataDir: join(root, name),
			webDistDir,
			port: 0,
			phone: { origin, port: 0, tunnel: { file, ca } },
		});
		hosts.push(host);
		const model = fauxProvider({ provider: `local-${name}`, models: [{ id: "example", name: "Test" }] });
		host.auth.models.setProvider(model.provider);
		model.setResponses(replies.map((reply) => fauxAssistantMessage(reply)));
		await host.db.updateSettings({
			defaultProvider: `local-${name}`,
			defaultModel: "example",
			onboardingCompleted: true,
		});
		return host;
	}
	const route = "Start at the market, follow the river trail and stop at the museum for lunch.";
	const desk = await start("laptop", ["The itinerary is ready for your review.", route, "Check-in is at noon."]);
	const studio = await start("studio", ["I checked all three chapters.", "The conclusion is clear."]);
	const chat = await desk.runtime.createChannel({ agentId: "agent-tome", opening: "Weekend itinerary" });
	const diskPath = join(desk.db.attachmentsDir, "report");
	await writeFile(diskPath, "notes");
	const upload = await desk.db.createAttachment({
		channelId: chat.id,
		filename: "brief.txt",
		diskPath,
		origin: "upload",
		modality: "document",
		mimeType: "text/plain",
		sizeBytes: 5,
	});
	await desk.runtime.sendMessage(chat.id, { content: "Check my itinerary", attachmentIds: [upload.id] });
	const agent = await desk.db.getAgent(chat.agentId);
	const git = (...args) => execFileSync("git", args, { cwd: agent.workspaceDir });
	git("init", "-q", "-b", "main");
	await writeFile(join(agent.workspaceDir, "itinerary.md"), "Day 1");
	git("add", "itinerary.md");
	git("-c", "user.name=Local", "-c", "user.email=test@example.invalid", "commit", "-qm", "plan");
	await writeFile(join(agent.workspaceDir, "notes.txt"), "draft");
	git("add", "notes.txt");
	await writeFile(join(agent.workspaceDir, "notes.txt"), "final");
	await writeFile(join(agent.workspaceDir, "timetable.txt"), "Noon");
	const helper = await desk.runtime.createChannel({
		agentId: chat.agentId,
		parentChannelId: chat.id,
		startedBy: "subagent",
		subagentRole: "Route planner",
	});
	const run = await desk.db.createSubagent({
		parentChannelId: chat.id,
		childChannelId: helper.id,
		parentAgentId: chat.agentId,
		targetAgentId: chat.agentId,
		kind: "subagent",
		role: "Route planner",
		task: "Find a route",
		readOnly: true,
	});
	await desk.db.updateSubagent(run.id, { status: "completed" });
	const useWebKit = process.argv.includes("--webkit");
	browser = useWebKit
		? await webkit.launch()
		: await chromium.launch({
				...chromiumOptions,
			});
	const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
	page.setDefaultTimeout(8000);
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	const button = (name) => page.getByRole("button", { name });
	const shot = async (name) => {
		if (process.env.TOME_SCREENSHOTS)
			await page.screenshot({ path: join(process.env.TOME_SCREENSHOTS, `${name}.png`) });
	};
	const admin = await browser.newPage({ viewport: { width: 390, height: 844 } });
	admin.setDefaultTimeout(8000);
	await visitPage(admin, `${studio.url}/settings/devices`);
	await admin.getByText("Agent access · All enabled").click();
	await admin.getByLabel("All profiles and projects with enabled tools").uncheck();
	await admin.getByRole("button", { name: "Save agent access" }).click();
	await admin.getByText("Agent access · Off").click();
	const profile = admin.getByLabel("tome · Agent");
	await admin.getByText("SSH work by project", { exact: true }).click();
	const workRule = admin.getByLabel("SSH work for tome", { exact: true });
	await workRule.selectOption("allow");
	await workRule.selectOption("block");
	await workRule.selectOption("");
	await profile.check();
	await profile.uncheck();
	await profile.check();
	await admin.getByRole("button", { name: "Save agent access" }).click();
	await admin.getByText("Agent access · 1").waitFor();
	await admin.getByRole("button", { name: /laptop.tome.test.*Status only/ }).click();
	await admin.getByText("Access to this host", { exact: true }).click();
	await admin.getByLabel("Read all user chats").check();
	await admin.getByLabel("Read all user chats").uncheck();
	await admin.getByText("Read chats by project", { exact: true }).click();
	const readRule = admin.getByLabel("Read chats for tome", { exact: true });
	await readRule.selectOption("allow");
	assert.equal(await admin.getByLabel("Reply to accessible chats").isEnabled(), true);
	await readRule.selectOption("block");
	assert.equal(await admin.getByLabel("Reply to accessible chats").isEnabled(), false);
	await readRule.selectOption("");
	await admin.getByText("Read chats by project", { exact: true }).click();
	await admin.getByLabel("Start tasks").check();
	await admin.getByLabel("Reply to accessible chats").check();
	await admin.getByLabel("Transfer Git projects here").check();
	await admin.getByRole("button", { name: "Save access" }).click();
	await admin.getByText("Access saved.", { exact: true }).waitFor();
	assert(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	if (process.env.TOME_SCREENSHOTS) await admin.screenshot({ path: join(process.env.TOME_SCREENSHOTS, "access.png") });
	await visitPage(page, `${desk.url}/`);
	const unread = page.getByRole("img", { name: "Unread reply" });
	await unread.first().waitFor();
	const recents = page.getByRole("region", { name: "Recent chats" });
	assert.equal(await recents.count(), 0, "The sidebar already shows recent chats");
	await button("Collapse sidebar").click();
	await recents.waitFor();
	await button("Show sidebar").click();
	await recents.waitFor({ state: "hidden" });
	await button("Work location, This computer").click();
	await button("Phone & devices").click();
	await page.waitForURL("**/settings/devices");
	await visitPage(page, `${desk.url}/`);
	await unread.first().waitFor();
	await button(/Weekend itinerary/)
		.first()
		.click();
	await page.waitForURL((url) => url.pathname === `/channel/${chat.id}`);
	const answer = page.getByText("The itinerary is ready for your review.", { exact: false }).last();
	await answer.waitFor();
	await unread.first().waitFor({ state: "hidden" });
	await desk.runtime.sendMessage(helper.id, { content: "Suggest a walking route for Saturday morning." });
	await button(/^Subagents \d+$/).click();
	await page.getByText(/1 thread.*completed/).click();
	await page.getByRole("region", { name: "Subagent threads" }).getByRole("button", { name: "Open thread" }).click();
	await page.waitForURL((url) => url.pathname === `/channel/${helper.id}`);
	await page
		.getByRole("button", { name: /Weekend itinerary/, current: "page" })
		.first()
		.waitFor();
	await page.getByText(route, { exact: false }).last().waitFor();
	await shot("subagents");
	await button("Back to parent conversation").click();
	await page.waitForURL((url) => url.pathname === `/channel/${chat.id}`);
	await answer.waitFor();
	await button("Work location, This computer").click();
	const location = page.getByRole("dialog", { name: "Work location" });
	await location.getByLabel("Move this Git chat to").selectOption("studio.tome.test");
	await location.getByRole("button", { name: "Review transfer" }).click();
	await location.getByRole("button", { name: "Move to studio.tome.test" }).waitFor();
	assert.equal(await location.getByLabel("Chat to move").count(), 0);
	await location.getByText("Staged: notes.txt", { exact: false }).waitFor();
	await location.getByText("New file: timetable.txt", { exact: false }).waitFor();
	await location.getByText("Unstaged: notes.txt", { exact: false }).waitFor();
	await location.getByText("Messages: 2").waitFor();
	await shot("transfer");
	await page.keyboard.press("Escape");
	assert.equal((await desk.runtime.getChannelDetail(chat.id)).channel.movedTo, undefined);
	const directory = `${desk.url}/api/devices/network`;
	await page.route(directory, (route) => route.fulfill({ status: 503, json: { error: "Connecting" } }), { times: 1 });
	await visitPage(page, `${desk.url}/settings/devices`);
	await button("Reconnect to machine group").waitFor();
	await page.route(directory, (route) => route.fulfill({ json: { machines: [], pending: [] } }), { times: 1 });
	await button("Reconnect to machine group").click();
	await page.getByText("No other computers enrolled in this group.").waitFor();
	await visitPage(page, `${desk.url}/settings/devices`);
	const studioButton = button(/studio.tome.test.*Ready/);
	await studioButton.click();
	const runOn = page.getByLabel("Run on", { exact: true });
	assert.equal(await runOn.inputValue(), "studio.tome.test");
	await runOn.selectOption("");
	await page.getByLabel("Remote chat").waitFor({ state: "hidden" });
	await page.getByLabel("Remote message").fill("Check the report");
	async function retryAfterLostResponse(action, label) {
		const requests = [];
		const lose = async (route) => {
			const req = route.request();
			if (req.method() !== "POST" || req.postDataJSON().action !== action) return route.fallback();
			requests.push(req.postDataJSON());
			if (requests.length > 1) return route.continue();
			const accepted = await route.fetch();
			assert.equal(accepted.status(), 200);
			await route.fulfill({ status: 502, json: { error: "Lost confirmation" } });
		};
		await page.route(directory, lose);
		try {
			await button(label).click();
			await page.getByText("Lost confirmation").waitFor();
			assert.ok(requests[0].requestId);
			const replay = page.waitForResponse(
				(r) =>
					r.url() === directory && r.request().method() === "POST" && r.request().postDataJSON().action === action,
			);
			await button(label).click();
			assert.equal((await replay).status(), 200);
		} finally {
			await page.unroute(directory, lose);
		}
		assert.deepEqual(requests, [requests[0], requests[0]]);
	}
	await retryAfterLostResponse("run", "Run task");
	await page.getByText("I checked all three chapters.", { exact: false }).last().waitFor();
	const threads = page.getByLabel("Remote chat", { exact: true });
	const remoteId = await threads.inputValue();
	assert.ok(remoteId);
	const { channel } = await studio.runtime.getChannelDetail(remoteId);
	await studio.runtime.store.appendEntries(
		conversationId(channel.runtimeConversationId),
		Array.from({ length: 100 }, (_, i) => ({ kind: UserEntry.kind, data: { displayText: `Chapter ${i + 1}` } })),
	);
	const draft = page.getByLabel("Remote message");
	await draft.fill("Private reply about the report");
	await threads.selectOption("");
	await page.getByRole("region", { name: "Remote conversation" }).waitFor({ state: "hidden" });
	assert.equal(await draft.inputValue(), "", "Unsent replies must stay with their remote chat");
	await threads.selectOption(remoteId);
	assert.equal(await draft.inputValue(), "Private reply about the report");
	await button("Older messages").click();
	await page.getByRole("region", { name: "Remote conversation" }).getByText("I checked all three chapters.").waitFor();
	await button("Latest messages").click();
	await page.getByText("Chapter 100", { exact: false }).waitFor();
	await draft.fill("How about the conclusion?");
	await retryAfterLostResponse("reply", "Send reply");
	await page.getByText("The conclusion is clear.", { exact: false }).last().waitFor();
	await shot("map");
	await page.setViewportSize({ width: 390, height: 844 });
	assert.equal(await page.getByText("Sync idle chats", { exact: true }).count(), 1);
	assert.equal(await page.getByText("Access to this host", { exact: true }).count(), 1);
	const notes = await desk.runtime.createChannel({ agentId: chat.agentId, opening: "Arrival time" });
	await page.getByText("Move a Git conversation here").click();
	await page.getByLabel("Chat to move").selectOption(chat.id);
	await button("Review transfer").click();
	const brief = page.getByText(/Upload: brief.txt \(5 bytes\)/);
	await brief.waitFor();
	await page.getByText("Unstaged: notes.txt", { exact: false }).waitFor();
	await button("Cancel").click();
	await brief.waitFor({ state: "hidden" });
	await button("Review transfer").click();
	await brief.waitFor();
	await button("Move to studio.tome.test").waitFor();
	await button("Move to studio.tome.test").evaluate((el) => el.scrollIntoView({ block: "center" }));
	await shot("move");
	assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	await desk.db.sqlite.exec(
		"CREATE TEMP TRIGGER fail_receipt BEFORE UPDATE OF receipt ON tome_app_moves BEGIN SELECT RAISE(ABORT,'lost transfer receipt'); END;",
	);
	const retry = button("Resume transfer to studio.tome.test");
	const reopened = await browser.newPage({ viewport: { width: 1280, height: 860 } });
	try {
		reopened.setDefaultTimeout(6500);
		await reopened.goto(`${desk.url}/channel/${chat.id}`);
		const work = reopened.getByRole("button", { name: "Work location, This computer" });
		await work.waitFor();
		await button("Move to studio.tome.test").click();
		await retry.waitFor();
		assert.equal(
			await button("Move to studio.tome.test").count(),
			0,
			"Only Resume should be available for a pending transfer",
		);
		await work.click();
		await reopened.getByText("Open Devices to resume this transfer.").waitFor();
		await visitPage(reopened);
		await reopened.getByText(/Waiting for confirmation from studio.tome.test/).waitFor();
		assert.equal(await reopened.getByText(/Transferred to/).count(), 0);
		assert.equal(await reopened.getByRole("textbox", { name: "Message", exact: true }).count(), 0);
		await reopened.getByRole("button", { name: "Resume in Devices" }).click();
		await reopened.getByRole("button", { name: "Resume transfer to studio.tome.test" }).waitFor();
		await reopened.getByRole("button", { name: /studio.tome.test.*Ready/ }).click();
		await reopened.getByText("Move a Git conversation here").click();
		const otherChoices = reopened.getByLabel("Chat to move");
		await otherChoices.selectOption(notes.id);
		assert.equal(await otherChoices.locator(`option[value="${chat.id}"]`).count(), 0);
		assert.equal(await reopened.getByLabel("Move this Git chat to").count(), 0);
		await collectPage(reopened);
	} finally {
		await reopened.close();
	}
	await desk.db.sqlite.exec("DROP TRIGGER fail_receipt");
	await retry.click();
	await page
		.getByRole("region", { name: "Remote conversation" })
		.getByText("The itinerary is ready for your review.", { exact: false })
		.waitFor();
	await retry.waitFor({ state: "hidden" });
	const moved = await desk.db.sqlite.get("SELECT machine, receipt FROM tome_app_moves WHERE channel=?", chat.id);
	assert.equal(moved.machine, "studio.tome.test");
	const received = await studio.runtime.getChannelDetail(moved.receipt);
	const [receivedFile] = received.messages.flatMap((message) => message.attachments ?? []);
	assert.notEqual(receivedFile.id, upload.id);
	assert.equal(receivedFile.channelId, moved.receipt);
	assert.deepEqual(
		(await studio.db.listChatFiles("brief.txt", "upload")).map((file) => file.id),
		[receivedFile.id],
	);
	assert.equal(await readFile((await studio.db.getAttachment(receivedFile.id)).diskPath, "utf8"), "notes");
	assert.equal(received.agent.projectMachine, "", "Receiving a project must not add an agent profile");
	assert.deepEqual(
		(await studio.db.listAgents(true)).filter((a) => a.projectMachine === undefined).map((a) => a.name),
		["tome"],
	);
	assert.equal(await readFile(join(received.agent.workspaceDir, "itinerary.md"), "utf8"), "Day 1");
	assert.equal(await readFile(join(received.agent.workspaceDir, "timetable.txt"), "utf8"), "Noon");
	await desk.runtime.sendMessage(notes.id, { content: "When can I check in?" });
	await visitPage(page, `${desk.url}/channel/${notes.id}`);
	await button("Work location, This computer").click();
	await location.getByLabel("Move this Git chat to").selectOption("studio.tome.test");
	await location.getByRole("button", { name: "Review transfer" }).click();
	await location.getByText(/Check-in is at noon/).waitFor();
	await location.getByRole("button", { name: "Move to studio.tome.test" }).click();
	await page.getByText(/Transferred to studio.tome.test/).waitFor();
	assert.equal(await page.getByLabel("Message", { exact: true }).count(), 0);
	const receipt = await desk.db.sqlite.get("SELECT receipt FROM tome_app_moves WHERE channel=?", notes.id);
	const copy = await studio.runtime.getChannelDetail(receipt.receipt);
	assert.equal(copy.messages.at(-1).content, "Check-in is at noon.");
	assert.equal(await readFile(join(copy.agent.workspaceDir, "itinerary.md"), "utf8"), "Day 1");
	await admin.bringToFront();
	await admin.getByText("Access to this host", { exact: true }).click();
	await admin.getByRole("group", { name: "Select local chats" }).waitFor({ state: "detached" });
	await admin.getByText("Access to this host", { exact: true }).click();
	const chatName = copy.channel.summary || copy.channel.opening || copy.channel.name;
	const choices = admin.getByRole("group", { name: "Select local chats" });
	const localChoice = choices.getByRole("checkbox", { name: chatName, exact: true });
	await localChoice.check();
	assert.equal(await localChoice.isChecked(), true);
	await localChoice.uncheck();
	assert.equal(await choices.getByRole("checkbox", { checked: true }).count(), 0);
	const network = `${studio.url}/api/devices/network`;
	const headers = { "x-tome-token": studio.token };
	const [peer] = (await (await fetch(network, { headers })).json()).machines;
	const changed = await fetch(network, {
		method: "POST",
		headers,
		body: JSON.stringify({
			action: "access",
			machine: peer.id,
			accessId: peer.accessId,
			revision: peer.revision,
			grants: { ...peer.grants, run: false },
		}),
	});
	assert.equal(changed.status, 200);
	await admin.getByRole("button", { name: "Save access" }).click();
	await admin.getByText(/Access changed in another window/).waitFor();
	await admin.getByRole("button", { name: "Load current access" }).click({ timeout: 4000 });
	assert.equal(await admin.getByLabel("Start tasks").isChecked(), false);
	await admin.getByRole("button", { name: "Revoke access" }).click();
	await admin.getByRole("button", { name: "Revoke access" }).waitFor({ state: "hidden" });
	assert.equal(await admin.getByLabel("Start tasks").isChecked(), false);
	await visitPage(page, `${desk.url}/settings/devices`);
	await page.getByRole("button", { name: /studio.tome.test.*Status only/ }).click();
	assert.equal(await page.getByLabel("Remote chat", { exact: true }).count(), 0);
	assert.equal(await button("Run task").count(), 0);
	await checkChatSync(desk, studio, page, admin);
	await checkLinkedSignOut(desk, studio, page, admin, relay.port);
	await collectPage(admin);
	await admin.close();
	assert.deepEqual(errors, []);
	await collectPage(page);
	console.log("Owner machine browser checks passed.");
} finally {
	restoreMachines();
	await browser?.close();
	await Promise.all(hosts.map((h) => h.close()));
	await relay?.close();
	await rm(root, { recursive: true, force: true });
}
