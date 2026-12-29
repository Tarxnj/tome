import { Type, type Static } from "typebox";
export const HostActionSchema = Type.Object(
	{ action: Type.Enum(["enable", "disable", "stop"]) },
	{ additionalProperties: false },
);
export type HostAction = Static<typeof HostActionSchema>["action"];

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
