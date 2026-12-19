import type { Extension } from "@tome/agent";
import { getCurrentTools } from "@tome/ai";
import { createCodemodeExtension } from "@tome/tools";

const direct = new Set(["read", "write", "edit", "bash", "spawn_subagent", "search_history", "codemode"]);

export function codeMode(): Extension {
	const extension = createCodemodeExtension({
		models: false,
		inlineBudget: 0,
		includeDetails: ["send_file", "propose_appearance", "write", "edit"],
		previewOutput: ["write", "edit"],
	});
	return {
		...extension,
		hooks: {
			...extension.hooks,
			async beforeRequest({ messages }, api) {
				const tools = getCurrentTools(messages);
				if (!tools.some((tool) => tool.name === "codemode")) return;
				const callable = new Set((await api.agent()).callable.map((t) => t.name));
				const scripted = new Set(
					tools.map((t) => t.name).filter((name) => !direct.has(name) && callable.has(name)),
				);
				if (!scripted.size) return;
				const menu = [
					`Available tools: ${tools
						.map((t) => t.name)
						.filter((name) => !scripted.has(name))
						.join(", ")}.`,
					`Through codemode: ${[...scripted].join(", ")}.`,
					"Inspect with await describeTool(name). In codemode await tools.<name>(args). Use Promise.all for independent reads. Await changes before dependent work.",
				].join("\n");
				return {
					messages: messages.map((message) => {
						if (message.role !== "system") return message;
						return {
							...message,
							...(message.toolsAdded && { toolsAdded: message.toolsAdded.filter((t) => !scripted.has(t.name)) }),
							...(message.sections?.["tome-tools"] && {
								sections: { ...message.sections, "tome-tools": menu },
							}),
						};
					}),
				};
			},
		},
	};
}
