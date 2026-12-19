import type { TunnelAction, TunnelSettings } from "@tome/shared";
import { useState } from "react";
import { Button, Input, PageRows } from "@/components/ui/primitives";
import { requestJson } from "@/lib/http-client";

export function TunnelPanel({ settings, refresh }: { settings: TunnelSettings; refresh: () => Promise<void> }) {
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
			setError(cause instanceof Error ? cause.message : "Unable to reach the gateway.");
		} finally {
			setBusy(false);
		}
	}
	return (
		<PageRows>
			<div className="min-w-0 space-y-3 p-5">
				<h2 className="text-sm font-semibold">tome Tunnel</h2>
				<p className="break-all text-sm text-muted-foreground">Gateway · {settings.gateway}</p>
				{enrolling ? (
					<form
						className="space-y-3"
						onSubmit={(event) => {
							event.preventDefault();
							void submit({ action: "enroll", invitation: invitation.trim() });
						}}
					>
						<label htmlFor="tunnel-invitation" className="block space-y-1 text-sm">
							<span>Tunnel invitation</span>
							<Input
								id="tunnel-invitation"
								type="password"
								autoComplete="off"
								maxLength={4096}
								value={invitation}
								placeholder="Paste the private link from your gateway"
								onChange={(event) => setInvitation(event.target.value)}
							/>
						</label>
						<p className="text-sm text-muted-foreground">
							{settings.machineInvitation
								? "Join only a group you control. Members see status until you grant access. The gateway can read traffic."
								: "Check the gateway address above. The link works once for ten minutes. You’ll pair your phone next."}
						</p>
						<Button type="submit" disabled={!invitation.trim() || busy}>
							{busy ? "Connecting…" : settings.machineInvitation ? "Join trusted machines" : "Connect tunnel"}
						</Button>
					</form>
				) : connected ? (
					<p className="text-sm text-muted-foreground">
						This computer is connected to the gateway. Keep it running while using your phone.
					</p>
				) : (
					<div className="space-y-3">
						<p className="text-sm text-muted-foreground" role="status">
							{settings.status === "connecting"
								? "Opening a connection…"
								: "Retrying automatically. Check that the gateway is online and the host registration is active."}
						</p>
						<Button
							variant="outline"
							disabled={busy || settings.status === "connecting"}
							onClick={() => void submit({ action: "reconnect" })}
						>
							Reconnect now
						</Button>
					</div>
				)}
				{expires && (
					<p className="text-xs text-muted-foreground">
						{Date.parse(expires) <= Date.now()
							? "Workspace certificate expired. Renew it and restart tome."
							: `Workspace certificate expires ${new Date(expires).toLocaleDateString()}`}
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
