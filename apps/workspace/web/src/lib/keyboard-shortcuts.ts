import type { Label } from "../languages/labels.js";

type Scope = "global" | "chat" | "message" | "file" | "selection" | "approval" | "reference";
type Definition = { id: string; label: Label; group: Label; scope: Scope; keys: readonly string[]; fixed?: boolean };

export const shortcutActions = [
	{
		id: "palette",
		label: "Open command palette & global message search",
		group: "Navigation",
		scope: "global",
		keys: ["Mod+K"],
	},
	{ id: "newChat", label: "Start a new conversation", group: "Navigation", scope: "global", keys: ["Alt+N"] },
	{
		id: "terminal",
		label: "Toggle the terminal in a conversation",
		group: "Navigation",
		scope: "chat",
		keys: ["Ctrl+`"],
	},
	{ id: "shortcuts", label: "Show keyboard shortcuts", group: "Navigation", scope: "global", keys: ["?"] },
	{ id: "home", label: "Go home", group: "Navigation", scope: "global", keys: [] },
	{ id: "settings", label: "Open settings", group: "Navigation", scope: "global", keys: [] },
	{ id: "focusMessage", label: "Focus message input", group: "Messaging", scope: "global", keys: [] },
	{ id: "sendMessage", label: "Send message", group: "Messaging", scope: "message", keys: ["Enter", "Mod+Enter"] },
	{ id: "followUp", label: "Send follow-up", group: "Messaging", scope: "message", keys: ["Alt+Enter"] },
	{ id: "quote", label: "Quote selection", group: "Messaging", scope: "selection", keys: ["Alt+Q"] },
	{ id: "saveFile", label: "Save file", group: "Actions", scope: "file", keys: ["Mod+S"] },
	{
		id: "newline",
		label: "Insert a new line",
		group: "Messaging",
		scope: "reference",
		keys: ["Shift+Enter"],
		fixed: true,
	},
	{
		id: "commands",
		label: "Show commands and skills in the message input",
		group: "Messaging",
		scope: "reference",
		keys: ["/"],
		fixed: true,
	},
	{
		id: "close",
		label: "Close open dialogs or popovers",
		group: "Navigation",
		scope: "reference",
		keys: ["Escape"],
		fixed: true,
	},
	{ id: "approvalAllow", label: "Allow once", group: "Approvals", scope: "approval", keys: ["1"], fixed: true },
	{ id: "approvalChat", label: "Allow in this chat", group: "Approvals", scope: "approval", keys: ["2"], fixed: true },
	{
		id: "approvalAlways",
		label: "Always allow for this agent",
		group: "Approvals",
		scope: "approval",
		keys: ["3"],
		fixed: true,
	},
	{ id: "approvalDecline", label: "Decline", group: "Approvals", scope: "approval", keys: ["4"], fixed: true },
] as const satisfies readonly Definition[];

export type ShortcutAction = (typeof shortcutActions)[number]["id"];
export type ShortcutOverrides = Partial<Record<ShortcutAction, string | null>>;
export type ShortcutPlatform = "mac" | "other";
export interface KeyStroke {
	key: string;
	code?: string;
	ctrlKey?: boolean;
	metaKey?: boolean;
	altKey?: boolean;
	shiftKey?: boolean;
	repeat?: boolean;
	defaultPrevented?: boolean;
	isComposing?: boolean;
	keyCode?: number;
	getModifierState?: (name: string) => boolean;
}
type Modifier = "Mod" | "Ctrl" | "Meta" | "Alt" | "Shift";
const modifierOrder: readonly Modifier[] = ["Mod", "Ctrl", "Meta", "Alt", "Shift"];
const definitions = new Map<ShortcutAction, Definition>(shortcutActions.map((action) => [action.id, action]));

export function shortcutDefinition(id: ShortcutAction): Definition {
	const definition = definitions.get(id);
	if (!definition) throw new Error("Unknown shortcut action");
	return definition;
}

