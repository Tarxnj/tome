import { Type, type Static } from "typebox";
export const builtins = {
	files: ["read", "write", "edit", "grep", "find", "ls", "send_file"],
	shell: ["bash", "preview_app"],
	terminals: ["terminal"],
	machines: ["remote_command"],
	browser: [
		"computer_navigate",
		"computer_read",
		"computer_snapshot",
		"computer_screenshot",
		"computer_click",
		"computer_type",
		"computer_key",
		"computer_scroll",
	],
	web: ["web_fetch"],
	delegation: ["list_agents", "spawn_subagent", "message_subagent", "delegate_to_agent", "check_subagent"],
	connections: ["a2a_call_agent"],
	history: ["search_history"],
	skills: ["save_skill", "load_skill"],
	tools: ["save_tool"],
	appearance: ["propose_appearance"],
	codemode: ["codemode"],
} as const;

function isBuiltin(name: string): name is keyof typeof builtins {
	return Object.hasOwn(builtins, name);
}
export const BuiltinSchema = Type.Enum(Object.keys(builtins).filter(isBuiltin));
export type Builtin = Static<typeof BuiltinSchema>;
export function builtinName(name: string): Builtin {
	if (!isBuiltin(name))
		throw new Error(`Unknown built-in extension "${name}". Available: ${Object.keys(builtins).join(", ")}`);
	return name;
}
