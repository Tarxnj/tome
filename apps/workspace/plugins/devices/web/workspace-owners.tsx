import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { OwnerKeySchema, PairedDeviceSchema, WorkspaceOwnersSchema } from "@tome/shared";
import { Type } from "typebox";
import { requestData, requestJson } from "@/lib/http-client";
import { useLabels } from "@/lib/language";
import { Button, Input } from "@/components/ui/primitives";
import { CopyButton } from "@/components/copy-button";

const api = "/api/device-owners";
const Sessions = Type.Object({ devices: Type.Array(PairedDeviceSchema) });
type Issue = { name: string; workspace: "separate" | "shared"; id?: string };

export function WorkspaceOwnersPanel() {
	const t = useLabels();
	const cache = useQueryClient();
	const [label, setLabel] = useState("");
	const [shared, setShared] = useState(false);
	const [attention, review] = useState<Issue>();
	const [created, show] = useState<{ name: string; key: string }>();
	const [expanded, expand] = useState<string>();
	const [busy, setBusy] = useState(false);
	const [error, report] = useState("");
	const list = useQuery({
		queryKey: ["workspace-owners"],
		queryFn: () => requestData(WorkspaceOwnersSchema, api),
		refetchInterval: 15000,
	});
	const devices = useQuery({
		queryKey: ["workspace-owner-sessions", expanded],
		queryFn: () => requestData(Sessions, `${api}/${expanded}/sessions`),
		enabled: !!expanded,
		refetchInterval: expanded ? 5000 : false,
		retry: false,
	});
	async function change(work: () => Promise<void>) {
		if (busy) return;
		setBusy(true);
		report("");
		try {
			await work();
			await Promise.all([
				list.refetch(),
				cache.invalidateQueries({ queryKey: ["devices"] }),
				cache.invalidateQueries({ queryKey: ["machines"] }),
			]);
		} catch (reason) {
			report(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setBusy(false);
		}
	}
	async function issue({ name, id, workspace }: Issue) {
		const { key } = await requestData(OwnerKeySchema, id ? `${api}/${id}/rotate` : api, {
			method: "POST",
			body: JSON.stringify({ trusted: true, workspace, ...(!id && { name }) }),
		});
		show({ name, key });
		review(undefined);
		setLabel("");
		setShared(false);
		expand(undefined);
	}
	const origin = list.data?.origin;
	return (
		<div className="space-y-4 text-sm py-3">
			<p className="text-muted-foreground">
				{t("Owners can run commands as your computer account. Invite guests from a chat for limited access.")}
			</p>
			{origin ? (
				<div className="flex min-w-0 items-center gap-2">
					<code className="break-all select-text text-xs">{origin}</code>
					<CopyButton text={origin} label={t("Copy sign-in address")} compact />
				</div>
			) : (
				list.data && <p>{t("Enable private phone access first. Owners sign in at the same address.")}</p>
			)}
			{list.data?.owners.map((owner) => (
				<div key={owner.id} className="border-t pt-3 space-y-2">
					<div className="flex flex-wrap gap-2 items-center">
						<div className="grow basis-28 min-w-0">
							<p className="font-medium break-words">{owner.name}</p>
							<p className="text-xs text-muted-foreground">
								{owner.workspace === "shared" ? t("This workspace") : t("Separate workspace")} ·{" "}
								{!owner.enabled
									? t("Access paused")
									: owner.running
										? t("Workspace running")
										: t("Ready for sign-in")}
							</p>
						</div>
						{owner.enabled && (
							<Button
								size="sm"
								variant="outline"
								disabled={busy}
								aria-expanded={expanded === owner.id}
								onClick={() => expand(expanded === owner.id ? undefined : owner.id)}
							>
								{t("Signed-in devices")}
							</Button>
						)}
						<Button
							size="sm"
							variant="outline"
							disabled={busy || !origin || !!created}
							onClick={() => review(owner)}
						>
							{owner.enabled ? t("Replace key") : t("Restore access")}
						</Button>
						{owner.enabled && (
							<Button
								size="sm"
								variant="ghost"
								disabled={busy || !!created}
								onClick={() =>
									void change(async () => {
										await requestJson(`${api}/${owner.id}`, { method: "DELETE" });
										review(undefined);
										expand(undefined);
									})
								}
							>
								{t("Pause access")}
							</Button>
						)}
					</div>
					{owner.enabled && expanded === owner.id && (
						<div className="space-y-2 ps-3 border-s">
							{devices.error && <p role="alert">{devices.error.message}</p>}
							{devices.data?.devices.length === 0 && (
								<p className="text-muted-foreground">{t("No signed-in devices.")}</p>
							)}
							{devices.data?.devices.map((device) => (
								<div key={device.id} className="flex flex-wrap items-center gap-2 justify-between">
									<span className="break-all">{device.name}</span>
									<Button
										size="sm"
										variant="outline"
										disabled={busy}
										onClick={() =>
											void change(async () => {
												await requestJson(`${api}/${owner.id}/sessions/${device.id}`, { method: "DELETE" });
												await devices.refetch();
											})
										}
									>
										{t("Sign out device")}
									</Button>
								</div>
							))}
							<p className="text-xs text-muted-foreground">
								{t("Replacing the key or pausing access signs this person out on every device.")}
							</p>
						</div>
					)}
				</div>
			))}
			{created ? (
				<div className="space-y-2 rounded-lg border p-3">
					<p role="status">
						<b>{created.name}</b> · {t("Save this key now. It will only appear once.")}
					</p>
					<div className="flex items-center gap-2">
						<code className="break-all select-text text-xs" data-owner-key="">
							{created.key}
						</code>
						<CopyButton text={created.key} label={t("Copy owner key")} />
					</div>
					<p className="text-muted-foreground">
						{t(
							"Send the key privately. Open the address in a separate browser profile and choose Sign in with an owner key.",
						)}
					</p>
					<Button size="sm" variant="outline" onClick={() => show(undefined)}>
						{t("Hide key")}
					</Button>
				</div>
			) : attention ? (
				<div className="space-y-2 rounded-lg border p-3">
					<p className="font-semibold break-words">{attention.name}</p>
					<p>{t("Allow this person to run tools and access files as your computer account?")}</p>
					{attention.workspace === "shared" && (
						<p className="font-medium">
							{t("This person can read all chats, use connected accounts, approve actions and edit your files.")}
						</p>
					)}
					{attention.id && <p>{t("The previous key and all existing sign-ins will stop working.")}</p>}
					<div className="flex flex-wrap gap-2">
						<Button
							className="h-auto min-h-8 whitespace-normal"
							size="sm"
							disabled={busy || !origin}
							onClick={() => void change(() => issue(attention))}
						>
							{attention.workspace === "shared" ? t("Share workspace and issue key") : t("Trust and issue key")}
						</Button>
						<Button
							size="sm"
							variant="ghost"
							disabled={busy}
							onClick={() => {
								review(undefined);
								report("");
							}}
						>
							{t("Cancel")}
						</Button>
					</div>
				</div>
			) : (
				origin && (
					<form
						className="flex flex-wrap gap-2 items-center"
						onSubmit={(event) => {
							event.preventDefault();
							if (label.trim()) review({ name: label.trim(), workspace: shared ? "shared" : "separate" });
						}}
					>
						<select
							aria-label={t("Owner workspace")}
							className="min-w-0 max-w-full h-9 border bg-background px-2 text-sm rounded-md"
							value={shared ? "shared" : "separate"}
							onChange={(event) => setShared(event.target.value === "shared")}
						>
							<option value="separate">{t("Separate workspace")}</option>
							<option value="shared">{t("This workspace")}</option>
						</select>
						<Input
							className="min-w-0 flex-1 basis-36"
							value={label}
							maxLength={60}
							autoComplete="off"
							aria-label={t("Owner name")}
							placeholder={t("Owner name")}
							onChange={(event) => setLabel(event.target.value)}
						/>
						<Button type="submit" disabled={busy || !label.trim()}>
							{t("Add owner")}
						</Button>
					</form>
				)
			)}
			{(list.error || error) && (
				<p role="alert" className="text-destructive">
					{error || list.error?.message}
				</p>
			)}
		</div>
	);
}
