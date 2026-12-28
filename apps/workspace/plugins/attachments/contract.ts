import { defineObject } from "@tome/spine/objects";
import { Type, type Static } from "typebox";

export const maxWidgetState = 16_384;
export const widgetPageSize = 30;
const json = Type.String({ minLength: 1, maxLength: maxWidgetState });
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
