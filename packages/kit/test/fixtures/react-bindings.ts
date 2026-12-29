import * as React from "react";
import { createRoot, type Root } from "react-dom/client";
import { Type } from "typebox";
import { bindReact } from "@tome/kit/react";
import { memoryState } from "@tome/kit/state";
import { NativeWatch } from "@tome/kit/watch";
import { BACKGROUND_CONTEXT, type Context } from "@tome/kit/context";
import { ObjectClient, ObjectHost, defineObject, provideObject } from "@tome/kit/objects";

const ui = bindReact(React);
const profile = defineObject({
	name: "browser-profile",
	version: 1,
	key: Type.String(),
	view: Type.String(),
	methods: {},
});
let activeObjects = 0,
	activeHeld = 0,
	activeEvents = 0,
	activeWatches = 0,
	releasedHeld = 0,
	allowed = true;
const host = new ObjectHost([
	provideObject<typeof profile, string>(profile, {
		allow: () => allowed,
		open: ({ principal }) => {
			activeObjects++;
			return {
				read: () => principal,
				methods: {},
				close() {
					activeObjects--;
				},
			};
		},
	}),
]);
const client = new ObjectClient();
client.connect(host.connect("Ada"));
const view = client.view(profile, "self");
const grant = memoryState(true),
	draft = memoryState(""),
	language = memoryState<string | readonly string[]>("en");
const eventListeners = new Set<(value: string) => void>();
const watches = new Set<NativeWatch<number>>();
let clockValue = 1;
const clock = {
	get value() {
		return clockValue;
	},
	async watch(context: Context) {
		activeWatches++;
		const watch = new NativeWatch(
			clockValue,
			() => {
				activeWatches--;
				watches.delete(watch);
			},
			() => {},
		);
		watches.add(watch);
		if (context.abortSignal) watch.observeAbort(context.abortSignal);
		return watch;
	},
};
const held = new Map<string, { resolve(value: string): void; signal: AbortSignal }>();
const registry = { snapshot: () => "first code", subscribe: (_listener: () => void) => () => {} };
const catalog = { language: "en", messages: { title: "Draft" }, translations: { fr: { title: "Brouillon" } } };
const services = {
	grant,
	draft,
	language,
	clock,
	registry,
	view,
	acquire(selection: string, signal: AbortSignal) {
		const ready = Promise.withResolvers<string>();
		held.set(selection, { resolve: ready.resolve, signal });
		if (selection !== "late") ready.resolve(selection);
		return ready.promise.then((value) => {
			activeHeld++;
			return {
				value,
				release() {
					activeHeld--;
					releasedHeld++;
				},
			};
		});
	},
	subscribe(listener: (value: string) => void) {
		activeEvents++;
		eventListeners.add(listener);
		return () => {
			activeEvents--;
			eventListeners.delete(listener);
		};
	},
};
const context = ui.createHostContext<typeof services>();
let root: Root | undefined;
let selection = "first",
	prefix = "one";

function Page() {
	const current = context.useHost();
	const selected = ui.useHeld((signal) => current.acquire(selection, signal), [current, selection]);
	const permitted = ui.usePermission(current.grant);
	const object = ui.useGranted(current.grant, current.view);
	const watch = ui.useWatch(current.clock);
	const registered = ui.useRegistry(current.registry);
	const message = ui.useMessages(catalog, current.language);
	const [text, setText] = ui.usePageState(current.draft);
	const [event, setEvent] = React.useState("");
	const currentPrefix = prefix;
	ui.useSubscription(
		(listener: (value: string) => void) => current.subscribe(listener),
		(value: string) => setEvent(`${currentPrefix}:${value}`),
		[current],
	);
	return React.createElement(
		"section",
		null,
		React.createElement("p", { id: "held" }, selected.status === "ready" ? selected.value : selected.status),
		React.createElement("p", { id: "profile" }, object.status === "ready" ? object.value : object.status),
		React.createElement("p", { id: "permission" }, String(permitted)),
		React.createElement("p", { id: "watch" }, watch.status === "ready" ? watch.value : watch.status),
		React.createElement("p", { id: "registry" }, registered),
		React.createElement(
			"label",
			null,
			message.text("title"),
			React.createElement("input", {
				value: text,
				onChange: (event: React.ChangeEvent<HTMLInputElement>) => setText(event.target.value),
				id: "draft",
			}),
		),
		React.createElement("p", { id: "event" }, event),
	);
}

export function mount() {
	if (!root) {
		const element = document.getElementById("app");
		if (!element) throw Error("Missing app");
		root = createRoot(element);
	}
	root.render(
		React.createElement(
			React.StrictMode,
			null,
			React.createElement(context.Provider, { value: services }, React.createElement(Page)),
		),
	);
}
export function rerender(nextSelection = selection, nextPrefix = prefix) {
	selection = nextSelection;
	prefix = nextPrefix;
	mount();
}
export function unmount() {
	root?.unmount();
	root = undefined;
}
export function resolveLate() {
	held.get("late")?.resolve("private old result");
}
export function counters() {
	return {
		activeObjects,
		activeHeld,
		activeEvents,
		activeWatches,
		releasedHeld,
		lateAborted: held.get("late")?.signal.aborted,
	};
}
export function event(value: string) {
	for (const listener of eventListeners) listener(value);
}
export function tick(value: number) {
	clockValue = value;
	for (const watch of watches) watch.advance(value, BACKGROUND_CONTEXT);
}
export function locale(value: string) {
	language.set(value);
}
export function permission(value: boolean) {
	grant.set(value);
}
export function disconnect() {
	client.close();
}
export function reconnect(name: string) {
	client.connect(host.connect(name));
}
export function revoke() {
	allowed = false;
	host.revoke(() => true);
}
export function replaceCode() {
	registry.snapshot = () => "replacement code";
	ui.refresh();
}
