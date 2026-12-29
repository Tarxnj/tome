import { useState } from "react";
import type { CatalogueConnection, PromptCachePreference } from "@tome/shared";
import { useLabels } from "@/lib/language";
import { selectClass } from "./model-settings";

export function PromptCache({
	value,
	save,
}: {
	value: NonNullable<CatalogueConnection["promptCache"]>;
	save: (options: PromptCachePreference) => Promise<void>;
}) {
	const t = useLabels();
	const [pending, setPending] = useState(false);
	const update = async (options: PromptCachePreference) => {
		setPending(true);
		try {
			await save(options);
		} finally {
			setPending(false);
		}
	};
	return (
		<details className="mt-2 text-xs">
			<summary className="cursor-pointer text-muted-foreground hover:text-foreground">{t("Prompt cache")}</summary>
			<fieldset disabled={pending} aria-busy={pending} className="mt-3 grid max-w-80 gap-2">
				<label className="grid gap-1.5">
					{t("Cache retention")}
					<select
						value={value.retention}
						className={selectClass}
						onChange={(e) => {
							const retention = e.currentTarget.value;
							if (retention === "short" || retention === "long" || retention === "none")
								void update({ retention, warm: false });
						}}
					>
						<option value="none">{t("Off")}</option>
						<option value="short">{t("Short")}</option>
						{value.long && <option value="long">{t("Long")}</option>}
					</select>
				</label>
				{value.canWarm && value.retention === "short" && (
					<>
						<label className="flex min-h-8 items-center gap-2">
							<input
								type="checkbox"
								className="size-4"
								checked={value.warm}
								onChange={(e) => void update({ retention: "short", warm: e.currentTarget.checked })}
							/>
							{t("Keep the cache warm")}
						</label>
						<p className="leading-relaxed text-muted-foreground">
							{t(
								"May send paid refresh requests with the same chat context for up to 30 minutes of inactivity.",
							)}
						</p>
					</>
				)}
				{value.requests > 0 && (
					<p className="text-muted-foreground">
						{t("Refresh requests · {count}", { count: value.requests })} · {t("Estimated cost")} $
						{value.cost.toFixed(4)}
					</p>
				)}
			</fieldset>
		</details>
	);
}
