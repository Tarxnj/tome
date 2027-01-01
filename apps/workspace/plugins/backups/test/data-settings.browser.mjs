import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, readFile, writeFile, realpath, rename } from "node:fs/promises";
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { createTomeServer, visitPage, reconnectAndReload, waitForResult } from "../../../test/browser/browser-host.mjs";

export async function checkDataSettings(page, server) {
	const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
	await visitPage(page, server.url);
	await button("Settings").click();
	await page.getByRole("navigation", { name: "Settings sections" }).waitFor();
	await button("Workspace defaults").click();
	await page.getByText("Automatic compaction", { exact: true }).waitFor();

	await button("Preferences").click();
	const compact = page.getByRole("switch", { name: "Compact spacing" });
	await compact.click();
	await page.getByRole("switch", { name: "Compact spacing", checked: true }).waitFor();
	await visitPage(page);
	assert.equal(await compact.getAttribute("aria-checked"), "true");
	await compact.click();
	await page.getByRole("switch", { name: "Compact spacing", checked: false }).waitFor();
	await button("Data & Backup").click();
	await page.waitForURL("**/settings/data");
	const storage = "**/api/backups/key-storage";
	const useKeychain = button("Use system keychain");
	await useKeychain.waitFor();
	await useKeychain.press("Enter");
	const confirm = page.getByRole("dialog", { name: "Move the key into the system keychain?" });
	await confirm.waitFor();
	await confirm.getByRole("button", { name: "Cancel" }).click();
	await confirm.waitFor({ state: "hidden" });
	await useKeychain.press("Enter");
	await confirm.waitFor();
	await page.keyboard.press("Escape");
	await confirm.waitFor({ state: "hidden" });
	await page.route(storage, (route) =>
		route.request().method() === "GET"
			? route.continue()
			: route.fulfill({ status: 409, json: { error: "Keychain locked." } }),
	);
	await useKeychain.click();
	await confirm.getByRole("button", { name: "Move key" }).click();
	await confirm.getByRole("alert").filter({ hasText: "Keychain locked." }).waitFor();
	await page.unroute(storage);
	if (process.env.TOME_TEST_PRIVATE_KEYCHAIN !== "1") {
		await page.route(storage, (route) =>
			route.request().method() === "GET"
				? route.continue()
				: route.fulfill({ json: route.request().postDataJSON() }),
		);
	}
	await confirm.getByRole("button", { name: "Move key" }).click();
	await button("Use private file").click();
	await page
		.getByRole("dialog", { name: "Move the key back to a private file?" })
		.getByRole("button", { name: "Move key" })
		.click();
	await useKeychain.waitFor();
	await page.unroute(storage);
	const activity = button("Live worker activity");
	await activity.press("Enter");
	const live = page.getByRole("region", { name: "Live worker activity" });
	await live.getByText("Host process", { exact: true }).waitFor();
	await live.locator("summary").filter({ hasText: "Host process" }).press("Enter");
	await live.getByText("Process ID", { exact: true }).waitFor();
	await live.getByText("Chats run in the host process.").waitFor();
	await activity.press("Space");
	await live.waitFor({ state: "detached" });
	const workers = "**/api/diagnostics/workers*";
	await page.route(workers, (route) => route.fulfill({ status: 503, json: { error: "Workers unavailable." } }));
	await activity.press("Enter");
	const retry = live.getByRole("button", { name: "Retry" });
	await retry.waitFor();
	await page.unroute(workers);
	await page.route(workers, (route) => {
		const at = Date.now();
		const host = { pid: 1075, rss: 162666000, heap: 56109144, cpuMs: 20843, uptimeMs: 121352 };
		const workers = ["running", "starting", "idle", "recovering", "queued"].map((phase, i) => ({
			id: 19310 + i,
			phase,
			since: at - 24000,
			...(phase === "running" || phase === "idle" ? { sample: { ...host, pid: 2000 + i } } : {}),
		}));
		return route.fulfill({
			json: { kind: "snapshot", token: "a", value: { pool: { capacity: 4, updating: true, workers }, at, host } },
		});
	});
	await retry.click();
	await live.getByText(/^Session 19314\s*Queued/).waitFor();
	await live.locator("summary").filter({ hasText: "Session 19310" }).press("Space");
	await live.getByText("2000", { exact: true }).waitFor();
	await activity.click();
	await live.waitFor({ state: "detached" });
	await page.unroute(workers);
	const diagnostics = page
		.getByRole("switch", { name: "Record local diagnostics" })
		.and(page.locator(':not([aria-disabled="true"])'));
	await diagnostics.focus();
	await diagnostics.press("Space");
	await page.getByRole("switch", { name: "Record local diagnostics", checked: true }).waitFor();
	const recorder = server.runtime.diagnostics;
	assert.ok(recorder);
	await recorder.telemetry.startSpan(
		{
			name: "tome.agent.step",
			attributes: { "run.id": "private-run", "step.key": "private-step", attempt: 2, activity: "tool.exec" },
		},
		(span) => span.setStatus({ status: "error" }),
	);
	const timings = page.getByRole("list", { name: "Recent agent timings" });
	await timings.waitFor({ timeout: 10000 });
	assert.match(await timings.innerText(), /Try 2/);
	assert.match(await timings.innerText(), /Failed/);
	assert.doesNotMatch(await timings.innerText(), /private-/);
	const traces = "**/api/diagnostics/traces";
	const traceError = (route) => route.fulfill({ status: 503, json: { error: "Traces unavailable." } });
	await page.route(traces, traceError);
	await button("Inspect traces").click();
	const notice = page.getByRole("alert").filter({ hasText: "Traces unavailable." });
	await notice.waitFor({ timeout: 5000 });
	await page.unroute(traces, traceError);
	await notice.getByRole("button", { name: "Retry" }).press("Enter");
	await page.getByLabel("Recorded trace", { exact: true }).selectOption({ index: 1 });
	await page.getByRole("list", { name: "Selected trace" }).waitFor();
	assert.equal(await timings.count(), 0);
	await button("Recent timings").click();
	await timings.waitFor();
	assert.equal(await page.getByRole("list", { name: "Selected trace" }).count(), 0);
	await button("Inspect traces").click();
	await page.getByLabel("Recorded trace", { exact: true }).selectOption({ index: 1 });
	await page.getByRole("list", { name: "Selected trace" }).waitFor();
	await button("Clear timings").click();
	await page.getByRole("list", { name: "Selected trace" }).waitFor({ state: "hidden" });
	await timings.waitFor({ state: "hidden" });
	assert.equal(recorder.snapshot().count, 0);
	await diagnostics.press("Space");
	await page.getByRole("switch", { name: "Record local diagnostics", checked: false }).waitFor();
	await button("Create backup").click();
	await page.getByText("Backup verified.", { exact: true }).waitFor();
	const fetchDownload = async (name) => {
		const download = page.waitForEvent("download");
		await button(name).click();
		return readFile(await (await download).path());
	};
	const description = await button("Download backup").getAttribute("aria-description");
	assert.match(description, /^tome-backup-.*\.sqlite$/);
	assert.equal(await button("Delete backup").getAttribute("aria-description"), description);
	const snapshot = await fetchDownload("Download backup");
	assert.equal(snapshot.subarray(0, 15).toString(), "SQLite format 3");
	await page
		.getByText("Imported chats are history only. Runs and pending approvals stay on the original host.")
		.waitFor();
	const archive = await fetchDownload("Export JSON");
	assert.ok(archive.toString().includes("tome-export-v1"));
	const picker = page.getByLabel("Choose JSON archive");
	await picker.setInputFiles({ name: "not-json.json", mimeType: "application/json", buffer: Buffer.from("{") });
	await button("Import archive").click();
	await page.getByText("Choose a valid JSON archive.").waitFor();
	await picker.setInputFiles({ name: "workspace.json", mimeType: "application/json", buffer: archive });
	await button("Import archive").click();
	await page.getByText(/Import complete/).waitFor({ timeout: 6000 });
	await page.setViewportSize({ width: 360, height: 780 });
	assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true);
	await button("Delete backup").click();
	await page.getByRole("dialog", { name: "Delete this backup?" }).waitFor();
	await page.keyboard.press("Escape");
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	await button("Download backup").waitFor();
	await button("Delete backup").click();
	await button("Cancel").click();
	await page.getByRole("dialog").waitFor({ state: "hidden" });
	await button("Download backup").waitFor();
	await button("Delete backup").click();
	await page.getByRole("dialog").getByRole("button", { name: "Delete backup", exact: true }).click();
	await page.getByText("No backups yet.").waitFor();
	assert.equal(await page.getByText("Manage installation").count(), 0);
	await page.route("**/api/bootstrap", async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...(await response.json()), managedInstallation: true } });
	});
	let sent;
	let accepted = false;
	await page.route("**/api/installation", (route) => {
		sent = route.request().postDataJSON();
		return route.fulfill({
			json: accepted
				? sent.action === "restart"
					? { message: "Restarting.", restarting: true }
					: { message: "Closing.", restarting: false }
				: { message: "Cancelled. No changes made." },
		});
	});
	try {
		await visitPage(page);
		await page.getByText("Manage installation", { exact: true }).click();
		await page.getByLabel("Installation action").selectOption("restart");
		await button("Review in terminal").click();
		await page.getByText("Cancelled. No changes made.").waitFor();
		assert.deepEqual(sent, { action: "restart" });
		await page.getByLabel("Installation action").selectOption("backup");
		await button("Review in terminal").click();
		await page.getByText("Cancelled. No changes made.").waitFor();
		assert.deepEqual(sent, { action: "backup" });
		accepted = true;
		await page.getByLabel("Installation action").selectOption("restart");
		await button("Review in terminal").click();
		await page.getByText("Restarting.", { exact: true }).waitFor();
		assert.ok(await button("Review in terminal").isDisabled());
		await reconnectAndReload(page);
		await page.getByText("Manage installation", { exact: true }).click();
		await page.getByLabel("Installation action").selectOption("remove");
		await button("Review in terminal").click();
		await page.getByText("Closing.", { exact: true }).waitFor();
		assert.ok(await button("Review in terminal").isDisabled());
		assert.ok(await page.getByLabel("Installation action").isDisabled());
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
	} finally {
		await page.unroute("**/api/installation");
		await page.unroute("**/api/bootstrap");
	}
	await page.setViewportSize({ width: 1300, height: 860 });
}

