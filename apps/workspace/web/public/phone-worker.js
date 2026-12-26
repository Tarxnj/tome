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
			icon: "/tome-icon.png",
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
