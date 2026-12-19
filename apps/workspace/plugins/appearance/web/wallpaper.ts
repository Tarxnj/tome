import { wallpaperTypes } from "@tome/shared";
import { useEffect, useState } from "react";

export const wallpapers = [...wallpaperTypes, "Photo"] as const;

const cacheName = "tome-appearance";
const photoKey = "/wallpaper";

export function useWallpaperPhoto() {
	const [photo, setPhoto] = useState<Blob | null>();

	useEffect(() => {
		let cancelled = false;
		async function read() {
			try {
				const response = await (await caches.open(cacheName)).match(photoKey);
				const saved = response ? await response.blob() : null;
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
			if (!["image/jpeg", "image/webp", "image/png"].includes(file.type) || file.size > 12 * 1024 * 1024) {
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
			const cache = await caches.open(cacheName);
			if (file) await cache.put(photoKey, new Response(file));
			else await cache.delete(photoKey);
			setPhoto(file);
		} catch {
			throw new Error("This browser couldn’t save the change. Check site storage and use localhost or HTTPS.");
		}
	}

	return { photo, savePhoto };
}
