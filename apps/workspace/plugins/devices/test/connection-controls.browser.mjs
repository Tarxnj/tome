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
	let next = { status: "unavailable", setup: "login", linuxSetup: "terminal" };
	let expires = null;
	let expired = false;
	const actions = [];
	await page.route(`${endpoint}/programs`, (route) =>
		route.fulfill({ json: { tailscale: installed, cloudflared: false } }),
	);
	await page.route(`${endpoint}/pair*`, (route) => {
		expires =
			route.request().method() === "POST" ? new Date(Date.now() + (expired ? -1000 : 300_000)).toISOString() : null;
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
		if ("requestOperator" in data) tailscale = next;
		if ("sharing" in data) tailscale.sharing = data.sharing;
		return route.fulfill({ json: { ok: true } });
	});
	try {
		await visitPage(page, `${server.url}/settings/devices`);
		await page.getByRole("heading", { name: "Devices", exact: true }).waitFor();
		await page.locator("[data-page-rows]").first().waitFor();
		assert.equal(await page.getByText("Phone access off", { exact: true }).count(), 0);
		assert.equal(await page.getByText("Other ways to connect", { exact: true }).count(), 0);
		assert.equal(await get.getAttribute("href"), "https://tailscale.com/download");
		assert.equal(await button("Connect Tailscale").count(), 0);
		installed = true;
		await button("Check again Tailscale").click();
		await button("Connect Tailscale").waitFor();
		assert.equal(await button("Copy Tailscale command").count(), 0);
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
		assert.equal(await button("Copy Tailscale command").count(), 0);
		next = { status: "unavailable", setup: "device" };
		await button("Connect Tailscale").click();
		await page.getByRole("heading", { name: "Approve this computer" }).waitFor();
		assert.equal(await page.getByText("sudo tailscale up", { exact: true }).count(), 0);
		next = { status: "unavailable", setup: "service", linuxSetup: "terminal" };
		await button("Try again").click();
		await page.getByRole("heading", { name: "Start the Tailscale service" }).waitFor();
		await page.getByText("sudo systemctl start tailscaled", { exact: true }).waitFor();
		next = { status: "unavailable", setup: "operator", linuxSetup: "prompt" };
		await button("Try again").click();
		const allow = button("Allow and connect");
		await allow.waitFor();
		assert.equal(
			actions.some((data) => "requestOperator" in data),
			false,
		);
		assert.equal(await button("Copy Tailscale command").isVisible(), false);
		assert.equal(await qr.count(), 0);
		next = { status: "unavailable", setup: "operator", linuxSetup: "terminal" };
		await allow.click();
		await allow.waitFor({ state: "hidden" });
		const command = 'sudo tailscale set --operator="$USER"';
		await page.getByText(command, { exact: true }).waitFor();
		await page.evaluate(() => {
			let value;
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async (text) => {
						value = text;
					},
					readText: async () => value,
				},
			});
		});
		try {
			const copy = button("Copy Tailscale command");
			await copy.click();
			await copy.getByText("Copied", { exact: true }).waitFor();
			assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);
		} finally {
			await page.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
		}
		assert.equal(await page.getByRole("link", { name: "Tailscale permissions guide" }).count(), 0);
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
		const getCode = button("Get pairing code");
		const failure = "Could not issue a pairing code.";
		await expectActionFailure(page, getCode, `${endpoint}/pair`, failure);
		assert.equal(await button("Cancel code").count(), 0);
		assert.equal(await qr.innerHTML(), address);
		await getCode.click();
		await page.getByText("17845230", { exact: true }).waitFor();
		assert.equal(await page.getByText(failure).count(), 0);
		assert.equal(await qr.innerHTML(), address);
		assert.equal(await approve.count(), 0);
		await button("Cancel code").click();
		expired = true;
		await getCode.click();
		await page.getByText("Code expired", { exact: true }).waitFor();
		assert.equal(await page.getByText("17845230", { exact: true }).count(), 0);
		await button("Cancel code").click();
		await getCode.waitFor();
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
		await button("Connect Tailscale").waitFor();
		assert.deepEqual(actions, [
			...Array(5).fill({ enabled: true }),
			{ requestOperator: true },
			...Array(4).fill({ enabled: true }),
			{ sharing: true },
			{ sharing: false },
			{ enabled: true },
			{ enabled: false },
		]);
		assert.equal(await notice.count(), 0);
		next = { status: "unavailable", setup: "operator", linuxSetup: "prompt" };
		await button("Connect Tailscale").click();
		await button("Use Terminal instead").click();
		await button("Copy Tailscale command").waitFor();
		assert.equal(await allow.count(), 0);
		assert.deepEqual(actions.at(-1), { enabled: true });
		await button("Try again").click();
		await allow.waitFor();
		assert.deepEqual(actions.at(-1), { enabled: true });
		await button("Use Terminal instead").click();
		next = { status: "unavailable", setup: "operator", message: "Ask an administrator." };
		await button("Try again").click();
		await page.getByText("Ask an administrator.", { exact: true }).waitFor();
		assert.equal(await allow.count(), 0);
		assert.equal(await button("Copy Tailscale command").count(), 0);
		assert.equal(await qr.count(), 0);
		assert.equal(actions.filter((data) => data.requestOperator).length, 1);
		next = { status: "unavailable", saved: true, setup: "disconnect" };
		await button("Try again").click();
		await page.getByRole("heading", { name: "Finish disconnecting" }).waitFor();
		assert.equal(await button("Try again").count(), 0);
		assert.equal(await page.getByText(/tome will retry the saved connection/).count(), 0);
		await disconnect.click();
		await button("Connect Tailscale").waitFor();
		assert.deepEqual(actions.at(-1), { enabled: false });
	} finally {
		await page.unroute(endpoint);
		await page.unroute(`${endpoint}/pair*`);
		await page.unroute(`${endpoint}/programs`);
		await page.unroute(change);
	}
}
