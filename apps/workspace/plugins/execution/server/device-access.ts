import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Type, type Static } from "typebox";
import { readSchema } from "@tome/spine/schema";

const identity = Type.Object(
	{
		channel: Type.String({ minLength: 1 }),
		conversation: Type.Integer(),
		agent: Type.String({ minLength: 1 }),
		profile: Type.String({ minLength: 1 }),
	},
	{ additionalProperties: false },
);
export type DeviceSession = Static<typeof identity>;

// Keep grants out of portable conversations, database backups and workspace copies.
export function deviceAccessFile(dataDir: string) {
	return join(dataDir, "device-work.json");
}

export function readDeviceAccess(dataDir: string): DeviceSession[] {
	const file = deviceAccessFile(dataDir);
	try {
		const stat = lstatSync(file, { throwIfNoEntry: false });
		if (!stat) return [];
		if (!stat.isFile()) throw new Error("Expected a local device access file.");
		return readSchema(Type.Array(identity), JSON.parse(readFileSync(file, "utf8")));
	} catch {
		process.emitWarning("Could not read device-work.json. No chats received access to this device.");
		return [];
	}
}

export function saveDeviceAccess(dataDir: string, sessions: Iterable<DeviceSession>) {
	const file = deviceAccessFile(dataDir);
	const entries = Array.from(sessions, ({ channel, conversation, agent, profile }) => ({
		channel,
		conversation,
		agent,
		profile,
	}));
	if (!entries.length) {
		rmSync(file, { force: true });
		return;
	}
	const tmp = `${file}.${randomUUID()}.tmp`;
	try {
		writeFileSync(tmp, JSON.stringify(entries), { mode: 0o600, flag: "wx", flush: true });
		renameSync(tmp, file);
	} finally {
		rmSync(tmp, { force: true });
	}
}
