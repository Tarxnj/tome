import { createLabels } from "@tome/kit/messages";

export interface HumanToolName {
	label: string;
	runningLabel: string;
	attemptLabel: string;
	detail?: string;
}

const KNOWN_TOOLS = {
	inspect_tome: { running: "Inspecting tome", done: "Inspected tome", attempt: "inspect this host" },
	manage_archive: {
		running: "Checking archived chats",
		done: "Checked archived chats",
		attempt: "manage archived chats",
	},
	manage_plugin: { running: "Checking plugin change", done: "Checked plugin change", attempt: "manage a host plugin" },
	read: { running: "Reading file", done: "Read file", attempt: "read a file" },
	write: { running: "Saving file", done: "Saved file", attempt: "save a file" },
	edit: { running: "Editing file", done: "Edited file", attempt: "edit a file" },
	terminal: { running: "Using terminal", done: "Used terminal", attempt: "use a persistent shell" },
	remote_port: {
		running: "Managing SSH forward",
		done: "Managed SSH forward",
		attempt: "manage a private SSH forward",
	},
	remote_command: { running: "Running remotely", done: "Ran remotely", attempt: "run a remote command" },
	preview_app: {
		running: "Opening live preview",
		done: "Opened live preview",
		attempt: "run the project in live preview",
	},
	powershell: { running: "Running PowerShell", done: "Ran PowerShell", attempt: "run a PowerShell command" },
	bash: { running: "Running command", done: "Ran command", attempt: "run a command" },
	grep: { running: "Searching files", done: "Searched files", attempt: "search files" },
	find: { running: "Finding files", done: "Found files", attempt: "find files" },
	ls: { running: "Listing directory", done: "Listed directory", attempt: "list directory" },
	computer_navigate: { running: "Opening page", done: "Opened page", attempt: "open a page" },
	computer_read: { running: "Reading page", done: "Read page", attempt: "read the page" },
	computer_snapshot: { running: "Inspecting page", done: "Inspected page", attempt: "inspect the page" },
	computer_screenshot: { running: "Capturing screen", done: "Captured screen", attempt: "capture the screen" },
	computer_click: { running: "Clicking on page", done: "Clicked on page", attempt: "click on the page" },
	computer_type: { running: "Typing on page", done: "Typed on page", attempt: "type on the page" },
	computer_key: { running: "Pressing key", done: "Pressed key", attempt: "press a key" },
	computer_scroll: { running: "Scrolling page", done: "Scrolled page", attempt: "scroll the page" },
	web_fetch: { running: "Reading web page", done: "Read web page", attempt: "read a web page" },
	read_board: { running: "Reading board", done: "Read board", attempt: "view a drawing board" },
	create_board: { running: "Creating board", done: "Created board", attempt: "create a drawing board" },
	edit_board: { running: "Drawing", done: "Updated board", attempt: "edit a drawing board" },
	read_document: { running: "Reading documents", done: "Read documents", attempt: "read live documents" },
	create_document: { running: "Creating document", done: "Created document", attempt: "create a live document" },
	edit_document: { running: "Editing document", done: "Edited document", attempt: "edit a live document" },
	widget_action: {
		running: "Requesting a widget action",
		done: "Requested a widget action",
		attempt: "request widget actions",
	},
	list_models: {
		running: "Checking specialist models",
		done: "Checked specialist models",
		attempt: "list specialist models",
	},
	generate_image: { running: "Generating image", done: "Generated image", attempt: "generate an image" },
	classify: { running: "Classifying", done: "Classified", attempt: "classify information" },
	lookup_docs: { running: "Checking tome guides", done: "Checked tome guides", attempt: "read tome guides" },
	git_review: { running: "Reviewing changes", done: "Reviewed changes", attempt: "handle Git feedback" },
	search_history: { running: "Searching chat history", done: "Searched chat history", attempt: "search chat history" },
	load_skill: { running: "Reading skill", done: "Read skill", attempt: "read a skill" },
	save_skill: { running: "Saving skill", done: "Saved skill", attempt: "save a skill" },
	codemode: { running: "Running Code Mode", done: "Ran Code Mode", attempt: "run Code Mode" },
	propose_appearance: {
		running: "Preparing preview",
		done: "Proposed appearance",
		attempt: "preview appearance changes",
	},
	save_tool: { running: "Saving tool", done: "Saved tool", attempt: "save a tool" },
	send_file: { running: "Sending file", done: "Sent file", attempt: "send a file" },
	list_agents: {
		running: "Checking available agents",
		done: "Checked available agents",
		attempt: "list available agents",
	},
	message_subagent: { running: "Coordinating helpers", done: "Coordinated helpers", attempt: "manage a helper" },
	spawn_subagent: { running: "Running subagent", done: "Ran subagent", attempt: "spawn a subagent" },
	delegate_to_agent: {
		running: "Delegating to agent",
		done: "Delegated to agent",
		attempt: "delegate a task to another agent",
	},
	check_subagent: { running: "Checking subagent", done: "Checked subagent", attempt: "check subagent status" },
	app_access: { running: "Checking app access", done: "Checked app access", attempt: "check app access" },
	a2a_call_agent: { running: "Calling A2A agent", done: "Called A2A agent", attempt: "call an external A2A agent" },
} as const;
type ToolAction = (typeof KNOWN_TOOLS)[keyof typeof KNOWN_TOOLS];
type Phrase = ToolAction[keyof ToolAction] | "on" | "Preparing tools" | "Waiting for approval" | "Waiting";
type SummaryPhrase =
	| (typeof activities)[keyof typeof activities][number]
	| "{count} failed"
	| "{count} declined"
	| "{count} cancelled"
	| "Worked through {count} steps"
	| "{first} and {last}";
