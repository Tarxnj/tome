// This cache contains public disconnected UI only. Never cache authenticated pages or application data.
const shellRevision = "development";
const notificationIcon = "/tome-icon.png";
const shellPrefix = "tome-phone-shell-";
const shellCache = `${shellPrefix}${shellRevision}`;
const shellAssets = new Map([
	["/offline.html", "text/html"],
	["/offline.css", "text/css"],
	["/offline.js", "text/javascript"],
	["/tome-icon.png", "image/png"],
]);
const shellRoute = (path) =>
	/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(path) &&
	!/^\/(?:api|ws|assets|guest|share|pair|oauth|auth|preview)(?:\/|$)/.test(path);

async function loadShell(repair) {
	const cache = await caches.open(shellCache);
	for (const [path, type] of shellAssets) {
		if (repair && (await cache.match(path))) continue;
		const response = await fetch(
			new Request(new URL(path, self.location.origin), { cache: "reload", credentials: "omit" }),
		);
		const mime = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
		if (
			response.status !== 200 ||
			response.redirected ||
			mime !== type ||
			response.headers.get("x-tome-offline") !== "1"
		)
			throw new Error("Disconnected shell is unavailable");
		await cache.put(path, response);
	}
}

self.addEventListener("install", (event) => {
	event.waitUntil(
		(async () => {
			try {
				await loadShell(false);
			} catch (error) {
				await caches.delete(shellCache);
				throw error;
			}
			await self.skipWaiting();
		})(),
	);
});

// Clearing site data can leave the worker active with an empty cache.
let repairing;
self.addEventListener("message", (event) => {
	if (event.data !== "check-shell") return;
	repairing ??= loadShell(true).finally(() => {
		repairing = undefined;
	});
	event.waitUntil(repairing);
});

self.addEventListener("activate", (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys())
				if (name.startsWith(shellPrefix) && name !== shellCache) await caches.delete(name);
			await self.clients.claim();
		})(),
	);
});

self.addEventListener("fetch", (event) => {
	const request = event.request;
	const url = new URL(request.url);
	if (request.method !== "GET" || url.origin !== self.location.origin || url.search || request.headers.has("range"))
		return;
	if (shellAssets.has(url.pathname)) {
		event.respondWith((async () => (await (await caches.open(shellCache)).match(url.pathname)) ?? fetch(request))());
	} else if (request.mode === "navigate" && shellRoute(url.pathname)) {
		event.respondWith(
			(async () => {
				try {
					return await fetch(request);
				} catch {
					return (await (await caches.open(shellCache)).match("/offline.html")) ?? Response.error();
				}
			})(),
		);
	}
});

const chatPath = (value) => typeof value === "string" && /^\/channel\/[a-zA-Z0-9_-]+$/.test(value);

self.addEventListener("push", (event) => {
	let notice;
	try {
		notice = event.data?.json();
	} catch {
		return;
	}
	if (typeof notice?.title !== "string" || !chatPath(notice.path)) return;
	event.waitUntil(
		self.registration.showNotification(notice.title, {
			tag: notice.tag,
			icon: notificationIcon,
			data: notice.path,
		}),
	);
});

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const path = event.notification.data;
	if (!chatPath(path)) return;
	const target = new URL(path, self.location.origin).href;
	event.waitUntil(
		(async () => {
			for (const client of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
				if (client.url === target) return client.focus();
			}
			return self.clients.openWindow(target);
		})(),
	);
});
