export default {
	name: "review-documents",
	approvalPolicy({ tool, args }) {
		if (tool !== "write" && tool !== "edit") return;
		if (typeof args.path !== "string" || !args.path.endsWith(".md")) return;
		return { kind: "ask", reason: "Review this Markdown change before saving." };
	},
};