type Translate = ReturnType<typeof createLabels<Phrase | SummaryPhrase>>;
const verbatim: Translate = createLabels<Phrase | SummaryPhrase>("en");
function isKnown(name: string): name is keyof typeof KNOWN_TOOLS {
	return Object.hasOwn(KNOWN_TOOLS, name);
}

function humanizeSlug(raw: string): string {
	const words = raw
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.replace(/[_-]+/g, " ")
		.trim()
		.split(/\s+/)
		.filter(Boolean);
	const [first, ...rest] = words;
	if (!first) return "Used a tool";
	return [first.charAt(0).toUpperCase() + first.slice(1).toLowerCase(), ...rest.map((w) => w.toLowerCase())].join(" ");
}

export function readToolName(name: string, running = false, translate: Translate = verbatim): HumanToolName {
	if (isKnown(name)) {
		const known = KNOWN_TOOLS[name];
		const runningLabel = translate(known.running);
		return {
			label: running ? runningLabel : translate(known.done),
			runningLabel,
			attemptLabel: translate(known.attempt),
		};
	}
	if (name.startsWith("mcp__")) {
		const parts = name.split("__");
		const server = parts[1] ?? "App";
		const action = parts.slice(2).join("_") || "action";
		const label = humanizeSlug(action);
		return {
			label,
			runningLabel: label,
			attemptLabel: label.toLowerCase(),
			detail: humanizeSlug(server),
		};
	}
	const label = humanizeSlug(name.startsWith("custom_") ? name.slice("custom_".length) : name);
	return {
		label,
		runningLabel: label,
		attemptLabel: label.toLowerCase(),
	};
}

export function toolDetailSummary(name: string, args: Record<string, unknown>): string | undefined {
	if (
		(name === "generate_image" || name === "classify") &&
		typeof args.provider === "string" &&
		typeof args.model === "string"
	)
		return `${args.provider}/${args.model}`;
	if ((name === "create_document" || name === "create_board") && typeof args.title === "string") return args.title;
	if (name === "lookup_docs" && typeof args.guide === "string") return args.guide;
	if (name === "remote_port" && typeof args.action === "string")
		return typeof args.port === "number" ? `${args.action} · ${args.port}` : args.action;
	if (name === "preview_app" && typeof args.entry === "string") return args.entry;
	if (typeof args.path === "string" && args.path.trim()) return args.path.trim();
	if (typeof args.file_path === "string" && args.file_path.trim()) return args.file_path.trim();
	if (name === "manage_archive" && typeof args.action === "string")
		return [args.action, typeof args.id === "string" ? args.id : ""].join(" ").trim();
	if (name === "manage_plugin") {
		const plugin = args.plugin;
		if (typeof plugin === "string") {
			const target = /^[a-f0-9]{64}$/.test(plugin) ? plugin.slice(0, 8) : plugin;
			return typeof args.action === "string" ? `${args.action} ${target}` : target;
		}
		if (plugin && typeof plugin === "object") {
			if (
				"name" in plugin &&
				typeof plugin.name === "string" &&
				"version" in plugin &&
				typeof plugin.version === "string"
			)
				return `${plugin.name}@${plugin.version}`;
			if (
				"repository" in plugin &&
				typeof plugin.repository === "string" &&
				"commit" in plugin &&
				typeof plugin.commit === "string"
			) {
				const member =
					"plugin" in plugin && typeof plugin.plugin === "string"
						? plugin.plugin
						: plugin.repository.split(/[\\/]/).pop();
				if (member) return `${member}@${plugin.commit.slice(0, 8)}`;
			}
		}
	}
	if (typeof args.command === "string" && args.command.trim()) {
		const line = args.command.trim().split("\n")[0] ?? "";
		return line.length > 80 ? `${line.slice(0, 79)}…` : line;
	}
	if (typeof args.url === "string" && args.url.trim()) {
		try {
			return new URL(args.url).hostname.replace(/^www\./, "");
		} catch {
			return args.url.trim();
		}
	}
	if (typeof args.peer === "string" && args.peer.trim()) return args.peer.trim();
	if (typeof args.role === "string" && args.role.trim()) return args.role.trim();
	if (typeof args.agent === "string" && args.agent.trim()) return args.agent.trim();
	if (typeof args.agentId === "string" && args.agentId.trim()) return args.agentId.trim();
	if (typeof args.subagentId === "string" && args.subagentId.trim()) return args.subagentId.trim();
	if (typeof args.pattern === "string" && args.pattern.trim()) return args.pattern.trim();
	if (typeof args.query === "string" && args.query.trim()) return args.query.trim();
	if (typeof args.text === "string" && args.text.trim()) {
		const text = args.text.trim();
		return text.length > 60 ? `${text.slice(0, 59)}…` : text;
	}
	if ((name === "save_skill" || name === "load_skill") && typeof args.slug === "string") return `/${args.slug}`;
	if (name === "save_tool" && typeof args.name === "string") return args.name;
	return undefined;
}

