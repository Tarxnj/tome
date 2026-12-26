import { useLabels } from "@/lib/language";
import { canUseApp, suggestedApp } from "@tome/shared";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/workspace-api";
import { Button, buttonVariants } from "@/components/ui/primitives";
import { cn } from "@/lib/class-names";
import type { ApprovalProps } from "../../approvals/web/approval-card";
import { useAppSignIn } from "./app-authentication";

export default function AppRequest({ approval, onDecide, className }: ApprovalProps) {
	const t = useLabels();

	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const { data, refetch } = useQuery({ queryKey: ["bootstrap"], queryFn: api.bootstrap, staleTime: Infinity });
	const apps = data?.apps ?? [];
	const login = useAppSignIn(apps, () => setError(null));
	const app = apps.find(({ id }) => id === approval.args.appId);
	const suggestion = suggestedApp(approval.args.suggest);
	const profile = data?.agents.find((a) => a.id === approval.args.profileId)?.name;
	const project = approval.agentId !== approval.args.profileId ? approval.agentName : undefined;
	const chat = data?.channels.find((channel) => channel.id === approval.channelId);
	const revoked = app && !canUseApp({ id: approval.agentId, ...(chat && { profileId: chat.profileId }) }, app);
	const ready = app && !revoked && app.status === "connected";
	const preparing = !!login.preparing;
	async function decide(action: "add" | "deny" | "resume") {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			if (action === "add") {
				await api.addRequestedApp(approval.id);
				await refetch({ throwOnError: true });
				return;
			}
			if (action === "deny" && !(await login.cancel())) return;
			await onDecide(approval.id, action === "resume" ? "allow_once" : "deny");
		} catch (error) {
			setError(error instanceof Error ? error.message : String(error));
		} finally {
			setBusy(false);
		}
	}
	const name = app?.name ?? suggestion?.name ?? "app";
	return (
		<section
			aria-label={t("Connect {name}", { name: name })}
			className={cn("rounded-2xl border border-border bg-card p-4 space-y-3 text-sm", className)}
		>
			<div>
				<p className="font-medium wrap-anywhere">
					{ready ? t("{name} connected", { name }) : t("Connect {name}", { name: name })}
				</p>
				<p className="mt-1 text-muted-foreground wrap-anywhere">{approval.reason}</p>
			</div>
			{suggestion && !app && (
				<div className="space-y-1.5 rounded-xl bg-muted/50 p-3 text-xs wrap-anywhere">
					<div className="font-medium">{suggestion.local ? t("On this computer") : "MCP server"}</div>
					<bdi dir="ltr" className="block font-mono select-text">
						{suggestion.url}
					</bdi>
					<p className="text-muted-foreground">
						{login.paired ? (
							t("Add this app on the host computer.")
						) : (
							<>
								<span className="block">
									{t("Profile:")}{" "}
									<strong className="font-medium text-foreground">{profile ?? t("Current profile")}</strong>
								</span>
								{project && (
									<span className="block">
										{t("Project:")} <strong className="font-medium text-foreground">{project}</strong>
									</span>
								)}
								{t("Only add servers you trust. This saves the app in Settings.")}
							</>
						)}
					</p>
				</div>
			)}
			{revoked ? (
				<p role="status" className="text-muted-foreground">
					{t("This chat no longer has access to the app.")}
				</p>
			) : (
				app && login.status(app)
			)}
			{error && (
				<p role="alert" className="text-destructive text-xs wrap-anywhere">
					{error}
				</p>
			)}
			<div className="flex flex-wrap items-center justify-end gap-2">
				<Button size="sm" variant="ghost" disabled={busy || preparing} onClick={() => decide("deny")}>
					{t("Decline")}
				</Button>
				{suggestion && !app ? (
					!login.paired && (
						<Button size="sm" disabled={busy || !data} onClick={() => decide("add")}>
							{busy ? t("Connecting…") : t("Add and connect")}
						</Button>
					)
				) : ready ? (
					<Button size="sm" disabled={busy} onClick={() => decide("resume")}>
						{t("Resume chat")}
					</Button>
				) : app && !revoked && app.signInRequired && app.clientSetup !== "required" ? (
					!login.active &&
					!login.paired && (
						<Button size="sm" disabled={busy || preparing} onClick={() => login.start(app)}>
							{preparing ? t("Preparing sign-in…") : t("Sign in")}
						</Button>
					)
				) : (
					<a className={buttonVariants({ size: "sm", variant: "outline" })} href="/apps">
						{t("Open Apps")}
					</a>
				)}
			</div>
		</section>
	);
}
