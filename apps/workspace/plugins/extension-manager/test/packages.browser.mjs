import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { packageRepository } from "./package-repository.ts";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkPackageInstall({ server, page, dataDir }) {
	const { source, marker } = await packageRepository(dataDir);
	const { repository, commit } = await source("1.1.0");
	await visitPage(page, `${server.url}/settings/extensions`);
	const summary = page.getByText("Install from Git or npm", { exact: true });
	await summary.click();
	const form = summary.locator("..");
	await form.getByRole("combobox", { name: "Source" }).selectOption("git");
	await form.getByLabel("Repository URL or local path").fill(repository);
	await form.getByLabel("Full commit hash").fill(commit);
	const button = (name) => form.getByRole("button", { name, exact: true });
	// Add a transitive dependency to the discarded review without contacting a public registry.
	const integrity = `sha512-${createHash("sha512").update("fixture").digest("base64")}`;
	const path = "node_modules/example/node_modules/helper";
	await page.route(
		"**/api/plugin-packages",
		async (route) => {
			const response = await route.fetch();
			const json = await response.json();
			json.review.dependencies.push({ name: "helper", version: "2.0.0", path, integrity, optional: false });
			await route.fulfill({ response, json });
		},
		{ times: 1 },
	);
	await button("Review package").click();
	await form.getByText("Review dependencies · 1").click();
	await form.getByText("helper@2.0.0", { exact: true }).press("Enter");
	await form.getByText(path, { exact: true }).waitFor({ timeout: 4000 });
	await form.getByText(integrity, { exact: true }).waitFor();
	await form.getByText("Review executable code", { exact: true }).click();
	assert.match(await form.locator("pre").innerText(), /1\.1\.0/);
	assert.equal(existsSync(marker), false);
	await button("Discard").click();
	const selected = await source("1.1.1", false, "post");
	await form.getByRole("combobox", { name: "Git reference" }).selectOption("branch");
	await form.getByLabel("Branch name").fill("main");
	await form.getByLabel("Plugin in collection (optional)").fill("post");
	await button("Review package").click();
	await form.getByText(selected.commit, { exact: true }).waitFor();
	await form.getByText("plugins/post/plugin.ts", { exact: true }).waitFor();
	assert.equal(existsSync(marker), false);
	await source("1.1.2", false, "post");
	await button("Trust and install").click();
	await form.getByRole("status").filter({ hasText: "Plugin installed." }).waitFor();
	assert.equal(await readFile(marker, "utf8"), "1.1.1");
	const plugins = page.getByRole("heading", { name: "Trusted host plugins" }).locator("..");
	await plugins.getByRole("button", { name: "Disable", exact: true }).click();
	await plugins.getByRole("button", { name: "Enable", exact: true }).waitFor();
	await plugins.getByRole("button", { name: "Remove", exact: true }).click();
	await plugins.waitFor({ state: "detached" });
}
