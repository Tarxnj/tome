type Scope = "global" | "chat" | "message" | "file" | "selection" | "approval" | "reference";
type Definition = { id: string; label: string; group: string; scope: Scope; keys: readonly string[]; fixed?: boolean };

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
// Keep the complete version 1 export within the 16 KiB import limit.
export const maxShortcutBindings = 16;
export type ShortcutBinding = string | string[] | null;
export type ShortcutOverrides = Partial<Record<ShortcutAction, ShortcutBinding>>;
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
type ShortcutDefinition = Definition & {
	label: (typeof shortcutActions)[number]["label"];
	group: (typeof shortcutActions)[number]["group"];
};
const definitions = new Map<ShortcutAction, ShortcutDefinition>(shortcutActions.map((action) => [action.id, action]));

export function shortcutDefinition(id: ShortcutAction) {
	const definition = definitions.get(id);
	if (!definition) throw new Error("Unknown shortcut action");
	return definition;
}

const punctuation = new Map(
	Object.entries({
		Backquote: "`",
		Minus: "-",
		Equal: "=",
		BracketLeft: "[",
		BracketRight: "]",
		Backslash: "\\",
		Semicolon: ";",
		Quote: "'",
		Comma: ",",
		Period: ".",
		Slash: "/",
	}),
);

const namedKeys = [
	"Enter",
	"Escape",
	"Tab",
	"Space",
	"Backspace",
	"Delete",
	"Insert",
	"Home",
	"End",
	"PageUp",
	"PageDown",
	"Up",
	"Down",
	"Left",
	"Right",
	...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
];
const named = new Map(namedKeys.map((name) => [name.toLowerCase(), name]));
const arrow = /^(Up|Down|Left|Right)$/;
const additionalCodes =
	/^(?:Intl(?:Ro|Yen|Backslash)|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal|Equal|Comma|Enter))$/;

function positionKey(code: string) {
	if (/^Key[A-Z]$/.test(code)) return code.slice(3);
	if (/^Digit[0-9]$/.test(code)) return code.slice(5);
	if (code.startsWith("Arrow") && arrow.test(code.slice(5))) return code.slice(5);
	if ((namedKeys.includes(code) && !arrow.test(code)) || additionalCodes.test(code)) return code;
	return punctuation.get(code);
}

