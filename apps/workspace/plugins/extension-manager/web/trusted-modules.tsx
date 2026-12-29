import { useLabels, useLanguage } from "@/lib/language";
import { Type } from "typebox";
import {
	type HostModule,
	type HostModuleChange,
	HostModuleSchema,
	hostModuleLabel,
	ModuleChange,
	type ModuleAction,
} from "@tome/shared";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { requestData } from "@/lib/http-client";
import { Button } from "@/components/ui/primitives";

const labels = {
	install: "Install",
	update: "Update",
	disable: "Disable",
	enable: "Enable",
	rollback: "Restore",
	remove: "Remove",
} as const satisfies Record<ModuleAction, string>;

function History({ item }: { item: HostModule }) {
	const { t, locale } = useLanguage();

	const [open, setOpen] = useState(false);
	const history = useQuery({
		queryKey: ["host-module-history", item.id, item.lastChange],
		enabled: open,
		queryFn: ({ signal }) =>
			requestData(Type.Array(ModuleChange), `/api/host-modules/${item.id}/history`, { signal }),
	});
	return (
		<details onToggle={(event) => setOpen(event.currentTarget.open)} className="text-xs text-muted-foreground">
			<summary className="cursor-pointer py-1">
				{t("Update history · #")}
				{item.lastChange}
			</summary>
			{history.isLoading && <p role="status">{t("Loading history…")}</p>}
			{history.isError && <p role="alert">{t("Could not read update history.")}</p>}
			<ol className="max-h-56 overflow-auto divide-y divide-border">
				{history.data
					?.slice()
					.reverse()
					.map((entry) => (
						<li key={entry.number} className="py-2">
							<div className="flex flex-wrap gap-x-2 gap-y-1">
								<span className="font-medium text-foreground">
									#{entry.number} {t(labels[entry.action])} {entry.version}
								</span>
								{entry.revision && <code title={entry.revision}>{entry.revision.slice(0, 8)}</code>}
								<span className={entry.outcome === "failed" ? "text-destructive" : undefined}>
									{entry.outcome === "failed" ? t("Failed") : t("Applied")}
								</span>
								<time className="ms-auto" dateTime={new Date(entry.at).toISOString()}>
									{new Date(entry.at).toLocaleString(locale)}
								</time>
							</div>
							{entry.reason && <p className="mt-1">{entry.reason}</p>}
						</li>
					))}
			</ol>
		</details>
	);
}

export function TrustedModules({ isolated }: { isolated: boolean }) {
	const t = useLabels();

	const cache = useQueryClient();
	const queryKey = ["host-modules"];
	const modules = useQuery({
		queryKey,
		queryFn: ({ signal }) => requestData(Type.Array(HostModuleSchema), "/api/host-modules", { signal }),
		refetchOnWindowFocus: "always",
		refetchOnMount: "always",
		refetchInterval: ({ state }) =>
			state.data?.some((item) => !item.name.endsWith(".mjs")) && !state.data.some((item) => item.buildError)
				? 3000
				: false,
	});
	const change = useMutation({
		mutationFn: (body: HostModuleChange) =>
			requestData(Type.Array(HostModuleSchema), "/api/host-modules", { method: "POST", body: JSON.stringify(body) }),
		onSuccess: async (data) => {
			await cache.cancelQueries({ queryKey });
			cache.setQueryData(queryKey, data);
		},
		onError: () => cache.invalidateQueries({ queryKey }),
	});
	const retry = (
		<Button variant="outline" size="sm" disabled={modules.isFetching} onClick={() => void modules.refetch()}>
			{t("Check again")}
		</Button>
	);
	if (modules.isError)
		return (
			<div role="alert" className="flex items-center gap-2 text-sm">
				{t("Could not read trusted host plugins.")} {retry}
			</div>
		);
	if (!modules.data?.length) return null;
	return (
		<section className="space-y-2">
			<h2 className="font-semibold">{t("Trusted host plugins")}</h2>
			<p className="text-xs text-muted-foreground">
				{t(
					"These files run with the host account’s access. Review the source and its imports first. Choose tools separately for tome and each project.",
				)}
			</p>
			{isolated && <p className="text-sm">{t("Private chat folders prevent live changes.")}</p>}
			{modules.data.map((item, _, offers) => {
				const label = hostModuleLabel(item, offers);
				const actions: ModuleAction[] = [];
				if (!isolated) {
					if (item.installed) {
						if (item.update) actions.push("update");
						if (item.previous) actions.push("rollback");
						actions.push(item.enabled ? "disable" : "enable", "remove");
					} else if (item.available) actions.push("install");
				}
				const status = item.enabled
					? t("Active")
					: item.installed
						? t("Disabled")
						: item.buildError
							? t("Build failed")
							: item.available
								? t("Available")
								: t("Source missing");
				return (
					<div key={item.id} className="space-y-1 rounded-xl border border-border px-3 py-2">
						<div className="flex flex-wrap items-center gap-2">
							<span className="me-auto break-all text-sm">
								{label} · {status}
								{item.version && ` · ${item.version}`}
							</span>
							{actions.map((action) => {
								const revision =
									action === "rollback"
										? item.previous?.hash
										: action === "install" || action === "update"
											? item.sourceRevision
											: undefined;
								return (
									<Button
										size="sm"
										variant="outline"
										key={action}
										aria-description={label}
										disabled={change.isPending}
										onClick={() =>
											change.mutate({
												id: item.id,
												lastChange: item.lastChange ?? 0,
												action,
												...(revision !== undefined && { sourceRevision: revision }),
											})
										}
									>
										{t(labels[action])}
										{action === "rollback" && ` ${item.previous?.version ?? revision?.slice(0, 8)}`}
									</Button>
								);
							})}
						</div>
						{item.buildError && (
							<div role="alert" className="text-xs text-destructive break-words">
								{item.buildError} {retry}
							</div>
						)}
						{item.lastChange !== undefined && <History item={item} />}
					</div>
				);
			})}
			{change.error && (
				<p role="alert" className="text-sm text-destructive">
					{change.error.message}
				</p>
			)}
		</section>
	);
}
