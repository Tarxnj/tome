import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { webdavFixture } from "../../../../../packages/kit/test/fixtures/webdav.ts";
import { createTomeServer, visitPage, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkRemoteBackups({ page, server }) {
	const work = await realpath(await mkdtemp(join(tmpdir(), "tome-dav-ui-")));
	const previous = getCACertificates();
	const dav = await webdavFixture();
	const backup = join(work, "original");
	const parent = join(work, "restored");
	const original = await createTomeServer({ dataDir: backup, port: 0, webDistDir });
	const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const phrase = "fresh install backup phrase";
	const credentials = async () => {
		await fill("WebDAV folder URL", dav.url);
		await fill("WebDAV username", "fixture");
		await fill("WebDAV password", "local-password");
	};
	try {
		setDefaultCACertificates([dav.ca]);
		await mkdir(parent);
		await writeFile(join(backup, "workspaces", "default", "report.txt"), "Data from another host");
		await page.route(
			"**/api/backups/remote",
			(route) => route.fulfill({ status: 503, json: { error: "Backup status unavailable." } }),
			{ times: 1 },
		);
		await visitPage(page, `${original.url}/settings/data`);
		await page.getByRole("alert").filter({ hasText: "Backup status unavailable." }).waitFor();
		await button("Retry").click();
		await button("Set up remote backups").click();
		await page.route("**/api/machines", (route) =>
			route.fulfill({ json: { work: {}, machines: ["vault"], workspaces: [], forwards: [] } }),
		);
		await page.getByLabel("Remote destination").selectOption("ssh");
		await page.getByLabel("Backup machine").selectOption("vault");
		await fill("Remote folder", "/home/backup/tome");
		await fill("Recovery passphrase", phrase);
		await fill("Repeat passphrase", phrase);
		assert.ok(await button("Start remote backups").isEnabled());
		await page.unroute("**/api/machines");
		await page.getByLabel("Remote destination").selectOption("webdav");
		await credentials();
		await fill("Recovery passphrase", phrase);
		await fill("Repeat passphrase", `${phrase}!`);
		assert.equal(await button("Start remote backups").isDisabled(), true);
		await fill("Repeat passphrase", phrase);
		await fill("Revisions to keep", "3");
		await button("Start remote backups").click();
		await page.getByText(/Saved revision 1/).waitFor({ timeout: 12000 });
		await button("Verify backup").click();
		await page.getByText(/Verified revision 1/).waitFor();
		const settings = dav.objects.get("recovery-key");
		assert.ok(settings);
		dav.objects.delete("recovery-key");
		await button("Verify backup").click();
		await page.getByRole("alert").filter({ hasText: "recovery-key" }).waitFor();
		assert.equal(await page.getByText(/Verified revision 1/).count(), 0);
		dav.objects.set("recovery-key", settings);
		await button("Verify backup").click();
		await page.getByText(/Verified revision 1/).waitFor();
		await button("Change schedule").click();
		await fill("Minutes between backups", "35");
		await button("Save schedule").click();
		await page.getByText("Every 35 min · Keep 3 revisions", { exact: true }).waitFor();
		await writeFile(join(backup, "workspaces", "default", "report.txt"), "A newer draft");
		await button("Back up now").click();
		await page.getByText(/Saved revision 2/).waitFor({ timeout: 12000 });
		assert.equal(await page.getByText(/Verified revision/).count(), 0);
		await button("Turn off remote backups").click();
		await button("Set up remote backups").waitFor();
		await visitPage(page, `${server.url}/settings/data`);
		await original.close();
		await rm(backup, { recursive: true, force: true, maxRetries: 3 });
		await button("Restore a workspace").click();
		await page.getByLabel("Backup source").selectOption("webdav");
		await credentials();
		await button("Find backups").click();
		const revision = page.getByRole("combobox", { name: "Saved revision", exact: true });
		assert.equal(await revision.inputValue(), "2");
		await revision.selectOption("1");
		await fill("Recovery passphrase", phrase);
		await button("Review backup").click();
		const dialog = page.getByRole("dialog", { name: "Restore a workspace" });
		await dialog.getByText("Pending approvals", { exact: true }).waitFor();
		assert.deepEqual(await dialog.getByRole("definition").allTextContents(), ["0", "0"]);
		assert.equal(await dialog.getByText("Original master.key verified.").count(), 0);
		await dialog.getByLabel("Folder with the original master.key").waitFor();
		await page.getByLabel("Restore without saved sign-ins").check();
		await dialog.getByText(/The new copy will use a fresh master.key/).waitFor();
		await page.getByLabel("Save the restored workspace in").fill(parent);
		await page.getByRole("checkbox", { name: /I stopped the original host/ }).check();
		await button("Restore revision 1").click();
		const restored = join(parent, "tome-restored-1");
		await page.getByText(restored, { exact: true }).waitFor({ timeout: 12000 });
		assert.equal(
			await readFile(join(restored, "workspaces", "default", "report.txt"), "utf8"),
			"Data from another host",
		);
	} finally {
		setDefaultCACertificates(previous);
		await original.close();
		await dav.close();
		await rm(work, { force: true, recursive: true, maxRetries: 3 });
	}
}
