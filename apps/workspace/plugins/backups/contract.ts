import { type Static, Type } from "typebox";

const count = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const SnapshotWorkSchema = Type.Union([
	Type.Object({
		kind: Type.Literal("execution"),
		unfinishedRuns: count,
		pendingApprovals: count,
		pendingTools: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 128 }), { maxItems: 3 })),
	}),
	Type.Object({ kind: Type.Literal("unknown") }),
]);
export type SnapshotWork = Static<typeof SnapshotWorkSchema>;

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
	work: Type.Optional(SnapshotWorkSchema),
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
	work: Type.Optional(SnapshotWorkSchema),
	receipt,
});
export const RestoreResultSchema = Type.Object({ directory: path });
export type RestoreReview = Static<typeof RestoreReviewSchema>;

export const KeyStorageSchema = Type.Object(
	{ storage: Type.Union([Type.Literal("file"), Type.Literal("keychain")]) },
	{ additionalProperties: false },
);
export type KeyStorage = Static<typeof KeyStorageSchema>;

const sshDestination = Type.Object(
	{
		kind: Type.Literal("ssh"),
		machine: Type.String({ minLength: 1, maxLength: 128, pattern: "^[a-zA-Z0-9][a-zA-Z0-9_.-]*$" }),
		directory: path,
	},
	{ additionalProperties: false },
);
const webdavDestination = Type.Object(
	{
		kind: Type.Literal("webdav"),
		url: Type.String({ minLength: 1, maxLength: 4096, pattern: "^https://" }),
		username: Type.String({ minLength: 1, maxLength: 1024 }),
	},
	{ additionalProperties: false },
);
export const RemoteBackupDestinationSchema = Type.Union([sshDestination, webdavDestination]);
export type RemoteBackupDestination = Static<typeof RemoteBackupDestinationSchema>;
export const RemoteBackupConnectionSchema = Type.Union([
	Type.Object({ destination: sshDestination }, { additionalProperties: false }),
	Type.Object(
		{ destination: webdavDestination, password: Type.String({ minLength: 1, maxLength: 4096 }) },
		{ additionalProperties: false },
	),
]);
export type RemoteBackupConnection = Static<typeof RemoteBackupConnectionSchema>;
export const BackupScheduleSchema = Type.Object(
	{
		intervalMinutes: Type.Integer({ minimum: 1, maximum: 1440 }),
		keep: Type.Integer({ minimum: 1, maximum: 1000 }),
	},
	{ additionalProperties: false },
);
export type BackupSchedule = Static<typeof BackupScheduleSchema>;
const passphrase = Type.String({ minLength: 16, maxLength: 1024 });
export const RemoteBackupActionSchema = Type.Union([
	Type.Object(
		{
			action: Type.Literal("enable"),
			connection: RemoteBackupConnectionSchema,
			passphrase,
			schedule: BackupScheduleSchema,
		},
		{ additionalProperties: false },
	),
	Type.Object({ action: Type.Literal("schedule"), schedule: BackupScheduleSchema }, { additionalProperties: false }),
	Type.Object({ action: Type.Literal("verify"), revision }, { additionalProperties: false }),
	Type.Object(
		{ action: Type.Union([Type.Literal("save"), Type.Literal("disable")]) },
		{ additionalProperties: false },
	),
]);
export type RemoteBackupAction = Static<typeof RemoteBackupActionSchema>;
export const RemoteBackupStatusSchema = Type.Object({
	enabled: Type.Boolean(),
	running: Type.Boolean(),
	destination: Type.Optional(RemoteBackupDestinationSchema),
	schedule: Type.Optional(BackupScheduleSchema),
	error: Type.Optional(Type.String()),
	revision: Type.Optional(revision),
	createdAt: Type.Optional(Type.Integer()),
	bytesSent: Type.Optional(Type.Integer()),
	verifiedAt: Type.Optional(Type.Integer()),
	projectFolders: Type.Optional(Type.Array(Type.String())),
	work: Type.Optional(SnapshotWorkSchema),
});
export type RemoteBackupStatus = Static<typeof RemoteBackupStatusSchema>;
const remoteSource = { connection: RemoteBackupConnectionSchema };
const remoteRevision = { ...remoteSource, passphrase, revision };
export const RemoteRestoreRequestSchema = Type.Union([
	Type.Object({ action: Type.Literal("list"), ...remoteSource }, { additionalProperties: false }),
	Type.Object({ action: Type.Literal("review"), ...remoteRevision }, { additionalProperties: false }),
	Type.Object(
		{
			action: Type.Literal("restore"),
			...remoteRevision,
			receipt,
			parent: path,
			sourceStopped: Type.Literal(true),
			projects: Type.Record(Type.String(), path),
			credentials: Type.Union([
				Type.Object({ mode: Type.Literal("original"), keyDirectory: path }, { additionalProperties: false }),
				Type.Object({ mode: Type.Literal("reset") }, { additionalProperties: false }),
			]),
		},
		{ additionalProperties: false },
	),
]);
export type RemoteRestoreRequest = Static<typeof RemoteRestoreRequestSchema>;
