import assert from "node:assert/strict";
import { visitPage, expectActionFailure } from "../../../test/browser/browser-host.mjs";

export async function checkConnectionControls(page, server) {
	const endpoint = `${server.url}/api/devices`;
	const change = `${endpoint}/tailscale`;
	const button = (name) => page.getByRole("button", { name, exact: true });
	const get = page.getByRole("link", { name: "Get Tailscale", exact: true });
	const disconnect = button("Disconnect Tailscale");
	const qr = page.getByRole("img", { name: "Phone sign-in address" });
	const approvalUrl = "https://login.tailscale.com/f/serve?node=nmExample123";
	let installed = false;
	let tailscale = { status: "off" };
	let next = { status: "unavailable", setup: "login" };
	let expires = null;
	const actions = [];
	await page.route(`${endpoint}/programs`, (route) =>
		route.fulfill({ json: { tailscale: installed, cloudflared: false } }),
	);
	await page.route(`${endpoint}/pair*`, (route) => {
		expires = route.request().method() === "POST" ? new Date(Date.now() + 300_000).toISOString() : null;
		return route.fulfill({ json: expires ? { code: "17845230", expiresAt: expires } : { ok: true } });
	});
	await page.route(endpoint, (route) =>
		route.fulfill({
			json: {
				devices: [],
				pairingExpiresAt: expires,
				origin: tailscale.status === "connected" ? "https://phone.example" : null,
				tailscale,
			},
		}),
	);
	await page.route(change, (route) => {
		const data = route.request().postDataJSON();
		actions.push(data);
		if ("enabled" in data) tailscale = data.enabled ? next : { status: "off" };
		if ("sharing" in data) tailscale.sharing = data.sharing;
		return route.fulfill({ json: { ok: true } });
	});
	try {
		await visitPage(page, `${server.url}/settings/devices`);
		await button("Pair a phone Tailscale").click();
		assert.equal(await get.getAttribute("href"), "https://tailscale.com/download");
		assert.equal(await button("Connect Tailscale").count(), 0);
		installed = true;
		await button("Check again").click();
		await page.getByText("Tailscale is installed", { exact: true }).waitFor();
		assert.equal(await get.count(), 0);
		assert.equal(await disconnect.count(), 0);
		assert.deepEqual(actions, []);
		await button("Connect Tailscale").click();
		await page.getByRole("heading", { name: "Sign in to Tailscale", exact: true }).waitFor();
		await page.getByText("sudo tailscale up", { exact: true }).waitFor();
		assert.equal(await get.count(), 0);
		assert.equal(await disconnect.count(), 0);
		assert.equal(await qr.count(), 0);
		assert.equal(await button("Get pairing code").count(), 0);
		next = { status: "unavailable", setup: "stopped" };
		await button("Connect Tailscale").click();
		await page.getByRole("heading", { name: "Turn on Tailscale" }).waitFor();
		next = { status: "unavailable", setup: "device" };
		await button("Connect Tailscale").click();
		await page.getByRole("heading", { name: "Approve this computer" }).waitFor();
		assert.equal(await page.getByText("sudo tailscale up", { exact: true }).count(), 0);
		next = { status: "unavailable", setup: "service" };
		await button("Try again").click();
		await page.getByRole("heading", { name: "Start the Tailscale service" }).waitFor();
		await page.getByText("sudo systemctl start tailscaled", { exact: true }).waitFor();
		next = { status: "unavailable", setup: "operator" };
		await button("Try again").click();
		const permissions = page.getByRole("link", { name: "Tailscale permissions guide" });
		assert.equal(
			await permissions.getAttribute("href"),
			"https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission",
		);
		assert.equal(await button("Copy Tailscale command").count(), 0);
		assert.equal(await qr.count(), 0);
		next = { status: "unavailable", approvalUrl };
		await button("Try again").click();
		const approve = page.getByRole("link", { name: "Allow HTTPS in Tailscale" });
		assert.equal(await approve.getAttribute("href"), approvalUrl);
		assert.equal(await disconnect.count(), 0);
		assert.equal(await get.count(), 0);
		next = { status: "connected", sharing: false };
		await button("Try again").click();
		await qr.waitFor();
		const address = await qr.innerHTML();
		await button("Get pairing code").click();
		await page.getByText("17845230", { exact: true }).waitFor();
		assert.equal(await qr.innerHTML(), address);
		assert.equal(await approve.count(), 0);
		await button("Cancel code").click();
		await button("Get pairing code").waitFor();
		const phone = await button("Back to settings").isVisible();
		await page.keyboard.press("Escape");
		await qr.waitFor({ state: "hidden" });
		if (phone) await page.waitForURL("**/settings");
		tailscale = { status: "connecting" };
		await visitPage(page, `${server.url}/settings/devices`);
		const connecting = page.getByRole("status").filter({ hasText: /^Connecting…$/ });
		await connecting.waitFor();
		assert.equal(await qr.count(), 0);
		assert.equal(await button("Get pairing code").count(), 0);
		assert.equal(await disconnect.count(), 0);
		tailscale = next;
		await qr.waitFor();
		assert.equal(await connecting.count(), 0);
		await page.getByText("https://phone.example", { exact: true }).waitFor();
		const check = button("Check host");
		await check.click();
		const notice = page.getByText(/Tailscale is running on this computer/);
		await notice.waitFor();
		await expectActionFailure(page, check, change, "Reconnect this computer.");
		assert.equal(await notice.count(), 0);
		await check.click();
		await notice.waitFor();
		const guests = page
			.locator("section")
			.filter({ has: page.getByRole("heading", { name: "Guests", exact: true }) })
			.last();
		await guests.getByRole("button", { name: "Enable invitations", exact: true }).click();
		await button("Pause guest access").click();
		await button("Enable invitations").waitFor();
		next = { status: "unavailable", saved: true, setup: "login" };
		await check.click();
		await page.getByRole("heading", { name: "Sign in to Tailscale", exact: true }).waitFor();
		assert.equal(await qr.count(), 0);
		assert.equal(await notice.count(), 0);
		await disconnect.click();
		await button("Pair a phone Tailscale").click();
		await button("Connect Tailscale").waitFor();
		assert.deepEqual(actions, [
			...Array(9).fill({ enabled: true }),
			{ sharing: true },
			{ sharing: false },
			{ enabled: true },
			{ enabled: false },
		]);
		assert.equal(await notice.count(), 0);
	} finally {
		await page.unroute(endpoint);
		await page.unroute(`${endpoint}/pair*`);
		await page.unroute(`${endpoint}/programs`);
		await page.unroute(change);
	}
}
