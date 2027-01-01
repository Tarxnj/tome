import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { packageRepository } from "./package-repository.ts";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkChatInstall({ server, page, faux }) {
	const author = await server.db.createProfile({ name: "Plugin author", enabledTools: ["read", "bash"] });
	await mkdir(author.workspaceDir, { recursive: true });
	const { source, marker } = await packageRepository(author.workspaceDir);
	const plugin = { ...(await source("2.1.0", false, "post", "1.2.0")), plugin: "post" };
	const chat = await server.runtime.createChannel({ agentId: author.id, approvalMode: "auto_approve" });
	const work = page.getByRole("button", { name: "Work location, This computer", exact: true });
	await visitPage(page, `${server.url}/channel/${chat.id}`);
	await work.click();
	await page.getByRole("button", { name: "Allow access", exact: true }).click();
	await page.getByRole("button", { name: "Revoke access", exact: true }).waitFor();
	await page.keyboard.press("Escape");
	const finish = Promise.withResolvers();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("manage_plugin", { action: "install", plugin })], { stopReason: "toolUse" }),
		async () => {
			await finish.promise;
			return fauxAssistantMessage("The packages are queued.");
		},
	]);
	try {
		const input = page.getByLabel("Message", { exact: true });
		await input.fill("Install the post plugin from this project.");
		await input.press("Enter");
		const once = page.getByRole("button", { name: /Allow once/ });
		await once.waitFor();
		assert.equal(await page.getByRole("button", { name: /always allow/i }).count(), 0);
		assert.equal(existsSync(marker), false);
		await once.click();
		await work.click();
		const dialog = page.getByRole("dialog", { name: "Work location" });
		await dialog.getByText("Install test-post", { exact: true }).waitFor();
		await dialog.getByText("calendar@1.2.0", { exact: true }).waitFor({ timeout: 3000 });
		assert.equal(existsSync(marker), false);
	} finally {
		finish.resolve();
	}
	await page.getByText("Applied", { exact: true }).waitFor();
	assert.equal(existsSync(marker), true);
}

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
	const selected = await source("1.1.1", false, "post", "1.0.0");
	await form.getByRole("combobox", { name: "Git reference" }).selectOption("branch");
	await form.getByLabel("Branch name").fill("main");
	await form.getByLabel("Plugin in collection (optional)").fill("post");
	await button("Review package").click();
	await form.getByText("Required plugins · 1").waitFor();
	assert.equal(await form.getByText(selected.commit, { exact: true }).count(), 2);
	const calendar = form.getByRole("listitem").filter({ hasText: "calendar" });
	await calendar.getByText("1.0.0", { exact: true }).waitFor();
	await calendar.getByText("Review executable code", { exact: true }).press("Enter");
	assert.match(await calendar.locator("pre").innerText(), /1\.0\.0/);
	await form.getByText("plugins/post/plugin.ts", { exact: true }).waitFor();
	assert.equal(existsSync(marker), false);
	await source("1.1.2", false, "post");
	await button("Trust and install all").click();
	await form.getByRole("status").filter({ hasText: "Plugin installed." }).waitFor();
	assert.equal(await readFile(marker, "utf8"), "1.1.1");
	const plugins = page.getByRole("heading", { name: "Trusted host plugins" }).locator("..");
	const post = plugins.getByText(/^test-post ·/).locator("..");
	await post.getByRole("button", { name: "Disable", exact: true }).click();
	await post.getByRole("button", { name: "Enable", exact: true }).waitFor();
	await post.getByRole("button", { name: "Remove", exact: true }).click();
	await post.waitFor({ state: "detached" });
	await plugins.getByRole("button", { name: "Remove", exact: true }).click();
	await plugins.waitFor({ state: "detached" });
}
