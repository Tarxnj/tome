self.addEventListener("push", (event) => {
	const notice = event.data?.json();
	if (!notice || typeof notice.title !== "string" || !/^\/channel\/[a-zA-Z0-9_-]+$/.test(notice.path)) return;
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
	if (typeof path !== "string" || !/^\/channel\/[a-zA-Z0-9_-]+$/.test(path)) return;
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
