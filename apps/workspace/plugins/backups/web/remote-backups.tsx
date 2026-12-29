import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
	RemoteBackupStatusSchema,
	type BackupSchedule,
	type RemoteBackupAction,
	type RemoteBackupConnection,
} from "@tome/shared";
import { Button, Input, PageSection } from "@/components/ui/primitives";
import { useLabels } from "@/lib/language";
import { requestData } from "@/lib/http-client";
import { SavedRevision } from "./saved-revision";
import { LocationKind, RemoteLocation, complete, emptyLocation } from "./remote-location";

const path = "/api/backups/remote";
const queryKey = ["remote-recovery"];
const defaults = { intervalMinutes: 15, keep: 48 };
function valid({ intervalMinutes, keep }: BackupSchedule) {
	return [keep, intervalMinutes].every((x) => Number.isInteger(x) && x > 0) && intervalMinutes <= 1440 && keep <= 1000;
}

export function RemoteBackups() {
	const id = useId();
	const t = useLabels();
	const client = useQueryClient();
	const [location, update] = useState<RemoteBackupConnection>();
	const [schedule, edit] = useState<BackupSchedule>();
	const [phrase, setPhrase] = useState("");
	const [again, setAgain] = useState("");
	const [pending, setPending] = useState<RemoteBackupAction["action"]>();
	const [error, report] = useState("");
	const state = useQuery({
		queryKey,
		queryFn: ({ signal }) => requestData(RemoteBackupStatusSchema, path, { signal }),
		retry: false,
		refetchInterval: ({ state }) => (state.data?.running ? 1000 : state.data?.enabled ? 30000 : false),
	});
	const data = state.data;
	const destination = data?.destination;
	const busy = !!(pending || data?.running);
	function clear() {
		update(undefined);
		edit(undefined);
		setPhrase("");
		setAgain("");
		report("");
	}
	async function change(action: RemoteBackupAction) {
		if (pending) return;
		setPending(action.action);
		report("");
		try {
			const result = await requestData(RemoteBackupStatusSchema, path, {
				method: "POST",
				body: JSON.stringify(action),
			});
			await client.cancelQueries({ queryKey });
			client.setQueryData(queryKey, result);
			clear();
		} catch (cause) {
			const next = await state.refetch();
			if (!next.data?.error || action.action !== "save")
				report(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setPending(undefined);
		}
	}
	const failure = error || state.error?.message || data?.error;
	return (
		<PageSection
			title={t("Remote backups")}
			description={t(
				"Save an encrypted copy in a private cloud folder or on another computer. Use Restore a workspace to recover it.",
			)}
		>
			{data?.enabled && destination && (
				<div className="grid min-w-0 gap-2">
					<p className="text-sm break-all">
						{destination.kind === "ssh" ? `${destination.machine} · ${destination.directory}` : destination.url}
					</p>
					<SavedRevision
						data={data}
						busy={busy}
						checking={pending === "verify"}
						error={!!(error || state.error)}
					/>
					{!schedule && data.schedule && (
						<>
							<p className="text-xs text-muted-foreground">
								{t("Every {minutes} min · Keep {count} revisions", {
									minutes: data.schedule.intervalMinutes,
									count: data.schedule.keep,
								})}
							</p>
							<div className="flex flex-wrap gap-2">
								<Button variant="outline" disabled={busy} onClick={() => void change({ action: "save" })}>
									{t("Back up now")}
								</Button>
								{data.revision !== undefined && (
									<Button
										variant="outline"
										disabled={busy}
										onClick={() =>
											data.revision && void change({ action: "verify", revision: data.revision })
										}
									>
										{t("Verify backup")}
									</Button>
								)}
								<Button variant="ghost" disabled={busy} onClick={() => edit(data.schedule)}>
									{t("Change schedule")}
								</Button>
								<Button variant="ghost" disabled={!!pending} onClick={() => void change({ action: "disable" })}>
									{t("Turn off remote backups")}
								</Button>
							</div>
						</>
					)}
				</div>
			)}
			{schedule ? (
				<fieldset disabled={busy} className="grid gap-3 text-sm min-w-0">
					{location && (
						<>
							<LocationKind
								kind={location.destination.kind}
								change={(kind) => {
									update(emptyLocation(kind));
									setPhrase("");
									setAgain("");
									report("");
								}}
							/>
							<p className="text-muted-foreground">
								{t(
									"Use a dedicated, private folder that already exists. Back up external project folders separately.",
								)}
							</p>
							<RemoteLocation location={location} update={update} />
							<label htmlFor={`${id}-phrase`} className="grid gap-1.5 font-medium">
								{t("Recovery passphrase")}
								<Input
									id={`${id}-phrase`}
									type="password"
									minLength={16}
									maxLength={1024}
									autoComplete="new-password"
									value={phrase}
									onChange={(e) => setPhrase(e.target.value)}
								/>
							</label>
							<label htmlFor={`${id}-repeat`} className="grid gap-1.5 font-medium">
								{t("Repeat passphrase")}
								<Input
									id={`${id}-repeat`}
									type="password"
									maxLength={1024}
									autoComplete="new-password"
									value={again}
									onChange={(e) => setAgain(e.target.value)}
								/>
							</label>
							<p className="text-muted-foreground">
								{t(
									"Use at least 16 characters. Save the passphrase offline. You need it to recover your files. Keep master.key separately to recover saved sign-ins.",
								)}
							</p>
							{again && phrase !== again && <p role="alert">{t("The passphrases do not match.")}</p>}
						</>
					)}
					<div className="grid gap-3 sm:grid-cols-2">
						<label htmlFor={`${id}-interval`} className="grid gap-1.5 font-medium">
							{t("Minutes between backups")}
							<Input
								id={`${id}-interval`}
								type="number"
								min={1}
								max={1440}
								value={schedule.intervalMinutes || ""}
								onChange={(e) => edit({ ...schedule, intervalMinutes: Number(e.target.value) })}
							/>
						</label>
						<label htmlFor={`${id}-keep`} className="grid gap-1.5 font-medium">
							{t("Revisions to keep")}
							<Input
								id={`${id}-keep`}
								type="number"
								min={1}
								max={1000}
								value={schedule.keep || ""}
								onChange={(e) => edit({ ...schedule, keep: Number(e.target.value) })}
							/>
						</label>
					</div>
					<p className="text-muted-foreground">
						{t(
							"After a successful save, tome verifies the latest revision before removing older revisions beyond this limit.",
						)}
					</p>
					<div className="flex flex-wrap gap-2">
						<Button
							disabled={
								!valid(schedule) ||
								(!!location && (!complete(location) || phrase.length < 16 || phrase !== again))
							}
							onClick={() =>
								void change(
									location
										? { action: "enable", schedule, connection: location, passphrase: phrase }
										: { action: "schedule", schedule },
								)
							}
						>
							{location ? (busy ? t("Backing up…") : t("Start remote backups")) : t("Save schedule")}
						</Button>
						<Button variant="ghost" onClick={clear}>
							{t("Cancel")}
						</Button>
					</div>
				</fieldset>
			) : data ? (
				!data.enabled && (
					<Button
						variant="outline"
						onClick={() => {
							update(emptyLocation());
							edit(defaults);
						}}
					>
						{t("Set up remote backups")}
					</Button>
				)
			) : state.isPending ? (
				<p role="status">{t("Checking backup settings…")}</p>
			) : (
				<Button variant="outline" onClick={() => void state.refetch()}>
					{t("Retry")}
				</Button>
			)}
			{failure && (
				<p role="alert" className="break-words text-sm text-destructive">
					{failure}
				</p>
			)}
		</PageSection>
	);
}
