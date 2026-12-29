import { expect, it, onTestFinished, vi } from "vitest";

async function openOffline(language: string | null = null, languages = ["en"], missing?: string) {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	onTestFinished(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});
	vi.resetModules();
	const load = vi.fn<typeof fetch>();
	const reload = vi.fn();
	const retry = Object.assign(new EventTarget(), {
		disabled: false,
		textContent: "",
		setAttribute() {
			this.disabled = true;
		},
		removeAttribute() {
			this.disabled = false;
		},
	});
	const connection = { textContent: "" };
	const page = Object.assign(new EventTarget(), {
		hidden: false,
		title: "",
		documentElement: { lang: "en", dir: "ltr" },
		getElementById: (id: string) =>
			id === missing ? null : id === "retry" ? retry : id === "connection" ? connection : { textContent: "" },
	});
	const win = Object.assign(new EventTarget(), { location: { reload }, setTimeout });
	const network = { onLine: false, languages };
	const preference = vi.fn(() => language);
	vi.stubGlobal("localStorage", { getItem: preference });
	vi.stubGlobal("window", win);
	vi.stubGlobal("document", page);
	vi.stubGlobal("navigator", network);
	vi.stubGlobal("fetch", load);
	const url = new URL("../../../web/src/offline.ts", import.meta.url);
	await import(url.href);
	return { page, network, retry, connection, load, reload, win, preference };
}

it("keeps the retry page when an unrelated website answers the connection check", async () => {
	const { retry, connection, load, reload } = await openOffline();
	load.mockResolvedValueOnce(
		new Response("sign in", { headers: { "content-type": "text/html; name=manifest+json" } }),
	);
	retry.dispatchEvent(new Event("click"));
	expect(retry.disabled).toBe(true);
	expect(connection.textContent).toContain("Checking");
	await vi.advanceTimersByTimeAsync(0);
	expect(reload).not.toHaveBeenCalled();
	expect(retry.disabled).toBe(false);
	expect(connection.textContent).toContain("still unavailable");
});

it("respects the chosen language offline without reading chat data", async () => {
	const { page, retry, preference } = await openOffline("ar", ["fr-CA"]);
	expect([page.documentElement.lang, page.documentElement.dir]).toEqual(["ar", "rtl"]);
	expect(retry.textContent).toBe("إعادة المحاولة");
	expect(preference.mock.calls).toEqual([["tome.language"]]);
});

it("recovers after sleep without polling in the background or overlapping requests", async () => {
	const { page, network, retry, load, reload, win } = await openOffline("system", ["zh-TW"]);
	expect(page.documentElement.lang).toBe("zh-Hant");
	await vi.advanceTimersByTimeAsync(4000);
	expect(load).not.toHaveBeenCalled();
	page.hidden = true;
	page.dispatchEvent(new Event("visibilitychange"));
	network.onLine = true;
	win.dispatchEvent(new Event("online"));
	await vi.advanceTimersByTimeAsync(60000);
	expect(load).not.toHaveBeenCalled();
	load.mockRejectedValueOnce(new Error("Host unreachable"));
	page.hidden = false;
	page.dispatchEvent(new Event("visibilitychange"));
	win.dispatchEvent(new Event("online"));
	expect(load).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(0);
	expect(retry.disabled).toBe(false);
	load.mockResolvedValueOnce(
		new Response("{}", { headers: { "content-type": "Application/Manifest+Json; charset=UTF-8" } }),
	);
	await vi.advanceTimersByTimeAsync(30000);
	expect(load).toHaveBeenCalledTimes(2);
	expect(load).toHaveBeenCalledWith(
		"/tome.webmanifest",
		expect.objectContaining({ cache: "no-store", credentials: "omit", redirect: "error" }),
	);
	expect(reload).toHaveBeenCalledOnce();
});

it("does not start a reconnect loop when the offline page is incomplete", async () => {
	await expect(openOffline(null, ["en"], "retry")).rejects.toThrow("Missing offline element: retry");
	expect(vi.getTimerCount()).toBe(0);
});
