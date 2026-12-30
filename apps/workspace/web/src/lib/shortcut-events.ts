import {
	isCompositionKey,
	captureShortcut,
	shortcutActions,
	shortcutBindings,
	shortcutDefinition,
	shortcutSignature,
	type ShortcutAction,
	type ShortcutOverrides,
	type ShortcutPlatform,
} from "@tome/shared";
import { isModalOpen } from "./use-viewport";

// The same keydown travels through the message input, embedded tools and window listeners.
// Only the next non-modifier press may complete a sequence, even if another handler consumes it.
type Pending = { first: string; layout: string; target: EventTarget | null; expires: number };
let pending: Pending | undefined;
const continuations = new WeakMap<KeyboardEvent, Pending>();
const held = new Set<string>();
const releases = new WeakSet<KeyboardEvent>();

function cancel() {
	pending = undefined;
	held.clear();
}

function advance(event: KeyboardEvent) {
	if (!pending) return;
	if (isCompositionKey(event) || event.getModifierState("AltGraph")) return cancel();
	if (event.repeat || ["Control", "Meta", "Shift", "Alt"].includes(event.key)) return;
	if (event.target === pending.target && performance.now() < pending.expires) continuations.set(event, pending);
	pending = undefined;
}

export function observeShortcutEvents() {
	const controller = new AbortController();
	const options = { capture: true, signal: controller.signal };
	window.addEventListener("keydown", advance, options);
	window.addEventListener(
		"keyup",
		(event) => {
			if (held.delete(event.code || event.key)) releases.add(event);
		},
		options,
	);
	for (const type of ["blur", "focusin", "pointerdown", "compositionstart", "pagehide"])
		window.addEventListener(type, cancel, options);
	return () => {
		cancel();
		controller.abort();
	};
}

function typing(target: EventTarget | null) {
	return (
		target instanceof Element &&
		!!target.closest(
			"input,textarea,select,canvas,.xterm,[contenteditable]:not([contenteditable=false]),[role=textbox]",
		)
	);
}

function localAction(id: ShortcutAction) {
	const scope = shortcutDefinition(id).scope;
	return scope === "global" || scope === "chat";
}

export function shortcutEvents(active: ShortcutOverrides, platform: ShortcutPlatform) {
	const layout = JSON.stringify([platform, active]);
	const complete = new Map<string, ShortcutAction>();
	const prefixes = new Map<string, { id: ShortcutAction; textSafe: boolean }[]>();
	for (const { id, scope } of shortcutActions) {
		if (scope === "reference") continue;
		for (const binding of shortcutBindings(id, active)) {
			const code = shortcutSignature(binding, platform);
			if (!code) continue;
			complete.set(code, id);
			const [first, second] = code.split(" ");
			if (!first || !second) continue;
			const choices = prefixes.get(first) ?? [];
			choices.push({ id, textSafe: second.includes("+") || /^F\d+$/.test(second) });
			prefixes.set(first, choices);
		}
	}

	function accepts(event: KeyboardEvent, requested?: ShortcutAction) {
		if (event.target instanceof Element && event.target.closest("[data-shortcut-recorder]")) return false;
		const stroke = captureShortcut(event, platform, !requested);
		const key = stroke && shortcutSignature(stroke, platform);
		if (!key) return false;
		const input = typing(event.target);
		if (
			input &&
			platform === "mac" &&
			event.altKey &&
			!event.metaKey &&
			!event.ctrlKey &&
			event.key.length === 1 &&
			event.code.startsWith("Key") &&
			event.key.toUpperCase() !== event.code.slice(3)
		)
			return false;
		const previous = continuations.get(event);
		const sequence =
			previous?.layout === layout && (!input || key.includes("+") || /^F\d+$/.test(key))
				? complete.get(`${previous.first} ${key}`)
				: undefined;
		const action = sequence ?? complete.get(key);
		if (action) {
			if (requested ? requested !== action : !localAction(action)) return false;
			if (shortcutDefinition(action).scope === "approval" && (!(event.target instanceof Element) || input))
				return false;
			return !localAction(action) || !input || key.includes("+") || !!sequence;
		}
		const starts = prefixes
			.get(key)
			?.some(
				({ id, textSafe }) =>
					(requested ? id === requested : localAction(id)) &&
					(!input || (textSafe && (!localAction(id) || key.includes("+")))) &&
					(!localAction(id) || !isModalOpen()),
			);
		if (!starts) return false;
		if (!requested) return true;
		event.preventDefault();
		pending = { first: key, layout, target: event.target, expires: performance.now() + 1500 };
		return false;
	}
	return {
		bindings: (id: ShortcutAction) => shortcutBindings(id, active),
		matches: (id: ShortcutAction, event: KeyboardEvent) => accepts(event, id),
		local(event: KeyboardEvent) {
			const code = event.code || event.key;
			if (event.type === "keyup") return releases.has(event);
			if (((event.repeat || event.type !== "keydown") && held.has(code)) || accepts(event)) {
				if (event.type === "keydown") held.add(code);
				return true;
			}
			return false;
		},
	};
}
