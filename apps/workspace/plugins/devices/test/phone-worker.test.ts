import { expect, it, onTestFinished, vi } from "vitest";

it("opens a notification in the matching chat window and ignores damaged payloads", async () => {
	const origin = "https://home.example";
	const path = "/channel/chat-1";
	const focus = vi.fn();
	const openWindow = vi.fn();
	const showNotification = vi.fn();
	const close = vi.fn();
	const windows = [{ url: `${origin}/channel/other`, focus }];
	const handlers = new Map<string, (event: object) => void>();
	vi.stubGlobal("self", {
		addEventListener: handlers.set.bind(handlers),
		location: { origin },
		registration: { showNotification },
		clients: { matchAll: async () => windows, openWindow },
	});
	onTestFinished(() => {
		vi.unstubAllGlobals();
	});
	const url = new URL("../../../web/public/phone-worker.js", import.meta.url);
	await import(url.href);

	async function dispatch(type: string, event: object) {
		const handler = handlers.get(type);
		if (!handler) throw new Error(`Missing ${type} handler`);
		const pending: Promise<unknown>[] = [];
		handler({ ...event, waitUntil: (promise: Promise<unknown>) => pending.push(promise) });
		await Promise.all(pending);
	}
	const push = (text: string) => dispatch("push", { data: { json: () => JSON.parse(text) } });
	const click = (data: string) => dispatch("notificationclick", { notification: { data, close } });
	const notice = { title: "Your task is ready", tag: "task-1", path };
	await dispatch("push", {});
	await push("{");
	for (const invalid of ["//outside.example", [path], null, "/channel/../other"]) {
		await push(JSON.stringify({ ...notice, path: invalid }));
	}
	expect(showNotification).not.toHaveBeenCalled();
	await push(JSON.stringify(notice));
	expect(showNotification).toHaveBeenCalledWith(notice.title, { tag: notice.tag, icon: "/tome-icon.png", data: path });
	await click("https://outside.example");
	expect(openWindow).not.toHaveBeenCalled();
	await click(path);
	expect(openWindow).toHaveBeenCalledWith(origin + path);
	expect(focus).not.toHaveBeenCalled();
	windows.push({ url: origin + path, focus });
	await click(path);
	expect(focus).toHaveBeenCalledOnce();
	expect(openWindow).toHaveBeenCalledOnce();
	expect(close).toHaveBeenCalledTimes(3);
});
