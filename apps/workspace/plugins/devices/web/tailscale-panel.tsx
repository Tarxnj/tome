import type { TailscaleAction, TailscaleSettings } from "@tome/shared";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/primitives";

export function TailscalePanel({
	settings,
	busy,
	change,
}: {
	settings: TailscaleSettings;
	busy: boolean;
	change: (action: TailscaleAction) => Promise<boolean>;
}) {
	const [checked, setChecked] = useState(false);
	const connected = settings.status === "connected";
	const waiting = settings.status === "connecting";
	return (
		<div className="space-y-3 p-5">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="min-w-0 flex-1 basis-60">
					<h2 className="text-sm font-medium">{connected ? "Private connection" : "Use tome away from home"}</h2>
					<p className="mt-1 text-sm text-muted-foreground">
						{connected
							? "Keep Tailscale on for both devices, including on cellular data."
							: "Install Tailscale on this computer and your phone. Sign in to the same private network on both."}
					</p>
				</div>
				{connected ? (
					<Button
						variant="outline"
						disabled={busy}
						onClick={async () => {
							setChecked(false);
							setChecked(await change({ enabled: true }));
						}}
					>
						Check host
					</Button>
				) : (
					<Button disabled={busy || waiting} onClick={() => void change({ enabled: true })}>
						{busy || waiting
							? "Connecting…"
							: settings.status === "unavailable"
								? "Try again"
								: "Connect Tailscale"}
					</Button>
				)}
			</div>
			{!connected && (
				<div className="flex flex-wrap items-center gap-3 text-sm">
					<a
						href="https://tailscale.com/download"
						target="_blank"
						rel="noreferrer"
						className="underline underline-offset-4"
					>
						Get Tailscale
					</a>
					{settings.approvalUrl && (
						<a
							href={settings.approvalUrl}
							target="_blank"
							rel="noreferrer"
							className={buttonVariants({ variant: "outline", size: "sm" })}
						>
							Allow HTTPS in Tailscale
						</a>
					)}
				</div>
			)}
			{settings.message && (
				<p role="alert" className="text-sm text-destructive">
					{settings.message}
				</p>
			)}
			{checked && connected && (
				<p role="status" className="text-xs text-muted-foreground">
					Tailscale is running on this computer. Open tome on your phone to check the full connection.
				</p>
			)}
			{connected && (
				<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
					<div className="min-w-0 flex-1 basis-60">
						<p className="text-sm font-medium">Guest invitations</p>
						<p className="mt-1 text-sm text-muted-foreground">
							Guests need network access and an invitation from Share in a chat. Pausing access preserves
							invitations.
						</p>
					</div>
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onClick={() => void change({ sharing: !settings.sharing })}
					>
						{settings.sharing ? "Pause guest access" : "Enable invitations"}
					</Button>
				</div>
			)}
			{settings.status !== "off" && (
				<button
					type="button"
					disabled={busy}
					className="cursor-pointer text-xs text-muted-foreground hover:text-foreground hover:underline"
					onClick={() => void change({ enabled: false })}
				>
					Disconnect Tailscale
				</button>
			)}
		</div>
	);
}
