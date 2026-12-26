export const apiVersion = 1;

export default function review({ React, ui, useWorkspaceInfo }) {
	const el = React.createElement;
	const brief =
		"Review the changes for correctness. Point to the affected files and suggest tests. Wait for me before editing.";
	return {
		AbovePrompt({ draft, replaceDraft, disabled }) {
			const { projectId } = useWorkspaceInfo();
			if (!projectId) return null;
			const included = draft.includes(brief);
			return el(
				"div",
				{
					style: {
						display: "flex",
						gap: 8,
						alignItems: "center",
						justifyContent: "space-between",
						flexWrap: "wrap",
						padding: "0 0 8px",
					},
				},
				el(
					"span",
					{ style: { borderLeft: "2px solid var(--primary)", paddingLeft: 8, fontSize: 13, fontWeight: 550 } },
					"Code review",
				),
				el(
					ui.Button,
					{
						size: "sm",
						type: "button",
						variant: "outline",
						disabled: disabled || included,
						onClick: () => replaceDraft([draft, brief].filter(Boolean).join("\n\n")),
					},
					included ? "Checklist added" : "Add checklist",
				),
			);
		},
		ThinkingLevelMenu({ level, levels, choose }) {
			return el(
				"select",
				{
					"aria-label": "Review effort",
					value: level,
					onChange: (event) => choose(event.target.value),
					style: {
						background: "var(--background)",
						color: "var(--foreground)",
						borderRadius: 8,
						fontSize: 13,
						padding: 6,
						maxWidth: "45%",
					},
				},
				...levels.map((value) => el("option", { value, key: value }, value)),
			);
		},
		Setting({ field, value, onChange, saving, children }) {
			if (field !== "conversationView") return children;
			return el(
				ui.Button,
				{
					type: "button",
					variant: "outline",
					disabled: saving,
					"aria-pressed": value,
					onClick: () => onChange(!value),
				},
				"Compact spacing",
			);
		},
	};
}
