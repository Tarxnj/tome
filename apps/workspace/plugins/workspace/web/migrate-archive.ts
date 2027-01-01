import { ResponseError } from "@tome/kit/client";
import { isRecord } from "@tome/kit/json";
import type { ChannelSummary } from "@tome/shared";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { api } from "@/lib/workspace-api";

export async function migrateArchive(channels: ChannelSummary[]) {
	const key = "tome.archived";
	const raw = readPreference(key);
	if (!raw) return false;
	let saved: unknown;
	try {
		saved = JSON.parse(raw);
	} catch {
		writePreference(key, null);
		return false;
	}
	if (!isRecord(saved)) {
		writePreference(key, null);
		return false;
	}
	const retry: Record<string, string> = {};
	let changed = false;
	for (const { id, updatedAt, archived } of channels) {
		if (archived || saved[id] !== updatedAt) continue;
		try {
			await api.updateChannel(id, { archived: true, ifUpdatedAt: updatedAt });
			changed = true;
		} catch (error) {
			if (!(error instanceof ResponseError && (error.status === 404 || error.status === 409))) retry[id] = updatedAt;
		}
	}
	writePreference(key, Object.keys(retry).length ? JSON.stringify(retry) : null);
	return changed;
}
