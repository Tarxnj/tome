import type { TSchema } from "typebox";
import type { EngineJsonValue } from "@tome/core/engine";
import type { JsonValue } from "@tome/spine/json";
import type { AgentState } from "../agents/agent-options.ts";
import type { Extension } from "./agent-extension.ts";
import type { PromptSection, Wrap } from "./hooks.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

/** Group tools, prompt sections, hooks and optional workflow handlers under one registry name. */
export function defineExtension<T extends ToolRegistration = ToolRegistration>(
	extension: Extension<NoInfer<T>>,
): Extension<T> {
	return extension;
}

/** Define a tool with arguments inferred from its schema and JSON-safe result details. */
export function defineTool<
	P extends object,
	D extends EngineJsonValue = JsonValue,
	C extends EngineJsonValue = JsonValue,
	Schema extends TSchema = TSchema,
>(tool: ToolRegistration<P, D, C, Schema>): ToolRegistration<P, D, C, Schema> {
	return tool;
}

/** Create a keyed prompt section that the runtime can update or remove between turns. */
export function section<T extends ToolRegistration = ToolRegistration>(
	key: string,
	render: PromptSection<NoInfer<T>>["render"],
	options?: { readonly tag?: boolean },
): PromptSection<T> {
	return { key, render, ...(options?.tag === undefined ? {} : { tag: options.tag }) };
}

/** Wrap an existing tool. Passing the definition preserves its argument types in the wrapper. */
export function wrapTool<T extends ToolRegistration = ToolRegistration>(
	tool: T | string,
	wrap: (tool: NoInfer<T>) => NoInfer<T>,
): Wrap<T> {
	return { kind: "tool", tool: typeof tool === "string" ? tool : tool.name, wrap };
}

/** Intercept the renderer for a named prompt section. */
export function wrapSection<T extends ToolRegistration = ToolRegistration>(
	key: string,
	wrap: (section: PromptSection<NoInfer<T>>) => PromptSection<NoInfer<T>>,
): Wrap<T> {
	return { kind: "section", section: key, wrap };
}

/** Named initial configuration and extensions for creating or reloading an agent. */
export type AgentBlueprint<T extends ToolRegistration = ToolRegistration> = {
	readonly name: string;
	readonly config: AgentState;
	readonly extensions: readonly Extension<T>[];
};

/** Describe an agent once and reuse its configuration and extensions across conversations. */
export function defineAgent<T extends ToolRegistration = ToolRegistration>(options: {
	readonly name: string;
	readonly model?: AgentState["model"];
	readonly thinkingLevel?: AgentState["thinkingLevel"];
	readonly instructions?: string;
	readonly cwd?: string;
	readonly maxTurns?: number;
	readonly toolExecution?: AgentState["toolExecution"];
	readonly steeringMode?: AgentState["steeringMode"];
	readonly followUpMode?: AgentState["followUpMode"];
	readonly afterFailedRun?: AgentState["afterFailedRun"];
	readonly compaction?: AgentState["compaction"];
	readonly activeTools?: readonly string[];
	readonly extensions?: readonly Extension<NoInfer<T>>[];
	readonly tools?: readonly NoInfer<T>[];
	readonly sections?: readonly PromptSection<NoInfer<T>>[];
	readonly hooks?: Extension<NoInfer<T>>["hooks"];
}): AgentBlueprint<T> {
	const extensions: Extension<T>[] = [...(options.extensions ?? [])];
	if (options.tools?.length || options.sections?.length || options.hooks) {
		extensions.push({
			name: `agent:${options.name}`,
			...(options.tools ? { tools: options.tools } : {}),
			...(options.sections ? { sections: options.sections } : {}),
			...(options.hooks ? { hooks: options.hooks } : {}),
		});
	}
	const config: AgentState = {
		...(options.model === undefined ? {} : { model: options.model }),
		...(options.thinkingLevel === undefined ? {} : { thinkingLevel: options.thinkingLevel }),
		...(options.instructions === undefined ? {} : { instructions: options.instructions }),
		...(options.cwd === undefined ? {} : { cwd: options.cwd }),
		...(options.maxTurns === undefined ? {} : { maxTurns: options.maxTurns }),
		...(options.toolExecution === undefined ? {} : { toolExecution: options.toolExecution }),
		...(options.steeringMode === undefined ? {} : { steeringMode: options.steeringMode }),
		...(options.followUpMode === undefined ? {} : { followUpMode: options.followUpMode }),
		...(options.afterFailedRun === undefined ? {} : { afterFailedRun: options.afterFailedRun }),
		...(options.compaction === undefined ? {} : { compaction: options.compaction }),
		...(options.activeTools === undefined ? {} : { activeTools: options.activeTools }),
		allowedExtensions: extensions.map((ext) => ext.name),
	};
	return { name: options.name, config, extensions };
}
