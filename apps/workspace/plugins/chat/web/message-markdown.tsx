import { answerFence } from "./answers/answer-fence";
import { AnswerBlock, AnswerView } from "./answers/answer-view";
import { memo, use, useDeferredValue, useMemo } from "react";
import { Streamdown, defaultComponents, type Components } from "streamdown";
import { cn } from "@/lib/class-names";
import { AnswerDraft } from "./answer-draft";

const answerRenderers = [{ language: "tome-ui", component: AnswerView }];
const components: Components = {
	blockquote: (props) => (
		<AnswerDraft.Provider value={null}>
			<defaultComponents.blockquote {...props} />
		</AnswerDraft.Provider>
	),
};

let highlighting: Promise<typeof import("@/lib/code-highlight")> | undefined;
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
	const interactive = !document && answerFence.test(content);
	const hasCode = useDeferredValue(
		content.includes("<pre") ||
			(interactive
				? /^ {0,3}(?:```|~~~)[ \t]*(?!tome-ui\b)[^\s`~]/m.test(content)
				: content.includes("```") || content.includes("~~~")),
		false,
	);
	const hasMath = useDeferredValue(
		content.includes("$$") || content.includes("language-math") || /(```|~~~)\s*math/.test(content),
		false,
	);
	if (hasCode) highlighting ??= import("@/lib/code-highlight");
	if (hasMath)
		formulas ??= Promise.all([import("@streamdown/math"), import("./formulas.css")]).then(([plugin]) => plugin);
	const code = hasCode && highlighting ? use(highlighting).code : undefined;
	const math = hasMath && formulas ? use(formulas).math : undefined;
	const plugins = useMemo(
		() => ({ code, math, renderers: interactive ? answerRenderers : undefined }),
		[code, math, interactive],
	);
	return (
		<div className={cn("typeset-reply", className)} data-reply-prose="">
			<Streamdown
				isAnimating={isAnimating}
				BlockComponent={interactive ? AnswerBlock : undefined}
				plugins={plugins}
				components={components}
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
