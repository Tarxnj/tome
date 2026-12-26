import { useLabels } from "@/lib/language";
import { useId, useState } from "react";
import type { RecoveryStatus } from "@tome/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/workspace-api";
import { formatBytes } from "@/lib/display-format";
import { Button, PageSection } from "@/components/ui/primitives";
import { RestoreBackup } from "./restore-backup";
import { FolderInput } from "../../workspace/web/folder-input";

const key = ["automatic-backups"];
export function AutomaticBackups() {
	const t = useLabels();

	const id = useId();
	const [editing, setEditing] = useState(false);
	const [directory, setDirectory] = useState("");
	const client = useQueryClient();
	const closeSetup = () => {
		setEditing(false);
		setDirectory("");
	};
	const state = useQuery({
		queryKey: key,
		queryFn: api.recoveryStatus,
		retry: false,
		refetchInterval: (query) => (query.state.data?.running ? 1000 : query.state.data?.enabled ? 30000 : false),
	});
	const change = useMutation({
		mutationFn: api.updateRecovery,
		onMutate: () => client.cancelQueries({ queryKey: key }),
		onError: async (error, action) => {
			await client.invalidateQueries({ queryKey: key });
			// A scheduled save can clear the same error without another button press.
			if (action.action === "save" && client.getQueryData<RecoveryStatus>(key)?.error === error.message)
				change.reset();
		},
		onSuccess: async (data) => {
			await client.cancelQueries({ queryKey: key });
			client.setQueryData(key, data);
			closeSetup();
		},
	});
	const data = state.data;
	const busy = change.isPending || data?.running;
	const checking = data?.checking || (change.isPending && change.variables.action === "verify");
	const revision = data?.revision;
	const requestError = change.error?.message ?? state.error?.message;
	const error = requestError ?? data?.error;
	const failure = error && (
		<p role="alert" className="break-words text-sm text-destructive">
			{error}
		</p>
	);
	return (
		<PageSection
			title={t("Automatic backups")}
			description={t(
				"Save chats, attachments and files inside tome to another drive every five minutes. Keep the last 48 revisions.",
			)}
		>
			{data?.enabled ? (
				<div className="grid min-w-0 gap-2">
					<p className="break-all text-sm">{data.directory}</p>
					<p className="text-sm text-muted-foreground" role="status">
						{checking
							? t("Verifying backup…")
							: busy
								? t("Backing up…")
								: data.createdAt
									? t("Saved revision {revision} on {date} · {bytes} of new data", {
											revision: String(data.revision),
											date: new Date(data.createdAt).toLocaleString(),
											bytes: formatBytes(data.bytesSent ?? 0),
										})
									: t("Waiting for a backup")}
					</p>
					{failure}
					{!!data.verifiedAt && !busy && !requestError && (
						<p className="text-sm text-muted-foreground" role="status">
							{t("Verified revision {revision} on {date}. All saved content was readable.", {
								revision: String(revision),
								date: new Date(data.verifiedAt).toLocaleString(),
							})}
						</p>
					)}
					{!!data.projectFolders?.length && (
						<details className="text-sm text-muted-foreground">
							<summary className="cursor-pointer font-medium text-foreground">
								{t("External projects to back up separately (")}
								{data.projectFolders.length})
							</summary>
							<p className="mt-2">
								{t(
									"Your chats are included. Save these folders separately. Choose their new locations during recovery.",
								)}
							</p>
							<ul className="mt-1 list-inside list-disc">
								{data.projectFolders.map((path) => (
									<li className="break-all" key={path}>
										{path}
									</li>
								))}
							</ul>
						</details>
					)}
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" disabled={busy} onClick={() => change.mutate({ action: "save" })}>
							{t("Back up now")}
						</Button>
						{revision !== undefined && (
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => change.mutate({ action: "verify", revision })}
							>
								{t("Verify backup")}
							</Button>
						)}
						<Button
							variant="ghost"
							disabled={change.isPending}
							onClick={() => change.mutate({ action: "disable" })}
						>
							{t("Turn off automatic backups")}
						</Button>
					</div>
				</div>
			) : editing ? (
				<div className="grid min-w-0 gap-3">
					<p className="text-sm text-muted-foreground" id={`${id}-help`}>
						{t(
							"Choose a private folder outside tome. Keep master.key and external projects separately. You need the key to recover your data. Reinstall project dependencies after recovery. Installed node_modules folders are skipped.",
						)}
					</p>
					<label className="text-sm font-medium" htmlFor={id}>
						{t("Backup folder")}
					</label>
					<FolderInput
						id={id}
						aria-describedby={`${id}-help`}
						value={directory}
						onChange={(path) => {
							setDirectory(path);
							change.reset();
						}}
					/>
					<div className="flex flex-wrap gap-2">
						<Button
							disabled={!directory.trim() || busy}
							onClick={() => change.mutate({ action: "enable", directory })}
						>
							{busy ? t("Backing up…") : t("Start automatic backups")}
						</Button>
						<Button
							variant="ghost"
							disabled={busy}
							onClick={() => {
								closeSetup();
								change.reset();
							}}
						>
							{t("Cancel")}
						</Button>
					</div>
				</div>
			) : data ? (
				<Button variant="outline" onClick={() => setEditing(true)}>
					{t("Set up automatic backups")}
				</Button>
			) : state.isPending ? (
				<p role="status">{t("Checking backup settings…")}</p>
			) : (
				<Button variant="outline" onClick={() => void state.refetch()}>
					{t("Retry")}
				</Button>
			)}
			{!data?.enabled && failure}
			<RestoreBackup />
		</PageSection>
	);
}
