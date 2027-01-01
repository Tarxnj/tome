import { Type, type Static } from "typebox";
export const commandTools = ["bash", "powershell"] as const;
export function isCommandTool(name: string) {
	return commandTools.some((command) => command === name);
}

export const builtins = {
	files: ["read", "write", "edit", "grep", "find", "ls", "send_file", "git_review"],
	shell: [...commandTools, "preview_app"],
	terminals: ["terminal"],
	machines: ["remote_command", "remote_port"],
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
	connections: ["a2a_call_agent", "app_access"],
	history: ["search_history"],
	manuals: ["lookup_docs"],
	documents: ["read_document", "create_document", "edit_document", "read_board", "create_board", "edit_board"],
	widgets: ["widget_action"],
	models: ["list_models", "generate_image", "classify"],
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
