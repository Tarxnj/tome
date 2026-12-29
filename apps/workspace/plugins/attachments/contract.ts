import { stringifyJson } from "@tome/kit/json";
import { defineObject } from "@tome/kit/objects";
import { Type, type Static } from "typebox";

export const maxAttachmentBytes = 20 * 1024 * 1024;
export const maxWidgetStateBytes = 1024 * 1024;
// Both the prior and current value can double in size when escaped inside a request.
export const maxWidgetPacketBytes = maxWidgetStateBytes * 4 + 64 * 1024;
export const maxWidgetExportChars = 16_384;
export const widgetPageSize = 30;
const json = Type.String({ minLength: 1, maxLength: maxWidgetStateBytes });
const expected = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 });
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const fields = { additionalProperties: false };
const id = Type.String({ minLength: 1, maxLength: 128 });
const file = Type.Object({ id, filename: Type.String(), version: revision, at: Type.String() }, fields);
const files = Type.Array(file, { maxItems: widgetPageSize });
const source = Type.Object({ id, version: revision, revision }, fields);
export type WidgetFile = Static<typeof file>;
export const chatWidget = defineObject({
	name: "chat.widget",
	version: 1,
	key: id,
	view: Type.Object(
		{
			version: revision,
			viewers: Type.Integer({ minimum: 0 }),
			files,
			copyFrom: Type.Union([source, Type.Null()]),
			json,
			revision: expected,
			history: Type.Array(
				Type.Object({ revision, at: Type.Integer(), restored: Type.Union([revision, Type.Null()]) }, fields),
			),
		},
		fields,
	),
	methods: {
		save: { input: Type.Object({ expected, json, previous: Type.Optional(json) }, fields), result: revision },
		copyState: { input: source, result: revision },
		restore: { input: Type.Object({ expected, from: revision }, fields), result: revision },
		earlier: { input: Type.Object({ before: revision }, fields), result: files },
	},
});
export type ChatWidgetSnapshot = Static<typeof chatWidget.view>;

const tab = Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$" });
const fingerprint = Type.String({ pattern: "^[0-9a-f]{64}$" });
const access = Type.Enum(["read", "edit"]);
export const maxWidgetPresenceBytes = 4096;
export const WidgetPresenceSchema = Type.Object(
	{
		cursor: Type.Optional(
			Type.Object(
				{ x: Type.Number({ minimum: 0, maximum: 1 }), y: Type.Number({ minimum: 0, maximum: 1 }) },
				fields,
			),
		),
		selection: Type.Optional(Type.String({ maxLength: 128 })),
		json: Type.Optional(Type.String({ minLength: 1, maxLength: maxWidgetPresenceBytes })),
	},
	fields,
);
export const WidgetPeerSchema = Type.Object(
	{ id: fingerprint, name: Type.String(), access, presence: WidgetPresenceSchema },
	fields,
);
export type WidgetPresence = Static<typeof WidgetPresenceSchema>;
export type WidgetPeer = Static<typeof WidgetPeerSchema>;
const live = {
	tab,
	token: fingerprint,
	revision: expected,
	presence: Type.Optional(Type.Union([WidgetPresenceSchema, Type.Null()])),
	save: Type.Optional(Type.Object({ expected, json, previous: json }, fields)),
	leave: Type.Optional(Type.Literal(true)),
};
export const WidgetSyncSchema = Type.Union([Type.Object({ tab }, fields), Type.Object(live, fields)]);
export type WidgetSync = Static<typeof WidgetSyncSchema>;
export const WidgetSessionSchema = Type.Object(
	{
		self: WidgetPeerSchema,
		token: fingerprint,
		revision: expected,
		json: Type.Optional(json),
		people: Type.Array(WidgetPeerSchema, { maxItems: 32 }),
	},
	fields,
);
export type WidgetSession = Static<typeof WidgetSessionSchema>;
export const WidgetSourceSchema = Type.Object(
	{ html: Type.String({ maxLength: 256 * 1024 }), filename: Type.String() },
	fields,
);

