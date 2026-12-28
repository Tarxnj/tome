import type { Message, SystemMessage, Tool, ToolReference } from "@tome/ai";
import { declarationsEqual, getCurrentTools, toToolDeclaration } from "@tome/ai/utils/transcript";
import type { Context } from "@tome/spine/context";
import { SystemEntry } from "../conversations/entries.ts";
import type { ContextEdit, ContextView, EntryBody } from "../conversations/conversation-records.ts";
import type { PromptInput, PromptSection } from "../extensions/hooks.ts";
import type { ToolRegistration } from "../tools/tool-execution.ts";

/** Reconstruct active prompt sections from system messages, applying removals in order. */
export function replaySections(messages: readonly Message[]): Map<string, string> {
	const sections = new Map<string, string>();
	for (const message of messages) {
		if (message.role === "system") {
			for (const [key, text] of Object.entries(message.sections ?? {})) {
				if (text === null) sections.delete(key);
				else sections.set(key, text);
			}
		}
	}
	return sections;
}

/** Render the enabled prompt sections for the current request. */
export async function renderSections<T extends ToolRegistration>(
	sections: readonly PromptSection<T>[],
	input: PromptInput<T>,
	shown: ReadonlyMap<string, string>,
	report: (error: unknown, section: PromptSection<T>) => void,
	context: Context,
): Promise<Map<string, string>> {
	const result = new Map<string, string>();
	for (const section of sections) {
		let text: string | undefined;
		try {
			text = await section.render(input, context);
		} catch (error) {
			if (context.abortSignal?.aborted) throw error;
			report(error, section);
			const previous = shown.get(section.key);
			if (previous !== undefined) result.set(section.key, previous);
			continue;
		}
		if (text !== undefined) {
			result.set(section.key, section.tag === false ? text : `<${section.key}>\n${text}\n</${section.key}>`);
		}
	}
	return result;
}

type ToolPatch = { readonly toolsRemoved: ToolReference[]; readonly toolsAdded: Tool[] };
type SystemDraft = EntryBody<never> & { readonly model: readonly SystemMessage[] };
function systemDraft(
	sections: Record<string, string | null> | undefined,
	tools: ToolPatch | undefined,
	timestamp: number,
): SystemDraft {
	const message: SystemMessage = {
		role: "system",
		content: "",
		...(sections === undefined ? {} : { sections }),
		...(tools?.toolsRemoved.length ? { toolsRemoved: tools.toolsRemoved } : {}),
		...(tools?.toolsAdded.length ? { toolsAdded: tools.toolsAdded } : {}),
		timestamp,
	};
	return { model: [message] };
}

function sectionPatches(changes: ReadonlyMap<string, string | null>): Record<string, string | null>[] {
	// JS objects enumerate integer keys first. Untagged sections can use numeric names.
	const patch = Object.fromEntries(changes);
	const keys = Object.keys(patch);
	let index = 0;
	for (const key of changes.keys()) {
		if (keys[index++] !== key) return Array.from(changes, ([name, text]) => ({ [name]: text }));
	}
	return [patch];
}

/** Select the direct menu without changing tool registration or nested access. */
export function directTools(agent: PromptInput["agent"]): readonly Tool[] {
	let tools = agent.tools;
	const reference = ({ name }: ToolReference) => ({ name });
	for (const extension of agent.extensions) {
		const select = extension.hooks?.selectTools;
		if (!select) continue;
		const selected = select({ tools: tools.map(reference), callable: agent.callable.map(reference) });
		if (selected === undefined) continue;
		const names = new Set(selected);
		tools = tools.filter((tool) => names.has(tool.name));
	}
	return tools;
}

/** Compute the system entries needed to reflect changed instructions and tool declarations. */
export function planSystemEntries(
	view: ContextView,
	desired: ReadonlyMap<string, string>,
	tools: readonly Tool[],
	timestamp: number,
): SystemDraft[] {
	const { head } = view;
	if (head !== undefined && !view.entries.some((item) => SystemEntry.is(item) && item.id > head.id)) {
		const [first, ...rest] = sectionPatches(desired);
		const baseline = systemDraft(first, { toolsRemoved: [], toolsAdded: tools.map(toToolDeclaration) }, timestamp);
		const edits: ContextEdit[] = view.entries
			.filter((item) => SystemEntry.is(item))
			.map((item) => ({ target: item.id, action: "omit" }));
		return [
			edits.length ? { ...baseline, edits } : baseline,
			...rest.map((patch) => systemDraft(patch, undefined, timestamp)),
		];
	}
	const shown = replaySections(view.messages);
	const oldKeys = [...shown.keys()];
	const replayedKeys = [
		...oldKeys.filter((key) => desired.has(key)),
		...[...desired.keys()].filter((key) => !shown.has(key)),
	];
	const keys = [...desired.keys()];
	const patches: Record<string, string | null>[] = [];
	if (replayedKeys.some((key, index) => key !== keys[index])) {
		patches.push(Object.fromEntries(oldKeys.map((key) => [key, null])), ...sectionPatches(desired));
	} else {
		const patch = new Map<string, string | null>();
		for (const [key, text] of shown) if (desired.get(key) !== text) patch.set(key, desired.get(key) ?? null);
		for (const [key, text] of desired) if (!shown.has(key)) patch.set(key, text);
		if (patch.size) patches.push(...sectionPatches(patch));
	}
	const offered = getCurrentTools(view.messages);
	const desiredTools = new Map(tools.map((tool) => [tool.name, tool]));
	const retained = offered.filter((before) => {
		const after = desiredTools.get(before.name);
		return after !== undefined && declarationsEqual(before, after);
	});
	const retainedNames = new Set(retained.map((tool) => tool.name));
	const added = tools.filter((tool) => !retainedNames.has(tool.name));
	const reordered = [...retained, ...added].some((tool, index) => tool.name !== tools[index]?.name);
	const delta: ToolPatch = reordered
		? {
				toolsRemoved: offered.map((tool) => ({ name: tool.name })),
				toolsAdded: tools.map(toToolDeclaration),
			}
		: {
				toolsRemoved: offered.filter((tool) => !retainedNames.has(tool.name)).map((tool) => ({ name: tool.name })),
				toolsAdded: added.map(toToolDeclaration),
			};
	const changed = delta.toolsRemoved.length > 0 || delta.toolsAdded.length > 0;
	if (changed && !patches.length) return [systemDraft(undefined, delta, timestamp)];
	return patches.map((patch, index) =>
		systemDraft(patch, changed && index === patches.length - 1 ? delta : undefined, timestamp),
	);
}
