import { useLanguage } from "@/lib/language";
import { useLayout } from "../../workspace/web/layout";
import { isPairedDevice } from "@/lib/session-token";
import { CredentialStorage } from "./credential-storage";
import { RemoteBackups } from "./remote-backups";
import { AutomaticBackups } from "./automatic-backups";
import { InstallationSettings } from "../../installation/web/installation-settings";
import type { BootstrapData } from "@tome/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { api } from "@/lib/workspace-api";
import { downloadAuthenticatedFile } from "@/lib/downloads";
import { formatBytes } from "@/lib/display-format";
import { Button, Modal, PageRows, PageSection } from "@/components/ui/primitives";

export function DataSettings() {
	const { administration } = useLayout();
	const { t, locale } = useLanguage();

	const cache = useQueryClient();
	const list = useQuery({ queryKey: ["backups"], queryFn: api.listBackups });
	const id = useId();
	const picker = useRef<HTMLInputElement>(null);
	const [file, setFile] = useState<File>();
	const [deleting, setDeleting] = useState<string>();
	const action = useMutation({ mutationFn: (run: () => Promise<string>) => run() });
	const create = async () => {
		const backup = await api.createBackup();
		await list.refetch();
		return backup.integrityOk ? t("Backup verified.") : t("Backup created without verification.");
	};
	const remove = async () => {
		if (!deleting) return "";
		await api.deleteBackup(deleting);
		await list.refetch();
		return t("Backup deleted.");
	};
	const download = (path: string, name: string) =>
		action.mutate(async () => {
			await downloadAuthenticatedFile(path, name);
			return t("Download started.");
		});
	const restore = async () => {
		if (!file) return "";
		if (file.size >= 28 * 1024 * 1024) throw new Error(t("Use the host CLI for archives of 28 MiB or larger."));
		let archive: unknown;
		try {
			archive = JSON.parse(await file.text());
		} catch {
			throw new Error(t("Choose a valid JSON archive."));
		}
		const result = await api.importArchive(archive);
		await cache.invalidateQueries();
		setFile(undefined);
		if (picker.current) picker.current.value = "";
		return t("Import complete. Added {conversations} conversations and {agents} agents.", {
			conversations: result.conversationsImported,
			agents: result.agentsImported,
		});
	};
	return (
		<>
			<h1 className="text-2xl font-semibold tracking-tight">{t("Data & Backup")}</h1>
			{action.error && (
				<p role="alert" className="text-sm text-destructive">
					{action.error.message}
				</p>
			)}
			{action.data && (
				<p role="status" className="text-sm">
					{action.data}
				</p>
			)}
			{!isPairedDevice() && <CredentialStorage />}
			{administration && (
				<>
					<AutomaticBackups />
					<RemoteBackups />
				</>
			)}
			<PageSection
				title={t("Database backups")}
				description={t(
					"Save a verified database copy with run records. Keep master.key, attachments and project files separately.",
				)}
			>
				<Button onClick={() => action.mutate(create)} disabled={action.isPending}>
					{t("Create backup")}
				</Button>
				{list.isPending ? (
					<p role="status">{t("Checking backups…")}</p>
				) : list.error ? (
					<p role="alert">{list.error.message}</p>
				) : !list.data?.length ? (
					<p className="text-sm text-muted-foreground">{t("No backups yet.")}</p>
				) : (
					<PageRows>
						{list.data.map((item) => (
							<div key={item.filename} className="flex flex-wrap items-center justify-between gap-2 p-4">
								<div className="text-sm" title={item.filename}>
									{new Date(item.createdAt).toLocaleString(locale)}
									<p className="text-xs text-muted-foreground">{formatBytes(item.bytes)}</p>
								</div>
								<div className="flex gap-2">
									<Button
										aria-label={t("Download backup")}
										aria-description={item.filename}
										disabled={action.isPending}
										size="sm"
										variant="outline"
										onClick={() =>
											download(`/api/backups/${encodeURIComponent(item.filename)}`, item.filename)
										}
									>
										{t("Download")}
									</Button>
									<Button
										aria-label={t("Delete backup")}
										aria-description={item.filename}
										disabled={action.isPending}
										size="sm"
										variant="destructive"
										onClick={() => setDeleting(item.filename)}
									>
										{t("Delete")}
									</Button>
								</div>
							</div>
						))}
					</PageRows>
				)}
			</PageSection>
			<PageSection
				title={t("Workspace archive")}
				description={t(
					"Move conversations, agents, tools and skills as JSON. Store exports privately. Only import files you trust.",
				)}
			>
				<p className="text-sm">
					{t("Imported chats are history only. Runs and pending approvals stay on the original host.")}
				</p>
				<Button
					variant="outline"
					disabled={action.isPending}
					onClick={() => download("/api/export", "tome-export.json")}
				>
					{t("Export JSON")}
				</Button>
				<div className="grid gap-2 rounded-xl border border-border p-4">
					<label htmlFor={id} className="font-medium text-sm">
						{t("Choose JSON archive")}
					</label>
					<input
						id={id}
						ref={picker}
						type="file"
						accept=".json,application/json"
						className="w-full min-w-0 text-sm file:me-2 file:cursor-pointer file:rounded-md file:bg-secondary file:p-2"
						disabled={action.isPending}
						onChange={(event) => {
							setFile(event.target.files?.[0]);
							action.reset();
						}}
					/>
					{file && (
						<p className="break-all text-sm text-muted-foreground">
							{t("Merge {file} into this workspace, including saved tools and skills.", { file: file.name })}
						</p>
					)}
					<Button
						className="w-fit"
						variant="outline"
						disabled={!file || action.isPending}
						onClick={() => action.mutate(restore)}
					>
						{t("Import archive")}
					</Button>
				</div>
			</PageSection>
			{cache.getQueryData<BootstrapData>(["bootstrap"])?.managedInstallation && <InstallationSettings />}
			<Modal
				title={t("Delete this backup?")}
				open={Boolean(deleting)}
				onOpenChange={(open) => {
					if (!open) setDeleting(undefined);
				}}
				description={t("This removes the selected snapshot from the host. The current workspace stays intact.")}
			>
				<p className="mb-4 text-sm break-all">{deleting}</p>
				<div className="flex flex-wrap justify-end gap-2">
					<Button variant="ghost" onClick={() => setDeleting(undefined)}>
						{t("Cancel")}
					</Button>
					<Button
						variant="destructive"
						onClick={() => {
							setDeleting(undefined);
							action.mutate(remove);
						}}
					>
						{t("Delete backup")}
					</Button>
				</div>
			</Modal>
		</>
	);
}
