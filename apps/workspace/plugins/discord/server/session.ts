import { Type } from "typebox";
import { trySchema, DiscordIdSchema, type DiscordBot, type DiscordLink } from "@tome/shared";
import { HttpError } from "@tome/spine/http";
import type { AppContext } from "../../../src/extensions/v1.js";
import { exchangeHistory, type StoredBot } from "./archive.js";
import { discordAnswer } from "./agent.js";
import { listenForMentions } from "./gateway.js";
import { discordApi } from "./network.js";

const identity = Type.Object({ id: DiscordIdSchema });
const Message = Type.Object({
	id: DiscordIdSchema,
	type: Type.Union([Type.Literal(0), Type.Literal(19)]),
	guild_id: DiscordIdSchema,
	channel_id: DiscordIdSchema,
	author: Type.Object({
		id: DiscordIdSchema,
		bot: Type.Optional(Type.Literal(false)),
		system: Type.Optional(Type.Literal(false)),
	}),
	member: Type.Optional(Type.Object({ roles: Type.Array(DiscordIdSchema) })),
	content: Type.String({ maxLength: 4096 }),
	mentions: Type.Array(identity),
	webhook_id: Type.Optional(Type.Never()),
});

function allowed(link: DiscordLink, user: string, roles: string[]) {
	return link.users.includes(user) || roles.some((role) => link.roles.includes(role));
}

export function discordSession(context: AppContext, bot: StoredBot, grants: DiscordLink[]) {
	let token: string | undefined;
	try {
		token = context.secrets.decrypt(bot.token);
	} catch {
		// Keep this bot manageable even when the credential cannot be recovered.
		token = undefined;
	}
	const history = exchangeHistory(context.db.sqlite, context.secrets);
	const stop = new AbortController();
	const api = token ? discordApi(token, stop.signal) : undefined;
	const links = new Map(grants.map((grant) => [grant.channel, { grant, controller: new AbortController() }]));
	let tail = Promise.resolve();
	let pending = 0;
	const mention = new RegExp(`<@!?${bot.id}>`, "g");

	async function processMention(
		id: string,
		room: string,
		user: string,
		question: string,
		link: DiscordLink,
		signal: AbortSignal,
	) {
		if (!token || signal.aborted || !(await history.claim(link, { id, user, question, room }))) return;
		let sending = false;
		try {
			const input = await history.context(link, room, user);
			const answer = await discordAnswer(
				context.auth,
				link,
				question,
				input,
				AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
			);
			signal.throwIfAborted();
			await history.update(id, "sending", answer);
			signal.throwIfAborted();
			sending = true;
			await discordApi(token, signal).reply(room, id, answer);
			await history.update(id, "sent");
		} catch (error) {
			const rejected = error instanceof HttpError && error.status < 500;
			await history.update(
				id,
				sending ? (rejected ? "rejected" : "unconfirmed") : signal.aborted ? "interrupted" : "unavailable",
			);
		}
	}

	function receive(event: unknown) {
		if (pending >= 32 || stop.signal.aborted) return;
		const parsed = trySchema(Message, event);
		if (!parsed.success) return;
		const { id, channel_id: room, guild_id: guild, author, member, mentions, content } = parsed.data;
		if (author.id === bot.id || !mentions.some((target) => target.id === bot.id)) return;
		const question = content.replace(mention, "");
		if (question === content || !question.trim()) return;
		const direct = links.get(room);
		const candidates = (direct ? [direct] : [...links.values()]).filter(
			({ grant }) =>
				grant.guild === guild && (direct || grant.threads) && allowed(grant, author.id, member?.roles ?? []),
		);
		if (!candidates.length) return;
		pending++;
		tail = tail
			.then(async () => {
				if (!api || candidates.every((item) => item.controller.signal.aborted)) return;
				const channel = direct ? room : await api.parent(guild, room);
				const target = candidates.find((item) => item.grant.channel === channel);
				if (!target) return;
				await processMention(id, room, author.id, question.trim(), target.grant, target.controller.signal);
			})
			.catch(() => {
				if (!stop.signal.aborted)
					process.emitWarning("Could not process a Discord mention. Check the channel and host storage.");
			})
			.finally(() => {
				pending--;
			});
	}

	const socket = token && !bot.paused ? listenForMentions(bot.id, token, receive) : undefined;
	return {
		get api() {
			if (!api) throw new HttpError(409, "Replace the saved token to reconnect this bot.");
			return api;
		},
		has(channel: string) {
			return links.has(channel);
		},
		view(): DiscordBot {
			return {
				id: bot.id,
				name: bot.name,
				state: socket?.state ?? (token ? "paused" : "refused"),
				links: [...links.values()].map((item) => item.grant),
			};
		},
		change(channel: string, link?: DiscordLink) {
			links.get(channel)?.controller.abort();
			if (link) links.set(channel, { grant: link, controller: new AbortController() });
			else links.delete(channel);
		},
		async close() {
			stop.abort();
			socket?.close();
			for (const item of links.values()) item.controller.abort();
			await tail;
		},
	};
}
