import {
	checkPreferenceRejoin,
	checkPreferenceUpgrade,
	checkSyncedAppearance,
} from "../../plugins/appearance/test/appearance.browser.mjs";
import { checkMediaPreview } from "../../plugins/attachments/test/media.browser.mjs";
import {
	checkLivePluginRepair,
	checkLiveWorkspace,
} from "../../plugins/extension-manager/test/device-work.browser.mjs";
import { checkOfflinePhone } from "../../plugins/devices/test/offline.browser.mjs";
import { runSettingsCheck } from "./settings-browser.mjs";
import { checkWidgetCollaboration } from "../../plugins/attachments/test/widget-drafts.browser.mjs";
import { checkWidgets } from "../../plugins/attachments/test/widgets.browser.mjs";
import { checkCommands } from "../../plugins/chat/test/commands.browser.mjs";
import { checkFollowLatest } from "../../plugins/chat/test/follow-latest.browser.mjs";
import { checkRetryProgress } from "../../plugins/chat/test/chat-recovery.browser.mjs";
import { checkStreamingEndpoint } from "../../plugins/providers/test/streaming-endpoint.browser.mjs";
import { checkMessageQueue } from "../../plugins/chat/test/message-queue.browser.mjs";
import { checkReplyStream } from "../../plugins/chat/test/reply-stream.browser.mjs";
import { Type } from "typebox";
import { inviteHost, serveRelay } from "@tome/tunnel";
import { checkDeviceAdministration } from "../../plugins/devices/test/device-administration.browser.mjs";
import { checkDeviceLink } from "../../plugins/devices/test/pair-link.browser.mjs";
import { checkWorkspaceOwners } from "../../plugins/devices/test/owners.browser.mjs";
import { checkBoards } from "../../plugins/notes/test/boards.browser.mjs";
import { checkDocuments } from "../../plugins/notes/test/documents.browser.mjs";
import { checkTeamInvitations } from "../../plugins/sharing/test/management.browser.mjs";
import { checkSharing } from "../../plugins/sharing/test/sharing.browser.mjs";
import { checkPanelMenu, checkSettingsNavigation } from "../../plugins/workspace/test/settings-navigation.browser.mjs";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { chromium, devices, webkit } from "playwright-core";
import {
	clickToReload,
	collectPage,
	chromiumOptions,
	createTomeServer,
	visitPage,
	waitForResult,
	webDistDir,
} from "./browser-host.mjs";

