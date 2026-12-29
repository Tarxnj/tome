import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { bindReact, type ResourceView } from "@tome/kit/react";
import { memoryState } from "@tome/kit/state";

function pageFixture() {
	const ui = bindReact(React);
	const host = ui.createHostContext<string>();
	const locale = memoryState("fr-CA");
	const allowed = memoryState(false);
	const catalog = { language: "en", messages: { title: "Draft" }, translations: { fr: { title: "Brouillon" } } };
	const subscribe = vi.fn(() => () => {});
	const acquire = vi.fn(async () => ({ value: "leased", release: vi.fn() }));
	const watch = vi.fn(async () => {
		throw new Error("Cannot start a server watch");
	});
	const view: ResourceView<string> = {
		getSnapshot: () => ({ status: "ready", value: "Contents" }),
		subscribe,
		refresh: async () => {},
	};
	const registry = { snapshot: () => "notes", subscribe };
	return { ui, host, catalog, locale, allowed, view, acquire, watch, registry, subscribe };
}

function Page({
	ui,
	host,
	catalog,
	locale,
	allowed,
	view,
	acquire,
	watch,
	registry,
	subscribe,
}: ReturnType<typeof pageFixture>) {
	const name = host.useHost();
	const title = ui.useMessages(catalog, locale).text("title");
	const permitted = ui.usePermission(allowed);
	const resource = ui.useGranted(allowed, view);
	const lease = ui.useHeld(acquire, [name]);
	const clock = ui.useWatch({ value: 0, watch });
	const type = ui.useRegistry(registry);
	ui.useSubscription(subscribe, () => {}, [name]);
	return [
		name,
		type,
		title,
		permitted,
		resource.status === "ready" ? resource.value : resource.status,
		lease.status,
		clock.status,
	].join(" / ");
}
it("renders host snapshots without acquiring live resources or subscriptions on the server", () => {
	const services = pageFixture();
	const { ui, host, locale, allowed, acquire, watch, subscribe } = services;
	const page = React.createElement(Page, services);
	const snapshot = () => renderToStaticMarkup(React.createElement(host.Provider, { value: "Ada" }, page));
	expect(() => renderToStaticMarkup(page)).toThrow("Missing tome host provider");
	expect(snapshot()).toBe("Ada / notes / Brouillon / false / unavailable / loading / loading");
	locale.set("en");
	allowed.set(true);
	ui.refresh();
	expect(snapshot()).toBe("Ada / notes / Draft / true / Contents / loading / loading");
	expect(acquire).not.toHaveBeenCalled();
	expect(watch).not.toHaveBeenCalled();
	expect(subscribe).not.toHaveBeenCalled();
});

it("shares a stable subscription per store when using just the snapshot hooks", () => {
	const first = memoryState("first");
	const second = memoryState("second");
	const subscriptions: Parameters<typeof React.useSyncExternalStore>[0][] = [];
	const ui = bindReact((subscribe, read) => {
		subscriptions.push(subscribe);
		return read();
	});
	expect(ui.useSnapshot(first)).toBe("first");
	expect(ui.useSnapshot(first)).toBe("first");
	expect(ui.useSnapshot(second)).toBe("second");
	const [subscribe, again, other] = subscriptions;
	if (!subscribe) throw new Error("Expected the first subscription.");
	expect(subscribe).toBe(again);
	expect(subscribe).not.toBe(other);
	const notify = vi.fn();
	const stop = subscribe(notify);
	second.set("B");
	expect(notify).not.toHaveBeenCalled();
	first.set("A");
	expect(notify).toHaveBeenCalledOnce();
	stop();
	first.set("C");
	expect(notify).toHaveBeenCalledOnce();
});

function counterFixture() {
	const effects: React.EffectCallback[] = [];
	const invalidate = vi.fn();
	const ui = bindReact({
		...React,
		useLayoutEffect(effect) {
			effects.push(effect);
		},
		useSyncExternalStore(subscribe, read, server) {
			effects.push(() => subscribe(invalidate));
			return React.useSyncExternalStore(subscribe, read, server);
		},
	});
	const page = memoryState(0);
	let emit = (_delta: number) => {};
	const stop = vi.fn(() => emit(100));
	function subscribe(listener: (delta: number) => void) {
		emit = listener;
		return stop;
	}
	return { ui, page, effects, invalidate, stop, subscribe, send: (delta: number) => emit(delta) };
}

function Counter({ ui, page, subscribe }: ReturnType<typeof counterFixture>) {
	const [count, set] = ui.usePageState(page);
	ui.useSubscription(subscribe, (delta) => (delta === 0 ? set(0) : set((current) => current + delta)), [page]);
	return String(count);
}
it("releases store and event subscriptions and ignores events emitted during or after cleanup", () => {
	const services = counterFixture();
	const { ui, page, effects, invalidate, stop, send } = services;
	expect(renderToStaticMarkup(React.createElement(Counter, services))).toBe("0");
	const cleanups = effects.map((effect) => effect());
	try {
		send(2);
		send(3);
		expect(page.getSnapshot()).toBe(5);
		send(0);
		expect(page.getSnapshot()).toBe(0);
		expect(invalidate).toHaveBeenCalledTimes(3);
		invalidate.mockClear();
		ui.refresh();
		expect(invalidate).toHaveBeenCalled();
	} finally {
		for (const cleanup of cleanups.reverse()) cleanup?.();
	}
	expect(stop).toHaveBeenCalledOnce();
	send(7);
	expect(page.getSnapshot()).toBe(0);
	invalidate.mockClear();
	page.set(9);
	ui.refresh();
	expect(invalidate).not.toHaveBeenCalled();
});
