import { useLabels } from "@/lib/language";
import { Type } from "typebox";
import type { BootstrapData, HostAction } from "@tome/shared";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Modal, PageRows, PageSection, Switch } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

export function BackgroundSettings({
	mode,
	pairing = false,
}: {
	mode: NonNullable<BootstrapData["backgroundHost"]>;
	pairing?: boolean;
}) {
	const t = useLabels();

	const enabled = mode === "service";
	const [action, choose] = useState<HostAction>();
	const [slow, setSlow] = useState(false);
	const request = useMutation({
		mutationFn: (action: HostAction) =>
			requestData(Type.Object({ restarting: Type.Boolean() }), "/api/installation/background", {
				method: "POST",
				body: JSON.stringify({ action }),
			}),
		retry: false,
	});
	useEffect(() => {
		if (!request.data) return;
		const reload = () => window.location.reload();
		window.addEventListener("tome:reconnected", reload);
		const timer = window.setTimeout(() => setSlow(true), 15000);
		return () => {
			window.removeEventListener("tome:reconnected", reload);
			clearTimeout(timer);
		};
	}, [request.data]);
	const title =
		action === "enable"
			? t("Start background host")
			: action === "disable"
				? t("Turn off and stop host")
				: t("Stop host");
	const detail =
		action === "enable"
			? t("tome will reconnect once, then start at login and keep working when you close the window.")
			: action === "disable"
				? t("tome will stop now and stay off at login. Reopen the window to work again.")
				: enabled
					? t("tome will stop until you reopen the desktop app or sign in again. Login startup stays on.")
					: t("tome will stop until you open it again.");
	return (
		<PageSection
			title={pairing ? t("Keep your computer available") : t("Background activity")}
			{...(pairing && {
				description: t("Leave this computer awake and online. The phone can disconnect while tome works."),
			})}
		>
			<PageRows>
				<div className="flex items-center justify-between gap-4 p-4">
					<div>
						<div className="text-sm font-medium">{t("Keep running in background")}</div>
						<p className="text-xs text-muted-foreground">
							{enabled
								? t("Running in the background. Starts at login and stays on when you close the window.")
								: t("Closing the desktop app stops this host. Turn this on to start at login.")}
						</p>
					</div>
					<Switch
						ariaLabel={t("Keep running in background")}
						checked={enabled}
						onCheckedChange={(on) => choose(on ? "enable" : "disable")}
					/>
				</div>
				{!pairing && (
					<div className="flex items-center justify-between gap-3 p-4">
						<span className="text-xs text-muted-foreground">
							{t("Disconnect all devices and stop work on this computer.")}
						</span>
						<Button variant="outline" onClick={() => choose("stop")}>
							{t("Stop host")}
						</Button>
					</div>
				)}
			</PageRows>
			<Modal
				open={!!action}
				title={
					request.data ? (request.data.restarting ? t("Starting background host") : t("Stopping host")) : title
				}
				onOpenChange={(open) => {
					if (!open && !request.isPending && !request.data) {
						request.reset();
						choose(undefined);
					}
				}}
			>
				{request.data ? (
					<p role="status" className="text-sm">
						{request.data.restarting
							? slow
								? t("Still offline. Close and reopen tome to reconnect.")
								: t("Keep the window open while tome reconnects.")
							: t("You can close this window. Reopen the desktop app to reconnect.")}
					</p>
				) : (
					<div className="space-y-4">
						<p className="text-sm">
							{detail} {t("Finish active work first. Connected devices and terminals will disconnect.")}
						</p>
						{request.error && (
							<p className="text-sm text-destructive" role="alert">
								{request.error.message}
							</p>
						)}
						<div className="flex justify-end gap-2">
							<Button
								variant="outline"
								disabled={request.isPending}
								onClick={() => {
									request.reset();
									choose(undefined);
								}}
							>
								{t("Cancel")}
							</Button>
							<Button disabled={request.isPending} onClick={() => action && request.mutate(action)}>
								{title}
							</Button>
						</div>
					</div>
				)}
			</Modal>
		</PageSection>
	);
}
