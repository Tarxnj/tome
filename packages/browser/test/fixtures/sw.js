const assets = ["/", "/worker.mjs", "/sqlite3.wasm"];
self.addEventListener("install", (event) =>
	event.waitUntil(
		(async () => {
			await (await caches.open("tome-browser-acceptance-v1")).addAll(assets);
			await self.skipWaiting();
		})(),
	),
);
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) =>
	event.respondWith(
		(async () => {
			return (await caches.match(event.request)) || fetch(event.request);
		})(),
	),
);
