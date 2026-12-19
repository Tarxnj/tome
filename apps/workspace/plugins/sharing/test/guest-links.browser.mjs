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
		process.env.PATH = dir;
		await visitPage(owner, `${host.url}/settings/devices`);
		await owner.getByText("Temporary guest links", { exact: true }).click();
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
			const response = await fetch(address + url.pathname + url.search, {
				method: req.method(),
				headers: { origin, cookie: req.headers().cookie ?? "" },
				body: req.postDataBuffer() ?? undefined,
			});
			await route.fulfill({
				status: response.status,
				headers: Object.fromEntries(response.headers),
				body: Buffer.from(await response.arrayBuffer()),
			});
		});
		await visitPage(owner, `${host.url}/channel/${chat.id}`);
		await button(owner, "Share").press("Enter");
		await button(owner, "Invite people").press("Enter");
		const name = owner.getByLabel("Guest name");
		await name.and(owner.locator(":focus")).waitFor();
		await name.fill("Maya");
		await owner.keyboard.press("Enter");
		const link = await owner.getByLabel("Invitation link").inputValue();
		assert.equal(new URL(link).origin, origin);
		await owner.evaluate(() =>
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async () => {
						throw new Error("Clipboard disabled");
					},
				},
			}),
		);
		await button(owner, "Copy link").click();
		await owner.getByText("Select the link and copy it manually.").waitFor();
		await owner.getByLabel("Invitation link").focus();
		assert.equal(
			await owner.getByLabel("Invitation link").evaluate((e) => e.selectionEnd - e.selectionStart),
			link.length,
		);
		await owner.evaluate(() =>
			Object.defineProperty(navigator, "clipboard", {
				configurable: true,
				value: {
					writeText: async (text) => {
						window.copiedText = text;
					},
				},
			}),
		);
		await button(owner, "Copy link").click();
		await button(owner, "Copied").waitFor();
		assert.equal(await owner.getByText("Select the link and copy it manually.").count(), 0);
		assert.equal(await owner.evaluate(() => window.copiedText), link);
		await guest.goto(link);
		await guest.route(`**/api${new URL(link).pathname}`, (route) => route.fulfill({ status: 503, json: {} }), {
			times: 1,
		});
		await guest.route("**/join", (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
		await button(guest, "Join discussion").click();
		await guest.getByText("Could not connect. Try again.").waitFor();
		await button(guest, "Join discussion").click();
		await guest.getByText("Reconnecting…").waitFor();
		await guest.getByText("Maya · viewer").waitFor();
		assert.equal(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		const maya = owner.getByRole("button", { name: /^Permissions for Maya\b/ });
		await maya.press("Enter");
		await owner.getByLabel("Role for Maya").selectOption("collaborator");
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
