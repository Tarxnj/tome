import { createHash, randomUUID } from "node:crypto";
import { HttpError, parseSchema, readJsonBody, readRequestBody, sendJson } from "@tome/kit/http";
import {
	type InterfacePreferences,
	InterfacePreferencesSchema,
	type PreferenceChanges,
	PreferenceChangeSchema,
	type PreferenceSnapshot,
	maxPhotoBytes,
	photoTypes,
	parseShortcutPreferences,
	readSchema,
} from "@tome/shared";
import type { HostRequest } from "../../../src/extensions/app-registry.js";
import type { TomeDb } from "../../../src/storage/database.js";
import { pairedDevice } from "../../devices/server/owner-schema.js";

const maxPreferenceBytes = 512 * 1024;
type Stored = { revision: number; settings: string; photoId: string | null; photoHash: string | null };

async function readPhoto({ req }: HostRequest) {
	const type = photoTypes.find((value) => value === req.headers["content-type"]);
	if (!type) throw new HttpError(415, "Choose a JPG, PNG or WebP.");
	const bytes = await readRequestBody(req, maxPhotoBytes);
	const { default: sharp } = await import("sharp");
	try {
		const image = sharp(bytes, { limitInputPixels: 64_000_000 });
		const metadata = await image.metadata();
		if (`image/${metadata.format}` !== type) throw new Error("Mismatched photo type.");
		await image.resize(1, 1).raw().toBuffer();
	} catch {
		throw new HttpError(400, "Choose a valid JPG, PNG or WebP.");
	}
	return { type, bytes, hash: createHash("sha256").update(bytes).digest("hex") };
}

function mergePreferences(current: InterfacePreferences, changes: PreferenceChanges): InterfacePreferences {
	const { projects, ...fields } = changes;
	const next = { ...current, ...fields };
	if (fields.shortcuts) {
		const overrides = parseShortcutPreferences(fields.shortcuts);
		if (Object.keys(overrides).length !== Object.keys(fields.shortcuts).length)
			throw new HttpError(400, "Invalid shortcut settings.");
		next.shortcuts = overrides;
	}
	if (projects) {
		const views = new Map(Object.entries(current.projects ?? {}));
		for (const [id, view] of Object.entries(projects)) {
			if (view === null) views.delete(id);
			else views.set(id, view);
		}
		next.projects = Object.fromEntries(views);
	}
	return next;
}

export async function interfacePreferences(db: TomeDb, request: HostRequest) {
	const { method, url, req, res, device } = request;
	const image = url.pathname.endsWith("/photo");
	if (method !== "GET" && !(image ? method === "PUT" || method === "DELETE" : method === "PATCH"))
		throw new HttpError(405, "Unsupported preference operation.");
	const patch =
		method === "PATCH" ? parseSchema(PreferenceChangeSchema, await readJsonBody(req, maxPreferenceBytes)) : undefined;
	const upload = method === "PUT" ? await readPhoto(request) : undefined;
	const result = await db.sqlite.transaction(async (tx) => {
		const owner = device === undefined ? null : (await pairedDevice(tx, device)).owner_id;
		if (image && method === "GET") {
			const file = await tx.get<{ photo: Uint8Array; type: string }>(
				"SELECT photo,photo_type AS type FROM tome_app_preferences WHERE owner IS ? AND photo_id=?",
				owner,
				url.searchParams.get("id"),
			);
			if (!file) throw new HttpError(404, "Wallpaper unavailable.");
			return { file };
		}
		const current = await tx.get<Stored>(
			"SELECT revision,settings,photo_id AS photoId,photo_hash AS photoHash FROM tome_app_preferences WHERE owner IS ?",
			owner,
		);
		const snapshot: PreferenceSnapshot = {
			revision: current?.revision ?? 0,
			preferences: current ? readSchema(InterfacePreferencesSchema, JSON.parse(current.settings)) : {},
			photoId: current?.photoId ?? null,
		};
		if (method === "GET" || (patch?.initialize && current)) return { snapshot, changed: false };
		if (patch) snapshot.preferences = mergePreferences(snapshot.preferences, patch.changes);
		if (upload) {
			if (upload.hash !== current?.photoHash) snapshot.photoId = randomUUID();
			snapshot.preferences.wallpaper = "Photo";
		} else if (method === "DELETE") {
			snapshot.photoId = null;
			if (snapshot.preferences.wallpaper === "Photo") snapshot.preferences.wallpaper = "Plain";
		}
		if (snapshot.preferences.wallpaper === "Photo" && !snapshot.photoId)
			throw new HttpError(400, "Upload a wallpaper first.");
		const settings = JSON.stringify(snapshot.preferences);
		if (Buffer.byteLength(settings) > maxPreferenceBytes)
			throw new HttpError(413, "Interface preferences are too large.");
		const changedPhoto = snapshot.photoId !== (current?.photoId ?? null);
		if (!changedPhoto && settings === (current?.settings ?? "{}")) return { snapshot, changed: false };
		snapshot.revision++;
		await tx.run(
			`INSERT INTO tome_app_preferences(owner, revision,settings) VALUES(?,?,?)
			ON CONFLICT DO UPDATE SET revision=excluded.revision, settings=excluded.settings`,
			owner,
			snapshot.revision,
			settings,
		);
		if (changedPhoto)
			await tx.run(
				"UPDATE tome_app_preferences SET photo=?,photo_type=?,photo_id=?,photo_hash=? WHERE owner IS ?",
				upload?.bytes ?? null,
				upload?.type ?? null,
				snapshot.photoId,
				upload?.hash ?? null,
				owner,
			);
		return { snapshot, changed: true };
	});
	res.setHeader("Cache-Control", "private, no-store");
	if (result.file) {
		res.writeHead(200, { "Content-Type": result.file.type, "X-Content-Type-Options": "nosniff" });
		res.end(result.file.photo);
		return false;
	}
	sendJson(res, 200, result.snapshot);
	return result.changed;
}
