import { canAdministerWorkspace } from "../../../src/extensions/app-registry.js";
import { HttpError, parseSchema, readJsonBody, sendJson } from "@tome/kit/http";
import { DiscordGrantSchema, DiscordIdSchema, DiscordTokenSchema, DiscordUpdateSchema } from "@tome/shared";
import type { AppExtension, HostRequest } from "../../../src/extensions/v1.js";
import { exchangeHistory, prepareDiscord, savedLinks, type StoredBot } from "./archive.js";
import { verifyBot } from "./network.js";
import { discordSession } from "./session.js";

export const discordApp: AppExtension = {
	name: "discord",
	async start(context) {
		const { secrets, auth } = context;
		const db = context.db.sqlite;
		const history = exchangeHistory(db, secrets);
		const sessions = new Map<string, ReturnType<typeof discordSession>>();
		const stop = new AbortController();
		let changing = false;
		await prepareDiscord(db);
		async function open(row: StoredBot) {
			const links = await savedLinks(db, row.id);
			await sessions.get(row.id)?.close();
			sessions.set(row.id, discordSession(context, row, links));
		}
		async function close() {
			stop.abort();
			await Promise.all(Array.from(sessions.values(), (session) => session.close()));
		}
		const saved = await db.all<StoredBot>("SELECT * FROM tome_app_discord_bots");
		try {
			for (const bot of saved) await open(bot);
		} catch (error) {
			await close();
			throw error;
		}

		async function saveBot(token: string, expected?: string) {
			const { id, username: name } = await verifyBot(token, stop.signal);
			if (expected && id !== expected) throw new HttpError(409, "Use a new token for this same bot.");
			if (!expected && sessions.has(id)) throw new HttpError(409, "That bot is already connected.");
			if (!expected && sessions.size >= 8) throw new HttpError(409, "Connect up to eight bots.");
			const encrypted = secrets.encrypt(token);
			await db.run(
				"INSERT INTO tome_app_discord_bots(id,name,token,paused) VALUES(?,?,?,0) ON CONFLICT(id) DO UPDATE SET name=excluded.name,token=excluded.token",
				id,
				name,
				encrypted,
			);
			return restart(id);
		}
		async function restart(id: string) {
			const row = await db.get<StoredBot>("SELECT * FROM tome_app_discord_bots WHERE id=?", id);
			if (!row) throw new HttpError(404, "Bot not found.");
			await open(row);
		}
		const view = () => Array.from(sessions.values(), (session) => session.view());
		async function route({ method, req, res }: HostRequest, parts: string[]) {
			const [id, section, param, last] = parts;
			if (!id) {
				if (method === "POST") {
					const { token } = parseSchema(DiscordTokenSchema, await readJsonBody(req, 1024));
					await saveBot(token);
				} else if (method !== "GET") throw new HttpError(405, "Choose an operation.");
				return sendJson(res, method === "POST" ? 201 : 200, view());
			}
			const bot = sessions.get(id);
			if (!bot) throw new HttpError(404, "Bot not found.");
			if (!section && method === "DELETE") {
				await bot.close();
				await db.run("DELETE FROM tome_app_discord_bots WHERE id=?", id);
				sessions.delete(id);
			} else if (!section && method === "PUT") {
				const input = parseSchema(DiscordUpdateSchema, await readJsonBody(req, 1024));
				if ("token" in input) await saveBot(input.token, id);
				else {
					await db.run("UPDATE tome_app_discord_bots SET paused=? WHERE id=?", Number(input.paused), id);
					await restart(id);
				}
			} else if (section === "guilds" && method === "GET" && (!param || last === "channels")) {
				const data = param ? await bot.api.channels(parseSchema(DiscordIdSchema, param)) : await bot.api.guilds();
				return sendJson(res, 200, data);
			} else if (section === "links" && param && !last) {
				const channel = parseSchema(DiscordIdSchema, param);
				if (method === "PUT") {
					const grant = parseSchema(DiscordGrantSchema, await readJsonBody(req, 4096));
					if (!grant.users.length && !grant.roles.length)
						throw new HttpError(400, "Choose at least one person or role.");
					const other = Array.from(sessions.values()).some((item) => item !== bot && item.has(channel));
					if (other) throw new HttpError(409, "A different bot is already linked to this channel.");
					if (req.headers["if-none-match"] === "*" && bot.has(channel))
						throw new HttpError(412, "That channel is already linked. Use Edit access to change it.");
					if (req.headers["if-match"] === "*" && !bot.has(channel))
						throw new HttpError(412, "That channel was unlinked. Link it again to grant access.");
					const server = (await bot.api.guilds()).find((item) => item.id === grant.guild);
					const place = server && (await bot.api.channels(server.id)).find((item) => item.id === channel);
					if (!place) throw new HttpError(404, "Choose a text channel this bot can use.");
					const model = await auth.resolveModelRef({ provider: grant.provider, modelId: grant.model });
					if (!model || model.provider !== grant.provider || model.modelId !== grant.model)
						throw new HttpError(409, "Reconnect this model before linking a channel.");
					const link = { ...grant, channel, name: place.name, server: server.name };
					await db.run(
						"INSERT INTO tome_app_discord_links(channel,bot,settings) VALUES(?,?,?) ON CONFLICT(channel) DO UPDATE SET settings=excluded.settings",
						channel,
						id,
						JSON.stringify(link),
					);
					bot.change(channel, link);
				} else {
					if (!bot.has(channel)) throw new HttpError(404, "Channel not linked.");
					if (method === "GET") return sendJson(res, 200, await history.recent(channel));
					if (method !== "DELETE") throw new HttpError(405, "Choose a channel operation.");
					await db.run("DELETE FROM tome_app_discord_links WHERE channel=? AND bot=?", channel, id);
					bot.change(channel);
				}
			} else throw new HttpError(404, "Unknown Discord operation.");
			sendJson(res, 200, view());
		}

		return {
			close,
			async handle(input) {
				const { url, method } = input;
				const match = /^\/api\/discord((?:\/[^/]+){0,4})$/.exec(url.pathname);
				if (!match) return false;
				if (!canAdministerWorkspace(input)) throw new HttpError(403, "Manage Discord on the host.");
				const parts = match[0].split("/").slice(3);
				if (method === "GET") await route(input, parts);
				else {
					if (changing) throw new HttpError(409, "Another Discord change is in progress.");
					changing = true;
					try {
						await route(input, parts);
					} finally {
						changing = false;
					}
				}
				return true;
			},
		};
	},
};
