import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { fauxProvider } from "@tome/ai";
import { NodeExecutionEnv } from "@tome/environments";
import { SshMachine } from "@tome/environments/node";
import { useSshFixture, collectPage, createTestHost, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkRemoteFiles(browser) {
	if (process.platform === "win32") return;
	const root = await mkdtemp(join(tmpdir(), "tome-transfer-"));
	const restoreMachines = useSshFixture("studio", root);
	class Studio extends NodeExecutionEnv {
		id = "ssh:studio";
	}
	const env = mock.method(SshMachine.prototype, "environment", (cwd) => new Studio({ cwd }));
	let fixture, page;
	try {
		await mkdir(join(root, "assets"));
		for (let i = 100; i < 400; i++) await writeFile(join(root, `report-${i}.txt`), `Report ${i}`);
		fixture = await createTestHost({ webDistDir });
		const { host } = fixture;
		const provider = fauxProvider({ provider: "test", models: [{ id: "test", name: "Atlas" }] });
		host.auth.models.setProvider(provider.provider);
		await host.db.updateSettings({ onboardingCompleted: true, defaultProvider: "test", defaultModel: "test" });
		const response = await fixture.request("/api/projects", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ name: "Studio", base: "agent-tome", machine: "studio" }),
		});
		const project = await response.json();
		assert.ok(response.ok, JSON.stringify(project));
		const chat = await host.runtime.createChannel({ agentId: project.id });
		page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
		page.setDefaultTimeout(5000);
		let activityRequests = 0;
		const activity = "**/api/computers/*/activity";
		await page.route(activity, (route) => {
			activityRequests++;
			return route.fulfill({ status: 503, json: { error: "Temporarily unavailable" } });
		});
		await fixture.open(page, `/channel/${chat.id}`);
		const button = (name) => page.getByRole("button", { name, exact: true });
		await button("Open navigation").tap();
		await page
			.getByRole("navigation", { name: "Mobile navigation" })
			.getByRole("button", { name: "Files", exact: true })
			.tap();
		const folder = button("assets");
		await folder.waitFor();
		assert.equal(activityRequests, 0, "Opening Files should not download the computer activity log");
		assert.ok(
			await folder.evaluate((node) => node.getBoundingClientRect().height >= 44),
			"Phone file rows need room for a fingertip",
		);
		const next = button("Next page");
		const previous = button("Previous page");
		await next.waitFor();
		assert.ok(await previous.isDisabled());
		await next.tap();
		const last = page.getByRole("button", { name: /report-399.txt/ });
		await last.tap();
		await page.getByLabel("File contents").getByText("Report 399").first().waitFor();
		await button("Back").tap();
		await last.waitFor();
		assert.ok(await next.isDisabled());
		await previous.press("Enter");
		await folder.tap();
		await page.getByText("Workspace folder is empty").waitFor();
		assert.equal(await next.count(), 0);
		async function pick(name, buffer) {
			const chooser = page.waitForEvent("filechooser");
			await button("Upload").tap();
			await (await chooser).setFiles({ name, mimeType: "text/plain", buffer });
		}
		const name = "Résumé notes.txt";
		const content = Buffer.from("Take one\n");
		await pick(name, content);
		const row = page.getByRole("button", { name: /Résumé notes/ });
		await row.waitFor();
		assert.deepEqual(await readFile(join(root, "assets", name)), content);
		const feedback = page.getByRole("status").filter({ hasText: /Uploaded/ });
		await feedback.waitFor();
		await pick(name, Buffer.from("Do not overwrite"));
		const error = page.getByRole("alert").filter({ hasText: /already exists/ });
		await error.waitFor();
		await button("Dismiss transfer error").tap();
		await error.waitFor({ state: "hidden" });
		assert.deepEqual(await readFile(join(root, "assets", name)), content);
		await pick("big.txt", Buffer.alloc(8 * 1024 * 1024 + 1));
		const large = page.getByRole("alert").filter({ hasText: /8 MiB/ });
		await large.waitFor();
		await button("Dismiss transfer error").tap();
		await row.tap();
		await page.getByLabel("File contents").getByText("Take one", { exact: false }).first().waitFor();
		const download = page.waitForEvent("download");
		await button("Download").tap();
		const received = await download;
		assert.equal(received.suggestedFilename(), name);
		assert.deepEqual(await readFile(await received.path()), content);
		assert.equal(await button("Edit file").count(), 0);
		const other = await browser.newPage({
			viewport: { width: 390, height: 844 },
			hasTouch: true,
			reducedMotion: "reduce",
		});
		other.setDefaultTimeout(5000);
		const control = (name) => other.getByRole("button", { name, exact: true });
		try {
			await fixture.open(other, "/settings/devices");
			await other.getByText("Files and terminal", { exact: true }).press("Enter");
			await other.getByText("Edit files · Off", { exact: true }).tap();
			const adminOnly = other
				.getByRole("group", { name: "Edit files", exact: true })
				.getByLabel("Administrators only");
			const targetHeight = () => adminOnly.evaluate((box) => box.labels[0].getBoundingClientRect().height);
			assert.ok((await targetHeight()) >= 44);
			await other.setViewportSize({ width: 1280, height: 800 });
			assert.ok((await targetHeight()) >= 24);
			await other.setViewportSize({ width: 390, height: 844 });
			await adminOnly.check();
			await other.getByText("Edit files by project", { exact: true }).tap();
			await other.getByLabel("Edit files for Studio", { exact: true }).selectOption("allow");
			await other.getByText("Terminal · All enabled", { exact: true }).tap();
			await other.getByRole("group", { name: "Terminal", exact: true }).getByLabel("All projects").uncheck();
			await other.getByText("Agent access · All enabled").tap();
			await other.getByLabel("All profiles and projects with enabled tools").uncheck();
			await control("Save SSH access").press("Enter");
			await other.getByText("Agent access · Off").waitFor();
			await other.getByText("Files and terminal", { exact: true }).tap();
			await other.getByText("Terminal · Off", { exact: true }).waitFor();
			await other.getByText("Edit files · Project rules", { exact: true }).waitFor();
			assert.ok(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
			await other.getByText("Edit files · Project rules", { exact: true }).tap();
			assert.ok(await adminOnly.isChecked());
			await collectPage(other);
			await fixture.open(other, `/channel/${chat.id}`);
			await control("Open navigation").tap();
			await other
				.getByRole("navigation", { name: "Mobile navigation" })
				.getByRole("button", { name: "Files", exact: true })
				.tap();
			await control("assets").tap();
			await other.getByRole("button", { name: /Résumé notes/ }).tap();
			await control("Edit file").tap();
			const draft = other.getByLabel("File text");
			await draft.fill("Keep this draft");
			await button("Refresh file preview").tap();
			await button("Edit file").tap();
			const first = page.getByLabel("File text");
			await first.fill("Café 🌙\n");
			await first.press("ControlOrMeta+s");
			await first.waitFor({ state: "hidden" });
			assert.equal(await readFile(join(root, "assets", name), "utf8"), "Café 🌙\n");
			await control("Save file").tap();
			await other
				.getByRole("alert")
				.filter({ hasText: /file changed/ })
				.waitFor();
			assert.equal(await draft.inputValue(), "Keep this draft");
			assert.equal(await readFile(join(root, "assets", name), "utf8"), "Café 🌙\n");

			await button("Edit file").tap();
			await first.fill("Check the destination");
			const url = "**/api/computers/*/file?*";
			let attempts = 0;
			await page.route(url, async (route) => {
				if (route.request().method() !== "PATCH") return route.continue();
				attempts++;
				if (attempts === 2) assert.equal((await route.fetch()).status(), 200);
				await route.abort();
			});
			const alert = page.getByRole("alert").filter({ hasText: /Could not confirm the remote save/ });
			await button("Save file").tap();
			await alert.waitFor();
			assert.equal(await readFile(join(root, "assets", name), "utf8"), "Café 🌙\n");
			const lost = page.waitForEvent("requestfailed", (request) => request.method() === "PATCH");
			await button("Save file").tap();
			await lost;
			await alert.waitFor();
			assert.equal(attempts, 2);
			assert.equal(await first.inputValue(), "Check the destination");
			assert.equal(await readFile(join(root, "assets", name), "utf8"), "Check the destination");
			await page.unroute(url);
			page.once("dialog", (dialog) => dialog.accept());
			await button("Cancel").tap();
			await first.waitFor({ state: "hidden" });
		} finally {
			await collectPage(other);
			await other.close();
		}
		await button("Back").tap();
		await button("workspace").tap();
		await row.waitFor({ state: "hidden" });
		await folder.waitFor();
		assert.equal(
			await page
				.getByRole("status")
				.filter({ hasText: /Uploaded/ })
				.count(),
			0,
		);
		await page.setViewportSize({ width: 320, height: 670 });
		await button("Open navigation").tap();
		await page
			.getByRole("navigation", { name: "Mobile navigation" })
			.getByRole("button", { name: "Activity", exact: true })
			.tap();
		await page.getByRole("alert").filter({ hasText: "Could not load activity" }).waitFor();
		assert.equal(await page.getByText("No computer activity yet").count(), 0);
		const active = page.getByRole("button", { name: "Activity", pressed: true, exact: true });
		assert.ok(
			await active.evaluate((node) => {
				const box = node.getBoundingClientRect(),
					parent = node.parentElement.getBoundingClientRect();
				return box.x >= parent.x - 1 && box.right <= parent.right + 1 && box.height >= 44;
			}),
			"Active workspace tab is visible at phone width",
		);
		await page.unroute(activity);
		await button("Retry").tap();
		await page.getByText("No computer activity yet").waitFor();

		const sessions = "**/api/terminals?*";
		await page.route(sessions, (route) => route.fulfill({ status: 503, json: { error: "Reconnecting" } }));
		await page.setViewportSize({ width: 1360, height: 870 });
		await button("Terminal").click();
		const status = async (text) => page.getByText(text, { exact: true }).waitFor({ timeout: 15000 });
		await status("Disconnected. Reconnecting…");
		await page.route(sessions, (route) => route.fulfill({ json: ["build"] }));
		await status("Choose a terminal");
		const list = page.getByLabel("Terminal session", { exact: true });
		assert.equal(await list.inputValue(), "-");
		await page.unroute(sessions);
		await status("Terminal access revoked");
		assert.equal(await list.isDisabled(), true);
	} finally {
		try {
			if (page) await collectPage(page);
		} finally {
			await page?.close();
			await fixture?.dispose();
			env.mock.restore();
			restoreMachines();
			await rm(root, { recursive: true, force: true });
		}
	}
}
