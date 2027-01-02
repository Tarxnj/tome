import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	SourceUpdateStatusSchema,
	type SourceUpdateAction,
	type SourceUpdateStatus,
	type BootstrapData,
} from "@tome/shared";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Button, Modal, PageRows, PageSection } from "@/components/ui/primitives";
import { draftKey, tabStorage } from "@/lib/device-preferences";
import { requestData } from "@/lib/http-client";
import { useLabels } from "@/lib/language";
import { isPairedDevice } from "@/lib/session-token";

const key = ["installation-updates"];
export const HasUnsentDraft = createContext<() => boolean>(() => false);
function request(action: SourceUpdateAction, signal?: AbortSignal) {
	return requestData(SourceUpdateStatusSchema, "/api/installation/updates", {
		method: "POST",
		body: JSON.stringify(action),
		...(signal && { signal }),
	});
}

function installing(status?: SourceUpdateStatus) {
	return status?.state === "fetching" || status?.state === "building" || status?.state === "waiting";
}

function updating(status?: SourceUpdateStatus) {
	return installing(status) || status?.state === "restarting";
}

function useUpdates() {
	const cache = useQueryClient();
	return useQuery({
		queryKey: key,
		enabled: !isPairedDevice() && !!cache.getQueryData<BootstrapData>(["bootstrap"])?.sourceUpdates,
		queryFn: ({ signal }) => request({ action: "poll" }, signal),
		staleTime: 30_000,
		refetchInterval: ({ state: { data } }) =>
			updating(data) || data?.state === "checking" ? 1000 : 6 * 60 * 60 * 1000,
		retry: false,
	});
}

export function useUpdateNotice() {
	const t = useLabels();
	const { data } = useUpdates();
	const pending = updating(data);
	const target = useRef<string | null>(null);
	useEffect(() => {
		if (!data || !("installed" in data)) return;
		if (target.current === data.installed) window.location.reload();
		target.current = pending ? data.latest : null;
	}, [pending, data]);
	if (data?.state === "available") return t("Update available");
	if (pending) return t("Updating tome…");
	return null;
}

export function SourceUpdateSettings() {
	const t = useLabels();
	const cache = useQueryClient();
	const { data, isError } = useUpdates();
	const hasHomeDraft = useContext(HasUnsentDraft);
	const [confirm, setConfirm] = useState<string>();
	const change = useMutation({
		mutationFn: (action: SourceUpdateAction) => request(action),
		onMutate: () => cache.cancelQueries({ queryKey: key }),
		onSuccess: (status) => cache.setQueryData(key, status),
		onError: () => cache.invalidateQueries({ queryKey: key }),
		retry: false,
	});
	const reconnecting = (installing(data) && isError) || data?.state === "restarting";
	function message() {
		if (reconnecting) return t("Restarting tome…");
		if (change.isError || isError) return t("Could not reach the host. Try again.");
		if (data?.state === "failed") {
			switch (data.reason) {
				case "check":
					return t("Could not check GitHub. Check your connection and Git installation.");
				case "changed":
					return t("The commit changed. Check for updates again.");
				case "install":
					return t("Update failed. Your current version is still active.");
				case "restart":
					return t("Update installed. Reopen tome to finish.");
			}
		}
		switch (data?.state) {
			case "current":
				return t("tome is up to date.");
			case "available":
				return t("Update available");
			case "waiting":
				return t("Waiting for active work and approvals to finish…");
			case "fetching":
				return t("Downloading update…");
			case "building":
				return t("Building tome and checking startup…");
			default:
				return t("Checking for updates…");
		}
	}
	const error = !reconnecting && (change.isError || isError || data?.state === "failed");
	return (
		<PageSection title={t("Software update")}>
			<PageRows>
				<div className="flex flex-wrap items-center justify-between gap-3 p-4">
					<div className="min-w-0 flex-1 basis-56 space-y-1">
						<p
							role={error ? "alert" : "status"}
							className={error ? "text-sm text-destructive" : "text-sm font-medium"}
						>
							{message()}
						</p>
						{data && "repository" in data && (
							<div dir="ltr" className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
								<code>{data.installed.slice(0, 8)}</code>
								{data.latest !== data.installed && <span aria-hidden="true">→</span>}
								<a
									className="break-all underline underline-offset-2 hover:text-foreground"
									target="_blank"
									rel="noreferrer"
									href={
										data.repository.replace(/\.git$/, "") +
										(data.latest === data.installed
											? `/commit/${data.installed}`
											: `/compare/${data.installed}...${data.latest}`)
									}
								>
									{data.repository
										.split("/")
										.slice(-2)
										.join("/")
										.replace(/\.git$/, "")}{" "}
									· main{data.latest !== data.installed && <code> {data.latest.slice(0, 8)}</code>}
								</a>
							</div>
						)}
						{data?.state === "failed" && data.log && <code className="block break-all text-xs">{data.log}</code>}
					</div>
					{!reconnecting &&
						(installing(data) ? (
							<Button
								variant="outline"
								disabled={change.isPending}
								onClick={() => change.mutate({ action: "cancel" })}
							>
								{t("Cancel update")}
							</Button>
						) : (
							<div className="flex flex-wrap gap-2">
								<Button
									variant="outline"
									disabled={change.isPending || data?.state === "checking"}
									onClick={() => change.mutate({ action: "check" })}
								>
									{t("Check for updates")}
								</Button>
								{data?.state === "available" && (
									<Button
										disabled={change.isPending || isError}
										onClick={() => {
											const chats = cache.getQueryData<BootstrapData>(["bootstrap"])?.channels;
											if (hasHomeDraft() || chats?.some((chat) => tabStorage.read(draftKey(chat.id))))
												setConfirm(data.latest);
											else change.mutate({ action: "install", commit: data.latest });
										}}
									>
										{t("Update and restart")}
									</Button>
								)}
							</div>
						))}
					{(data?.state === "available" || installing(data)) && (
						<p className="basis-full text-xs text-muted-foreground">
							{t(
								"Keep tome open. The build can take several minutes. Restarting briefly disconnects other devices.",
							)}
						</p>
					)}
				</div>
			</PageRows>
			<Modal
				open={!!confirm}
				title={t("Restart with unsent drafts?")}
				description={t("Restarting closes this window. Copy or send your drafts first to keep them.")}
				onOpenChange={(open) => {
					if (!open) setConfirm(undefined);
				}}
			>
				<div className="flex flex-wrap justify-end gap-2">
					<Button variant="outline" onClick={() => setConfirm(undefined)}>
						{t("Cancel")}
					</Button>
					<Button
						disabled={change.isPending || isError || data?.state !== "available" || data.latest !== confirm}
						onClick={() => {
							if (confirm) change.mutate({ action: "install", commit: confirm });
							setConfirm(undefined);
						}}
					>
						{t("Update and restart")}
					</Button>
				</div>
			</Modal>
		</PageSection>
	);
}
