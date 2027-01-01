import type { TomeDb } from "../../../src/storage/database.js";
import { type Extension, wrapSection } from "@tome/agent";
import { commandTools } from "@tome/shared";
import { createCodemodeExtension } from "@tome/tools";
import { toCodemodeIdentifier } from "@tome/codemode/declarations";

const direct = new Set([
	"read",
	"write",
	"edit",
	...commandTools,
	"spawn_subagent",
	"search_history",
	"git_review",
	"widget_action",
	"lookup_docs",
	"codemode",
]);

type Names = readonly { name: string }[];

function scriptMenu(tools: Names, callable: Names) {
	if (!tools.some((tool) => tool.name === "codemode")) return;
	const allowed = new Set(callable.map((t) => t.name));
	const names = tools.map((tool) => tool.name).filter((name) => allowed.has(name));
	if (!names.length) return;
	const scripted = new Set(names.filter((name) => !direct.has(name)));
	return { names, exposed: (tool: { name: string }) => !scripted.has(tool.name) };
}

export function codeMode(db: Pick<TomeDb, "getSettings">): Extension {
	const extension = createCodemodeExtension({
		models: false,
		async getLimits() {
			const { codeSeconds, codeMemoryMiB } = await db.getSettings();
			return { timeoutMs: codeSeconds * 1000, memoryLimitBytes: codeMemoryMiB * 1024 * 1024 };
		},
		inlineBudget: 0,
		includeDetails: [
			"send_file",
			"create_document",
			"edit_document",
			"create_board",
			"edit_board",
			"generate_image",
			"classify",
			"propose_appearance",
			"write",
			"edit",
		],
		previewOutput: ["write", "edit"],
	});
	return {
		...extension,
		wraps: [
			...(extension.wraps ?? []),
			wrapSection("tome-tools", (section) => ({
				...section,
				render(input, context) {
					const { tools, callable } = input.agent;
					const menu = scriptMenu(tools, callable);
					if (!menu) return section.render(input, context);
					return [
						`Available tools: ${tools
							.filter(menu.exposed)
							.map((t) => t.name)
							.join(", ")}.`,
						`Script tools: ${menu.names.map(toCodemodeIdentifier).join(", ")}.`,
						"Use Promise.all for independent reads. Await changes before dependent work.",
					].join("\n");
				},
			})),
		],
		hooks: {
			...extension.hooks,
			selectTools({ tools, callable }) {
				const menu = scriptMenu(tools, callable);
				return menu && tools.filter(menu.exposed).map((tool) => tool.name);
			},
		},
	};
}
