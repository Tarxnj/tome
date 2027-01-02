import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
	type PreferenceChanges,
	type PreferenceSnapshot,
	PreferenceSnapshotSchema,
	type ThemePreference,
} from "@tome/shared";
import { fetchDownload } from "@/lib/downloads";
import {
	onPreferenceEdit,
	readPreference,
	receivePreference,
	writePreference,
	tabStorage,
} from "@/lib/device-preferences";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { applyPreferences, changedPreferences, initialPreferences, sharedKey, sharedEdit } from "./preference-fields";
import { storedPhoto, useWallpaper, validatePhoto } from "./wallpaper";

const choice = "tome.syncPreferences";
const path = "/api/preferences";
const photoPath = `${path}/photo`;
const queryKey = ["interface-preferences"];
const pendingKey = "tome.preferences.pending";
function pendingKeys() {
	const raw = tabStorage.read(pendingKey);
	return new Set(raw?.split("\n").filter(sharedKey));
}
const photoKey = (id: string) => ["private-wallpaper", id];

function patch(changes: PreferenceChanges, initialize = false) {
	return requestData(PreferenceSnapshotSchema, path, {
		method: "PATCH",
		body: JSON.stringify({ changes, initialize }),
	});
}

async function load(client: QueryClient, signal: AbortSignal) {
	const snapshot = await requestData(PreferenceSnapshotSchema, path, { signal });
	const latest = client.getQueryData<PreferenceSnapshot>(queryKey);
	if (latest && latest.revision > snapshot.revision) return latest;
	// Only the original desktop upgrade may seed the host. Rejoining adopts even an empty host.
	if (snapshot.revision || isPairedDevice() || readPreference(choice) !== null) return snapshot;
	const initial = initialPreferences();
	return Object.keys(initial).length ? patch(initial, true) : snapshot;
}

function publish(client: QueryClient, next: PreferenceSnapshot) {
	client.setQueryData<PreferenceSnapshot>(queryKey, (current) =>
		current && current.revision > next.revision ? current : next,
	);
}

async function changePhoto(client: QueryClient, photo: Blob | null) {
	const result = await requestData(
		PreferenceSnapshotSchema,
		photoPath,
		photo
			? {
					method: "PUT",
					headers: { "content-type": photo.type },
					body: photo,
				}
			: { method: "DELETE" },
	);
	if (photo && result.photoId) client.setQueryData(photoKey(result.photoId), photo);
	publish(client, result);
}

// Batch one interaction into one patch. Never apply an older snapshot over a newer local edit.
function edits(client: QueryClient, status: (value: "saving" | "failed" | "saved") => void) {
	const pending = pendingKeys();
	let writing = false;
	let closed = false;
	async function flush() {
		if (closed || writing || !pending.size) return;
		const keys = new Set(pending);
		pending.clear();
		writing = true;
		try {
			const result = await patch(changedPreferences(keys));
			if (closed) return;
			publish(client, result);
			tabStorage.write(pendingKey, [...pending].join("\n") || null);
			writing = false;
			if (pending.size) void flush();
			else status("saved");
		} catch {
			writing = false;
			for (const key of keys) pending.add(key);
			if (!closed) status("failed");
		}
	}
	const stop = onPreferenceEdit((key, previous) => {
		if (!sharedEdit(key, previous)) return;
		pending.add(key);
		tabStorage.write(pendingKey, [...pendingKeys().add(key)].join("\n"));
		status("saving");
		queueMicrotask(flush);
	});
	if (pending.size) {
		status("saving");
		queueMicrotask(flush);
	} else status("saved");
	window.addEventListener("tome:reconnected", flush);
	window.addEventListener("online", flush);
	return {
		flush,
		close() {
			closed = true;
			stop();
			window.removeEventListener("tome:reconnected", flush);
			window.removeEventListener("online", flush);
		},
	};
}

function syncChoice() {
	const setting = readPreference(choice);
	if (setting === null && readPreference("tome.wallpaper") === "Photo") return "legacy";
	return setting === "off" ? "off" : "on";
}

