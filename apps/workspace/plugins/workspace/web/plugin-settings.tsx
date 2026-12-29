import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ManagedPolicyInfoSchema, type PluginSettingInfo } from "@tome/shared";
import { Button, Input, PageRows, PageSection, Switch } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";
import { useManagedPolicy } from "@/lib/use-managed-policy";
import { requestData } from "@/lib/http-client";
import { useLayout } from "./layout";
import { ManagedSetting } from "./managed-settings";

export function PluginSettings() {
	const { policy } = useManagedPolicy();
	const t = useLabels();
	if (!policy?.plugins) return null;
	return (
		<PageSection title={t("Plugin settings")}>
			{Object.entries(policy.plugins).map(([plugin, fields]) => (
				<div key={plugin} className="min-w-0 space-y-2">
					<h3 className="wrap-anywhere text-xs font-medium text-muted-foreground">
						{plugin === "approvals" ? t("Activity") : plugin}
					</h3>
					<PageRows>
						{Object.entries(fields).map(([field, detail]) => (
							<PluginField key={field} plugin={plugin} field={field} detail={detail} />
						))}
					</PageRows>
				</div>
			))}
		</PageSection>
	);
}

function PluginField({ plugin, field, detail }: { plugin: string; field: string; detail: PluginSettingInfo }) {
	const id = useId();
	const t = useLabels();
	const { administration } = useLayout();
	const query = useQueryClient();
	const [draft, setDraft] = useState<string>();
	const { definition, value, locked, source } = detail;
	const label =
		plugin === "approvals" && field === "allowAuditExport"
			? t("Allow activity export")
			: plugin === "approvals" && field === "maxAuditRows"
				? t("Maximum activity rows")
				: definition.label;
	const save = useMutation({
		mutationFn: (next: PluginSettingInfo["value"] | null) =>
			requestData(ManagedPolicyInfoSchema, `/api/plugin-settings/${encodeURIComponent(plugin)}`, {
				method: "PATCH",
				body: JSON.stringify({ [field]: next }),
			}),
		onSuccess: async () => {
			await query.invalidateQueries({ queryKey: ["bootstrap"] });
			setDraft(undefined);
		},
	});
	const disabled = !administration || locked || save.isPending;
	const changed = draft !== undefined && Number(draft) !== value;
	return (
		<div className="space-y-2 p-4">
			<ManagedSetting plugin={plugin} field={field}>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<label htmlFor={id} className="min-w-0 wrap-anywhere text-sm font-medium">
						{label}
					</label>
					{definition.type === "boolean" ? (
						<Switch
							id={id}
							ariaLabel={label}
							checked={value === true}
							disabled={disabled}
							onCheckedChange={(next) => save.mutate(next)}
						/>
					) : definition.type === "choice" ? (
						<select
							id={id}
							disabled={disabled}
							value={String(value)}
							className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm disabled:opacity-60"
							onChange={(event) => save.mutate(event.target.value)}
						>
							{definition.options.map((option) => (
								<option key={option} value={option}>
									{option}
								</option>
							))}
						</select>
					) : (
						<form
							className="flex flex-wrap items-center gap-2"
							onSubmit={(event) => {
								event.preventDefault();
								if (!disabled && changed) save.mutate(Number(draft));
							}}
						>
							<Input
								id={id}
								className="w-28 tabular-nums"
								type="number"
								dir="ltr"
								required
								disabled={disabled}
								min={definition.minimum}
								max={definition.maximum}
								value={locked || !administration ? String(value) : (draft ?? String(value))}
								onChange={(event) => setDraft(event.target.value)}
							/>
							{changed && !locked && administration && (
								<Button type="submit" size="sm" variant="outline" disabled={disabled}>
									{t("Save changes")}
								</Button>
							)}
						</form>
					)}
				</div>
				{source === "personal" && administration && (
					<Button
						className="mt-2"
						size="sm"
						variant="outline"
						disabled={disabled}
						onClick={() => save.mutate(null)}
					>
						{t("Use default")}
					</Button>
				)}
			</ManagedSetting>
			{save.error && (
				<p role="alert" className="text-xs text-destructive">
					{save.error.message}
				</p>
			)}
		</div>
	);
}
