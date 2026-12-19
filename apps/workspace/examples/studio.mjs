// A standalone, device-installed workspace. The app supplies its own React runtime.
export default function studio({ React, Home, MessageInput, Transcript, Layout, Navigation, ui }) {
	const el = React.createElement;
	return {
		Home: (props) => el("div", { "data-studio": "home", style: { display: "contents" } }, el(Home, props)),
		Navigation: (props) =>
			el("div", { "data-studio": "navigation", style: { display: "contents" } }, el(Navigation, props)),
		Layout: (slots) =>
			el(Layout, {
				...slots,
				header: el("div", { style: { borderBottom: "2px solid var(--primary)" } }, slots.header),
			}),
		Transcript: (props) =>
			el(
				"section",
				{
					"aria-label": "Studio transcript",
					style: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 },
				},
				el(Transcript, { ...props, compactSpacing: true }),
			),
		MessageInput: (props) =>
			el(MessageInput, {
				...props,
				placeholder: "Write a draft…",
				draftAccessory: (draft) => el(ui.Badge, { variant: "outline" }, `${Array.from(draft).length} characters`),
			}),
	};
}
