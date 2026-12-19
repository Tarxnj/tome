import { memo, use, useMemo } from "react";
import { Streamdown } from "streamdown";
import { cn } from "@/lib/class-names";

let highlighting: Promise<typeof import("@streamdown/code")> | undefined;
let formulas: Promise<typeof import("@streamdown/math")> | undefined;

export default memo(function MessageMarkdown({
	content,
	isAnimating = false,
	className,
	document = false,
}: {
	content: string;
	isAnimating?: boolean;
	className?: string;
	document?: boolean;
}) {
	const hasCode = content.includes("```") || content.includes("~~~") || content.includes("<pre");
	const hasMath = content.includes("$$") || content.includes("language-math") || /(```|~~~)\s*math/.test(content);
	if (hasCode) highlighting ??= import("@streamdown/code");
	if (hasMath) formulas ??= import("@streamdown/math");
	const code = hasCode && highlighting ? use(highlighting).code : undefined;
	const math = hasMath && formulas ? use(formulas).math : undefined;
	const plugins = useMemo(() => ({ code, math }), [code, math]);
	return (
		<div className={cn("typeset-reply", className)} data-reply-prose="">
			<Streamdown
				isAnimating={isAnimating}
				plugins={plugins}
				{...(document
					? {
							mode: "static",
							skipHtml: true,
							rehypePlugins: [],
							disallowedElements: ["img", "video", "source", "audio", "iframe", "object", "embed"],
						}
					: {})}
			>
				{content}
			</Streamdown>
		</div>
	);
});
