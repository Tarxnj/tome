import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { OwnerKeySchema, PairedDeviceSchema, WorkspaceOwnersSchema } from "@tome/shared";
import { Type } from "typebox";
import { requestData, requestJson } from "@/lib/http-client";
import { useLabels } from "@/lib/language";
import { Button, Input } from "@/components/ui/primitives";
import { CopyButton } from "@/components/copy-button";

const api = "/api/device-owners";
const Sessions = Type.Object({ devices: Type.Array(PairedDeviceSchema) });
type Issue = { name: string; id?: string };

export function WorkspaceOwnersPanel() {
	const t = useLabels();
	const [label, setLabel] = useState("");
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
			await list.refetch();
		} catch (reason) {
			report(reason instanceof Error ? reason.message : String(reason));
		} finally {
			setBusy(false);
		}
	}
	async function issue({ name, id }: Issue) {
		const { key } = await requestData(OwnerKeySchema, id ? `${api}/${id}/rotate` : api, {
			method: "POST",
			body: JSON.stringify({ trusted: true, ...(!id && { name }) }),
		});
		show({ name, key });
		review(undefined);
		setLabel("");
		expand(undefined);
	}
	const origin = list.data?.origin;
	return (
		<div className="space-y-4 text-sm">
			<p className="text-muted-foreground">
				{t(
					"Owners keep separate chats, settings and AI sign-ins. They can run commands as your computer account. Invite guests from a chat for limited access.",
				)}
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
								{t(
									"Replace the key to sign out every device and prevent reuse. Pausing also stops this workspace and keeps its data.",
								)}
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
					<p>
						{t("Allow this person to run tools and access files as your computer account?")}{" "}
						<b className="break-all">{attention.name}</b>
					</p>
					{attention.id && <p>{t("The previous key and all existing sign-ins will stop working.")}</p>}
					<div className="flex flex-wrap gap-2">
						<Button size="sm" disabled={busy || !origin} onClick={() => void change(() => issue(attention))}>
							{t("Trust and issue key")}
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
							if (label.trim()) review({ name: label.trim() });
						}}
					>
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
