export default function tide({ React }) {
	const el = React.createElement;
	let restore;
	return {
		commands: [
			{
				slug: "tide",
				title: "Try coastal colors or use /tide off to restore",
				run({ args, applyTheme }) {
					if (args && args !== "off") throw new Error("Use /tide or /tide off.");
					if (args === "off") {
						restore?.();
						restore = undefined;
						return;
					}
					restore ??= applyTheme({
						name: "Tide",
						light: "#135b70",
						dark: "#88ebdd",
						sky: "#082e55",
						horizon: "#158d8a",
						theme: "dark",
						motion: "Drift",
						wallpaper: "Gradient",
						font: "Serif",
						bubbles: "Both",
					});
				},
			},
		],
		AbovePrompt({ busy, draft }) {
			return el(
				"small",
				{ style: { color: "var(--muted-foreground)" } },
				busy ? "Working on your request" : `${draft.match(/\S+/g)?.length ?? 0} words in this draft`,
			);
		},
		ToolCall({ tool, children }) {
			return el(
				"div",
				{ "aria-label": `Tool · ${tool.name}`, style: { borderLeft: "2px solid var(--primary)", paddingLeft: 6 } },
				children,
			);
		},
		Message({ author, children }) {
			return author === "user" ? children : el("section", { "aria-label": "Tide reply" }, children);
		},
		Spinner() {
			return el("span", { role: "status" }, "Getting started…");
		},
		Backdrop({ surface, busy, replyId }) {
			return el("div", {
				"data-tide": surface,
				"data-running": busy,
				"data-completed": replyId,
				style: {
					height: "100%",
					opacity: 0.2,
					background: "radial-gradient(ellipse at 30% 110%, var(--primary), transparent 65%)",
				},
			});
		},
	};
}
