export const apiVersion = 1;

export default function readingTools({ React, ui }) {
	const el = React.createElement;
	const request = "Cite your sources and include a link or file path for each one.";

	function CiteSources({ draft, replaceDraft, disabled }) {
		const added = draft.includes(request);
		return el(
			ui.Button,
			{
				type: "button",
				size: "sm",
				variant: "ghost",
				disabled: disabled || added,
				onClick: () => replaceDraft([draft, request].filter(Boolean).join("\n\n")),
			},
			added ? "Sources requested" : "Cite sources",
		);
	}

	function ReadingView({ path, content, truncated, children }) {
		const words = React.useMemo(() => {
			if (!/\.(txt|md|mdx)$/i.test(path)) return null;
			return content.match(/\S+/gu)?.length ?? 0;
		}, [path, content]);
		if (words === null) return children;
		const count = words === 1 ? "1 word" : `${words.toLocaleString()} words`;
		return el(
			React.Fragment,
			null,
			el(ui.Badge, { variant: "outline" }, truncated ? `${count} in preview` : count),
			children,
		);
	}

	return {
		parts: [
			{ slot: "PromptActions", render: CiteSources },
			{ slot: "FilePreview", replace: true, render: ReadingView },
		],
	};
}
