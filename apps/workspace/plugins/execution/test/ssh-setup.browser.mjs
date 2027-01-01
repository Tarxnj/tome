import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";
import { privateSsh } from "./private-ssh.ts";

export async function checkSshSetup({ page, server, dataDir }) {
	if (process.platform === "win32") return;
	const { folder, restore } = await privateSsh(dataDir);
	const button = (name) => page.getByRole("button", { name, exact: true });
	const label = (name) => page.getByLabel(name, { exact: true });
	try {
		const owner = await fetch(`${server.url}/api/device-owners`, {
			method: "POST",
			headers: { "x-tome-token": server.token },
			body: JSON.stringify({ name: "Jo", trusted: true, workspace: "shared" }),
		});
		assert.equal(owner.status, 201);
		await visitPage(page, `${server.url}/settings/devices`);
		await button("Add SSH machine").click();
		await label("Host or IP address").fill("dev.example");
		await button("Check fingerprint").click();
		const verify = page.getByRole("checkbox", { name: /I checked this fingerprint/ });
		await verify.waitFor();
		assert.equal(await button("Test and save").isDisabled(), true);
		assert.equal(await label("SSH user").count(), 0);
		const method = page.getByRole("combobox", { name: /Sign in with/ });
		await verify.check();
		await method.selectOption("generate");
		assert.equal(await button("Test and save").isDisabled(), true);
		await button("Generate public key").click();
		const key = page.getByRole("textbox", { name: /Add this public key/ });
		await key.focus();
		assert.match(await key.inputValue(), /^ssh-ed25519 /);
		assert.ok(
			await key.evaluate((el) => el.readOnly && el.selectionStart === 0 && el.selectionEnd === el.value.length),
		);
		await button("Change address").click();
		await label("Host or IP address").fill("dev.example");
		await button("Check fingerprint").click();
		await verify.waitFor();
		assert.equal(await verify.isChecked(), false);
		await verify.check();
		assert.equal(await method.inputValue(), "system");
		await method.selectOption("generate");
		await button("Generate public key").waitFor();
		assert.equal(await key.count(), 0);
		assert.equal(await label("Machine name").inputValue(), "dev");
		await label("SSH user").fill("studio");
		await label("Remote folder").fill(folder);
		await method.selectOption("password");
		const secret = label("SSH password");
		await secret.fill("incorrect");
		await button("Test and save").click();
		await page
			.getByRole("alert")
			.filter({ hasText: /did not accept this login/ })
			.waitFor();
		await secret.fill("only on this computer");
		await button("Test and save").click();
		const machine = page.getByRole("listitem").filter({ has: page.getByText("dev", { exact: true }) });
		await machine.getByText("Agent access · Off").click();
		await machine
			.getByRole("checkbox", { name: "All profiles and projects with enabled tools", exact: true })
			.check();
		await machine.getByRole("button", { name: "Save agent access", exact: true }).click();
		await machine.getByText("Agent access · All enabled").waitFor();
		const members = async () => {
			await machine.getByText("Files and terminal", { exact: true }).click();
			await machine.getByText(/^Browse files ·/).click();
		};
		await members();
		const limit = machine
			.getByRole("group", { name: "Browse files", exact: true })
			.getByRole("checkbox", { name: "Limit by person or device", exact: true });
		await limit.check();
		const jo = machine.getByRole("checkbox", { name: "Jo", exact: true });
		await jo.check();
		await jo.uncheck();
		await limit.uncheck();
		await jo.waitFor({ state: "hidden" });
		await limit.check();
		assert.equal(await jo.isChecked(), false);
		await jo.check();
		await button("Save SSH access").click();
		await jo.waitFor({ state: "hidden" });
		await visitPage(page);
		await members();
		assert.ok(await jo.isChecked());
		assert.ok(await machine.evaluate((item) => item.scrollWidth <= item.clientWidth));
		await visitPage(page);
		await page.getByText("SSH connection", { exact: true }).click();
		await button("Test connection").click();
		await page.getByText("Connection verified.").waitFor();
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
		const prompt = page.getByText(/Remove the current worker executable/);
		const remove = button("Remove worker");
		await remove.click();
		await prompt.waitFor();
		await machine.getByRole("button", { name: "Cancel", exact: true }).click();
		await prompt.waitFor({ state: "detached" });
		const uninstall = async () => {
			await remove.click();
			await prompt.waitFor();
			await remove.click();
		};
		await uninstall();
		await machine
			.getByRole("alert")
			.filter({ hasText: /Could not remove/ })
			.waitFor();
		// Simulate a worker present on the first try and already gone on the second.
		const target = server.db.ssh.targets().get("dev");
		let present = true;
		target.removeWorker = async () => {
			const removed = present;
			present = false;
			return removed;
		};
		await uninstall();
		await machine.getByText("Remote worker removed.").waitFor();
		await uninstall();
		await machine.getByText("This worker version was not found.").waitFor();
		await button("Forget machine").click();
		await button("Disconnect and forget").click();
		await button("Test connection").waitFor({ state: "detached" });
		await page.getByText("SSH connection", { exact: true }).waitFor({ state: "detached" });
		assert.equal(server.db.ssh.managed("dev"), undefined);
	} finally {
		restore();
	}
}