function parseBinding(source: string) {
	if (!source || source.length > 64) return;
	const parts = source.split("+");
	const token = parts.pop();
	if (!token) return;
	const position = token.startsWith("[") && token.endsWith("]");
	const last = position ? positionKey(token.slice(1, -1)) : token;
	if (!last) return;
	const modifiers = new Set<Modifier>();
	for (const part of parts) {
		const lower = part.toLowerCase();
		const modifier = lower === "super" ? "Meta" : modifierOrder.find((item) => item.toLowerCase() === lower);
		if (!modifier || modifiers.has(modifier)) return;
		modifiers.add(modifier);
	}
	let key = position ? last : named.get(last.toLowerCase());
	if (!key && /^[\p{L}\p{N}`/\\[\],.;'=?-]$/u.test(last)) {
		const upper = last.toUpperCase();
		key = [...upper].length === 1 ? upper : last;
	}
	if (!key) return;
	if (key === "?") modifiers.delete("Shift");
	const label = position ? token : key;
	return { key, label, modifiers, source: [...modifierOrder.filter((item) => modifiers.has(item)), label].join("+") };
}

// The final key of a composition can arrive with isComposing already cleared.
export function isCompositionKey(event: KeyStroke) {
	return event.isComposing || event.keyCode === 229;
}

export function captureShortcut(
	event: KeyStroke,
	platform: ShortcutPlatform,
	allowRepeat = false,
	mode: "character" | "physical" = "character",
) {
	if (["Dead", "Process", "Unidentified", "AltGraph"].includes(event.key)) return;
	if (
		event.defaultPrevented ||
		(event.repeat && !allowRepeat) ||
		isCompositionKey(event) ||
		event.getModifierState?.("AltGraph")
	)
		return;
	let key = event.key === " " ? "Space" : event.key;
	if (key.startsWith("Arrow") && arrow.test(key.slice(5))) key = key.slice(5);
	if (platform === "mac" && event.altKey && !event.ctrlKey && !event.metaKey && /^Key[A-Z]$/.test(event.code ?? ""))
		key = event.code?.slice(3) ?? key;
	if (mode === "physical") {
		if (!event.code) return;
		key = `[${event.code}]`;
	}
	const modifiers: Modifier[] = [];
	if (platform === "mac" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) modifiers.push("Mod");
	else {
		if (event.ctrlKey) modifiers.push("Ctrl");
		if (event.metaKey) modifiers.push("Meta");
	}
	if (event.altKey) modifiers.push("Alt");
	if (event.shiftKey) modifiers.push("Shift");
	return parseBinding([...modifiers, key].join("+"))?.source;
}

function resolvePrimary(source: string, platform: ShortcutPlatform) {
	if (!source.startsWith("Mod+")) return source;
	const parts = source.slice(4).split("+");
	const label = parts.pop();
	const primary = platform === "mac" ? "Meta" : "Ctrl";
	return [...modifierOrder.filter((item) => item === primary || parts.includes(item)), label].join("+");
}

function stepSignature(binding: string, platform: ShortcutPlatform, purpose: "match" | "conflict") {
	const parsed = parseBinding(binding);
	if (!parsed) return;
	const source =
		purpose === "conflict" && parsed.label !== parsed.key
			? parsed.source.slice(0, -parsed.label.length) + parsed.key
			: parsed.source;
	return resolvePrimary(source, platform);
}

export function shortcutSignature(
	binding: string,
	platform: ShortcutPlatform,
	purpose: "match" | "conflict" = "match",
) {
	if (!binding.includes(" ")) return stepSignature(binding, platform, purpose);
	const steps = binding.split(" ");
	if (steps.length > 2) return;
	const parts = steps.map((step) => stepSignature(step, platform, purpose));
	return parts.every(Boolean) ? parts.join(" ") : undefined;
}

export function shortcutEventSignature(
	event: KeyStroke,
	platform: ShortcutPlatform,
	allowRepeat: boolean,
	mode: "physical" | "character",
) {
	const captured = captureShortcut(event, platform, allowRepeat, mode);
	return captured && resolvePrimary(captured, platform);
}

export function matchShortcut(binding: string, event: KeyStroke, platform: ShortcutPlatform, allowRepeat = false) {
	const captured = shortcutEventSignature(
		event,
		platform,
		allowRepeat,
		/\[\w+\]$/.test(binding) ? "physical" : "character",
	);
	return !!captured && stepSignature(binding, platform, "match") === captured;
}

export function shortcutBindings(id: ShortcutAction, overrides: ShortcutOverrides): readonly string[] {
	const value = overrides[id];
	if (value === undefined) return shortcutDefinition(id).keys;
	if (value === null) return [];
	return typeof value === "string" ? [value] : value;
}

// Two sequences may share their first step. A complete command on that step is ambiguous.
function overlaps(left: string, right: string) {
	return left === right || left.startsWith(`${right} `) || right.startsWith(`${left} `);
}

export function shortcutConflict(
	id: ShortcutAction,
	binding: string,
	overrides: ShortcutOverrides,
	platform: ShortcutPlatform,
) {
	const expected = shortcutSignature(binding, platform, "conflict");
	if (!expected) return;
	return shortcutActions.find(
		(other) =>
			other.id !== id &&
			shortcutBindings(other.id, overrides).some((key) => {
				const actual = shortcutSignature(key, platform, "conflict");
				return actual && overlaps(actual, expected);
			}),
	)?.id;
}

function problem(
	id: ShortcutAction,
	parsed: NonNullable<ReturnType<typeof parseBinding>>,
	step: "single" | "first" | "second",
) {
	const modifiers = parsed.modifiers;
	const scope = shortcutDefinition(id).scope;
	const command = modifiers.has("Mod") || modifiers.has("Ctrl") || modifiers.has("Meta");
	if (
		["Escape", "Tab", "Space"].includes(parsed.key) ||
		(modifiers.has("Alt") && ["Left", "Right", "Home"].includes(parsed.key) && modifiers.size === 1) ||
		(command && modifiers.has("Alt") && parsed.key === "Delete") ||
		(parsed.key === "Enter" && modifiers.has("Shift") && modifiers.size === 1) ||
		["F1", "F4", "F5", "F6", "F10", "F11", "F12"].includes(parsed.key) ||
		(command && parsed.key === "A" && (parsed.label !== "[KeyA]" || scope === "message" || scope === "file")) ||
		(command && ["C", "X", "V", "Z", "Y", "L", "T", "N", "W", "Q", "R", "P", "O", "F"].includes(parsed.key))
	)
		return "reserved";
	if (parsed.key === "Enter" && !modifiers.size)
		return step === "single" && id === "sendMessage" ? undefined : "reserved";
	if (parsed.key === "?" && !modifiers.size) return step === "single" && id === "shortcuts" ? undefined : "invalid";
	if (command || modifiers.has("Alt") || /^F[2-9]$/.test(parsed.key)) return;
	if (step === "second" && !modifiers.size && /^[\p{L}\p{N}]$/u.test(parsed.key) && !/^[1-4]$/.test(parsed.key)) {
		if (scope !== "message" && scope !== "file") return;
	}
	return "invalid";
}

export type ShortcutProblem = { kind: "invalid" | "reserved" } | { kind: "conflict"; action: ShortcutAction };

function packBindings(keys: string[]): ShortcutBinding {
	return keys.length > 1 ? keys : (keys[0] ?? null);
}

export function readShortcutChoice(
	id: ShortcutAction,
	value: unknown,
): { kind: "valid"; binding: ShortcutBinding } | ShortcutProblem {
	if (value === null) return { kind: "valid", binding: null };
	const inputs: readonly unknown[] = Array.isArray(value) ? value : [value];
	if (!inputs.length || inputs.length > maxShortcutBindings) return { kind: "invalid" };
	const bindings: string[] = [];
	const seen: Record<ShortcutPlatform, string[]> = { mac: [], other: [] };
	for (const input of inputs) {
		if (typeof input !== "string" || input.length > 64) return { kind: "invalid" };
		const steps = input.split(" ");
		if (steps.length > 2) return { kind: "invalid" };
		const normalized: string[] = [];
		for (const [index, step] of steps.entries()) {
			const parsed = parseBinding(step);
			if (!parsed) return { kind: "invalid" };
			const error = problem(id, parsed, steps.length === 1 ? "single" : index ? "second" : "first");
			if (error) return { kind: error };
			normalized.push(parsed.source);
		}
		const binding = normalized.join(" ");
		for (const platform of ["mac", "other"] as const) {
			const code = shortcutSignature(binding, platform, "conflict");
			if (!code) return { kind: "invalid" };
			if (seen[platform].some((previous) => overlaps(previous, code))) return { kind: "conflict", action: id };
			seen[platform].push(code);
		}
		bindings.push(binding);
	}
	return { kind: "valid", binding: packBindings(bindings) };
}

export function shortcutChange(
	id: ShortcutAction,
	binding: ShortcutBinding | undefined,
	previous: ShortcutOverrides,
	platform: ShortcutPlatform,
): { kind: "valid"; overrides: ShortcutOverrides } | ShortcutProblem {
	if (shortcutDefinition(id).fixed) return { kind: "invalid" };
	const overrides = { ...previous };
	if (binding === undefined) delete overrides[id];
	else {
		const result = readShortcutChoice(id, binding);
		if (result.kind !== "valid") return result;
		overrides[id] = result.binding;
	}
	for (const key of shortcutBindings(id, overrides)) {
		// Adding or removing another choice can retain a previously stored, blocked key.
		// Brand new assignments and replacements must pass the current conflict checks.
		if (Array.isArray(binding) && previous[id] !== undefined && shortcutBindings(id, previous).includes(key))
			continue;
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
		const result = readShortcutChoice(action.id, Reflect.get(source, action.id));
		if (result.kind === "valid") overrides[action.id] = result.binding;
	}
	return overrides;
}

export function formatShortcut(binding: string, platform: ShortcutPlatform, aria = false) {
	if (binding.includes(" ")) {
		if (!shortcutSignature(binding, platform)) return binding;
		// aria-keyshortcuts treats whitespace as separate commands and cannot express a sequence.
		return aria
			? ""
			: binding
					.split(" ")
					.map((key) => formatStep(key, platform, false))
					.join(" → ");
	}
	return formatStep(binding, platform, aria);
}

function formatStep(binding: string, platform: ShortcutPlatform, aria: boolean) {
	const parsed = parseBinding(binding);
	if (!parsed) return binding;
	if (aria && parsed.key !== parsed.label) return "";
	const modifiers = resolvePrimary(parsed.source, platform)
		.split("+")
		.slice(0, -1)
		.map((key) => {
			if (aria) return key === "Ctrl" ? "Control" : key;
			if (key === "Meta") return platform === "mac" ? "Cmd" : "Super";
			return key === "Alt" && platform === "mac" ? "Option" : key;
		});
	const label = aria && arrow.test(parsed.label) ? `Arrow${parsed.label}` : parsed.label;
	return [...modifiers, label === "Escape" && !aria ? "Esc" : label].join(aria ? "+" : " + ");
}

export type ShortcutLayers = {
	installation?: ShortcutOverrides;
	defaults?: ShortcutOverrides;
	personal?: ShortcutOverrides;
	locks?: ShortcutOverrides;
};
export type ShortcutSource = "default" | "installation" | "policy-default" | "personal" | "policy";

/** Resolve each binding separately. Keep ambiguous choices for editing, but never dispatch them. */
export function resolveShortcuts(layers: ShortcutLayers, platform: ShortcutPlatform) {
	const overrides: ShortcutOverrides = {};
	const fields: Partial<
		Record<
			ShortcutAction,
			{ source: ShortcutSource; locked: boolean; blockedBy?: ShortcutAction; conflict?: ShortcutAction }
		>
	> = {};
	const assignments: { id: ShortcutAction; priority: number }[] = [];
	const order = [
		["installation", layers.installation],
		["policy-default", layers.defaults],
		["personal", layers.personal],
		["policy", layers.locks],
	] as const;
	for (const action of shortcutActions) {
		let source: ShortcutSource = "default";
		let priority = 0;
		for (const [index, [name, layer]] of order.entries()) {
			if (!layer || !Object.hasOwn(layer, action.id) || shortcutDefinition(action.id).fixed) continue;
			const value = layer[action.id];
			if (value === undefined) continue;
			overrides[action.id] = value;
			source = name;
			priority = index + 1;
		}
		fields[action.id] = { source, locked: source === "policy" };
		assignments.push({ id: action.id, priority });
	}
	const winners: { code: string; key: string; id: ShortcutAction; priority: number }[] = [];
	for (const { id, priority } of assignments.sort((a, b) => b.priority - a.priority)) {
		const bindings = shortcutBindings(id, overrides);
		const remaining = bindings.filter((binding) => {
			const code = shortcutSignature(binding, platform, "conflict");
			if (!code) return false;
			const winner = winners.find((item) => item.priority > priority && overlaps(item.code, code));
			if (winner) {
				const field = fields[id];
				if (field) field.blockedBy ??= winner.id;
				return false;
			}
			winners.push({ code, key: binding, id, priority });
			return true;
		});
		if (remaining.length !== bindings.length) overrides[id] = packBindings(remaining);
	}
	const active = { ...overrides };
	for (const { id, key, code } of winners) {
		const peer = winners.find((other) => id !== other.id && overlaps(code, other.code));
		if (!peer) continue;
		const field = fields[id];
		if (field) field.conflict ??= peer.id;
		active[id] = packBindings(shortcutBindings(id, active).filter((item) => item !== key));
	}
	return { overrides, fields, active };
}