const actionName = Type.String({ pattern: "^[a-z][a-z0-9_]{0,47}$" });
const actionType = Type.Enum(["string", "number", "boolean", "null"]);
const action = Type.Object({ name: actionName, input: actionType, output: actionType }, fields);
export const WidgetActionsSchema = Type.Array(action, { maxItems: 8 });
export type WidgetAction = Static<typeof action>;
export const WidgetValueSchema = Type.Union([
	Type.String({ maxLength: 2048, pattern: "^[^\\u0000\\u202a-\\u202e\\u2066-\\u2069]*$" }),
	Type.Number(),
	Type.Boolean(),
	Type.Null(),
]);
export type WidgetValue = Static<typeof WidgetValueSchema>;
export function widgetValueMatches(value: WidgetValue, type: WidgetAction["input"]) {
	if (value === null) return type === "null";
	if (typeof value === "number" && !Number.isFinite(value)) return false;
	if (typeof value === "string" && (/[\ud800-\udfff]/u.test(value) || value.length > 2048)) return false;
	return typeof value === type;
}
export const WidgetRequestSchema = Type.Union([
	Type.Object({ widget: tab, name: actionName, value: WidgetValueSchema }, fields),
	Type.Object({ widget: tab, read: Type.Literal("display") }, fields),
	Type.Object({ widget: tab, read: Type.Literal("source"), offset: Type.Optional(expected) }, fields),
	Type.Object(
		{ widget: tab, read: Type.Literal("state"), revision: Type.Optional(expected), offset: Type.Optional(expected) },
		fields,
	),
	Type.Object(
		{
			widget: tab,
			revision: expected,
			edits: Type.String({
				minLength: 2,
				maxLength: 4096,
				description: 'A JSON array of changes such as [["set",["count"],2],["remove",["draft"]]].',
			}),
		},
		fields,
	),
]);
export type WidgetRequest = Static<typeof WidgetRequestSchema>;
// Show the same representation the agent receives, including invisible direction changes.
export function widgetReviewText(value: unknown) {
	return stringifyJson(value).replace(
		/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
		(c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
	);
}

export const WidgetDisplaySchema = Type.Object(
	{
		width: Type.Integer({ minimum: 0, maximum: 100000 }),
		height: Type.Integer({ minimum: 0, maximum: 100000 }),
		visible: Type.Boolean(),
		errors: Type.Array(Type.String({ maxLength: 160 }), { maxItems: 4 }),
	},
	fields,
);
export const WidgetActionPacketSchema = Type.Union([
	Type.Object({ session: tab, action: Type.Literal("enable"), actions: WidgetActionsSchema }, fields),
	Type.Object({ session: tab, action: Type.Enum(["poll", "stop"]) }, fields),
	Type.Object({ session: tab, action: Type.Enum(["run", "decline", "failed"]), id: tab }, fields),
	Type.Object(
		{ session: tab, action: Type.Literal("display"), id: tab, text: Type.String({ maxLength: 4096 }) },
		fields,
	),
	Type.Object({ session: tab, action: Type.Literal("result"), id: tab, value: WidgetValueSchema }, fields),
]);
export type WidgetActionPacket = Static<typeof WidgetActionPacketSchema>;
export const WidgetActionReplySchema = Type.Object(
	{
		request: Type.Optional(
			Type.Union([
				Type.Object({ id: tab, name: actionName, value: WidgetValueSchema, running: Type.Boolean() }, fields),
				Type.Object(
					{
						id: tab,
						review: Type.Enum(["state", "source", "changes", "display"]),
						text: Type.String({ maxLength: 65536 }),
						running: Type.Boolean(),
					},
					fields,
				),
			]),
		),
	},
	fields,
);
export type WidgetActionReply = Static<typeof WidgetActionReplySchema>;
