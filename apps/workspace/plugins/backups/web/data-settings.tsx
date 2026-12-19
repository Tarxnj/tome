import { InstallationSettings } from "../../installation/web/installation-settings";
import type { BootstrapData } from "@tome/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { api } from "@/lib/workspace-api";
import { downloadAuthenticatedFile } from "@/lib/downloads";
import { formatBytes } from "@/lib/display-format";
import { Button, Modal, PageRows, PageSection } from "@/components/ui/primitives";

export function DataSettings() {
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
		return backup.integrityOk ? "Backup verified." : "Backup created without verification.";
	};
	const remove = async () => {
		if (!deleting) return "";
		await api.deleteBackup(deleting);
		await list.refetch();
		return "Backup deleted.";
	};
	const download = (path: string, name: string) =>
		action.mutate(async () => {
			await downloadAuthenticatedFile(path, name);
			return "Download started.";
		});
	const restore = async () => {
		if (!file) return "";
		if (file.size >= 28 * 1024 * 1024) throw new Error("Use the host CLI for archives of 28 MiB or larger.");
		let archive: unknown;
		try {
			archive = JSON.parse(await file.text());
		} catch {
			throw new Error("Choose a valid JSON archive.");
		}
		const result = await api.importArchive(archive);
		await cache.invalidateQueries();
		setFile(undefined);
		if (picker.current) picker.current.value = "";
		return `Import complete. Added ${result.conversationsImported} conversations and ${result.agentsImported} agents.`;
	};
	return (
		<>
			<h1 className="text-2xl font-semibold tracking-tight">Data &amp; Backup</h1>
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
			<PageSection
				title="Database backups"
				description="Save a verified copy of the host database. Back up the master key, attachments and workspace files separately."
			>
				<Button onClick={() => action.mutate(create)} disabled={action.isPending}>
					Create backup
				</Button>
				{list.isPending ? (
					<p role="status">Checking backups…</p>
				) : list.error ? (
					<p role="alert">{list.error.message}</p>
				) : !list.data?.length ? (
					<p className="text-sm text-muted-foreground">No backups yet.</p>
				) : (
					<PageRows>
						{list.data.map((item) => (
							<div key={item.filename} className="flex flex-wrap items-center justify-between gap-2 p-4">
								<div className="text-sm" title={item.filename}>
									{new Date(item.createdAt).toLocaleString()}
									<p className="text-xs text-muted-foreground">{formatBytes(item.bytes)}</p>
								</div>
								<div className="flex gap-2">
									<Button
										aria-label="Download backup"
										disabled={action.isPending}
										size="sm"
										variant="outline"
										onClick={() =>
											download(`/api/backups/${encodeURIComponent(item.filename)}`, item.filename)
										}
									>
										Download
									</Button>
									<Button
										aria-label="Delete backup"
										disabled={action.isPending}
										size="sm"
										variant="destructive"
										onClick={() => setDeleting(item.filename)}
									>
										Delete
									</Button>
								</div>
							</div>
						))}
					</PageRows>
				)}
			</PageSection>
			<PageSection
				title="Workspace archive"
				description="Move conversations, agents, tools and skills as JSON. Store exports privately. Only import files you trust."
			>
				<Button
					variant="outline"
					disabled={action.isPending}
					onClick={() => download("/api/export", "tome-export.json")}
				>
					Export JSON
				</Button>
				<div className="grid gap-2 rounded-xl border border-border p-4">
					<label htmlFor={id} className="font-medium text-sm">
						Choose JSON archive
					</label>
					<input
						id={id}
						ref={picker}
						type="file"
						accept=".json,application/json"
						className="w-full min-w-0 text-sm file:mr-2 file:cursor-pointer file:rounded-md file:bg-secondary file:p-2"
						disabled={action.isPending}
						onChange={(event) => {
							setFile(event.target.files?.[0]);
							action.reset();
						}}
					/>
					{file && (
						<p className="break-all text-sm text-muted-foreground">
							Merge {file.name} into this workspace, including saved tools and skills.
						</p>
					)}
					<Button
						className="w-fit"
						variant="outline"
						disabled={!file || action.isPending}
						onClick={() => action.mutate(restore)}
					>
						Import archive
					</Button>
				</div>
			</PageSection>
			{cache.getQueryData<BootstrapData>(["bootstrap"])?.managedInstallation && <InstallationSettings />}
			<Modal
				title="Delete this backup?"
				open={Boolean(deleting)}
				onOpenChange={(open) => {
					if (!open) setDeleting(undefined);
				}}
				description="This removes the selected snapshot from the host. The current workspace stays intact."
			>
				<p className="mb-4 text-sm break-all">{deleting}</p>
				<div className="flex flex-wrap justify-end gap-2">
					<Button variant="ghost" onClick={() => setDeleting(undefined)}>
						Cancel
					</Button>
					<Button
						variant="destructive"
						onClick={() => {
							setDeleting(undefined);
							action.mutate(remove);
						}}
					>
						Delete backup
					</Button>
				</div>
			</Modal>
		</>
	);
}