const useWebKit = process.argv.includes("--webkit");
const profile = useWebKit ? "iPhone 15" : "Pixel 7";
const dir = await mkdtemp(join(tmpdir(), "tome-phone-browser-"));
let host, browser, relay;
try {
	const key = join(dir, "key.pem"),
		cert = join(dir, "cert.pem");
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
			"subjectAltName=DNS:localhost",
			"-keyout",
			key,
			"-out",
			cert,
		],
		{ stdio: "ignore" },
	);
	relay = await serveRelay({ dir, cert, key, passthrough: "localhost", port: 0, control: 0, bind: "127.0.0.1" });
	const origin = `https://localhost:${relay.port}`;
	const grant = join(dir, "host.json");
	const gateway = `https://localhost:${relay.control}`;
	const invitation = inviteHost(dir, origin, gateway);
	const phone = {
		origin,
		port: 0,
		tunnel: { file: grant, gateway, ca: await readFile(cert) },
		sharing: true,
		tls: { cert: await readFile(cert), key: await readFile(key) },
	};
	host = await createTomeServer({
		dataDir: join(dir, "workspace"),
		port: 0,
		webDistDir,
		phone,
		appExtensions: [
			{
				name: "reports",
				start() {
					const reports = new Map();
					return {
						resources: {
							async list() {
								return [
									{ id: "draft", title: "Project brief" },
									{
										id: "stage",
										title: "Milestone",
										actions: [
											{ id: "complete", label: "Mark complete", apply: () => "Milestone complete" },
											{ id: "reset", label: "Reset progress", apply: () => "Start again" },
										],
									},
									{
										id: "totals",
										title: "Totals",
										kind: "json",
										schema: Type.Object({ count: Type.Integer() }, { additionalProperties: false }),
									},
									{ id: "budget", title: "Budget", kind: "download", filename: "budget.csv" },
								];
							},
							async read(_tx, channel, id) {
								if (id === "budget") return new TextEncoder().encode("total\n39");
								return reports.get(channel + id) ?? (id === "totals" ? '{"count":2}' : "Original text");
							},
							async write(_tx, channel, _id, text) {
								reports.set(channel + _id, text);
							},
						},
					};
				},
			},
		],
	});
	const model = fauxProvider({ provider: "phone-test", models: [{ id: "fixture", name: "Fixture" }] });
	host.auth.models.setProvider(model.provider);
	await host.db.updateSettings({ defaultProvider: "phone-test", defaultModel: "fixture", onboardingCompleted: true });
	const agent = await host.db.updateAgent("agent-tome", { toolPolicy: "ask_always", enabledTools: ["write"] });
	model.setResponses([
		fauxAssistantMessage([
			fauxToolCall("write", { path: "brief.txt", content: "Meeting confirmed" }, { id: "brief-write" }),
		]),
		fauxAssistantMessage("Your approved brief is ready."),
	]);

	browser = useWebKit
		? await webkit.launch()
		: await chromium.launch({
				...chromiumOptions,
				args: ["--ignore-certificate-errors"],
			});
	await runSettingsCheck(checkMediaPreview, browser, devices[profile]);
	if (useWebKit) {
		await runSettingsCheck(checkPreferenceRejoin, browser);
		await runSettingsCheck(checkPreferenceUpgrade, browser);
		await runSettingsCheck(checkLivePluginRepair, browser);
		await runSettingsCheck(checkCommands, browser);
		await runSettingsCheck(checkWidgets, browser);
		await checkSettingsNavigation(browser);
		await runSettingsCheck(checkFollowLatest, browser, devices[profile]);
		await runSettingsCheck(checkRetryProgress, browser, devices[profile]);
		await checkReplyStream(browser);
		await checkMessageQueue(browser);
		await checkStreamingEndpoint(browser);
	}
	const desktop = await browser.newPage();
	desktop.setDefaultTimeout(15000);
	await desktop.route("**/api/machines", (route) => route.fulfill({ status: 503, json: { error: "Unavailable" } }));
	await visitPage(desktop, `${host.url}/settings/devices`);
	const map = desktop.getByRole("region", { name: "Machine map" });
	await map.getByRole("alert").filter({ hasText: "SSH targets unavailable." }).waitFor({ timeout: 5000 });
	await desktop.unroute("**/api/machines");
	await visitPage(desktop);
	const invitationInput = desktop.getByLabel("Tunnel invitation");
	await invitationInput.fill("https://other.example/enroll");
	await desktop.getByRole("button", { name: "Connect tunnel" }).click();
	await desktop.getByText("Use an invitation for this workspace and gateway.").waitFor({ timeout: 5000 });
	await invitationInput.fill(invitation);
	await desktop.getByRole("button", { name: "Connect tunnel" }).click();
	await desktop.getByText("Tunnel connected", { exact: true }).waitFor({ timeout: 10000 });
	if (!useWebKit) {
		const second = await createTomeServer({ dataDir: join(dir, "other"), port: 0, webDistDir, phone });
		const other = await browser.newPage();
		try {
			await visitPage(other, `${second.url}/settings/devices`);
			await other.getByText("Tunnel address in use", { exact: true }).waitFor({ timeout: 10_000 });
			await other.getByRole("status").filter({ hasText: "Another copy of tome is connected." }).waitFor();
			assert.equal(await other.getByRole("button", { name: "Get pairing code" }).count(), 0);
			await desktop.getByText("Tunnel connected", { exact: true }).waitFor();
		} finally {
			await other.close();
			await second.close();
		}
		const { port, control } = relay;
		await relay.close();
		const retry = desktop.getByRole("button", { name: "Reconnect now" });
		await retry.waitFor({ timeout: 10000 });
		assert.equal(await desktop.getByRole("button", { name: "Get pairing code" }).count(), 0);
		await retry.click();
		relay = await serveRelay({ dir, cert, key, passthrough: "localhost", port, control, bind: "127.0.0.1" });
		await desktop.getByText("Tunnel connected", { exact: true }).waitFor({ timeout: 15000 });
	}
	await checkWorkspaceOwners(browser, desktop, origin);
	await checkDeviceLink(browser, desktop, origin);
	const getCode = desktop.getByRole("button", { name: "Get pairing code" });
	await getCode.click();
	await desktop.getByRole("button", { name: "Cancel code" }).click({ timeout: 4000 });
	await getCode.click();
	await desktop.getByRole("img", { name: "Phone sign-in address" }).waitFor();
	const code = desktop.getByRole("status").locator("strong");
	await desktop.getByText(/Expires in \d:\d\d/).waitFor({ timeout: 4000 });
	const ctx = await browser.newContext({
		permissions: useWebKit ? [] : ["notifications"],
		ignoreHTTPSErrors: true,
		...devices[profile],
	});
	ctx.setDefaultTimeout(15000);
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	await visitPage(page, origin);
	assert.match(await page.evaluate(() => navigator.userAgent), useWebKit ? /iPhone/ : /Android/);
	await page.getByLabel("Pairing code").tap();
	assert.ok(await page.getByLabel("Pairing code").evaluate((el) => document.activeElement === el));
	const spent = await code.textContent();
	const accepted = await ctx.request.post(`${origin}/pair`, {
		headers: { origin },
		form: { code: spent, name: profile },
		maxRedirects: 0,
	});
	assert.equal(accepted.status(), 303);
	await ctx.clearCookies();
	const waitingPhone = desktop.getByText("Waiting for device", { exact: true });
	await waitingPhone.waitFor({ timeout: 6500 });
	assert.equal(await desktop.getByText("Phone paired", { exact: true }).count(), 0);
	assert.equal(await map.getByText("1 paired device").count(), 0);
	await page.getByLabel("Pairing code").fill(spent);
	await page.getByRole("button", { name: "Pair this device" }).tap();
	await page.getByRole("alert").waitFor();
	await page.getByText(/revoke the waiting device/).waitFor();
	assert.equal((await ctx.request.get(`${origin}/api/bootstrap`)).status(), 401);
	await visitPage(desktop);
	await waitingPhone.waitFor();
	await desktop.getByRole("button", { name: "Revoke", exact: true }).click();
	await waitingPhone.waitFor({ state: "detached" });
	await getCode.click();
	await page.getByLabel("Pairing code").fill(await code.textContent());
	assert.equal(await page.getByLabel("Device name").inputValue(), "My phone");
	await page.getByLabel("Device name").fill(profile);
	await page.getByRole("button", { name: "Pair this device" }).tap();
	await page.locator('meta[name="tome-device"]').waitFor({ state: "attached" });
	assert.equal(await page.evaluate(async () => (await fetch("/api/optional-apps")).status), 403);
	assert.equal(await page.locator('meta[name="tome-token"]').count(), 0);
	await desktop.getByText(profile, { exact: true }).waitFor({ timeout: 6500 });
	await map.getByText("1 paired device").waitFor();
	assert.equal(await map.getByRole("alert").count(), 0);
	await desktop.getByText("Phone paired", { exact: true }).waitFor({ timeout: 4000 });
	assert.equal(await desktop.getByRole("status").locator("strong").count(), 0);
	const app = await host.mcp.addServer({
		name: "Notes",
		command: null,
		url: `${host.url}/mcp`,
		browserSignIn: true,
		transport: "http",
		args: [],
		env: {},
		agentIds: [],
	});
	await visitPage(page, `${origin}/apps`);
	await page.getByText("Sign in from Apps on the host computer.", { exact: true }).waitFor({ timeout: 5000 });
	assert.equal(await page.getByRole("button", { name: /^Sign in/ }).count(), 0);
	assert.equal(
		await page.evaluate(async (id) => (await fetch(`/api/apps/${id}/sign-in`, { method: "POST" })).status, app.id),
		403,
	);
	await host.mcp.removeServer(app.id);
	await host.db.createProject({ name: "Road trip" });
	await visitPage(page, `${origin}/projects`);
	const localProject = page.getByRole("button", { name: /Road trip/ });
	await localProject.waitFor({ timeout: 5000 });
	assert.match(await localProject.innerText(), /Paired host/);
	await localProject.tap();
	await page.getByRole("heading", { name: "Road trip" }).waitFor();
	await page.getByText("Paired host", { exact: true }).waitFor({ timeout: 5000 });
	await visitPage(page, origin);
	const showMenu = () => page.getByRole("button", { name: "Open navigation", exact: true }).tap();
	await showMenu();
	const drawer = page.getByRole("complementary", { name: "Threads" });
	await drawer.waitFor();
	assert.equal(await drawer.getByRole("button", { name: "Automations" }).count(), 0);
	await drawer.getByRole("button", { name: "Settings", exact: true }).click();
	await drawer.waitFor({ state: "hidden" });
	const index = page.getByRole("navigation", { name: "Settings sections" });
	await index.getByRole("button", { name: /^Projects\b/ }).tap();
	await index.getByRole("button", { name: /Road trip.*Paired host/ }).waitFor({ timeout: 5000 });
	async function chooseSection(name) {
		if (new URL(page.url()).pathname !== "/settings")
			await page.getByRole("button", { name: "Back to settings" }).tap();
		await index.getByRole("button", { name, exact: true }).tap();
		await index.waitFor({ state: "hidden" });
	}
	await chooseSection("Devices");
	await checkDeviceAdministration(desktop, page);
	const check = page.getByRole("button", { name: "Check connection" });
	const connected = page.getByText("Connected to your host.", { exact: true });
	await check.click();
	await connected.waitFor({ timeout: 4000 });
	await ctx.setOffline(true);
	try {
		await check.click();
		await page.getByText(/Couldn’t reach your host/).waitFor({ timeout: 9000 });
		assert.equal(await connected.count(), 0);
	} finally {
		await ctx.setOffline(false);
	}
	await check.click();
	await connected.waitFor({ timeout: 4000 });
	assert.equal(await page.getByRole("button", { name: "Connect Tailscale" }).count(), 0);
	const selected = join(host.db.workspacesDir, "Shared project");
	await mkdir(selected);
	await chooseSection("Workspace defaults");
	await page.getByRole("button", { name: "Choose folder", exact: true }).tap();
	const folders = page.getByRole("region", { name: "Folders on the host" });
	for (const name of ["Workspaces", "Shared project", "Use this folder"])
		await folders.getByRole("button", { name, exact: true }).tap({ timeout: 6000 });
	assert.equal(await page.getByLabel("Default workspace directory").inputValue(), selected);
	assert.notEqual((await host.db.getSettings()).defaultWorkspaceDir, selected);
	await chooseSection("Appearance");
	await checkSyncedAppearance(desktop, page, host.url);
	await page.getByRole("button", { name: "Gradient", exact: true }).click();
	await page.getByRole("button", { name: "Drift", exact: true }).click();
	await tabMotion();
	await visitPage(page);
	await tabMotion();
	async function tabMotion() {
		await page.waitForFunction(
			() =>
				document.documentElement.dataset.wallpaper === "Gradient" &&
				document.documentElement.dataset.motion === "Drift",
		);
	}
	await page.getByRole("button", { name: "Still", exact: true }).click();
	await page.getByRole("button", { name: "Black", exact: true }).click();
	await chooseSection("Devices");
	const enablePush = page.getByRole("button", { name: "Turn on notifications" });
	await enablePush.waitFor();
	if (!useWebKit) {
		await page.evaluate(() => {
			window.phoneNotifications = window.Notification;
			delete window.Notification;
		});
		await enablePush.click();
		await page.getByText(/add tome to your Home Screen/).waitFor();
		await page.evaluate(() => {
			window.Notification = { requestPermission: async () => "denied" };
		});
		await enablePush.click();
		await page.getByText("Allow notifications in your browser or device settings.").waitFor();
		await page.evaluate(() => {
			window.Notification = window.phoneNotifications;
			delete window.phoneNotifications;
			navigator.serviceWorker.register = async () => {
				throw new DOMException("Registration denied", "SecurityError");
			};
		});
		await enablePush.click();
		await page
			.getByText("The phone service could not start. Check your connection and browser permissions.")
			.waitFor();
		await page.evaluate(() => {
			delete navigator.serviceWorker.register;
		});
		const key = createECDH("prime256v1");
		key.generateKeys();
		// Replace only the browser's external push subscription. The worker, controls and host run normally.
		await page.evaluate(
			(details) => {
				// A new installation can reuse the origin while changing the host key.
				const subscription = (key) => ({
					options: { applicationServerKey: key.buffer },
					toJSON: () => details,
					unsubscribe: async () => {
						current = null;
						return true;
					},
				});
				let current = subscription(new Uint8Array(65));
				PushManager.prototype.getSubscription = async () => current;
				PushManager.prototype.subscribe = async ({ applicationServerKey }) => {
					if (current || applicationServerKey.length !== 65) throw new Error("Invalid subscription renewal");
					current = subscription(applicationServerKey);
					return current;
				};
			},
			{
				endpoint: "https://fcm.googleapis.com/fcm/send/fixture",
				keys: { p256dh: key.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") },
			},
		);
		await enablePush.click();
		const disablePush = page.getByRole("button", { name: "Turn off notifications" });
		await disablePush.waitFor({ timeout: 6000 });
		assert.ok(
			await page.evaluate(async () => {
				const { pushManager } = await navigator.serviceWorker.ready;
				const current = await pushManager.getSubscription();
				return new Uint8Array(current.options.applicationServerKey).some(Boolean);
			}),
			"Re-enabling notifications must replace the previous host key",
		);
		await disablePush.click();
		await enablePush.waitFor({ timeout: 6000 });
	}
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	// Hold the initial snapshot until a chat has requested approval on the host.
	const gate = await page.addInitScript(() => {
		const request = window.fetch;
		window.fetch = async (...args) => {
			const response = await request(...args);
			if (new URL(response.url).pathname === "/api/bootstrap") {
				window.fetch = request;
				await new Promise((resolve) => {
					window.releaseSnapshot = resolve;
				});
			}
			return response;
		};
	});
	try {
		await visitPage(page, origin);
		await page.waitForFunction(() => typeof window.releaseSnapshot === "function");
	} finally {
		await gate.dispose();
	}
	const href = await page.locator('link[rel="manifest"]').getAttribute("href");
	assert.equal(href, "/tome.webmanifest");
	const manifest = await (await page.request.get(origin + href)).json();
	assert.equal(manifest.name, "tome");
	assert.equal(manifest.short_name, "tome");
	assert.equal(manifest.display, "standalone");
	assert.deepEqual(
		manifest.icons.map((icon) => icon.sizes),
		["192x192", "512x512"],
	);
	for (const icon of manifest.icons) {
		const bytes = await (await page.request.get(origin + icon.src)).body();
		assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icon.sizes);
	}
	const brief = await host.runtime.createChannel({ agentId: agent.id });
	await host.runtime.sendMessage(brief.id, { content: "Create my brief." });
	const approval = await waitForResult("the brief approval", () =>
		desktop.evaluate(
			async (id) => (await (await fetch("/api/bootstrap")).json()).pendingApprovals.find((a) => a.channelId === id),
			brief.id,
		),
	);
	await page.evaluate(() => window.releaseSnapshot());
	const path = `/channel/${approval.channelId}`;
	const waiting = page.getByRole("region", { name: "In progress" }).getByRole("button", { name: /Needs approval/ });
	await waiting.waitFor({ timeout: 10000 });
	await waiting.click();
	await page.waitForURL(origin + path);
	if (!useWebKit) {
		await visitPage(page, origin);
		// Test the app's active worker on the final page, without registering a second time from the test.
		await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
		const cdp = await ctx.newCDPSession(page);
		let registration;
		cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
			const worker = registrations.find((x) => x.scopeURL === `${origin}/`);
			if (worker) registration = worker.isDeleted ? undefined : worker.registrationId;
		});
		await cdp.send("ServiceWorker.enable");
		// Reading platform notifications before Chromium reports display can lose a newly delivered notice.
		let displayed = false;
		cdp.on("BackgroundService.backgroundServiceEventReceived", ({ backgroundServiceEvent: event }) => {
			if (event.service === "notifications" && event.instanceId === approval.id && event.origin === `${origin}/`)
				displayed = true;
		});
		await cdp.send("BackgroundService.startObserving", { service: "notifications" });
		await cdp.send("BackgroundService.setRecording", { service: "notifications", shouldRecord: true });
		await cdp.send("ServiceWorker.deliverPushMessage", {
			origin,
			registrationId: await waitForResult("the phone worker registration", () => registration),
			data: JSON.stringify({ title: "tome needs your approval", tag: approval.id, path }),
		});
		await waitForResult("the approval notification to display", () => displayed);
		await cdp.send("BackgroundService.setRecording", { service: "notifications", shouldRecord: false });
		const notice = await waitForResult("the approval notification", () =>
			page.evaluate(async (tag) => {
				const reg = await navigator.serviceWorker.ready;
				const [n] = await reg.getNotifications({ tag });
				return n && { title: n.title, path: n.data, icon: n.icon };
			}, approval.id),
		);
		await cdp.detach();
		assert.equal(notice.title, "tome needs your approval");
		assert.equal(notice.path, path);
		// Alerts must appear even when the host cannot serve another image request.
		assert.equal(notice.icon, `data:image/png;base64,${await readFile(join(webDistDir, "tome-icon.png"), "base64")}`);
		await visitPage(page, origin + notice.path);
	} else {
		await visitPage(page);
	}
	await page
		.getByRole("button", { name: /Allow once/ })
		.first()
		.click();
	const approvedBrief = page.getByText("Your approved brief is ready.", { exact: true }).first();
	await approvedBrief.waitFor({ timeout: 12000 });
	assert.equal(await readFile(join(agent.workspaceDir, "brief.txt"), "utf8"), "Meeting confirmed");
	await page.getByRole("button", { name: "Work location, Paired host" }).tap();
	const location = page.getByRole("dialog", { name: "Work location" });
	await location.getByText(/paired computer/).waitFor();
	assert.equal(await location.getByLabel("Move this Git chat to").count(), 0);
	await location.getByRole("button", { name: "Close", exact: true }).tap();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	await host.db.createAttachment({
		channelId: approval.channelId,
		filename: "Résumé 预算.txt",
		mimeType: "text/plain",
		sizeBytes: 17,
		modality: "document",
		diskPath: join(agent.workspaceDir, "brief.txt"),
	});
	const notesPath = join(agent.workspaceDir, "notes.txt");
	await writeFile(notesPath, "From desktop");
	const archive = join(agent.workspaceDir, "reports", "drafts");
	await mkdir(archive, { recursive: true });
	const summary = join(archive, "summary.txt");
	await writeFile(summary, "Original draft");
	await showMenu();
	await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("button", { name: "Files" }).click();
	const mobile = page.getByRole("navigation", { name: "Mobile navigation" });
	const view = page.getByRole("complementary", { name: "Workspace" });
	await view.getByRole("button", { name: "Files", exact: true, pressed: true }).waitFor();
	for (const name of ["reports", "drafts", "summary.txt"])
		await view.getByText(name, { exact: true }).tap({ timeout: 8000 });
	const fileContents = view.getByRole("region", { name: "File contents" });
	await fileContents.getByText("Original draft").waitFor();
	await writeFile(summary, "Updated on desktop");
	await view.getByLabel("Refresh file preview").tap();
	await fileContents.getByText("Updated on desktop").waitFor();
	await view.getByRole("button", { name: "Back", exact: true }).tap();
	await view.getByRole("button", { name: "reports", exact: true }).tap();
	await view.getByText("drafts", { exact: true }).waitFor();
	await view.getByRole("button", { name: "workspace", exact: true }).tap();
	await view.getByText("notes.txt", { exact: true }).tap({ timeout: 8000 });
	await view.getByRole("button", { name: "Edit file", exact: true }).tap({ timeout: 8000 });
	const editor = page.getByRole("dialog", { name: "Edit file" });
	const textField = editor.getByLabel("File text");
	await textField.fill("Keep this draft");
	page.once("dialog", (dialog) => dialog.dismiss());
	await textField.press("Escape");
	assert.equal(await textField.inputValue(), "Keep this draft");
	await textField.press("Control+s");
	await editor.waitFor({ state: "hidden" });
	assert.equal(await readFile(notesPath, "utf8"), "Keep this draft");
	await view.getByRole("button", { name: "Edit file", exact: true }).tap();
	await textField.fill("Saved on phone");
	await editor.getByRole("button", { name: "Save file" }).tap();
	await editor.waitFor({ state: "hidden", timeout: 8000 });
	assert.equal(await readFile(notesPath, "utf8"), "Saved on phone");
	const selectedFile = fileContents.getByText("Saved on phone");
	await selectedFile.waitFor();
	await selectedFile.selectText();
	await page.getByRole("button", { name: "Quote selection", exact: true }).tap();
	const draftWithQuote = page.getByLabel("Message", { exact: true });
	await draftWithQuote.waitFor();
	assert.ok((await draftWithQuote.inputValue()).trim().endsWith("> notes.txt\n> Saved on phone"));
	await checkLiveWorkspace(page, host);
	await draftWithQuote.fill("");
	await showMenu();
	await mobile.getByRole("button", { name: "Files" }).tap();
	await view.getByRole("button", { name: "Files", exact: true, pressed: true }).waitFor();
	await view.getByLabel("More panels").tap();
	await view.getByRole("button", { name: "Preview", exact: true }).tap();
	const preview = page.getByRole("complementary", { name: "Document preview" });
	await preview.getByText("Ask the agent to open Preview, or start it on the host.").waitFor({ timeout: 3000 });
	assert.equal(await preview.getByLabel("Project entry").count(), 0);
	assert.equal(await preview.getByRole("button", { name: /^(?:Start|Run) preview$/ }).count(), 0);
	await writeFile(join(agent.workspaceDir, "index.html"), "<title>Phone preview</title><p>Shared draft</p>");
	const started = await fetch(`${host.url}/api/channels/${approval.channelId}/preview/app`, {
		method: "POST",
		headers: { "x-tome-token": host.token },
		body: JSON.stringify({ action: "start", entry: "index.html" }),
	});
	assert.equal(started.status, 200);
	const running = preview.getByRole("region", { name: "Running app" });
	await running.getByText("Phone preview", { exact: true }).waitFor();
	await running.getByRole("button", { name: "Stop", exact: true }).tap();
	await running.waitFor({ state: "detached" });
	await showMenu();
	await mobile.getByRole("button", { name: "Activity", exact: true }).click();
	await view.getByRole("button", { name: "Activity", exact: true, pressed: true }).waitFor();
	await checkPanelMenu(page, (item) => item.tap());
	await showMenu();
	await mobile.getByRole("button", { name: "Chat", exact: true }).click();
	await view.waitFor({ state: "detached" });
	await showMenu();
	await mobile.getByRole("button", { name: "More" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Chat files" }).click();
	await page.waitForURL(`${origin}/files`);
	await page.getByRole("searchbox").fill("missing");
	await page.getByText("No matching files").waitFor();
	await page.getByRole("searchbox").fill("预算");
	await page.getByText("Résumé 预算.txt", { exact: true }).waitFor();
	const downloadPromise = page.waitForEvent("download");
	await page.getByRole("button", { name: "Download Résumé 预算.txt" }).click();
	const download = await downloadPromise;
	assert.equal(download.suggestedFilename(), "Résumé 预算.txt");
	assert.equal(await readFile(await download.path(), "utf8"), "Meeting confirmed");
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	await page.getByRole("button", { name: "Open chat" }).click();
	await page.waitForURL(origin + path);
	await page.setViewportSize(devices[`${profile} landscape`].viewport);
	await visitPage(page);
	await approvedBrief.waitFor();
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	await checkOfflinePhone(page, true);
	await approvedBrief.waitFor();
	await clickToReload(page, desktop.getByRole("button", { name: "Revoke", exact: true }));
	await desktop.getByText(profile, { exact: true }).waitFor({ state: "hidden" });
	assert.equal((await ctx.request.get(`${origin}/api/bootstrap`)).status(), 401);
	const pairAgain = page.getByLabel("Pairing code");
	await pairAgain.waitFor();
	await getCode.click();
	await pairAgain.fill(await desktop.getByRole("status").locator("strong").textContent());
	await page.getByRole("button", { name: "Pair this device" }).tap();
	await page.locator('meta[name="tome-device"]').waitFor({ state: "attached" });
	await visitPage(page, `${origin}/settings/devices`);
	await clickToReload(page, page.getByRole("button", { name: "Unpair this device" }));
	await pairAgain.waitFor();
	assert.equal((await ctx.request.get(`${origin}/api/bootstrap`)).status(), 401);
	await checkOfflinePhone(page, false);
	assert.deepEqual(errors, []);
	await collectPage(page);
	await checkSharing(browser, desktop, host, model);
	await checkTeamInvitations(browser, host, model);
	await checkWidgetCollaboration(browser, host, model);
	await checkDocuments(browser, host, model);
	await checkBoards(browser, host, model);
	await collectPage(desktop);
	console.log(
		useWebKit
			? "WebKit iPhone 15 profile pairing, approval, download, rotation, revocation and shared discussions passed."
			: "Chromium Pixel 7 profile pairing, test push, approval, download, rotation, revocation and shared discussions passed.",
	);
} finally {
	await browser?.close();
	await relay?.close();
	await host?.close();
	await rm(dir, { recursive: true, force: true });
}
