import { Type, type Static } from "typebox";
export const HostActionSchema = Type.Object(
	{ action: Type.Enum(["enable", "disable", "stop"]) },
	{ additionalProperties: false },
);
export type HostAction = Static<typeof HostActionSchema>["action"];

const revision = Type.String({ pattern: "^[0-9a-f]{40}$" });
export const SourceUpdateActionSchema = Type.Union([
	Type.Object({ action: Type.Enum(["poll", "check", "cancel"]) }, { additionalProperties: false }),
	Type.Object({ action: Type.Literal("install"), commit: revision }, { additionalProperties: false }),
]);
export type SourceUpdateAction = Static<typeof SourceUpdateActionSchema>;
export const SourceUpdateStatusSchema = Type.Union([
	Type.Object({ state: Type.Enum(["idle", "checking"]) }),
	Type.Object({
		state: Type.Literal("failed"),
		reason: Type.Enum(["check", "install", "changed", "restart"]),
		log: Type.Optional(Type.String()),
	}),
	Type.Object({
		state: Type.Enum(["current", "available", "fetching", "building", "waiting", "restarting"]),
		repository: Type.String({ pattern: "^https://github\\.com/[\\w-]+/[\\w.-]+$" }),
		installed: revision,
		latest: revision,
	}),
]);
export type SourceUpdateStatus = Static<typeof SourceUpdateStatusSchema>;

export const MaintenanceSchema = Type.Object(
	{ action: Type.Enum(["restart", "update", "rollback", "remove", "backup", "erase"]) },
	{ additionalProperties: false },
);
export type MaintenanceAction = Static<typeof MaintenanceSchema>["action"];
export const maintenance = {
	restart: {
		title: "Restart tome",
		detail: "Reopen this workspace on the same port with the current launch options.",
		command: "tome restart",
	},
	update: {
		title: "Restart to update",
		detail:
			"Build the latest version from the original GitHub repository. If the build fails, tome restarts the previous version.",
		command: "tome update",
	},
	rollback: {
		title: "Roll back update",
		detail:
			"Restore the previous verified build if your database schema is unchanged. Keep current chats and settings.",
		command: "tome rollback",
	},
	remove: {
		title: "Remove app only",
		detail: "Keep the managed data folder for a future installation.",
		command: "tome uninstall",
	},
	backup: {
		title: "Remove and keep a backup",
		detail:
			"Move all managed data, including private keys and files, to a separate local folder. The terminal prints its location.",
		command: "tome uninstall --backup",
	},
	erase: {
		title: "Remove and erase local data",
		detail:
			"Permanently delete managed chats, credentials, files, local snapshots and desktop site data. External projects, saved folders and other browsers stay in place.",
		command: "tome uninstall --erase",
	},
} as const satisfies Record<MaintenanceAction, { title: string; detail: string; command: string }>;
