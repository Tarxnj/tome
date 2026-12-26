import assert from "node:assert/strict";
import {
	launchTerminal,
	renderTerminal,
	terminalBox,
	terminalColumns,
	terminalConfirm,
	terminalProgress,
	terminalStack,
	terminalTable,
	terminalText,
	terminalWidth,
	type TerminalApplication,
} from "@tome/spine/terminal";

const tasks = [
	{ id: "plan", label: "Sketch layout", done: true },
	{ id: "build", label: "Build page", done: false },
	{ id: "check", label: "Check phone view", done: false },
];
let selected: (typeof tasks)[number] | undefined;

const app: TerminalApplication = {
	async read(_signal, size) {
		const task = selected;
		if (task) {
			return terminalConfirm({
				title: task.label,
				message: task.done ? "Reopen this task?" : "Mark this task complete?",
				cancel: "Keep as is",
				confirm: task.done ? "Reopen" : "Complete",
				async choose(accepted) {
					if (accepted) task.done = !task.done;
					selected = undefined;
				},
			});
		}
		const finished = tasks.filter((task) => task.done).length;
		const status = terminalTable(
			[{ title: "State" }, { title: "Count", align: "right" }],
			[
				["Open", tasks.length - finished],
				["Done", finished],
			],
		);
		const progress = terminalStack(terminalText("Landing page"), terminalProgress(finished / tasks.length));
		const board = terminalColumns([terminalBox("Project", progress), terminalBox("Tasks", status)], { minWidth: 22 });
		return {
			title: "tome   Task board",
			lines: board(Math.max(1, (size?.columns ?? 80) - 1)),
			status: "Filter  ↑↓  Enter review  /quit",
			picker: {
				items: tasks.map((task) => ({ id: task.id, label: task.label, hint: task.done ? "Done" : "Open" })),
				empty: "No match. Ctrl+U clears the filter.",
				async choose(id) {
					selected = tasks.find((task) => task.id === id);
				},
			},
		};
	},
	async submit() {
		throw new Error("Use the arrow keys or type /quit.");
	},
};

if (process.stdin.isTTY && process.stdout.isTTY && !process.argv.includes("--smoke")) {
	await launchTerminal(app);
} else {
	const { signal } = new AbortController();
	const size = { columns: 68, rows: 16 };
	const narrow = { columns: 32, rows: 16 };
	assert.match(renderTerminal(await app.read(signal, narrow), narrow).at(-1) ?? "", /\/quit/);
	const board = await app.read(signal, size);
	await board.picker?.choose("check", signal);
	const confirmation = await app.read(signal, size);
	await confirmation.picker?.choose("confirm", signal);
	const result = renderTerminal(await app.read(signal, size), size);
	assert.ok(result.every((line) => terminalWidth(line) < size.columns));
	assert.match(result.join("\n"), /67%/);
	console.log(result.join("\n"));
}
