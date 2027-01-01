import {
	isCompositionKey,
	shortcutEventSignature,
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
type Pending = { first: readonly string[]; layout: string; target: EventTarget | null; expires: number };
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

const textSafe = (step: string) => step.includes("+") || /^F\d+$/.test(step) || /^\[F\d+\]$/.test(step);

export function shortcutEvents(active: ShortcutOverrides, platform: ShortcutPlatform, locks: ShortcutOverrides = {}) {
	const layout = JSON.stringify([platform, active, locks]);
	const positions = new Set<string>();
	const complete = new Map<string, ShortcutAction>();
	const prefixes = new Map<string, { id: ShortcutAction; textSafe: boolean }[]>();
	for (const { id, scope } of shortcutActions) {
		if (scope === "reference") continue;
		for (const binding of shortcutBindings(id, active)) {
			const code = shortcutSignature(binding, platform);
			if (!code) continue;
			complete.set(code, id);
			for (const match of code.matchAll(/\[(\w+)\]/g)) if (match[1]) positions.add(match[1]);
			const [first, second] = code.split(" ");
			if (!first || !second) continue;
			const choices = prefixes.get(first) ?? [];
			choices.push({ id, textSafe: textSafe(second) });
			prefixes.set(first, choices);
		}
	}

	function winner(keys: readonly string[]) {
		let first: ShortcutAction | undefined;
		for (const key of keys) {
			const id = complete.get(key);
			if (id && Object.hasOwn(locks, id)) return id;
			first ??= id;
		}
		return first;
	}

	function accepts(event: KeyboardEvent, requested?: ShortcutAction) {
		if (event.target instanceof Element && event.target.closest("[data-shortcut-recorder]")) return false;
		const input = typing(event.target);
		if (input && /^(?:Arrow(?:Left|Right|Up|Down)|PageUp|PageDown|Home|End|Backspace|Delete|Insert)$/.test(event.key))
			return false;
		const key = shortcutEventSignature(event, platform, !requested, "character");
		const code =
			positions.has(event.code) &&
			!(input && (event.ctrlKey || event.metaKey) && (event.code === "KeyA" || /^[acxvzy]$/i.test(event.key))) &&
			shortcutEventSignature(event, platform, !requested, "physical");
		if (!key && !code) return false;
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
		const keys: string[] = [];
		if (code) keys.push(code);
		if (key) keys.push(key);
		const previous = continuations.get(event);
		const sequence =
			previous?.layout === layout
				? winner(
						previous.first.flatMap((first) =>
							keys.filter((step) => !input || textSafe(step)).map((step) => `${first} ${step}`),
						),
					)
				: undefined;
		const action = sequence ?? winner(keys);
		const lockedPrefix =
			!sequence &&
			action &&
			!Object.hasOwn(locks, action) &&
			keys.some((step) => prefixes.get(step)?.some(({ id }) => Object.hasOwn(locks, id)));
		if (action && !lockedPrefix) {
			if (requested ? requested !== action : !localAction(action)) return false;
			if (shortcutDefinition(action).scope === "approval" && (!(event.target instanceof Element) || input))
				return false;
			return !localAction(action) || !input || keys.some((step) => step.includes("+")) || !!sequence;
		}
		if (!keys.some((step) => prefixes.has(step))) return false;
		const first = keys.filter((step) =>
			prefixes
				.get(step)
				?.some(
					({ id, textSafe }) =>
						(!lockedPrefix || Object.hasOwn(locks, id)) &&
						(!input || (textSafe && (!localAction(id) || step.includes("+")))) &&
						(!localAction(id) || !isModalOpen()),
				),
		);
		if (!first.some((step) => prefixes.get(step)?.some(({ id }) => (requested ? id === requested : localAction(id)))))
			return false;
		if (!requested) return true;
		event.preventDefault();
		pending = { first, layout, target: event.target, expires: performance.now() + 1500 };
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
