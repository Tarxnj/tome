import { useState } from "react";
import type { ContextMention, SendMessageInput } from "@tome/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";
import { renderMessagePrompt } from "../message-prompt";

export function unusedArguments(preview: ReturnType<typeof renderMessagePrompt>) {
	return preview.unused
		.map((item) => (item.kind === "named" ? `${item.name}=${item.value}` : item.value || '""'))
		.join(" · ");
}

export type PromptReviewInput = {
	template: string;
	content: string;
	mentions: readonly ContextMention[];
	preview: ReturnType<typeof renderMessagePrompt>;
};

export function PromptReview({
	template,
	content,
	mentions,
	preview,
	action,
	confirm,
	close,
}: PromptReviewInput & {
	action: string;
	confirm: (extras: NonNullable<SendMessageInput["templateExtras"]>) => void;
	close: () => void;
}) {
	const t = useLabels();
	const [include, setInclude] = useState(true);
	let text = preview.text;
	let error: string | undefined;
	try {
		if (include) text = renderMessagePrompt(template, content, mentions, "include").text;
		if (!text.trim()) error = t("Enter arguments that produce a non-empty prompt.");
	} catch (reason) {
		error = reason instanceof Error ? reason.message : String(reason);
	}
	return (
		<Modal
			open
			onOpenChange={(open) => {
				if (!open) close();
			}}
			title={t("Prompt preview")}
		>
			<fieldset className="text-sm">
				<legend className="font-medium">{t("Unused arguments")}</legend>
				<p
					dir="auto"
					className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap wrap-anywhere text-muted-foreground"
				>
					{unusedArguments(preview)}
				</p>
				<div className="my-2 flex flex-wrap gap-x-5">
					{[true, false].map((choice) => (
						<label key={String(choice)} className="flex min-h-11 cursor-pointer items-center gap-2">
							<input
								type="radio"
								name="prompt-extras"
								checked={include === choice}
								onChange={() => setInclude(choice)}
								className="size-4 accent-primary"
							/>
							{t(choice ? "Include unused arguments" : "Omit unused arguments")}
						</label>
					))}
				</div>
			</fieldset>
			{error ? (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			) : (
				<pre
					dir="auto"
					className="max-h-[35dvh] overflow-auto whitespace-pre-wrap wrap-anywhere rounded-lg bg-muted p-3 text-sm text-foreground"
				>
					{text}
				</pre>
			)}
			<div className="mt-4 flex flex-wrap justify-end gap-2">
				<Button variant="ghost" className="min-h-11" onClick={close}>
					{t("Cancel")}
				</Button>
				<Button className="min-h-11" disabled={!!error} onClick={() => confirm(include ? "include" : "omit")}>
					{action}
				</Button>
			</div>
		</Modal>
	);
}
