import { Type, type Static } from "typebox";
export const DiscordIdSchema = Type.String({ pattern: "^[1-9][0-9]{15,19}$" });
const ids = Type.Array(DiscordIdSchema, { maxItems: 32, uniqueItems: true });
const strict = { additionalProperties: false };
export const DiscordTokenSchema = Type.Object(
	{ token: Type.String({ trim: true, minLength: 1, maxLength: 256, pattern: "^[A-Za-z0-9._-]+$" }) },
	strict,
);
export const DiscordUpdateSchema = Type.Union([DiscordTokenSchema, Type.Object({ paused: Type.Boolean() }, strict)]);
export const DiscordGrantSchema = Type.Object(
	{
		guild: DiscordIdSchema,
		users: ids,
		roles: ids,
		threads: Type.Boolean(),
		provider: Type.String({ minLength: 1, maxLength: 200 }),
		model: Type.String({ minLength: 1, maxLength: 512 }),
	},
	strict,
);
export type DiscordGrant = Static<typeof DiscordGrantSchema>;
export const DiscordPlaceSchema = Type.Object({ id: DiscordIdSchema, name: Type.String() });
export type DiscordPlace = Static<typeof DiscordPlaceSchema>;
export const DiscordLinkSchema = Type.Object(
	{
		...DiscordGrantSchema.properties,
		channel: DiscordIdSchema,
		name: Type.String(),
		server: Type.String(),
	},
	strict,
);
export type DiscordLink = Static<typeof DiscordLinkSchema>;
export const DiscordBotSchema = Type.Object(
	{
		...DiscordPlaceSchema.properties,
		state: Type.Enum(["connecting", "online", "retrying", "refused", "paused"]),
		links: Type.Array(DiscordLinkSchema),
	},
	strict,
);
export type DiscordBot = Static<typeof DiscordBotSchema>;
export const DiscordExchangeSchema = Type.Object(
	{
		id: DiscordIdSchema,
		user: DiscordIdSchema,
		room: DiscordIdSchema,
		at: Type.Integer(),
		question: Type.String(),
		answer: Type.Union([Type.String(), Type.Null()]),
		state: Type.Enum([
			"thinking",
			"sending",
			"sent",
			"interrupted",
			"unconfirmed",
			"unavailable",
			"rejected",
			"limited",
		]),
	},
	strict,
);
export type DiscordExchange = Static<typeof DiscordExchangeSchema>;
