import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DeviceWorkStatusSchema, type DeviceWorkDecision } from "@tome/shared";
import { useId } from "react";
import { Button } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { useLanguage } from "@/lib/language";

const endpoint = (channel: string) => `/api/channels/${encodeURIComponent(channel)}/device-work`;
const key = (channel?: string) => ["device-work", channel] as const;

export function useDeviceWork(channel?: string) {
	return useQuery({
		queryKey: key(channel),
		queryFn: channel ? ({ signal }) => requestData(DeviceWorkStatusSchema, endpoint(channel), { signal }) : skipToken,
		retry: false,
		gcTime: 0,
	});
}

const verbs = {
	install: "Install",
	update: "Update",
	enable: "Enable",
	disable: "Disable",
	remove: "Remove",
	rollback: "Restore",
} as const;

const progress = {
	queued: "Waiting for agents to finish",
	applying: "Applying…",
	applied: "Applied",
	cancelled: "Cancelled",
	changed: "The plugin or host state changed. Ask tome to check again.",
	rejected: "Couldn’t apply this change. Check plugin history in Settings.",
} as const;

export function DeviceWorkAccess({
	channel,
	access,
	busy,
}: {
	channel: string;
	access: ReturnType<typeof useDeviceWork>;
	busy: boolean;
}) {
	const { t, catalogueText } = useLanguage();
	const cache = useQueryClient();
	const description = useId();
	const update = useMutation({
		mutationFn: (choice: DeviceWorkDecision) =>
			requestData(DeviceWorkStatusSchema, endpoint(channel), { method: "POST", body: JSON.stringify(choice) }),
		onSuccess: async (data) => {
			const queryKey = key(channel);
			await cache.cancelQueries({ queryKey });
			cache.setQueryData(queryKey, data);
		},
		onSettled: () => cache.invalidateQueries({ queryKey: key(channel) }),
	});
	const status = access.data;
	const retry = access.isError && (
		<div role="alert" className="flex items-center justify-between gap-2">
			{t("Couldn’t check device access.")}
			<Button size="sm" variant="outline" onClick={() => void access.refetch()}>
				{t("Try again")}
			</Button>
		</div>
	);
	if (!status?.available) return retry;
	const recent = status.changes.filter((c, index) => index < 3 || c.state === "queued" || c.state === "applying");
	return (
		<fieldset className="min-w-0 space-y-2 border-t border-border pt-4" disabled={update.isPending}>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<h3 className="font-medium">{t("Work on this device")}</h3>
				<Button
					size="sm"
					variant={status.granted ? "outline" : "default"}
					aria-describedby={description}
					disabled={busy && !status.granted}
					onClick={() => update.mutate({ action: status.granted ? "revoke" : "grant" })}
				>
					{status.granted ? t("Revoke access") : t("Allow access")}
				</Button>
			</div>
			{retry}
			<div id={description} className="space-y-1.5 text-[13px] leading-5 text-muted-foreground">
				<p>
					{t(
						"This chat can inspect tome and change plugins without a code review. Plugins run with your permissions and can change the interface on all connected devices.",
					)}
				</p>
				<p>{t("tome asks before downloading a plugin from Git or npm.")}</p>
				<p>
					{t(
						"It can archive or restore other private chats in this profile and project. Deleting an archived chat needs your confirmation.",
					)}
				</p>
				<p>
					{status.granted
						? t("Sharing this chat or revoking access cancels queued changes. Installed plugins stay active.")
						: busy
							? t("Wait for this chat to finish to grant access.")
							: t("Access survives restarts. Sharing this chat ends access.")}
				</p>
			</div>
			{recent.map((change) => (
				<div key={change.id} className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
					<div className="min-w-0 flex-1 basis-32">
						<p className="font-medium [overflow-wrap:anywhere]">
							{t(verbs[change.action])} {change.plugin}
						</p>
						{change.required?.length ? (
							<div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
								{t("Required plugins")} ·{" "}
								{change.required.map(({ name, version }, index) => (
									<span key={name}>
										{index > 0 && ", "}
										<bdi dir="ltr">
											{name}@{version}
										</bdi>
									</span>
								))}
							</div>
						) : null}
						<p
							role="status"
							className={
								change.state === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"
							}
						>
							{change.state === "failed" && change.reason === "rejected" && change.detail
								? catalogueText(change.detail)
								: t(progress[change.state === "failed" ? change.reason : change.state])}
						</p>
					</div>
					{change.state === "queued" && (
						<Button
							size="sm"
							variant="ghost"
							aria-description={change.plugin}
							onClick={() => update.mutate({ action: "cancel", id: change.id })}
						>
							{t("Cancel change")}
						</Button>
					)}
				</div>
			))}
			{update.error && (
				<p className="text-sm text-destructive" role="alert">
					{update.error.message}
				</p>
			)}
		</fieldset>
	);
}
