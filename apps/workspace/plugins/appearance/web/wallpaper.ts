import { wallpaperTypes } from "@tome/shared";
import { useEffect, useState } from "react";

export const wallpapers = [...wallpaperTypes, "Photo"] as const;

const photoKey = "/wallpaper";
const imageTypes = ["image/jpeg", "image/webp", "image/png"];

async function storedPhoto(file?: File | null): Promise<Blob | null> {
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
		imageTypes.includes(value.type)
	) {
		return new Blob([value.bytes], { type: value.type });
	}
	return null;
}

export function useWallpaperPhoto() {
	const [photo, setPhoto] = useState<Blob | null>();

	useEffect(() => {
		let cancelled = false;
		async function read() {
			try {
				const saved = await storedPhoto();
				if (!cancelled) setPhoto(saved);
			} catch {
				if (!cancelled) setPhoto(null);
			}
		}
		void read();
		return () => {
			cancelled = true;
		};
	}, []);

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

	async function savePhoto(file: File | null) {
		if (file) {
			if (!imageTypes.includes(file.type) || file.size > 12 * 1024 * 1024) {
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
		try {
			await storedPhoto(file);
			setPhoto(file);
		} catch {
			throw new Error("This browser couldn’t save the change. Check site storage and use localhost or HTTPS.");
		}
	}

	return { photo, savePhoto };
}
