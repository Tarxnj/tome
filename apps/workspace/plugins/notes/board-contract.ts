import { Type, type Static } from "typebox";
import { DocumentFrameSchema } from "./document-contract.js";

const strict = { additionalProperties: false };
const { id, version, token, access, title, agent } = DocumentFrameSchema.properties;
export const boardColors = ["chalk", "slate", "red", "orange", "amber", "mint", "blue", "violet"] as const;
export const boardPointLimit = 4096;
export const boardBatchLimit = 500;
export const boardItemLimit = 5000;
export const boardTextLimit = 500_000;
export const boardExtent = 1_000_000;
export const boardLabelLimit = 2048;
const coordinate = Type.Number({ minimum: -boardExtent, maximum: boardExtent });
const size = Type.Number({ minimum: 1, maximum: 20000 });
const origin = { x: coordinate, y: coordinate };
const point = Type.Object(origin, strict);
const color = Type.Optional(Type.Enum([...boardColors]));
const line = { color, weight: Type.Optional(Type.Number({ minimum: 1, maximum: 24 })) };
const rotation = Type.Optional(Type.Number({ minimum: -360, maximum: 360 }));
export const BoardRegionSchema = Type.Object(
	{
		x: Type.Number({ minimum: -2 * boardExtent, maximum: 2 * boardExtent }),
		y: Type.Number({ minimum: -2 * boardExtent, maximum: 2 * boardExtent }),
		width: Type.Number({ minimum: 1, maximum: 4 * boardExtent }),
		height: Type.Number({ minimum: 1, maximum: 4 * boardExtent }),
	},
	strict,
);
export type BoardRegion = Static<typeof BoardRegionSchema>;
export type BoardPoint = Static<typeof point>;

export const BoardShapeSchema = Type.Union([
	Type.Object(
		{
			type: Type.Literal("pen"),
			...line,
			points: Type.Array(Type.Tuple([coordinate, coordinate]), { minItems: 1, maxItems: boardPointLimit }),
		},
		strict,
	),
	Type.Object(
		{
			type: Type.Enum(["box", "ellipse"]),
			...origin,
			...line,
			width: size,
			height: size,
			rotation,
			fill: Type.Optional(Type.Enum(["none", "tint", "solid"])),
		},
		strict,
	),
	Type.Object(
		{
			type: Type.Enum(["line", "arrow"]),
			...origin,
			...line,
			endX: coordinate,
			endY: coordinate,
			both: Type.Optional(Type.Boolean()),
		},
		strict,
	),
	Type.Object(
		{
			type: Type.Literal("text"),
			...origin,
			color,
			rotation,
			width: Type.Optional(size),
			text: Type.String({ minLength: 1, maxLength: boardLabelLimit, pattern: "\\S" }),
			size: Type.Optional(Type.Number({ minimum: 8, maximum: 256 })),
		},
		strict,
	),
]);
export type BoardShape = Static<typeof BoardShapeSchema>;
export type BoardColor = NonNullable<BoardShape["color"]>;
const mark = { id, version, shape: Type.Optional(BoardShapeSchema) };
const item = Type.Object({ ...mark, order: version, byAgent: Type.Optional(Type.Literal(true)) }, strict);
export type BoardItem = Static<typeof item>;

const update = Type.Object(
	{ id, changes: Type.Array(Type.Object(mark, strict), { minItems: 1, maxItems: boardBatchLimit }) },
	strict,
);
export type BoardChange = Static<typeof update>["changes"][number];
const motion = {
	pointer: Type.Optional(point),
	camera: Type.Optional(BoardRegionSchema),
	draft: Type.Optional(BoardShapeSchema),
};
const peer = Type.Object({ ...motion, clientID: token, name: Type.String(), access }, strict);
export type BoardPeer = Static<typeof peer>;
const batch = Type.Union([update, Type.Object({ id, clear: Type.Literal(true) }, strict)]);
export type BoardBatch = Static<typeof batch>;
export const BoardSyncSchema = Type.Object(
	{
		tab: id,
		...motion,
		version: Type.Optional(version),
		token: Type.Optional(token),
		batch: Type.Optional(batch),
		leave: Type.Optional(Type.Boolean()),
	},
	strict,
);
export type BoardSync = Static<typeof BoardSyncSchema>;
export const BoardFrameSchema = Type.Object(
	{
		id,
		title,
		agent,
		version,
		token,
		access,
		clientID: token,
		reset: Type.Boolean(),
		people: Type.Array(peer),
		items: Type.Array(item),
		committed: Type.Optional(version),
	},
	strict,
);
export type BoardFrame = Static<typeof BoardFrameSchema>;
