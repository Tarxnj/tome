import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { visitPage } from "../../../test/browser/browser-host.mjs";

export async function checkDiscord({ page, server, faux }) {
	const { network } = process.env.TOME_TEST_COVERAGE
		? await import("../server/network.ts")
		: await import("../../../server/dist/plugins/discord/server/network.js");
	const original = { ...network };
	const other = fauxProvider({
		provider: "editorial",
		models: [{ id: "small", name: "Small editor", reasoning: false }],
	});
	server.auth.models.setProvider(other.provider);
	const bot = "125000000000000001",
		guild = "135000000000000001",
		channel = "145000000000000001",
		user = "155000000000000001";
	const socket = new WebSocketServer({ host: "127.0.0.1", port: 0 });
	await once(socket, "listening");
	const originalId = "165000000000000001";
	const missedId = "165000000000000002";
	const question = "Which colors would work for our invitation?";
	const replies = [];
	const message = (s, id, content) =>
		JSON.stringify({
			op: 0,
			s,
			t: "MESSAGE_CREATE",
			d: {
				id,
				guild_id: guild,
				channel_id: channel,
				author: { id: user },
				type: 0,
				mentions: [{ id: bot }],
				content: `<@${bot}> ${content}`,
			},
		});
	let invited = false;
	try {
		network.request = async (url, opts) => {
			if (url.endsWith("/users/@me")) {
				if (opts.headers.Authorization === "Bot rejected") return new Response("", { status: 401 });
				return Response.json({ id: bot, bot: true, username: "Lumen" });
			}
			if (url.includes("/users/@me/guilds"))
				return Response.json(invited ? [{ id: guild, name: "North Studio" }] : []);
			if (url.endsWith("/channels")) return Response.json([{ id: channel, name: "design", type: 0 }]);
			if (url.endsWith("/messages")) {
				replies.push(JSON.parse(opts.body));
				return Response.json({ id: user });
			}
			throw new Error("Unexpected Discord request");
		};
		network.connect = () => new WebSocket(`ws://127.0.0.1:${socket.address().port}`);
		socket.on("connection", (client) => {
			client.on("message", (raw) => {
				const packet = JSON.parse(raw.toString());
				if (packet.op === 1) client.send(JSON.stringify({ op: 11, d: null }));
				if (packet.op === 6) {
					client.send(message(3, originalId, question));
					client.send(message(4, missedId, "What paper goes well with that?"));
					client.send(JSON.stringify({ op: 0, t: "RESUMED", s: 5, d: {} }));
				}
				if (packet.op === 2)
					client.send(
						JSON.stringify({
							op: 0,
							s: 1,
							t: "READY",
							d: { session_id: "preview", user: { id: bot }, resume_gateway_url: "wss://gateway.discord.gg" },
						}),
					);
			});
			client.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 40000 } }));
		});
		const button = (name) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
		const dialog = page.getByRole("dialog");
		await visitPage(page, `${server.url}/settings/extensions`);
		await page.getByRole("switch", { name: "Enable host plugin Discord" }).click();
		await button("Open Discord").click();
		await page.getByRole("heading", { name: "Discord", exact: true }).waitFor();
		await button("Add bot").click();
		await dialog.waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await button("Add bot").click();
		const credential = page.getByLabel("Bot token", { exact: true });
		assert.equal(await credential.getAttribute("type"), "password");
		await credential.fill("rejected");
		await button("Connect bot").click();
		await page.getByRole("alert").filter({ hasText: "Discord refused" }).waitFor();
		assert.equal(await credential.inputValue(), "");
		await credential.fill("placeholder");
		await button("Connect bot").click();
		await page.getByText("Online", { exact: true }).waitFor();
		assert.match(
			await page.getByRole("link", { name: /Invite to server/ }).getAttribute("href"),
			new RegExp(`client_id=${bot}`),
		);
		await button("Link channel").click();
		await dialog.waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await button("Link channel").click();
		await dialog.getByText(/Invite the bot to a server/).waitFor();
		invited = true;
		await button("Refresh").click();
		await page.getByRole("combobox", { name: "Server" }).selectOption(guild);
		await page.getByRole("combobox", { name: "Text channel" }).selectOption(channel);
		const users = page.getByLabel("User IDs");
		await users.fill("abc");
		await dialog.getByRole("alert").waitFor();
		await users.fill(user);
		await page.getByRole("switch", { name: "Include threads" }).click();
		const history = `**/api/discord/${bot}/links/${channel}`;
		const create = page.waitForRequest(history);
		await dialog.getByRole("button", { name: "Link channel" }).click();
		assert.equal(await (await create).headerValue("if-none-match"), "*");
		await page.getByRole("heading", { name: /North Studio/ }).waitFor();
		faux.setResponses([
			fauxAssistantMessage(
				"Use a warm white background and deep indigo text. The soft contrast keeps the invitation readable.",
			),
		]);
		for (const client of socket.clients) client.send(message(2, originalId, question));
		const recent = page.getByText("Recent messages", { exact: true });
		await page.route(history, (route) => route.fulfill({ status: 404, json: { error: "History unavailable." } }));
		await recent.click();
		const failure = page.getByRole("alert").filter({ hasText: "History unavailable." });
		await failure.waitFor();
		await recent.click();
		await failure.waitFor({ state: "hidden" });
		await page.unroute(history);
		await recent.click();
		await page.getByText("Sent", { exact: true }).waitFor();
		assert.match(replies[0].content, /indigo/);
		const paper = "Try a soft, uncoated stock.";
		faux.setResponses([fauxAssistantMessage(paper)]);
		for (const client of socket.clients) client.terminate();
		await page.getByText(paper, { exact: true }).waitFor({ timeout: 15000 });
		assert.deepEqual(
			replies.map((reply) => reply.nonce),
			[originalId, missedId],
		);
		await page.getByText("Bot settings", { exact: true }).click();
		await button("Pause bot").click();
		await page.getByText("Paused", { exact: true }).waitFor();
		await button("Resume bot").click();
		await page.getByText("Online", { exact: true }).waitFor();
		await button("Replace token").click();
		await credential.fill("replacement");
		await dialog.getByRole("button", { name: "Replace token" }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.setViewportSize({ width: 360, height: 780 });
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		await button("Link channel").click();
		await dialog.getByRole("combobox", { name: "Server" }).selectOption(guild);
		const existing = dialog.getByRole("combobox", { name: "Text channel" }).getByRole("option", { name: /#design/ });
		assert.ok(await existing.isDisabled(), "Use Edit access to change an existing channel");
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await dialog.waitFor({ state: "hidden" });
		await button("Edit access").click();
		assert.equal(await users.inputValue(), user);
		await page.getByLabel("Role IDs").fill("175000000000000001");
		const models = page.getByRole("combobox", { name: "Reply model" });
		assert.match(await models.locator("option:checked").innerText(), /Studio Reasoning/);
		await models.selectOption(await models.getByRole("option", { name: /Small editor/ }).elementHandle());
		const pending = Promise.withResolvers();
		await page.route(history, (route) =>
			route.request().method() === "PUT" ? pending.resolve(route) : route.continue(),
		);
		await Promise.all([
			page.waitForRequest((req) => req.method() === "PUT" && req.url().endsWith(`/links/${channel}`)),
			button("Save access").click(),
		]);
		const update = await pending.promise;
		try {
			assert.equal(await update.request().headerValue("if-match"), "*");
			await button("Working…").waitFor();
			assert.ok(await users.isDisabled());
			assert.ok(await page.getByLabel("Role IDs").isDisabled());
			assert.ok(await models.isDisabled());
			assert.ok(await page.getByRole("switch", { name: "Include threads" }).isDisabled());
			await page.keyboard.press("Escape");
			assert.ok(await dialog.isVisible());
		} finally {
			await update.continue();
			await page.unroute(history);
		}
		await dialog.waitFor({ state: "hidden" });
		await page.getByText(/editorial \/ small/).waitFor();
		await button("Unlink").click();
		await dialog.getByRole("button", { name: "Unlink" }).click();
		await dialog.waitFor({ state: "hidden" });
		await button("Remove bot").click();
		await dialog.waitFor();
		await page.keyboard.press("Escape");
		await dialog.waitFor({ state: "hidden" });
		await button("Remove bot").click();
		await dialog.getByRole("button", { name: "Remove bot" }).click();
		await page.getByRole("heading", { name: "Start with a bot you control" }).waitFor();
	} finally {
		Object.assign(network, original);
		for (const client of socket.clients) client.terminate();
		socket.close();
	}
}
