import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { collectPage, visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkGuestLinks(owner, host, dir) {
	if (process.platform === "win32") return;
	const button = (page, name) => page.getByRole("button", { name, exact: true });
	const origin = "https://demo.trycloudflare.com";
	const record = join(dir, "guest-address");
	await writeFile(
		join(dir, "cloudflared"),
		`#!${process.execPath}
require("node:fs").writeFileSync(${JSON.stringify(record)},process.argv.at(-1));
console.error(" ${origin} ");
setInterval(()=>{},1000);`,
		{ mode: 0o700 },
	);
	const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
	const previous = process.env.PATH;
	try {
		process.env.PATH = join(dir, "not-installed");
		const path = `${host.url}/channel/${chat.id}`;
		await visitPage(owner, path);
		const opened = [];
		const watched = (req) => {
			if (req.url().includes("/sharing") || req.url().includes("/devices/")) opened.push([req.method(), req.url()]);
		};
		owner.on("request", watched);
		await button(owner, "Share").click({ timeout: 3500 });
		await owner.getByRole("dialog", { name: "Share this chat" }).waitFor();
		assert.deepEqual(opened, []);
		await button(owner, "Open Devices").click();
		await owner.getByRole("link", { name: "Get Tailscale" }).waitFor();
		await owner.getByText("Temporary guest links", { exact: true }).waitFor();
		owner.off("request", watched);
		assert.deepEqual(opened, [["GET", `${host.url}/api/devices/programs`]]);
		await owner.getByText("Temporary guest links", { exact: true }).click();
		await owner.getByRole("link", { name: "Get cloudflared" }).waitFor();
		assert.equal(await button(owner, "Start guest links").count(), 0);
		process.env.PATH = dir;
		await button(owner, "Check again Tailscale").waitFor();
		await button(owner, "Check again cloudflared").click();
		await button(owner, "Start guest links").click();
		await button(owner, "Stop guest links").waitFor();
	} finally {
		process.env.PATH = previous;
	}
	const address = await readFile(record, "utf8");
	const guest = await owner
		.context()
		.browser()
		.newPage({ viewport: { width: 360, height: 740 } });
	guest.setDefaultTimeout(9000);
	try {
		await guest.route("**/*", async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			assert.equal(url.origin, origin);
			// WebKit omits cookie headers on intercepted requests. Forward only the guest cookies for this URL.
			const cookies = await guest.context().cookies(req.url());
			const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
			const response = await fetch(address + url.pathname + url.search, {
				method: req.method(),
				headers: { origin, cookie },
				body: req.postDataBuffer() ?? undefined,
			});
			await route.fulfill({
				status: response.status,
				headers: Object.fromEntries(response.headers),
				body: Buffer.from(await response.arrayBuffer()),
			});
		});
		await button(owner, "Close settings").click();
		await owner.waitForURL(`${host.url}/channel/${chat.id}`);
		await button(owner, "Share").press("Enter");
		await button(owner, "Invite people").press("Enter");
		const name = owner.getByLabel("Guest name");
		await name.and(owner.locator(":focus")).waitFor();
		const invitation = owner.getByLabel("Invitation link");
		const manual = owner.getByText("Select the link and copy it manually.");
		const createLink = async (guestName) => {
			await name.fill(guestName);
			await name.press("Enter");
			await owner.getByRole("button", { name: `Permissions for ${guestName}` }).waitFor();
			return invitation.inputValue();
		};
		await owner.evaluate(() =>
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async (text) => {
						const result = await new Promise((resolve) => {
							window.finishCopy = resolve;
						});
						if (!result) throw new Error("Clipboard disabled");
						window.copiedText = text;
					},
				},
			}),
		);
		const finishCopy = (success) =>
			owner.evaluate(async (ok) => {
				window.finishCopy(ok);
				await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			}, success);
		let link = await createLink("Sam");
		for (const [next, success] of [
			["Lee", false],
			["Maya", true],
		]) {
			await button(owner, "Copy link").click();
			const previous = link;
			link = await createLink(next);
			assert.notEqual(link, previous);
			assert.equal(await button(owner, "Copy link").isDisabled(), true, "Clipboard writes must not overlap");
			await finishCopy(success);
			if (success) assert.equal(await owner.evaluate(() => window.copiedText), previous);
			assert.equal(await button(owner, "Copy link").isVisible(), true, "A previous copy cannot confirm a new link");
			assert.equal(await manual.isVisible(), false, "A previous failure cannot warn about a new link");
		}
		assert.equal(new URL(link).origin, origin);
		await button(owner, "Copy link").click();
		await finishCopy(false);
		await manual.waitFor();
		await invitation.focus();
		assert.equal(await invitation.evaluate((e) => e.selectionEnd - e.selectionStart), link.length);
		await button(owner, "Copy link").click();
		await finishCopy(true);
		await button(owner, "Copied").waitFor();
		assert.equal(await manual.count(), 0);
		assert.equal(await owner.evaluate(() => window.copiedText), link);
		await guest.goto(link);
		for (const colorScheme of ["dark", "light"]) {
			await guest.emulateMedia({ colorScheme });
			await guest.waitForFunction(
				(scheme) => getComputedStyle(document.documentElement).colorScheme === scheme,
				colorScheme,
			);
			await button(guest, "Join discussion").waitFor();
		}
		await guest.route(`**/api${new URL(link).pathname}`, (route) => route.fulfill({ status: 503, json: {} }), {
			times: 1,
		});
		await guest.route("**/join", (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
		await button(guest, "Join discussion").click();
		await guest.getByText("Could not connect. Try again.").waitFor();
		await button(guest, "Join discussion").click();
		await guest.getByText("Reconnecting…").waitFor();
		const identity = guest.locator("header");
		await identity.getByText("Maya", { exact: true }).waitFor();
		await identity.getByText("Viewer", { exact: true }).waitFor();
		assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		const maya = owner.getByRole("button", { name: /^Permissions for Maya\b/ });
		await maya.press("Enter");
		await owner.getByLabel("Role for Maya").selectOption("collaborator");
		await button(owner.getByRole("region", { name: "Effective access for Maya" }), "Save changes").click();
		const draft = guest.getByLabel("Shared message", { exact: true });
		await draft.fill("Review this example");
		await guest.route(
			"**/messages",
			(route) => route.fulfill({ status: 503, json: { error: "Retry after reconnect" } }),
			{ times: 1 },
		);
		await button(guest, "Post").click();
		await guest.getByText("Retry after reconnect").waitFor();
		assert.equal(await draft.inputValue(), "Review this example");
		await button(guest, "Post").click();
		await guest.getByText("Review this example", { exact: true }).waitFor();
		await owner.getByLabel("Task access for Maya").selectOption("status");
		await guest.getByText("No active task").waitFor();
		await owner.getByText("Project limits", { exact: true }).click();
		await owner.getByLabel("Permission scope").selectOption("conversation");
		const posting = owner.getByRole("checkbox", { name: "Post to discussions" });
		await posting.uncheck();
		await guest.getByText("View only. Ask the owner to let you post.").waitFor();
		await posting.check();
		await draft.waitFor();
		await button(owner, "Remove Maya").click();
		await guest.getByText("Access ended. Ask the owner for a new invitation.").waitFor();
		await visitPage(guest, "about:blank");
		await guest.goto(link);
		await button(guest, "Join discussion").click();
		await guest.getByText("Access ended. Ask the owner for a new invitation.").waitFor();
		await collectPage(guest);
		await guest.close();
		await owner.keyboard.press("Escape");
		await owner.getByRole("dialog").waitFor({ state: "detached" });
		await visitPage(owner, `${host.url}/settings/devices`);
		await button(owner, "Stop guest links").click();
		await owner.getByText("Temporary guest links", { exact: true }).waitFor();
		await button(owner, "Stop guest links").waitFor({ state: "detached" });
	} finally {
		await guest.close();
	}
}