export function usePreferenceSync(hostTheme: ThemePreference | undefined) {
	const active = hostTheme !== undefined;
	const client = useQueryClient();
	const [mode, setMode] = useState(syncChoice);
	const enabled = mode === "on";
	const queue = useRef<ReturnType<typeof edits> | null>(null);
	const [state, setState] = useState<"saving" | "failed" | "saved">(() => (pendingKeys().size ? "saving" : "saved"));
	const [switching, setSwitching] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [switchFailed, setSwitchFailed] = useState(false);
	const current = useQuery({
		queryKey,
		enabled: active && enabled,
		queryFn: ({ signal }) => load(client, signal),
		retry: 1,
	});
	const snapshot = current.data;
	useEffect(() => {
		if (!enabled || !active) return;
		const writer = edits(client, setState);
		queue.current = writer;
		return () => {
			queue.current = null;
			writer.close();
		};
	}, [client, enabled, active]);
	useEffect(() => {
		if (!enabled || !active || state !== "saved" || !snapshot || tabStorage.read(pendingKey)) return;
		if (!snapshot.revision && readPreference(choice) === null) return;
		writePreference(choice, "on");
		applyPreferences(snapshot.preferences);
	}, [snapshot, active, enabled, state]);
	useEffect(() => {
		const reload = (event: StorageEvent) => {
			if (event.key === choice) setMode(syncChoice());
		};
		window.addEventListener("storage", reload);
		return () => window.removeEventListener("storage", reload);
	}, []);
	const id = snapshot?.photoId;
	const sharedPhoto = useQuery({
		queryKey: photoKey(id ?? ""),
		enabled: active && enabled && !!id,
		queryFn: async ({ signal }) =>
			(await fetchDownload(`${photoPath}?id=${encodeURIComponent(id ?? "")}`, signal)).blob(),
		gcTime: 0,
		staleTime: Infinity,
		retry: 1,
	});
	const localKey = ["device-wallpaper"];
	const local = useQuery({
		queryKey: localKey,
		enabled: !enabled,
		queryFn: () => storedPhoto().catch(() => null),
		staleTime: Infinity,
		gcTime: 0,
	});
	const photo = !enabled ? local.data : !snapshot ? undefined : id ? sharedPhoto.data : null;
	useWallpaper(photo);
	async function savePhoto(file: File | null) {
		setUploading(true);
		try {
			await validatePhoto(file);
			if (enabled) {
				await changePhoto(client, file);
			} else {
				try {
					await storedPhoto(file);
					client.setQueryData(localKey, file);
				} catch {
					throw new Error("This browser couldn’t save the change. Check site storage and use localhost or HTTPS.");
				}
			}
		} finally {
			setUploading(false);
		}
	}
	async function toggle(next: boolean) {
		setSwitching(true);
		setSwitchFailed(false);
		try {
			if (next) {
				const latest = await load(client, AbortSignal.timeout(15000));
				publish(client, latest);
				if (mode === "legacy" && photo) {
					await changePhoto(client, photo);
					// The host now owns this image. A later deletion must not restore the old browser copy.
					await storedPhoto(null);
				}
			} else {
				if (photo) await storedPhoto(photo);
				client.setQueryData(localKey, photo ?? null);
				if (readPreference("tome.theme") === null && hostTheme) receivePreference("tome.theme", hostTheme);
				tabStorage.write(pendingKey, null);
				setState("saved");
			}
			writePreference(choice, next ? "on" : "off");
			setMode(next ? "on" : "off");
		} catch {
			setSwitchFailed(true);
		} finally {
			setSwitching(false);
		}
	}
	return {
		photo,
		savePhoto,
		sync: {
			enabled,
			legacy: mode === "legacy",
			toggle,
			busy:
				switching ||
				uploading ||
				(enabled && state === "saving") ||
				(photo === undefined && !current.isError && !sharedPhoto.isError),
			failed: switchFailed || (enabled && (state === "failed" || current.isError || (!!id && sharedPhoto.isError))),
			retry() {
				if (switchFailed) return void toggle(!enabled);
				void queue.current?.flush();
				void current.refetch();
				if (id && sharedPhoto.isError) void sharedPhoto.refetch();
			},
		},
	};
}
