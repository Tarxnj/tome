import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { visitPage, createTomeServer, webDistDir } from "../../../test/browser/browser-host.mjs";

export async function checkManagedPluginSettings({ page, dataDir }) {
	const policyFile = join(dataDir, "activity.json");
	const policy = (locks) =>
		writeFile(
			policyFile,
			JSON.stringify({
				version: 1,
				label: "Studio",
				scopes: { "plugin:approvals": { defaults: { maxAuditRows: 20 }, locks } },
			}),
		);
	await policy({ allowAuditExport: false });
	const host = await createTomeServer({
		port: 0,
		dataDir: join(dataDir, "plugin-settings"),
		webDistDir,
		policyFile,
		appExtensions: [
			{
				name: "proofing",
				managedSettings: {
					format: { type: "choice", label: "Review format", options: ["short", "full"], default: "short" },
				},
			},
		],
	});
	const root = page.getByRole("region", { name: "Settings", exact: true });
	const button = (name) => root.getByRole("button", { name, exact: true });
	const rows = root.getByRole("spinbutton", { name: "Maximum activity rows" });
	const enabled = root.getByRole("switch", { name: "Allow activity export" });
	const visit = () => visitPage(page, `${host.url}/settings/preferences`);
	try {
		await visit();
		await root.getByRole("heading", { name: "Plugin settings" }).waitFor();
		assert.equal(await enabled.isDisabled(), true);
		assert.equal(await enabled.getAttribute("aria-checked"), "false");
		await root.getByText("Managed by Studio", { exact: true }).waitFor();
		await root.getByText("Administrator default", { exact: true }).waitFor();
		assert.equal(await rows.inputValue(), "20");
		await rows.fill("7");
		await rows.press("Enter");
		await root.getByText("Personal setting", { exact: true }).waitFor();
		await policy({ allowAuditExport: false, maxAuditRows: 3 });
		await button("Reload managed settings").click();
		await root.getByRole("spinbutton", { name: "Maximum activity rows", disabled: true }).waitFor();
		assert.equal(await rows.inputValue(), "3");
		await visitPage(page, `${host.url}/activity`);
		await page.getByRole("button", { name: "Export CSV", disabled: true }).waitFor();
		await policy({});
		await page.getByRole("button", { name: "Export CSV", disabled: false }).waitFor();
		await visit();
		assert.equal(await rows.inputValue(), "7");
		await button("Use default").click();
		await button("Use default").waitFor({ state: "detached" });
		assert.equal(await rows.inputValue(), "20");
		await root.getByRole("combobox", { name: "Review format" }).selectOption("full");
		await button("Use default").waitFor();
		assert.deepEqual(await host.db.pluginSettings("proofing"), { format: "full" });
		await enabled.click();
		await root.getByRole("switch", { name: "Allow activity export", checked: false }).waitFor();
		assert.equal((await host.db.pluginSettings("approvals")).allowAuditExport, false);
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
	} finally {
		await host.close();
	}
}
