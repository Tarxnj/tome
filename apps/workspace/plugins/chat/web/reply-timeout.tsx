import { useLanguage } from "@/lib/language";
import { Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";
import { Button } from "@/components/ui/primitives";
import type { modelTimeout } from "../model-timeout";

const followUp =
	"Check what was already completed, then continue from where you stopped. Avoid repeating completed actions.";

function duration(ms: number, locale: string) {
	const seconds = Math.ceil(ms / 1000);
	const inMinutes = seconds % 60 === 0;
	return new Intl.NumberFormat(locale, {
		style: "unit",
		unit: inMinutes ? "minute" : "second",
		unitDisplay: "long",
		useGrouping: false,
	}).format(inMinutes ? seconds / 60 : seconds);
}

export function ReplyTimeout({
	timeout,
	onDraft,
}: {
	timeout: NonNullable<ReturnType<typeof modelTimeout>>;
	onDraft?: (text: string) => void;
}) {
	const { locale, t } = useLanguage();

	const [drafted, setDrafted] = useState(false);
	const limit = duration(timeout.ms, locale);
	return (
		<div className="flex items-start gap-2.5 py-1.5 text-sm">
			<HugeiconsIcon icon={Clock01Icon} size={17} className="mt-0.5 shrink-0 text-muted-foreground" />
			<div className="min-w-0 space-y-1">
				<div role="alert">
					<p className="font-medium">
						{timeout.idle ? t("The model stopped responding") : t("The reply timed out")}
					</p>
					<p className="mt-1 leading-relaxed text-muted-foreground">
						{t(timeout.idle ? "No model activity for {limit}." : "The model reached its time limit of {limit}.", {
							limit,
						})}{" "}
						{t("Check any changes before continuing. You can also switch models.")}
					</p>
				</div>
				<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 pt-1">
					{onDraft && !drafted && (
						<Button
							size="sm"
							variant="outline"
							onClick={() => {
								onDraft(t(followUp));
								setDrafted(true);
							}}
						>
							{t("Draft a follow-up")}
						</Button>
					)}
					<details className="min-w-0 text-xs text-muted-foreground">
						<summary className="cursor-pointer py-2 hover:text-foreground">{t("Technical details")}</summary>
						<code className="select-text [overflow-wrap:anywhere]">{timeout.error}</code>
					</details>
				</div>
			</div>
		</div>
	);
}
