import assert from "node:assert/strict";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkWorkspaceOwners(browser, desktop, origin) {
	const click = (name) => desktop.getByRole("button", { name, exact: true }).click();
	await click("Workspace owners");
	await desktop.getByLabel("Owner name").fill("Kiran");
	await click("Add owner");
	await click("Trust and issue key");
	const secret = desktop.locator("[data-owner-key]");
	const key = await secret.innerText();
	assert.match(key, /^[\w-]{43}$/);
	await click("Hide key");
	await secret.waitFor({ state: "detached" });
	// Cancelling a duplicate request clears its error without replacing the working key.
	const label = desktop.getByLabel("Owner name");
	await label.fill("Kiran");
	await click("Add owner");
	await click("Trust and issue key");
	const duplicate = desktop.getByRole("alert").filter({ hasText: "already registered" });
	await duplicate.waitFor();
	await click("Cancel");
	await duplicate.waitFor({ state: "detached" });
	assert.equal(await label.inputValue(), "Kiran");
	assert.equal(await secret.count(), 0);
	const user = await browser.newPage({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 } });
	user.setDefaultTimeout(12000);
	try {
		await visitPage(user, origin);
		await user.getByText("Sign in with an owner key", { exact: true }).click();
		await user.getByLabel("Owner key", { exact: true }).fill(key);
		await user.getByLabel("Sign-in label").fill("Kiran phone");
		const entered = user.waitForResponse((r) => r.url() === `${origin}/api/bootstrap` && r.status() === 200);
		await user.getByRole("button", { name: "Open my workspace" }).click();
		await entered;
		await visitPage(user, `${origin}/settings/devices`);
		await user.getByText("Kiran", { exact: true }).first().waitFor();
		assert.equal(await user.getByText("Workspace owners", { exact: true }).count(), 0);
		assert.equal(await user.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
		await click("Signed-in devices");
		await desktop.getByText("Kiran phone", { exact: true }).waitFor();
		await click("Sign out device");
		await desktop.getByText("No signed-in devices.", { exact: true }).waitFor();
		await visitPage(user, origin);
		await user.getByText("Sign in with an owner key", { exact: true }).waitFor();
		await click("Pause access");
		await desktop.getByText(/Access paused/).waitFor();
		await click("Restore access");
		await click("Trust and issue key");
		assert.notEqual(await secret.innerText(), key);
		await click("Hide key");
		await click("Pause access");
		await desktop.getByText(/Access paused/).waitFor();
		const workspace = desktop.getByLabel("Owner workspace", { exact: true });
		assert.equal(await workspace.inputValue(), "separate");
		await workspace.selectOption("shared");
		await label.fill("River");
		await click("Add owner");
		await desktop.getByText(/This person can read all chats/).waitFor();
		await click("Share workspace and issue key");
		const shared = await secret.innerText();
		await click("Hide key");
		assert.equal(await workspace.inputValue(), "separate");
		await user.getByText("Sign in with an owner key", { exact: true }).click();
		await user.getByLabel("Owner key", { exact: true }).fill(shared);
		await user.getByLabel("Sign-in label").fill("River phone");
		const loaded = user.waitForResponse((r) => r.url() === `${origin}/api/bootstrap` && r.status() === 200);
		await user.getByRole("button", { name: "Open my workspace" }).click();
		await loaded;
		await visitPage(user, `${origin}/settings/devices`);
		await user.getByText("River", { exact: true }).first().waitFor();
		await click("Pause access");
		await desktop
			.getByText(/Access paused/)
			.nth(1)
			.waitFor();
		await visitPage(user, origin);
		await user.getByText("Sign in with an owner key", { exact: true }).waitFor();
		await click("Workspace owners");
		await collectPage(user);
	} finally {
		await user.close();
	}
}
