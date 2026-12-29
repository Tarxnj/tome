import { useLabels } from "@/lib/language";
import { useManagedPolicy } from "@/lib/use-managed-policy";
import { requestData } from "@/lib/http-client";
import { useLayout } from "./layout";
import { Button } from "@/components/ui/primitives";
import { ManagedPolicyInfoSchema } from "@tome/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

export function ManagedSetting({ field, plugin, children }: { field: string; plugin?: string; children: ReactNode }) {
	const t = useLabels();
	const { policy } = useManagedPolicy();
	const detail = plugin ? policy?.plugins?.[plugin]?.[field] : policy?.workspace[field];
	if (!detail || (!plugin && !policy?.configured)) return children;
	return (
		<div className="min-w-0 space-y-2">
			<fieldset className="min-w-0" aria-disabled={detail.locked} disabled={detail.locked}>
				{children}
			</fieldset>
			{detail.source !== "default" && (
				<p className="text-xs text-muted-foreground" data-setting-source={detail.source}>
					{detail.locked
						? t("Managed by {administrator}", { administrator: policy?.label ?? t("your administrator") })
						: t(
								detail.source === "policy-default"
									? "Administrator default"
									: detail.source === "installation"
										? "Installation default"
										: "Personal setting",
							)}
				</p>
			)}
		</div>
	);
}

export function ManagedSettingsNotice() {
	const { administration } = useLayout();
	const t = useLabels();
	const { policy } = useManagedPolicy();
	const query = useQueryClient();
	const reload = useMutation({
		mutationFn: () => requestData(ManagedPolicyInfoSchema, "/api/managed-policy/reload", { method: "POST" }),
		onSuccess: () => query.invalidateQueries({ queryKey: ["bootstrap"] }),
	});
	if (!policy?.configured && !Object.keys(policy?.shortcuts.installation ?? {}).length) return null;
	return (
		<section className="space-y-2 rounded-lg border border-border p-3 text-sm" aria-label={t("Managed settings")}>
			<p>
				{t("Some settings are supplied by {administrator}.", {
					administrator: policy?.label ?? t("your administrator"),
				})}
			</p>
			<p className="text-xs text-muted-foreground">
				{t("Managed settings update automatically. Locked controls cannot be changed here.")}
			</p>
			{administration && (
				<Button size="sm" variant="outline" disabled={reload.isPending} onClick={() => reload.mutate()}>
					{t("Reload managed settings")}
				</Button>
			)}
			{policy?.status === "stale" && (
				<p role="alert">
					{t("Managed configuration could not reload. The last accepted settings remain in effect.")}
				</p>
			)}
			{reload.error && <p role="alert">{reload.error.message}</p>}
		</section>
	);
}