export function approvalPhrase(
	toolName: string,
	scope: string,
	args: Record<string, unknown>,
	translate: Translate = verbatim,
): string {
	const { attemptLabel, detail } = readToolName(toolName, false, translate);
	if (toolName === "codemode") return attemptLabel;
	const subject = toolDetailSummary(toolName, args);
	if (detail) {
		return `${attemptLabel} ${translate("on")} ${detail}`;
	}
	if (subject) {
		return `${attemptLabel}: ${subject}`;
	}
	if (scope && scope !== "*") {
		return `${attemptLabel} ${translate("on")} ${scope}`;
	}
	return attemptLabel;
}

export function approvalDetails(args: Record<string, unknown>): Array<{ label: string; value: string }> {
	const out: Array<{ label: string; value: string }> = [];
	for (const [key, value] of Object.entries(args)) {
		if (key.startsWith("__") || value === undefined || value === null) continue;
		const text = typeof value === "string" ? value : JSON.stringify(value);
		if (!text) continue;
		out.push({
			label: humanizeSlug(key),
			value: text.length > 260 ? `${text.slice(0, 259)}…` : text,
		});
	}
	return out;
}

const activities = {
	"file read": ["{count} file read", "{count} file reads"],
	"directory listing": ["{count} directory listing", "{count} directory listings"],
	search: ["{count} search", "{count} searches"],
	"page request": ["{count} page request", "{count} page requests"],
	"file update": ["{count} file update", "{count} file updates"],
	preview: ["{count} preview", "{count} previews"],
	command: ["{count} command", "{count} commands"],
	"remote command": ["{count} remote command", "{count} remote commands"],
	"browser step": ["{count} browser step", "{count} browser steps"],
} as const;
const activityNames = new Map<string, keyof typeof activities>([
	["read", "file read"],
	["ls", "directory listing"],
	["find", "search"],
	["grep", "search"],
	["web_fetch", "page request"],
	["write", "file update"],
	["edit", "file update"],
	["preview_app", "preview"],
	["bash", "command"],
	["powershell", "command"],
	["remote_command", "remote command"],
]);

export function summarizeToolSteps(
	steps: Array<{ name: string; status: string; parked?: "wait" | "sleep" }>,
	translate: Translate = verbatim,
): string {
	const running = steps.find((step) => step.status === "running" && !step.parked);
	if (running) {
		return readToolName(running.name, true, translate).runningLabel;
	}
	if (steps.some((s) => s.status === "waiting_approval")) return translate("Waiting for approval");
	if (steps.some((s) => s.status === "running" && s.parked)) return translate("Waiting");
	if (steps.some((s) => s.status === "preparing")) return translate("Preparing tools");
	const failed = steps.filter((s) => s.status === "error").length;
	const declined = steps.filter((s) => s.status === "denied").length;
	const cancelled = steps.filter((s) => s.status === "cancelled").length;
	if (failed || declined || cancelled)
		return [
			failed && translate("{count} failed", { count: failed }),
			declined && translate("{count} declined", { count: declined }),
			cancelled && translate("{count} cancelled", { count: cancelled }),
		]
			.filter(Boolean)
			.join(", ");
	if (steps.length === 1 && steps[0]) {
		return readToolName(steps[0].name, false, translate).label;
	}
	const counts = new Map<keyof typeof activities, number>();
	for (const { name } of steps) {
		const action = name.startsWith("computer_") ? "browser step" : activityNames.get(name);
		if (!action) return translate("Worked through {count} steps", { count: steps.length });
		counts.set(action, (counts.get(action) ?? 0) + 1);
	}
	const parts = Array.from(counts, ([action, count]) => translate(activities[action][count === 1 ? 0 : 1], { count }));
	const last = parts.pop();
	if (!last || parts.length === 0) return last ?? "";
	return translate("{first} and {last}", { first: parts.join(", "), last });
}
