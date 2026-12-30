import assert from "node:assert/strict";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkLinkedSignOut(desk, studio, page, admin, port) {
	async function pair(host, name) {
		const settings = await fetch(`${host.url}/api/devices/pair`, {
			method: "POST",
			headers: { "x-tome-token": host.token },
		});
		assert.equal(settings.status, 201);
		const origin = `https://${name}.tome.test:${port}`;
		const address = `http://127.0.0.1:${host.phonePort}`;
		const paired = await fetch(`${address}/pair`, {
			method: "POST",
			redirect: "manual",
			headers: { origin },
			body: new URLSearchParams({ name: "Tablet", code: (await settings.json()).code }),
		});
		const cookie = paired.headers.get("set-cookie")?.split(";")[0];
		assert.ok(cookie);
		const status = async () => (await fetch(`${address}/api/device-session`, { headers: { cookie, origin } })).status;
		assert.equal(await status(), 200);
		return status;
	}
	const a = await pair(desk, "laptop"),
		b = await pair(studio, "studio");
	const button = (page, name) => page.getByRole("button", { name, exact: true });
	async function select(tab, host, target) {
		await tab.bringToFront();
		await visitPage(tab, `${host.url}/settings/devices`);
		await button(tab, "Link sign-outs").click();
		await tab.getByLabel("Link with computer").selectOption({ label: target });
	}
	async function confirmLink() {
		await button(page, "Offer link").click();
		await button(page, "Cancel offer").waitFor();
		await select(admin, studio, "laptop.tome.test");
		await button(admin, "Accept link for Tablet").click();
		await admin.getByText("Linked to laptop.tome.test", { exact: true }).waitFor();
		assert.equal(await button(admin, "Link sign-outs").getAttribute("aria-expanded"), "false");
		await button(admin, "Link sign-outs").click();
		await admin.getByText("No more computers to link.", { exact: true }).waitFor();
		assert.equal(await admin.getByLabel("Link with computer").count(), 0);
		assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await button(admin, "Link sign-outs").click();
		await page.bringToFront();
		await page.getByText("Linked to studio.tome.test", { exact: true }).waitFor();
		assert.equal(await button(page, "Link sign-outs").getAttribute("aria-expanded"), "false");
	}
	const pending = page.getByText("Sign-out pending on studio.tome.test", { exact: true });
	await page.route(
		"**/api/devices/sign-outs",
		(route) => route.fulfill({ status: 503, json: { error: "Connection interrupted" } }),
		{ times: 1 },
	);
	await select(page, desk, "studio.tome.test");
	await page
		.getByText(/Could not refresh access/)
		.getByRole("button", { name: "Retry" })
		.click();
	await button(page, "Offer link").click();
	await button(page, "Cancel offer").click();
	await button(page, "Offer link").waitFor();
	assert.equal(await a(), 200);
	assert.equal(await b(), 200);
	await confirmLink();
	page.once("dialog", (dialog) => dialog.dismiss());
	await button(page, "Revoke on linked computers").click();
	assert.equal(await b(), 200);
	page.once("dialog", (dialog) => dialog.accept());
	await button(page, "Revoke on linked computers").click();
	await button(page, "Revoke on linked computers").waitFor({ state: "detached" });
	await admin.bringToFront();
	await button(admin, "Revoke on linked computers").waitFor({ state: "detached" });
	assert.equal(await a(), 401);
	assert.equal(await b(), 401);

	const stillHere = await pair(desk, "laptop");
	await pair(studio, "studio");
	await select(page, desk, "studio.tome.test");
	await confirmLink();
	await studio.close();
	assert.equal(await stillHere(), 503);
	page.once("dialog", (dialog) => dialog.accept());
	await button(page, "Revoke on linked computers").click();
	await pending.waitFor();
	assert.equal(await stillHere(), 401);
	const retried = page.waitForResponse(
		(r) => r.url().endsWith("/api/devices/sign-outs") && r.request().postDataJSON()?.action === "retry",
	);
	await button(pending.locator(".."), "Try again").click();
	assert.deepEqual(await (await retried).json(), { pending: 1 });
	await pending.waitFor();
}
