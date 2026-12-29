import { CopyButton } from "@/components/copy-button";
import { Button, buttonVariants } from "@/components/ui/primitives";
import { useLanguage } from "@/lib/language";
import type { TailscaleAction, TailscaleSettings } from "@tome/shared";
import { useState } from "react";
import { GetProgram } from "./connection-setup";

const steps = {
	install: "Install Tailscale",
	login: "Sign in to Tailscale",
	stopped: "Turn on Tailscale",
	device: "Approve this computer",
	starting: "Tailscale is starting",
	service: "Start the Tailscale service",
	operator: "Allow Tailscale access",
	disconnect: "Finish disconnecting",
} as const;

const commands: Partial<Record<keyof typeof steps, [string, string]>> = {
	login: ["sudo tailscale", "up"],
	stopped: ["sudo tailscale", "up"],
	service: ["sudo systemctl", "start tailscaled"],
	operator: ["sudo tailscale set", '--operator="$USER"'],
};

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
	const [terminal, setTerminal] = useState(false);
	const [progress, setProgress] = useState<"idle" | "connecting" | "authorizing" | "checked">("idle");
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
	const disconnecting = setup === "disconnect";
	const command = issue?.linuxSetup && setup ? commands[setup] : undefined;
	const prompt = setup === "operator" && issue?.linuxSetup === "prompt" && !terminal;
	const needsConnection = setup === "login" || setup === "stopped";
	const title = setup ? steps[setup] : issue?.approvalUrl ? "Allow private HTTPS" : "Couldn’t connect to Tailscale";
	let help = t("Sign in to the same Tailscale network on this computer and your phone.");
	if (connected) help = t("Keep Tailscale on for both devices, including on cellular data.");
	else if (setup === "operator" && command)
		help = t("This lets your Linux account manage Tailscale on this computer, including settings outside tome.");
	else if (issue) help = issue.message ? catalogueText(issue.message) : "";

	let action = issue && !needsConnection ? t("Try again") : t("Connect Tailscale");
	if (disconnecting) action = t("Disconnect Tailscale");
	if (connected) action = t("Check host");
	if (prompt) action = t("Allow and connect");
	if (progress === "authorizing") action = t("Waiting for Linux…");
	if (progress === "connecting") action = t(connected ? "Checking…" : "Connecting…");

	async function connect() {
		setProgress(prompt ? "authorizing" : "connecting");
		const success = await change(prompt ? { requestOperator: true } : { enabled: true });
		if (success) setTerminal(false);
		setProgress(success && connected ? "checked" : "idle");
	}

	return (
		<div className="space-y-3 p-4 text-sm">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="min-w-0 flex-1 basis-64">
					<div className="space-y-1" role={issue ? "alert" : "status"}>
						{issue && <h3 className="font-medium">{t(title)}</h3>}
						{help && <p className="text-muted-foreground">{help}</p>}
					</div>
					{command && !prompt && (
						<div className="mt-3 space-y-1.5">
							<p className="text-xs">{t("Run in Terminal on this computer")}</p>
							<div className="flex w-fit max-w-full items-center gap-2 rounded-md bg-muted py-1 ps-3 pe-1">
								<code className="min-w-0 text-xs">
									{command[0]} <span className="whitespace-nowrap">{command[1]}</span>
								</code>
								<CopyButton text={command.join(" ")} label={t("Copy Tailscale command")} compact />
							</div>
						</div>
					)}
				</div>
				<div className="flex flex-wrap items-center gap-2">
					{setup === "install" && <GetProgram program="tailscale" />}
					{issue?.approvalUrl && (
						<a href={issue.approvalUrl} target="_blank" rel="noreferrer" className={buttonVariants()}>
							{t("Allow HTTPS in Tailscale")}
						</a>
					)}
					<Button
						variant={connected || issue?.approvalUrl || setup === "install" ? "outline" : "default"}
						disabled={busy}
						onClick={() => void (disconnecting ? change({ enabled: false }) : connect())}
					>
						{action}
					</Button>
					{prompt && (
						<Button variant="ghost" disabled={busy} onClick={() => setTerminal(true)}>
							{t("Use Terminal instead")}
						</Button>
					)}
					{(connected || (issue?.saved && !disconnecting)) && (
						<Button variant="ghost" disabled={busy} onClick={() => void change({ enabled: false })}>
							{t("Disconnect Tailscale")}
						</Button>
					)}
				</div>
			</div>
			{issue?.saved && !disconnecting && (
				<p className="text-xs text-muted-foreground">
					{t("tome will retry the saved connection. Disconnect to stop retrying.")}
				</p>
			)}
			{progress === "checked" && connected && (
				<p role="status" className="text-xs text-muted-foreground">
					{t("Tailscale is running on this computer. Open tome on your phone to check the full connection.")}
				</p>
			)}
		</div>
	);
}
