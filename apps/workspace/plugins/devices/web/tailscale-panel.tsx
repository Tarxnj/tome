import { useLanguage } from "@/lib/language";
import type { TailscaleAction, TailscaleSettings } from "@tome/shared";
import { useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { Button, buttonVariants } from "@/components/ui/primitives";
import { GetProgram } from "./connection-setup";

const steps = {
	install: "Install Tailscale",
	login: "Sign in to Tailscale",
	stopped: "Turn on Tailscale",
	device: "Approve this computer",
	starting: "Tailscale is starting",
	service: "Start the Tailscale service",
	operator: "Check Tailscale permissions",
} as const;

export function TailscalePanel({
	settings,
	busy,
	change,
}: {
	settings: TailscaleSettings;
	busy: boolean;
	change: (action: TailscaleAction) => Promise<boolean>;
}) {
	const { t, catalogueText } = useLanguage();
	const [checked, setChecked] = useState(false);
	if (settings.status === "connecting") {
		return (
			<p role="status" className="p-4 text-sm text-muted-foreground">
				{t("Connecting…")}
			</p>
		);
	}

	const connected = settings.status === "connected";
	const issue = settings.status === "unavailable" ? settings : undefined;
	const setup = issue?.setup;
	const service = setup === "service";
	const linuxCommand = service ? "sudo systemctl start tailscaled" : "sudo tailscale up";
	const needsConnection = setup === "login" || setup === "stopped";
	let title = t("Tailscale is installed");
	let help = t(
		"Open Tailscale on this computer and your phone. Sign in with the same account and connect to the same private network.",
	);
	if (connected) {
		title = t("Private connection");
		help = t("Keep Tailscale on for both devices, including on cellular data.");
	} else if (issue) {
		title = setup
			? t(steps[setup])
			: issue.approvalUrl
				? t("Allow private HTTPS")
				: t("Couldn’t connect to Tailscale");
		help = issue.message ? catalogueText(issue.message) : "";
	}

	return (
		<div className="space-y-3 p-4 text-sm">
			<div role={issue ? "alert" : "status"}>
				<h3 className="font-medium">{title}</h3>
				{help && <p className="mt-1 text-muted-foreground">{help}</p>}
			</div>
			{(settings.status === "off" || needsConnection || service) && (
				<details open={needsConnection || service}>
					<summary className="cursor-pointer">{t("Connect on Linux")}</summary>
					{!service && (
						<p className="mt-2 text-muted-foreground">
							{t(
								"Run this command in a terminal on this computer. If Tailscale prints a sign-in link, open it in your browser.",
							)}
						</p>
					)}
					<div className="mt-2 flex w-fit max-w-full items-center gap-3 rounded-md bg-muted px-3 py-1">
						<code className="min-w-0 break-words">{linuxCommand}</code>
						<CopyButton text={linuxCommand} label={t("Copy Tailscale command")} compact />
					</div>
				</details>
			)}
			<div className="flex flex-wrap items-center gap-2">
				{setup === "install" && <GetProgram program="tailscale" />}
				{setup === "operator" && (
					<a
						href="https://tailscale.com/docs/reference/troubleshooting/linux/linux-operator-permission"
						target="_blank"
						rel="noreferrer"
						className={buttonVariants({ variant: "outline" })}
					>
						{t("Tailscale permissions guide")}
					</a>
				)}
				{issue?.approvalUrl && (
					<a href={issue.approvalUrl} target="_blank" rel="noreferrer" className={buttonVariants()}>
						{t("Allow HTTPS in Tailscale")}
					</a>
				)}
				{connected ? (
					<Button
						variant="outline"
						disabled={busy}
						onClick={async () => {
							setChecked(false);
							setChecked(await change({ enabled: true }));
						}}
					>
						{t("Check host")}
					</Button>
				) : (
					<Button
						variant={issue?.approvalUrl || setup === "install" ? "outline" : "default"}
						disabled={busy}
						onClick={() => void change({ enabled: true })}
					>
						{busy ? t("Connecting…") : issue && !needsConnection ? t("Try again") : t("Connect Tailscale")}
					</Button>
				)}
				{(connected || issue?.saved) && (
					<Button variant="ghost" disabled={busy} onClick={() => void change({ enabled: false })}>
						{t("Disconnect Tailscale")}
					</Button>
				)}
			</div>
			{issue?.saved && (
				<p className="text-xs text-muted-foreground">
					{t("tome will retry the saved connection. Disconnect to stop retrying.")}
				</p>
			)}
			{checked && connected && (
				<p role="status" className="text-xs text-muted-foreground">
					{t("Tailscale is running on this computer. Open tome on your phone to check the full connection.")}
				</p>
			)}
		</div>
	);
}