export async function checkAutomaticBackups({ page, server }) {
	const volume = await mkdtemp(join(tmpdir(), "tome-drive-"));
	const external = await realpath(await mkdtemp(join(tmpdir(), "tome-project-")));
	const button = (name) => page.getByRole("button", { name, exact: true });
	try {
		await server.db.updateSettings({ defaultWorkspaceDir: external });
		await page.route(
			"**/api/backups/continuous",
			(route) => route.fulfill({ status: 503, json: { error: "Backup drive unavailable." } }),
			{ times: 1 },
		);
		await visitPage(page, `${server.url}/settings/data`);
		await page.getByRole("alert").filter({ hasText: "Backup drive unavailable." }).waitFor();
		await button("Retry").press("Enter");
		await button("Set up automatic backups").click();
		const folder = page.getByLabel("Backup folder", { exact: true });
		await folder.fill(volume);
		await button("Cancel").click();
		await button("Set up automatic backups").click({ timeout: 5000 });
		assert.equal(await folder.inputValue(), "");
		await folder.fill(volume);
		await button("Start automatic backups").click();
		await page.getByText(/Saved revision 1/).waitFor();
		await button("Verify backup").press("Enter");
		const verified = page.getByText(/Verified revision 1/);
		await verified.waitFor({ timeout: 7000 });
		const store = join(volume, "tome-recovery");
		const offline = join(volume, "offline");
		await rename(store, offline);
		await button("Verify backup").click();
		await page.getByRole("alert").filter({ hasText: "Check the backup drive" }).waitFor();
		await verified.waitFor({ state: "hidden" });
		await rename(offline, store);
		await button("Verify backup").click();
		await verified.waitFor({ timeout: 7000 });
		await rename(store, offline);
		await button("Back up now").click();
		const disconnected = page.getByRole("alert").filter({ hasText: "Reconnect" });
		await disconnected.waitFor();
		await visitPage(page);
		await disconnected.waitFor();
		assert.equal(await verified.count(), 0);
		await rename(offline, store);
		await button("Verify backup").click();
		await verified.waitFor({ timeout: 5000 });
		const previousFailure = page.getByRole("alert").filter({ hasText: "last save failed" });
		await previousFailure.waitFor({ timeout: 3000 });
		await disconnected.waitFor({ state: "hidden" });
		await button("Back up now").click();
		await previousFailure.waitFor({ state: "hidden" });
		await button("Verify backup").click();
		await verified.waitFor();
		await page.getByText(/External projects to back up separately/).click();
		await page.getByText(external, { exact: true }).waitFor();
		await visitPage(page);
		await button("Back up now").click();
		await button("Turn off automatic backups").waitFor();
		await visitPage(page, `${server.url}/settings/appearance`);
		await page.getByRole("combobox", { name: "Interface language" }).selectOption("fr");
		await page.getByRole("heading", { name: "Apparence", exact: true }).waitFor();
		await visitPage(page, `${server.url}/settings/data`);
		const nextSave = page.waitForResponse(
			(response) => response.request().method() === "POST" && response.url().endsWith("/api/backups/continuous"),
		);
		await button("Sauvegarder maintenant").click();
		const save = await nextSave;
		assert.deepEqual(save.request().postDataJSON(), { action: "save" });
		assert.equal(save.ok(), true);
		const { revision } = await save.json();
		await page.getByText("Exécutions inachevées", { exact: true }).waitFor();
		await page.getByText("Approbations en attente", { exact: true }).waitFor();
		await page.getByText(/Les discussions importées contiennent uniquement l’historique/).waitFor();
		await button("Vérifier la sauvegarde").click();
		await page.getByText(`Version ${revision} vérifiée`, { exact: false }).waitFor({ timeout: 7000 });
		await button("Désactiver les sauvegardes automatiques").click();
		await button("Configurer les sauvegardes automatiques").waitFor();
	} finally {
		await rm(volume, { recursive: true, force: true });
		await rm(external, { recursive: true, force: true });
	}
}

