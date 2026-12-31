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
	const replace = vi.fn();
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
	const destinations = ["", "/", "/activity", "/files"].map((value) => ({ value, checked: false }));
	const page = Object.assign(new EventTarget(), {
		hidden: false,
		title: "",
		documentElement: { lang: "en", dir: "ltr", dataset: { theme: "" } },
		querySelectorAll: () => destinations,
		getElementById: (id: string) =>
			id === missing ? null : id === "retry" ? retry : id === "connection" ? connection : { textContent: "" },
	});
	const win = Object.assign(new EventTarget(), {
		location: { pathname: "/channel/abc-123", reload, replace },
		setTimeout,
	});
	const network = { onLine: false, languages };
	const preference = vi.fn((key: string) => (key === "tome.language" ? language : "light"));
	vi.stubGlobal("localStorage", { getItem: preference });
	vi.stubGlobal("window", win);
	vi.stubGlobal("document", page);
	vi.stubGlobal("navigator", network);
	vi.stubGlobal("fetch", load);
	const url = new URL("../../../web/src/offline.ts", import.meta.url);
	await import(url.href);
	return { page, network, retry, connection, load, reload, replace, win, preference, destinations };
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
	expect(preference.mock.calls).toEqual([["tome.language"], ["tome.theme"]]);
	expect(page.documentElement.dataset.theme).toBe("light");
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
	load.mockResolvedValueOnce(new Response(null, { headers: { "x-tome-device": "paired" } }));
	await vi.advanceTimersByTimeAsync(30000);
	expect(load).toHaveBeenCalledTimes(2);
	expect(load).toHaveBeenCalledWith(
		"/api/device-session",
		expect.objectContaining({
			method: "HEAD",
			cache: "no-store",
			credentials: "same-origin",
			mode: "same-origin",
			redirect: "error",
		}),
	);
	expect(reload).toHaveBeenCalledOnce();
});

it("does not start a reconnect loop when the offline page is incomplete", async () => {
	await expect(openOffline(null, ["en"], "retry")).rejects.toThrow("Missing offline element: retry");
	expect(vi.getTimerCount()).toBe(0);
});

it("waits for a real device session, even when a manifest, a gateway or a login page answers", async () => {
	const { retry, load, reload, replace } = await openOffline();
	for (const response of [
		new Response("{}", { headers: { "content-type": "application/manifest+json" } }),
		Response.json({}),
		Response.json({ error: "Try again" }, { status: 503 }),
		new Response("", { status: 401, headers: { "www-authenticate": "Basic" } }),
	]) {
		load.mockResolvedValueOnce(response);
		retry.dispatchEvent(new Event("click"));
		await vi.advanceTimersByTimeAsync(0);
		expect(reload).not.toHaveBeenCalled();
		expect(replace).not.toHaveBeenCalled();
		expect(retry.disabled).toBe(false);
	}
});

it("discards a check interrupted by sleep and opens the selected page once after a fresh check", async () => {
	const { page, network, retry, load, reload, replace, connection, destinations, win } = await openOffline();
	const stale = Promise.withResolvers<Response>();
	load.mockReturnValueOnce(stale.promise);
	network.onLine = true;
	win.dispatchEvent(new Event("online"));
	expect(connection.textContent).toContain("Checking");
	page.hidden = true;
	page.dispatchEvent(new Event("visibilitychange"));
	stale.resolve(new Response("", { status: 401, headers: { "www-authenticate": "TomeDevice" } }));
	await vi.advanceTimersByTimeAsync(0);
	expect(reload).not.toHaveBeenCalled();
	expect(replace).not.toHaveBeenCalled();
	for (const option of destinations) option.checked = option.value === "/files";
	load.mockResolvedValueOnce(new Response(null, { headers: { "x-tome-device": "paired" } }));
	page.hidden = false;
	page.dispatchEvent(new Event("visibilitychange"));
	win.dispatchEvent(new Event("online"));
	retry.dispatchEvent(new Event("click"));
	await vi.advanceTimersByTimeAsync(0);
	win.dispatchEvent(new Event("online"));
	await vi.advanceTimersByTimeAsync(60000);
	expect(load).toHaveBeenCalledTimes(2);
	expect(connection.textContent).toContain("Opening tome");
	expect(reload).not.toHaveBeenCalled();
	expect(replace).toHaveBeenCalledExactlyOnceWith("/files");
});

it("returns to pairing once on the host challenge, without opening a selected private view", async () => {
	const { retry, load, reload, replace, destinations, connection } = await openOffline();
	for (const option of destinations) option.checked = option.value === "/activity";
	load.mockResolvedValueOnce(new Response(null, { status: 401, headers: { "www-authenticate": "TomeDevice" } }));
	retry.dispatchEvent(new Event("click"));
	await vi.advanceTimersByTimeAsync(0);
	retry.dispatchEvent(new Event("click"));
	await vi.advanceTimersByTimeAsync(60000);
	expect(load).toHaveBeenCalledOnce();
	expect(connection.textContent).toContain("pairing");
	expect(replace).not.toHaveBeenCalled();
	expect(reload).toHaveBeenCalledOnce();
});
