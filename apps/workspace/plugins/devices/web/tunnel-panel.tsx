import { useLanguage } from "@/lib/language";
import type { TunnelAction, TunnelSettings } from "@tome/shared";
import { useState } from "react";
import { Button, Input, PageRows } from "@/components/ui/primitives";
import { requestJson } from "@/lib/http-client";

export function TunnelPanel({ settings, refresh }: { settings: TunnelSettings; refresh: () => Promise<void> }) {
	const { t, locale } = useLanguage();

	const [invitation, setInvitation] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const enrolling = settings.status === "invitation";
	const connected = settings.status === "connected";
	const expires = settings.certificateExpiresAt;
	async function submit(action: TunnelAction) {
		setBusy(true);
		setError("");
		try {
			await requestJson("/api/devices/tunnel", { method: "POST", body: JSON.stringify(action) });
			setInvitation("");
			await refresh();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("Unable to reach the gateway."));
		} finally {
			setBusy(false);
		}
	}
	return (
		<PageRows>
			<div className="min-w-0 space-y-3 p-5">
				<h2 className="text-sm font-semibold">tome Tunnel</h2>
				<p className="break-all text-sm text-muted-foreground">
					{t("Gateway ·")} {settings.gateway}
				</p>
				{enrolling ? (
					<form
						className="space-y-3"
						onSubmit={(event) => {
							event.preventDefault();
							void submit({ action: "enroll", invitation: invitation.trim() });
						}}
					>
						<label htmlFor="tunnel-invitation" className="block space-y-1 text-sm">
							<span>{t("Tunnel invitation")}</span>
							<Input
								id="tunnel-invitation"
								type="password"
								autoComplete="off"
								maxLength={4096}
								value={invitation}
								placeholder={t("Paste the private link from your gateway")}
								onChange={(event) => setInvitation(event.target.value)}
							/>
						</label>
						<p className="text-sm text-muted-foreground">
							{settings.machineInvitation
								? t(
										"Join only a group you control. Members see status until you grant access. The gateway can read traffic.",
									)
								: t(
										"Check the gateway address above. The link works once for ten minutes. You’ll pair your phone next.",
									)}
						</p>
						<Button type="submit" disabled={!invitation.trim() || busy}>
							{busy
								? t("Connecting…")
								: settings.machineInvitation
									? t("Join trusted machines")
									: t("Connect tunnel")}
						</Button>
					</form>
				) : connected ? (
					<p className="text-sm text-muted-foreground">
						{t("This computer is connected to the gateway. Keep it running while using your phone.")}
					</p>
				) : (
					<div className="space-y-3">
						<p className="text-sm text-muted-foreground" role="status">
							{settings.addressInUse
								? t(
										"Another copy of tome is connected. Retrying automatically. To run both, give this computer its own address and invitation.",
									)
								: settings.status === "connecting"
									? t("Opening a connection…")
									: t(
											"Retrying automatically. Check that the gateway is online and the host registration is active.",
										)}
						</p>
						<Button
							variant="outline"
							disabled={busy || settings.status === "connecting"}
							onClick={() => void submit({ action: "reconnect" })}
						>
							{t("Reconnect now")}
						</Button>
					</div>
				)}
				{expires && (
					<p className="text-xs text-muted-foreground">
						{Date.parse(expires) <= Date.now()
							? t("Workspace certificate expired. Renew it and restart tome.")
							: t("Workspace certificate expires {date}", {
									date: new Date(expires).toLocaleDateString(locale),
								})}
					</p>
				)}
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
			</div>
		</PageRows>
	);
}