export async function checkDesktopRestore({ page, server }) {
	const home = await realpath(await mkdtemp(join(tmpdir(), "tome-handoff-")));
	const source = join(home, "original"),
		volume = join(home, "saved"),
		destination = join(home, "restored"),
		original = join(home, "old project"),
		kept = join(home, "new project");
	try {
		await Promise.all([volume, destination, kept].map((path) => mkdir(path)));
		const first = await createTomeServer({ port: 0, dataDir: source, webDistDir: null });
		try {
			const faux = fauxProvider({ provider: "fixture", models: [{ id: "local", name: "Local", reasoning: false }] });
			first.auth.models.setProvider(faux.provider);
			await first.db.updateSettings({
				defaultWorkspaceDir: original,
				defaultProvider: "fixture",
				defaultModel: "local",
				onboardingCompleted: true,
			});
			const chat = await first.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
			faux.setResponses([
				fauxAssistantMessage([fauxToolCall("write", { path: "note.md", content: "waiting" })], {
					stopReason: "toolUse",
				}),
			]);
			await first.runtime.sendMessage(chat.id, { content: "Write the note" });
			await waitForResult("a pending write", async () => (await first.db.approvals.list({ status: "pending" }))[0]);
			const save = async (action) =>
				fetch(`${first.url}/api/backups/continuous`, {
					method: "POST",
					headers: { "content-type": "application/json", "x-tome-token": first.token },
					body: JSON.stringify(action),
				});
			const draft = join(source, "workspaces", "default", "draft.txt");
			await writeFile(draft, "first");
			assert.equal((await save({ action: "enable", directory: volume })).status, 200);
			await writeFile(draft, "updated");
			assert.equal((await save({ action: "save" })).status, 200);
		} finally {
			await first.close();
		}
		await visitPage(page, `${server.url}/settings/data`);
		const open = page.getByRole("button", { name: "Restore a workspace", exact: true });
		await open.press("Enter", { timeout: 4000 });
		const dialog = page.getByRole("dialog", { name: "Restore a workspace" });
		const button = (name) => dialog.getByRole("button", { name, exact: true });
		await dialog.getByLabel("Backup folder", { exact: true }).fill(kept);
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await open.click();
		assert.equal(await dialog.getByLabel("Backup folder", { exact: true }).inputValue(), "");
		await button("Cancel").click();
		await open.click();
		await dialog.getByLabel("Backup folder", { exact: true }).fill(kept);
		await button("Find backups").click();
		await dialog.getByRole("alert").waitFor();
		await dialog.getByLabel("Backup folder", { exact: true }).fill(volume);
		await button("Find backups").click();
		const revision = dialog.getByRole("combobox", { name: "Saved revision" });
		assert.equal(await revision.inputValue(), "2");
		await revision.selectOption("1");
		const keys = dialog.getByLabel("Folder with the original master.key");
		await keys.fill(server.db.dataDir);
		await button("Review backup").click();
		await dialog.getByRole("alert").filter({ hasText: "Check the original key and replica integrity." }).waitFor();
		await keys.fill(source);
		await page.route(
			"**/api/backups/restore",
			async (route) => {
				const response = await route.fetch();
				const { createdAt, projectFolders, receipt } = await response.json();
				await route.fulfill({ response, json: { createdAt, projectFolders, receipt } });
			},
			{ times: 1 },
		);
		await button("Review backup").press("Enter");
		await dialog.getByText("These records don’t show which runs or approvals can resume.").waitFor();
		assert.equal(await dialog.getByText("Pending approvals", { exact: true }).count(), 0);
		const restore = button("Restore revision 1");
		assert.equal(await restore.isDisabled(), true);
		await button("Back").click();
		await button("Back").click();
		await button("Find backups").click();
		await revision.selectOption("1");
		await keys.fill(source);
		await button("Review backup").press("Enter");
		await dialog.getByText("Pending approvals", { exact: true }).waitFor();
		assert.deepEqual(await dialog.getByRole("definition").allTextContents(), ["1", "1 · save a file"]);
		await dialog.getByText("save a file", { exact: true }).waitFor();
		await dialog.getByText("Original master.key verified.").waitFor();
		await dialog.getByText(/Pending approvals still need your decision/).waitFor();
		await dialog.getByText(/Check external actions before retrying/).waitFor();
		await page.keyboard.press("Tab");
		const reset = dialog.getByLabel("Restore without saved sign-ins");
		assert.ok(await reset.evaluate((field) => field === document.activeElement));
		await reset.press("Space");
		await dialog.getByText(/The new copy will use a fresh master.key/).waitFor();
		await page.keyboard.press("Tab");
		assert.ok(
			await dialog.getByLabel(`New folder for ${original}`).evaluate((field) => field === document.activeElement),
		);
		await page.setViewportSize({ width: 360, height: 760 });
		await dialog.getByLabel("Save the restored workspace in").fill(destination);
		await dialog.getByLabel(`New folder for ${original}`).fill(kept);
		await dialog.getByRole("checkbox", { name: /stopped the original host/ }).check();
		assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
		await restore.click();
		const restored = join(destination, "tome-restored-1");
		await dialog.getByText(restored, { exact: true }).waitFor();
		assert.equal(await readFile(join(restored, "workspaces", "default", "draft.txt"), "utf8"), "first");
		assert.notDeepEqual(await readFile(join(restored, "master.key")), await readFile(join(source, "master.key")));
		await assert.rejects(readFile(join(kept, "note.md")), { code: "ENOENT" });
		await button("Done").press("Enter");
		await dialog.waitFor({ state: "hidden" });
	} finally {
		await rm(home, { recursive: true, force: true });
	}
}
