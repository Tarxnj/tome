import { expect, it, vi } from "vitest";
import { widgetDownload } from "../web/widget-download.js";
import { openWidgetSession, type WidgetView } from "../web/widget-session.js";

it("reviews the exact JSON that will be downloaded and declines incomplete content", async () => {
	const name = "Choices.json";
	const json = '{ "name": "Menu 🍰" }';
	expect(widgetDownload({ name, json: json.slice(0, -1) })).toBeUndefined();
	const result = widgetDownload({ name, json });
	expect(result?.json).toBe(json);
	expect(await result?.blob.text()).toBe(json);
});

it("settles unsent changes and closes late frame connections when the user leaves a live widget", async () => {
	const send = vi.fn(async () => ({
		self: { id: "owner", name: "Owner", access: "edit" as const, presence: {} },
		people: [],
		token: "session",
		revision: 7,
		json: "{}",
	}));
	vi.stubGlobal("document", { hidden: false });
	const view = Promise.withResolvers<WidgetView>();
	const stop = openWidgetSession("tab", send, (next) => {
		if (next) view.resolve(next);
	});
	const { port1, port2 } = new MessageChannel();
	try {
		const { storage } = await view.promise;
		const pending = storage.save('{"next":1}');
		stop();
		expect(await pending).toBe(false);
		expect(await storage.save("{}")).toBe(false);
		const close = vi.spyOn(port1, "close");
		storage.live?.(port1);
		expect(close).toHaveBeenCalledOnce();
		expect(send.mock.calls).toEqual([
			[{ tab: "tab" }, expect.any(AbortSignal)],
			[{ tab: "tab", token: "session", revision: 7, leave: true }, expect.any(AbortSignal)],
		]);
	} finally {
		stop();
		port1.close();
		port2.close();
		vi.unstubAllGlobals();
	}
});
