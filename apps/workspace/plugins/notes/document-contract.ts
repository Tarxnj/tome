import { Type, type Static } from "typebox";

export const documentLimit = 2_097_152;
// Each UTF-16 unit can require a six-byte JSON escape.
export const documentRequestLimit = 6 * documentLimit + 64 * 1024;
export const documentBatch = 32;
export const documentSpliceLimit = 128;
const strict = { additionalProperties: false };
const version = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const offset = Type.Integer({ minimum: 0, maximum: documentLimit });
const fingerprint = Type.String({ pattern: "^[0-9a-f]{64}$" });
const tab = Type.String({ pattern: "^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$" });
export const documentAgent = Type.Enum(["none", "read", "edit", "helpers-read", "helpers-edit"]);
export const documentTitle = Type.String({ minLength: 1, maxLength: 96, pattern: "\\S" });
export const DocumentSummarySchema = Type.Object({
	id: tab,
	title: documentTitle,
	agent: documentAgent,
	kind: Type.Optional(Type.Literal("board")),
});
export const DocumentLinkSchema = Type.Object({ id: tab, title: documentTitle, version });
export type DocumentSummary = Static<typeof DocumentSummarySchema>;

export const DocumentPassageSchema = Type.Object({ from: offset, to: offset }, strict);
export type DocumentPassage = Static<typeof DocumentPassageSchema>;
const splice = Type.Object(
	{ ...DocumentPassageSchema.properties, insert: Type.String({ maxLength: documentLimit }) },
	strict,
);
// Rebasing a deletion around concurrent insertions can split a single incoming splice many times.
const changes = Type.Array(splice);
export type TextChanges = Static<typeof changes>;
const cursor = Type.Object({ anchor: offset, head: offset }, strict);
const access = Type.Enum(["read", "edit"]);
const editor = Type.Object({ clientID: fingerprint, name: Type.String(), access, cursor: Type.Optional(cursor) });
export type DocumentPeer = Static<typeof editor>;

// Positions are UTF-16 offsets in LF-delimited text. Only ordered, non-overlapping splices cross the wire.
export const DocumentSyncSchema = Type.Union(
	[
		Type.Object({ tab }, strict),
		Type.Object(
			{
				tab,
				version,
				token: fingerprint,
				updates: Type.Optional(
					Type.Array(Type.Array(splice, { maxItems: documentSpliceLimit }), {
						minItems: 1,
						maxItems: documentBatch,
					}),
				),
				cursor: Type.Optional(cursor),
			},
			strict,
		),
	],
	{},
);
export type DocumentSync = Static<typeof DocumentSyncSchema>;
export const DocumentFrameSchema = Type.Object({
	...DocumentSummarySchema.properties,
	version,
	token: fingerprint,
	clientID: fingerprint,
	access,
	author: Type.String(),
	people: Type.Array(editor),
	text: Type.Optional(Type.String({ maxLength: documentLimit })),
	updates: Type.Optional(Type.Array(Type.Object({ clientID: fingerprint, changes }))),
});
export type DocumentFrame = Static<typeof DocumentFrameSchema>;
