import { useLabels } from "@/lib/language";
import { useEffect, useId, useRef, useState } from "react";
import {
	RestoreHistorySchema,
	RestoreReviewSchema,
	RestoreResultSchema,
	type RestoreReview,
	type RestoreRequest,
} from "@tome/shared";
import { Button, Modal } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";
import { FolderInput } from "../../workspace/web/folder-input";

export function RestoreBackup() {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	return (
		<>
			<Button variant="ghost" onClick={() => setOpen(true)}>
				{t("Restore a workspace")}
			</Button>
			{open && <Recovery onClose={() => setOpen(false)} />}
		</>
	);
}

function Recovery({ onClose }: { onClose: () => void }) {
	const t = useLabels();

	const id = useId();
	const [directory, setDirectory] = useState("");
	const [keyDirectory, setKeyDirectory] = useState("");
	const [revisions, setRevisions] = useState<number[]>([]);
	const [revision, select] = useState(0);
	const [review, setReview] = useState<RestoreReview>();
	const [projects, setProjects] = useState<Record<string, string>>({});
	const [parent, setParent] = useState("");
	const [confirmed, confirm] = useState(false);
	const [saved, setSaved] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const current = useRef<AbortController | null>(null);
	useEffect(() => () => current.current?.abort(), []);
	const step = review ? 3 : revision ? 2 : 1;
	const ready = review
		? confirmed && parent.trim() && review.projectFolders.every((path) => projects[path]?.trim())
		: revision
			? keyDirectory.trim()
			: directory.trim();
	const action = review
		? t("Restore revision {revision}", { revision: String(revision) })
		: revision
			? t("Review backup")
			: t("Find backups");
	const progress = review
		? t("Restoring and checking files…")
		: revision
			? t("Reading the saved database…")
			: t("Finding backups…");
	const next = async () => {
		if (current.current || !ready) return;
		const request = new AbortController();
		current.current = request;
		setBusy(true);
		setError("");
		const path = "/api/backups/restore";
		const post = (data: RestoreRequest) => ({ method: "POST", signal: request.signal, body: JSON.stringify(data) });
		try {
			if (!revision) {
				const result = await requestData(RestoreHistorySchema, path, post({ action: "list", directory }));
				setRevisions(result.revisions);
				select(result.revisions[0] ?? 0);
			} else if (!review) {
				setReview(
					await requestData(
						RestoreReviewSchema,
						path,
						post({ action: "review", directory, keyDirectory, revision }),
					),
				);
				setProjects({});
				confirm(false);
			} else {
				const result = await requestData(
					RestoreResultSchema,
					path,
					post({
						action: "restore",
						directory,
						keyDirectory,
						revision,
						receipt: review.receipt,
						parent,
						projects,
						sourceStopped: true,
					}),
				);
				setSaved(result.directory);
			}
		} catch (cause) {
			if (!request.signal.aborted)
				setError(cause instanceof Error ? cause.message : t("Could not recover this workspace."));
		} finally {
			current.current = null;
			setBusy(false);
		}
	};
	const back = () => {
		setError("");
		if (review) setReview(undefined);
		else select(0);
	};
	const field = (key: string, label: string, value: string, onChange: (value: string) => void) => (
		<div key={key} className="grid min-w-0 gap-1.5">
			<label className="font-medium break-all" htmlFor={key}>
				{label}
			</label>
			<FolderInput
				id={key}
				value={value}
				onChange={(path) => {
					setError("");
					onChange(path);
				}}
			/>
		</div>
	);
	return (
		<Modal
			open
			title={t("Restore a workspace")}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			description={
				saved
					? t("Restored to a separate folder. This workspace is unchanged.")
					: t("Step {step} of 3 · {task}", {
							step,
							task: review ? t("Reconnect files") : revision ? t("Choose a revision") : t("Locate your backup"),
						})
			}
		>
			{saved ? (
				<div className="grid min-w-0 gap-4 text-sm">
					<code className="break-all rounded-lg bg-secondary p-3" role="status">
						{saved}
					</code>
					<p>
						{t(
							"Review pending actions and keep the original host off. Stop this host, then open the restored copy with the folder above.",
						)}
					</p>
					<code className="wrap-anywhere">tome --data-dir "&lt;folder&gt;" --open</code>
					<Button className="justify-self-end" onClick={onClose}>
						{t("Done")}
					</Button>
				</div>
			) : (
				<>
					<fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm">
						{review ? (
							<>
								<p>
									{t("Revision")} {revision} · {new Date(review.createdAt).toLocaleString()}
								</p>
								{field(id, t("Save the restored workspace in"), parent, setParent)}
								<p className="text-muted-foreground">
									{t("tome creates a private folder named")} <code>tome-restored-{revision}</code>{" "}
									{t("here. This workspace stays open.")}
								</p>
								{review.projectFolders.length > 0 && (
									<p>
										{t(
											"External projects are saved separately. Choose the copy of each project on this computer.",
										)}
									</p>
								)}
								{review.projectFolders.map((path, index) =>
									field(
										`${id}-${index}`,
										t("New folder for {path}", { path }),
										projects[path] ?? "",
										(value) => setProjects({ ...projects, [path]: value }),
									),
								)}
								<label className="flex items-start gap-2">
									<input
										className="mt-1 accent-foreground"
										type="checkbox"
										checked={confirmed}
										onChange={(event) => confirm(event.target.checked)}
									/>
									{t(
										"I stopped the original host and will keep it off. Running both copies can repeat actions.",
									)}
								</label>
							</>
						) : revision ? (
							<>
								<label className="grid gap-1.5 font-medium">
									{t("Saved revision")}
									<select
										className="w-full rounded-md border border-border bg-background p-2 text-sm"
										value={revision}
										onChange={(event) => {
											setError("");
											select(Number(event.target.value));
										}}
									>
										{revisions.map((item, i) => (
											<option key={item} value={item}>
												{t("Revision")} {item}
												{i === 0 ? ` · ${t("Latest")}` : ""}
											</option>
										))}
									</select>
								</label>
								{field(id, t("Folder with the original master.key"), keyDirectory, setKeyDirectory)}
								<p className="text-muted-foreground">
									{t(
										"Choose its private folder on this computer. Keep the key separate from the backup drive.",
									)}
								</p>
							</>
						) : (
							<>
								<p>
									{t("Choose the folder containing")} <code>tome-recovery</code>
									{t(". Have the original key and copies of any external projects ready.")}
								</p>
								{field(id, t("Backup folder"), directory, setDirectory)}
							</>
						)}
					</fieldset>
					{error && (
						<p role="alert" className="mt-3 break-words text-sm text-destructive">
							{error}
						</p>
					)}
					{busy && (
						<p role="status" className="mt-3 text-sm text-muted-foreground">
							{progress}
						</p>
					)}
					<div className="mt-5 flex flex-wrap items-center justify-end gap-2">
						<Button variant="ghost" onClick={onClose}>
							{t("Cancel")}
						</Button>
						{revision > 0 && (
							<Button variant="outline" disabled={busy} onClick={back}>
								{t("Back")}
							</Button>
						)}
						<Button disabled={!ready || busy} onClick={next}>
							{action}
						</Button>
					</div>
				</>
			)}
		</Modal>
	);
}
