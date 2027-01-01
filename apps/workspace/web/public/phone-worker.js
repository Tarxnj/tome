// Keep only the disconnected page and public files identified by this build.
const shellRevision = "development";
const shellIntegrity = {};
const notificationIcon = "/tome-icon.png";
const shellPrefix = "tome-phone-shell-";
const shellCache = `${shellPrefix}${shellRevision}`;
const shellAssets = new Map([
	["/offline.html", "text/html"],
	["/offline.css", "text/css"],
	["/offline.js", "text/javascript"],
	["/tome-icon.png", "image/png"],
]);
const startupAssets = new Map();
for (const path of Object.keys(shellIntegrity)) {
	const match = /^\/assets\/[\w.-]+-[\w-]{8,}\.(js|css|woff2?)$/.exec(path);
	if (match)
		startupAssets.set(
			path,
			{ js: "text/javascript", css: "text/css", woff: "font/woff", woff2: "font/woff2" }[match[1]],
		);
}
const shellRoute = (path) =>
	/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*$/.test(path) &&
	!/^\/(?:api|ws|assets|guest|share|pair|owner-login|oauth|auth|app-sign-in-callback|preview)(?:\/|$)/.test(path);

const mediaType = (response) => response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();

function publicAsset(path, response) {
	return (
		response?.status === 200 &&
		!response.redirected &&
		response.headers.get("x-tome-offline") === "1" &&
		mediaType(response) === (shellAssets.get(path) ?? startupAssets.get(path))
	);
}

async function download(path) {
	const response = await fetch(
		new Request(new URL(path, self.location.origin), {
			cache: "reload",
			credentials: "omit",
			redirect: "error",
			integrity: shellIntegrity[path],
		}),
	);
	if (!publicAsset(path, response)) throw new Error("Disconnected shell is unavailable");
	return response;
}

async function loadShell(repair) {
	const cache = await caches.open(shellCache);
	const updates = [];
	for (const path of shellAssets.keys()) {
		if (repair && publicAsset(path, await cache.match(path))) continue;
		updates.push([path, await download(path)]);
	}
	for (const [path, response] of updates) await cache.put(path, response);
}

async function cached(path) {
	const response = await (await caches.open(shellCache)).match(path);
	return publicAsset(path, response) ? response : undefined;
}

// The phone has loaded these files once. Reuse the HTTP cache and verify the build hashes
// before keeping bytes. Leave the reconnect screen usable even when startup files are missing.
async function warmStartup() {
	const cache = await caches.open(shellCache);
	await Promise.allSettled(
		Array.from(startupAssets, async ([path, type]) => {
			if (publicAsset(path, await cache.match(path))) return;
			const response = await fetch(
				new Request(new URL(path, self.location.origin), {
					cache: "force-cache",
					mode: "same-origin",
					redirect: "error",
					integrity: shellIntegrity[path],
				}),
			);
			const policy = response.headers
				.get("cache-control")
				?.toLowerCase()
				.split(",")
				.map((directive) => directive.split("=", 1)[0].trim());
			if (
				response.status !== 200 ||
				response.redirected ||
				mediaType(response) !== type ||
				!policy?.includes("public") ||
				!policy.includes("immutable") ||
				policy.includes("private") ||
				policy.includes("no-store")
			)
				return;
			await cache.put(
				path,
				new Response(response.body, {
					headers: { "content-type": type, "x-tome-offline": "1", "x-content-type-options": "nosniff" },
				}),
			);
		}),
	);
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
let warming;
self.addEventListener("message", (event) => {
	if (event.data === "cache-startup") {
		warming ??= warmStartup().finally(() => {
			warming = undefined;
		});
		event.waitUntil(warming);
		return;
	}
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
		event.respondWith(cached(url.pathname).then((asset) => asset ?? download(url.pathname)));
	} else if (startupAssets.has(url.pathname) && request.mode !== "navigate" && !request.headers.has("authorization")) {
		event.respondWith(
			cached(url.pathname)
				.catch(() => undefined)
				.then((asset) => asset ?? fetch(request)),
		);
	} else if (request.mode === "navigate" && shellRoute(url.pathname)) {
		event.respondWith(
			(async () => {
				const response = await fetch(request).catch(() => Response.error());
				if (![0, 502, 503, 504].includes(response.status)) return response;
				return (await cached("/offline.html")) ?? response;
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
