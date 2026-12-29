import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { scriptLimitBounds, type UserSettings } from "@tome/shared";
import { Button, Input, PageSection } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";
import { useManagedPolicy } from "@/lib/use-managed-policy";
import { api } from "@/lib/workspace-api";
import { ManagedSetting } from "../../workspace/web/managed-settings";

type Field = "codeSeconds" | "codeMemoryMiB";
export function ScriptLimits({ settings }: { settings: UserSettings }) {
	const t = useLabels();
	const id = useId();
	const policy = useManagedPolicy().policy?.workspace;
	const [changes, setChanges] = useState<Partial<Record<Field, string>>>({});
	const query = useQueryClient();
	const save = useMutation({
		mutationFn: api.updateSettings,
		onSuccess: async () => {
			await query.invalidateQueries({ queryKey: ["bootstrap"] });
			setChanges({});
		},
	});
	const fields = [
		["codeSeconds", t("Time limit (seconds)")],
		["codeMemoryMiB", t("Memory limit (MiB)")],
	] as const;
	const patch: Partial<Record<Field, number>> = {};
	for (const [key] of fields) {
		const edit = changes[key];
		if (!policy?.[key]?.locked && edit !== undefined && Number(edit) !== settings[key]) patch[key] = Number(edit);
	}
	const changed = Object.keys(patch).length > 0;
	return (
		<PageSection
			title={t("Code Mode")}
			description={t("Limits apply to new scripts. Paused scripts keep their original limits.")}
		>
			<form
				onSubmit={(event) => {
					event.preventDefault();
					if (changed && !save.isPending) save.mutate(patch);
				}}
			>
				<fieldset className="flex min-w-0 flex-wrap items-start gap-3" disabled={save.isPending}>
					{fields.map(([key, label]) => {
						const { minimum, maximum } = scriptLimitBounds[key];
						const value = policy?.[key]?.locked ? settings[key] : (changes[key] ?? settings[key]);
						return (
							<div key={key} className="min-w-0 flex-[1_1_9rem]">
								<ManagedSetting field={key}>
									<label htmlFor={id + key} className="grid gap-1.5 text-xs font-medium">
										{label}
										<Input
											id={id + key}
											type="number"
											dir="ltr"
											className="tabular-nums"
											value={value}
											min={minimum}
											max={maximum}
											required
											onChange={(event) => {
												save.reset();
												setChanges({ ...changes, [key]: event.target.value });
											}}
										/>
									</label>
								</ManagedSetting>
							</div>
						);
					})}
					<Button type="submit" variant="outline" className="sm:mt-[22px]" disabled={!changed}>
						{save.isSuccess ? t("Saved") : t("Save limits")}
					</Button>
				</fieldset>
				{save.error && (
					<p role="alert" className="mt-2 text-xs text-destructive">
						{save.error.message}
					</p>
				)}
			</form>
		</PageSection>
	);
}
