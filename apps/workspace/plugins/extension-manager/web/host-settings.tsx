import { OptionalAppSchema, AppServiceSchema, MachineListSchema } from "@tome/shared";
import { Type } from "typebox";
import { TrustedModules } from "./trusted-modules";
import { useLayout } from "../../workspace/web/layout";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { PortForwards } from "../../execution/web/port-forwards";
import type { BootstrapData, OptionalApp } from "@tome/shared";
import { requestData } from "@/lib/http-client";
import { isPairedDevice } from "@/lib/session-token";
import { Switch } from "@/components/ui/primitives";

function OptionalFeatures() {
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
	if (features.isError) return <p role="alert">Could not read optional features.</p>;
	if (!features.data?.length) return null;
	return (
		<section className="space-y-2" aria-label="Host plugins">
			<h2 className="font-semibold">Host plugins</h2>
			<p className="text-sm text-muted-foreground">
				Changes apply to all devices. Wait for agents to finish before changing Git, live preview or skills.
			</p>
			<div className="divide-y divide-border rounded-2xl border border-border bg-card px-4">
				{features.data.map(({ name, title, enabled }) => (
					<div key={name} className="flex items-center justify-between gap-3 py-3 text-sm">
						<div>
							<label htmlFor={`extension-${name}`} className="font-medium">
								{title}
							</label>
							{!enabled && (
								<p role="status" className="text-xs text-muted-foreground">
									Off on this host
								</p>
							)}
						</div>
						<Switch
							id={`extension-${name}`}
							ariaLabel={`Enable host plugin ${title}`}
							checked={enabled}
							disabled={change.isPending}
							onCheckedChange={(enabled) => change.mutate({ name, enabled })}
						/>
					</div>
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

export function HostSettings() {
	const cache = useQueryClient();
	const { disabled } = useLayout();
	const local = !isPairedDevice();
	const services = useQuery({
		queryKey: ["app-services"],
		enabled: local,
		queryFn: () => requestData(Type.Array(AppServiceSchema), "/api/app-services"),
	});
	const machines = useQuery({
		queryKey: ["machines"],
		enabled: local && !disabled.includes("execution"),
		queryFn: () => requestData(MachineListSchema, "/api/machines"),
	});
	if (!local) return null;
	return (
		<div className="space-y-4">
			<OptionalFeatures />
			{services.isError && <p role="alert">Could not read application services.</p>}
			{!!services.data?.length && (
				<details
					className="rounded-xl border border-border px-4 py-3"
					onToggle={(event) => {
						if (event.currentTarget.open) void services.refetch();
					}}
				>
					<summary className="cursor-pointer text-sm font-medium">Application services</summary>
					<p className="my-2 text-xs text-muted-foreground">
						Services run with host access. Tool groups describe what each service contributes. Manage tool access
						in the conversation.
					</p>
					{services.data.map((service) => (
						<div key={service.name} className="border-t border-border py-2 text-xs">
							<div className="flex flex-wrap items-baseline justify-between gap-1">
								<span className="font-mono text-sm">{service.name}</span>
								<span>
									{service.reload === "live"
										? `Live reload · revision ${service.revision}`
										: "Restart required"}
								</span>
							</div>
							<p className="mt-1 text-muted-foreground">
								{service.source === "builtin" ? "Built-in" : "Installed"}
								{service.version && ` · Version ${service.version}`} · API v{service.apiVersion} ·{" "}
								{service.access.join(" · ")}
							</p>
							<p>Dependencies · {service.requires.join(", ") || "None declared"}</p>
						</div>
					))}
				</details>
			)}
			{!disabled.includes("modules") && (
				<TrustedModules isolated={!!cache.getQueryData<BootstrapData>(["bootstrap"])?.isolateWorkspaces} />
			)}
			{!!machines.data?.machines.length && <PortForwards targets={machines.data} />}
		</div>
	);
}
