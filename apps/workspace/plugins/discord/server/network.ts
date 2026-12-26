import { setTimeout as wait } from "node:timers/promises";
import { Type, type TSchema } from "typebox";
import { WebSocket } from "ws";
import { type DiscordPlace, DiscordIdSchema, DiscordPlaceSchema, trySchema } from "@tome/shared";
import { appVersion } from "../../../src/app-paths.js";
import { HttpError } from "@tome/spine/http";

export const network = {
	request: (url: string, options: RequestInit) => fetch(url, options),
	connect: (url: string) =>
		new WebSocket(url, { handshakeTimeout: 12_000, maxPayload: 2 * 1024 * 1024, perMessageDeflate: false }),
};
const Identity = Type.Object({ id: DiscordIdSchema, username: Type.String(), bot: Type.Literal(true) });
const Channel = Type.Object({ ...DiscordPlaceSchema.properties, type: Type.Integer() });
const Thread = Type.Object({
	id: DiscordIdSchema,
	guild_id: DiscordIdSchema,
	parent_id: DiscordIdSchema,
	type: Type.Integer(),
});
const receipt = Type.Object({ id: DiscordIdSchema });
const limit = Type.Object({ retry_after: Type.Number({ minimum: 0 }) });

async function request<S extends TSchema>(token: string, path: string, schema: S, signal: AbortSignal, body?: object) {
	for (let attempt = 0; ; attempt++) {
		try {
			const response = await network.request(`https://discord.com/api/v10${path}`, {
				method: body ? "POST" : "GET",
				redirect: "error",
				headers: {
					Authorization: `Bot ${token}`,
					"Content-Type": "application/json",
					"User-Agent": `DiscordBot (https://github.com/Tarxnj/tome, ${appVersion})`,
				},
				signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
				...(body && { body: JSON.stringify(body) }),
			});
			if (response.status === 429) {
				const retry = trySchema(limit, await response.json());
				if (attempt > 0 || !retry.success || retry.data.retry_after > 5)
					throw new HttpError(429, "Discord is busy. Wait a moment and try again.");
				await wait(Math.max(100, Math.ceil(1000 * retry.data.retry_after)), undefined, { signal });
				continue;
			}
			if (!response.ok) {
				await response.body?.cancel();
				if (response.status === 401)
					throw new HttpError(400, "Discord refused the token. Check the bot token and try again.");
				if (response.status === 403 || response.status === 404)
					throw new HttpError(403, "The bot cannot access that server, channel or message.");
				throw new HttpError(502, "Discord could not confirm the request.");
			}
			const result = trySchema(schema, await response.json());
			if (!result.success) throw new HttpError(502, "Discord returned an unexpected response.");
			return result.data;
		} catch (error) {
			if (error instanceof HttpError) throw error;
			throw new HttpError(502, "Could not reach Discord. Check the connection and try again.");
		}
	}
}
export const verifyBot = (token: string, signal: AbortSignal) => request(token, "/users/@me", Identity, signal);

export function discordApi(token: string, signal: AbortSignal) {
	return {
		async guilds() {
			const guilds: DiscordPlace[] = [];
			for (;;) {
				const last = guilds.at(-1);
				const page = await request(
					token,
					`/users/@me/guilds?limit=200${last ? `&after=${last.id}` : ""}`,
					Type.Array(DiscordPlaceSchema),
					signal,
				);
				guilds.push(...page);
				if (page.length < 200 || guilds.length >= 2000) return guilds;
			}
		},
		async channels(guild: string) {
			const channels = await request(token, `/guilds/${guild}/channels`, Type.Array(Channel), signal);
			return channels.filter((item) => item.type === 0 || item.type === 5).map(({ id, name }) => ({ id, name }));
		},
		async parent(guild: string, room: string) {
			const channel = await request(token, `/channels/${room}`, Thread, signal);
			if (channel.id === room && channel.guild_id === guild && [10, 11, 12].includes(channel.type))
				return channel.parent_id;
			return undefined;
		},
		reply(room: string, id: string, content: string) {
			return request(token, `/channels/${room}/messages`, receipt, signal, {
				content,
				flags: 4,
				allowed_mentions: { parse: [], replied_user: false },
				message_reference: { message_id: id, fail_if_not_exists: true },
				nonce: id,
				enforce_nonce: true,
			});
		},
	};
}
