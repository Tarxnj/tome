import { type Static, Type } from "typebox";

export const RecoveryActionSchema = Type.Union([
	Type.Object(
		{ action: Type.Literal("enable"), directory: Type.String({ minLength: 1, maxLength: 4096 }) },
		{ additionalProperties: false },
	),
	Type.Object(
		{ action: Type.Literal("verify"), revision: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }) },
		{ additionalProperties: false },
	),
	Type.Object(
		{ action: Type.Union([Type.Literal("save"), Type.Literal("disable")]) },
		{ additionalProperties: false },
	),
]);
export type RecoveryAction = Static<typeof RecoveryActionSchema>;
export const RecoveryStatusSchema = Type.Object({
	enabled: Type.Boolean(),
	running: Type.Boolean(),
	checking: Type.Optional(Type.Boolean()),
	verifiedAt: Type.Optional(Type.Integer()),
	directory: Type.Optional(Type.String()),
	error: Type.Optional(Type.String()),
	revision: Type.Optional(Type.Integer()),
	createdAt: Type.Optional(Type.Integer()),
	bytesSent: Type.Optional(Type.Integer()),
	projectFolders: Type.Optional(Type.Array(Type.String())),
});
export type RecoveryStatus = Static<typeof RecoveryStatusSchema>;

const path = Type.String({ minLength: 1, maxLength: 4096, pattern: "^[^\\u0000-\\u001f]+$" });
const revision = Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER });
const receipt = Type.String({ pattern: "^[0-9a-f]{64}$" });
const source = { directory: path, keyDirectory: path, revision };
export const RestoreRequestSchema = Type.Union([
	Type.Object({ action: Type.Literal("list"), directory: path }, { additionalProperties: false }),
	Type.Object({ action: Type.Literal("review"), ...source }, { additionalProperties: false }),
	Type.Object(
		{
			action: Type.Literal("restore"),
			...source,
			receipt,
			parent: path,
			sourceStopped: Type.Literal(true),
			projects: Type.Record(Type.String(), path),
		},
		{ additionalProperties: false },
	),
]);
export type RestoreRequest = Static<typeof RestoreRequestSchema>;
export const RestoreHistorySchema = Type.Object({ revisions: Type.Array(revision) });
export const RestoreReviewSchema = Type.Object({
	createdAt: Type.Integer(),
	projectFolders: Type.Array(Type.String()),
	receipt,
});
export const RestoreResultSchema = Type.Object({ directory: path });
export type RestoreReview = Static<typeof RestoreReviewSchema>;

export const KeyStorageSchema = Type.Object(
	{ storage: Type.Union([Type.Literal("file"), Type.Literal("keychain")]) },
	{ additionalProperties: false },
);
export type KeyStorage = Static<typeof KeyStorageSchema>;