function parseBinding(source: string) {
	if (!source || source.length > 64) return;
	const parts = source.split("+");
	const last = parts.pop();
	if (!last) return;
	const modifiers = new Set<Modifier>();
	for (const part of parts) {
		const modifier = modifierOrder.find((item) => item === part);
		if (!modifier || modifiers.has(modifier)) return;
		modifiers.add(modifier);
	}
	if (modifiers.has("Mod") && (modifiers.has("Ctrl") || modifiers.has("Meta"))) return;
	const upper = last.toUpperCase();
	const key =
		last === "Enter" || last === "Escape" || last === "Tab" || last === "Space" || /^F(?:[1-9]|1[0-2])$/.test(last)
			? last
			: /^[\p{L}\p{N}`/\\[\],.;'=?-]$/u.test(last)
				? [...upper].length === 1
					? upper
					: last
				: undefined;
	if (!key) return;
	if (key === "?") modifiers.delete("Shift");
	return { key, modifiers, source: [...modifierOrder.filter((item) => modifiers.has(item)), key].join("+") };
}

function stroke(event: KeyStroke, platform: ShortcutPlatform, allowRepeat = false) {
	if (["Dead", "Process", "Unidentified", "AltGraph"].includes(event.key)) return;
	if (
		event.defaultPrevented ||
		(event.repeat && !allowRepeat) ||
		event.isComposing ||
		event.keyCode === 229 ||
		event.getModifierState?.("AltGraph")
	)
		return;
	let key = event.key === " " ? "Space" : event.key;
	if (platform === "mac" && event.altKey && !event.ctrlKey && !event.metaKey && /^Key[A-Z]$/.test(event.code ?? ""))
		key = event.code?.slice(3) ?? key;
	const modifiers: Modifier[] = [];
	if (platform === "mac" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) modifiers.push("Mod");
	else {
		if (event.ctrlKey) modifiers.push("Ctrl");
		if (event.metaKey) modifiers.push("Meta");
	}
	if (event.altKey) modifiers.push("Alt");
	if (event.shiftKey) modifiers.push("Shift");
	return parseBinding([...modifiers, key].join("+"));
}

export function captureShortcut(event: KeyStroke, platform: ShortcutPlatform) {
	return stroke(event, platform)?.source;
}

function signature(binding: string, platform: ShortcutPlatform) {
	const parsed = parseBinding(binding);
	if (!parsed) return;
	const modifiers = new Set(parsed.modifiers);
	if (modifiers.delete("Mod")) modifiers.add(platform === "mac" ? "Meta" : "Ctrl");
	return [...modifierOrder.filter((item) => modifiers.has(item)), parsed.key].join("+");
}

export function matchShortcut(binding: string, event: KeyStroke, platform: ShortcutPlatform, allowRepeat = false) {
	const captured = stroke(event, platform, allowRepeat)?.source;
	return !!captured && signature(binding, platform) === signature(captured, platform);
}

export function shortcutBindings(id: ShortcutAction, overrides: ShortcutOverrides): readonly string[] {
	const value = overrides[id];
	return value === null ? [] : value === undefined ? shortcutDefinition(id).keys : [value];
}

export function shortcutConflict(
	id: ShortcutAction,
	binding: string,
	overrides: ShortcutOverrides,
	platform: ShortcutPlatform,
) {
	const expected = signature(binding, platform);
	return shortcutActions.find(
		(other) =>
			other.id !== id && shortcutBindings(other.id, overrides).some((key) => signature(key, platform) === expected),
	)?.id;
}

function problem(id: ShortcutAction, binding: string) {
	const definition = shortcutDefinition(id);
	const parsed = parseBinding(binding);
	if (definition.fixed || !parsed) return "invalid";
	const modifiers = parsed.modifiers;
	const command = modifiers.has("Mod") || modifiers.has("Ctrl") || modifiers.has("Meta");
	if (
		["Escape", "Tab", "Space"].includes(parsed.key) ||
		parsed.source === "Shift+Enter" ||
		["F1", "F4", "F5", "F6", "F10", "F11", "F12"].includes(parsed.key) ||
		(command && ["A", "C", "X", "V", "Z", "Y", "L", "T", "N", "W", "Q", "R", "P", "O", "F"].includes(parsed.key))
	)
		return "reserved";
	if (parsed.key === "Enter" && modifiers.size === 0) return id === "sendMessage" ? undefined : "reserved";
	if (parsed.key === "?" && modifiers.size === 0) return id === "shortcuts" ? undefined : "invalid";
	if (!command && !modifiers.has("Alt") && !/^F[2-9]$/.test(parsed.key)) return "invalid";
	return undefined;
}

export type ShortcutProblem = { kind: "invalid" | "reserved" } | { kind: "conflict"; action: ShortcutAction };
export function shortcutChange(
	id: ShortcutAction,
	binding: string | null | undefined,
	previous: ShortcutOverrides,
	platform: ShortcutPlatform,
): { kind: "valid"; overrides: ShortcutOverrides } | ShortcutProblem {
	if (shortcutDefinition(id).fixed) return { kind: "invalid" };
	const parsed = typeof binding === "string" ? parseBinding(binding) : undefined;
	if (typeof binding === "string") {
		const invalid = problem(id, binding);
		if (invalid) return { kind: invalid };
	}
	const overrides = { ...previous };
	if (binding === undefined) delete overrides[id];
	else if (parsed) overrides[id] = parsed.source;
	else overrides[id] = null;
	for (const key of shortcutBindings(id, overrides)) {
		const action = shortcutConflict(id, key, overrides, platform);
		if (action) return { kind: "conflict", action };
	}
	return { kind: "valid", overrides };
}

export function parseShortcutPreferences(source: unknown): ShortcutOverrides {
	const overrides: ShortcutOverrides = {};
	if (!source || typeof source !== "object" || Array.isArray(source)) return overrides;
	for (const action of shortcutActions) {
		if (!Object.hasOwn(source, action.id) || shortcutDefinition(action.id).fixed) continue;
		const value: unknown = Reflect.get(source, action.id);
		if (value === null) overrides[action.id] = null;
		else if (typeof value === "string") {
			const parsed = parseBinding(value);
			if (parsed && !problem(action.id, value)) overrides[action.id] = parsed.source;
		}
	}
	return overrides;
}

export function formatShortcut(binding: string, platform: ShortcutPlatform, aria = false) {
	const parsed = parseBinding(binding);
	if (!parsed) return binding;
	const modifiers = modifierOrder
		.filter((item) => parsed.modifiers.has(item))
		.map((item) => {
			const key = item === "Mod" ? (platform === "mac" ? "Meta" : "Ctrl") : item;
			if (aria) return key === "Ctrl" ? "Control" : key;
			return key === "Meta" ? "Cmd" : key === "Alt" && platform === "mac" ? "Option" : key;
		});
	return [...modifiers, parsed.key === "Escape" && !aria ? "Esc" : parsed.key].join(aria ? "+" : " + ");
}
