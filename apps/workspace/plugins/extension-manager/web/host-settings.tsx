import type { Navigate } from "@/lib/workspace-routes";
import { useLabels, useLanguage } from "@/lib/language";
import { useMachineList } from "../../execution/web/machine-list";
import { OptionalAppSchema, AppServiceSchema, type BootstrapData, type OptionalApp } from "@tome/shared";
import { Type } from "typebox";
import { PackageInstaller } from "./package-installer";
import { TrustedModules } from "./trusted-modules";
import { useLayout } from "../../workspace/web/layout";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PortForwards } from "../../execution/web/port-forwards";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { Switch, Button } from "@/components/ui/primitives";

function OptionalFeatures({ navigate }: { navigate: Navigate }) {
	const { catalogueText } = useLanguage();
	const t = useLabels();

	const cache = useQueryClient();
	const queryKey = ["optional-apps"];
	const features = useQuery({
		queryKey,
		queryFn: () => requestData(Type.Array(OptionalAppSchema), "/api/optional-apps"),
	});
	const change = useMutation({
		mutationFn: (body: Pick<OptionalApp, "name" | "enabled">) =>
			requestData(Type.Array(OptionalAppSchema), "/api/optional-apps", {
				method: "POST",
				body: JSON.stringify(body),
			}),
		onSuccess: (data) => {
			cache.setQueryData(queryKey, data);
			void cache.invalidateQueries({ queryKey: ["bootstrap"] });
			void cache.invalidateQueries({ queryKey: ["app-services"] });
		},
	});
	if (features.isError) return <p role="alert">{t("Could not read optional features.")}</p>;
	if (!features.data?.length) return null;
	return (
		<section className="space-y-2" aria-label={t("Host plugins")}>
			<h2 className="font-semibold">{t("Host plugins")}</h2>
			<p className="text-sm text-muted-foreground">
				{t(
					"Changes apply to all devices. Wait for agents to finish before changing Git, Notes, live preview or skills.",
				)}
			</p>
			<div className="divide-y divide-border rounded-2xl border border-border bg-card px-4">
				{features.data.map(({ name, title, enabled }) => (
					<fieldset
						key={name}
						aria-label={catalogueText(title)}
						className="flex min-w-0 items-center justify-between gap-3 py-3 text-sm"
					>
						<div>
							<label htmlFor={`extension-${name}`} className="font-medium">
								{catalogueText(title)}
							</label>
							{!enabled && (
								<p role="status" className="text-xs text-muted-foreground">
									{t("Off on this host")}
								</p>
							)}
						</div>
						{enabled && name === "discord" && (
							<Button className="ms-auto" size="sm" variant="outline" onClick={() => navigate("/discord")}>
								{t("Open Discord")}
							</Button>
						)}
						{enabled && name === "saved-reports" && (
							<Button className="ms-auto" size="sm" variant="outline" onClick={() => navigate("/reports")}>
								{t("Open reports")}
							</Button>
						)}
						<Switch
							id={`extension-${name}`}
							ariaLabel={t("Enable host plugin {name}", { name: catalogueText(title) })}
							checked={enabled}
							disabled={change.isPending}
							onCheckedChange={(enabled) => change.mutate({ name, enabled })}
						/>
					</fieldset>
				))}
			</div>
			{change.error && (
				<p role="alert" className="text-sm text-destructive">
					{change.error.message}
				</p>
			)}
		</section>
	);
}

export function HostSettings({ navigate }: { navigate: Navigate }) {
	const t = useLabels();

	const cache = useQueryClient();
	const { disabled } = useLayout();
	const local = !isPairedDevice();
	const services = useQuery({
		queryKey: ["app-services"],
		enabled: local,
		queryFn: () => requestData(Type.Array(AppServiceSchema), "/api/app-services"),
	});
	const machines = useMachineList();
	if (!local) return null;
	return (
		<div className="space-y-4">
			<OptionalFeatures navigate={navigate} />
			{services.isError && <p role="alert">{t("Could not read application services.")}</p>}
			{!!services.data?.length && (
				<details
					className="rounded-xl border border-border px-4 py-3"
					onToggle={(event) => {
						if (event.currentTarget.open) void services.refetch();
					}}
				>
					<summary className="cursor-pointer text-sm font-medium">{t("Application services")}</summary>
					<p className="my-2 text-xs text-muted-foreground">
						{t(
							"Services run with host access. Tool groups describe what each service contributes. Manage tool access in the conversation.",
						)}
					</p>
					{services.data.map((service) => (
						<div key={service.name} className="border-t border-border py-2 text-xs">
							<div className="flex flex-wrap items-baseline justify-between gap-1">
								<span className="font-mono text-sm">{service.name}</span>
								<span>
									{service.reload === "live"
										? t("Live reload · revision {revision}", { revision: service.revision })
										: `${t("Revision {revision}", { revision: service.revision })} · ${t("Changes apply after restart")}`}
								</span>
							</div>
							<p className="mt-1 text-muted-foreground">
								{service.source === "builtin" ? t("Built-in") : t("Installed")}
								{service.version && ` · ${t("Version {version}", { version: service.version })}`} {t("· API v")}
								{service.apiVersion} · {service.access.join(" · ")}
							</p>
							{service.requires.length > 0 && (
								<p>
									{t("Dependencies ·")} {service.requires.join(", ")}
								</p>
							)}
						</div>
					))}
				</details>
			)}
			{!disabled.includes("modules") && (
				<>
					{!cache.getQueryData<BootstrapData>(["bootstrap"])?.isolateWorkspaces && <PackageInstaller />}
					<TrustedModules isolated={!!cache.getQueryData<BootstrapData>(["bootstrap"])?.isolateWorkspaces} />
				</>
			)}
			{!!machines.data?.machines.length && <PortForwards targets={machines.data} />}
		</div>
	);
}
