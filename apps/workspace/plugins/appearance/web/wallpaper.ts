import { photoTypes, maxPhotoBytes } from "@tome/shared";
import { useEffect } from "react";

const photoKey = "/wallpaper";

export async function storedPhoto(file?: Blob | null): Promise<Blob | null> {
	if (!window.isSecureContext) throw new Error("Photo storage requires a secure context");
	const name = "tome-appearance";
	const previous = typeof caches !== "undefined" && (await caches.has(name)) ? await caches.open(name) : null;
	const cached = file === undefined ? await previous?.match(photoKey) : null;
	const photo = cached ? await cached.blob() : file;
	// WebKit private sessions can store bytes but reject File and Blob records.
	const record = photo && { type: photo.type, bytes: await photo.arrayBuffer() };
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(name, 1);
		request.onupgradeneeded = () => {
			const store = request.result.createObjectStore("photos");
			if (cached) store.put(record, photoKey);
		};
		request.onerror = () => reject(request.error);
		request.onsuccess = () => resolve(request.result);
	});
	let value: unknown;
	try {
		value = await new Promise<unknown>((resolve, reject) => {
			const tx = db.transaction("photos", file === undefined ? "readonly" : "readwrite");
			const store = tx.objectStore("photos");
			tx.onabort = () => reject(tx.error);
			const result =
				file === undefined ? store.get(photoKey) : file ? store.put(record, photoKey) : store.delete(photoKey);
			tx.oncomplete = () => resolve(result.result);
		});
	} finally {
		db.close();
	}
	if (cached) await previous?.delete(photoKey);
	if (file !== undefined) return file;
	if (
		value &&
		typeof value === "object" &&
		"bytes" in value &&
		value.bytes instanceof ArrayBuffer &&
		"type" in value &&
		typeof value.type === "string" &&
		photoTypes.some((type) => type === value.type)
	) {
		return new Blob([value.bytes], { type: value.type });
	}
	return null;
}

export function useWallpaper(photo: Blob | null | undefined) {
	useEffect(() => {
		if (!photo) return;
		const url = URL.createObjectURL(photo);
		const root = document.documentElement;
		root.dataset.photo = "";
		root.style.setProperty("--wallpaper-photo", `url("${url}")`);
		return () => {
			delete root.dataset.photo;
			root.style.removeProperty("--wallpaper-photo");
			URL.revokeObjectURL(url);
		};
	}, [photo]);
}
export async function validatePhoto(file: File | null) {
	if (file) {
		if (!photoTypes.some((type) => type === file.type) || file.size > maxPhotoBytes) {
			throw new Error("Choose a JPG, PNG or WebP up to 12 MiB.");
		}
		const preview = new Image();
		preview.src = URL.createObjectURL(file);
		try {
			await preview.decode();
		} catch {
			throw new Error("Choose a valid JPG, PNG or WebP.");
		} finally {
			URL.revokeObjectURL(preview.src);
		}
	}
}
