import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { Button, Modal, PageSection } from "@/components/ui/primitives";
import { api } from "@/lib/workspace-api";
import { useLabels } from "@/lib/language";
import type { KeyStorage } from "@tome/shared";

const queryKey = ["key-storage"];

export function CredentialStorage() {
	const t = useLabels();
	const client = useQueryClient();
	const [target, setTarget] = useState<KeyStorage>();
	const state = useQuery({ queryKey, queryFn: api.keyStorage });
	const change = useMutation({
		mutationFn: api.updateKeyStorage,
		onError: () => client.invalidateQueries({ queryKey }),
		onSuccess: async (value) => {
			await client.cancelQueries({ queryKey });
			client.setQueryData(queryKey, value);
			setTarget(undefined);
		},
	});
	const native = state.data?.storage === "keychain";
	const enable = target?.storage === "keychain";
	return (
		<PageSection
			title={t("Credential storage")}
			description={
				state.data
					? native
						? t("The system keychain holds the key that unlocks saved sign-ins on this computer.")
						: t("A private file on this computer holds the key that unlocks saved sign-ins.")
					: ""
			}
			action={
				state.data && (
					<Button
						size="sm"
						variant="outline"
						onClick={() => {
							change.reset();
							setTarget({ storage: native ? "file" : "keychain" });
						}}
					>
						{native ? t("Use private file") : t("Use system keychain")}
					</Button>
				)
			}
		>
			{state.error && (
				<p role="alert" className="text-sm text-destructive">
					{state.error.message}
				</p>
			)}
			{native && (
				<p role="status" className="text-xs text-muted-foreground">
					{t("For recovery, stop this host and save an offline copy of the key.")}{" "}
					<code className="break-words">tome keychain export &lt;{t("folder")}&gt;</code>
				</p>
			)}
			<Modal
				open={!!target}
				onOpenChange={(open) => {
					if (!open && !change.isPending) setTarget(undefined);
				}}
				title={enable ? t("Move the key into the system keychain?") : t("Move the key back to a private file?")}
				description={
					enable
						? t(
								"Your keychain must be unlocked when tome starts. Keep an offline copy of master.key before switching, especially on a computer that runs unattended.",
							)
						: t("The key will live beside the database. Anyone with a copy of both can read saved sign-ins.")
				}
			>
				{change.error && (
					<p role="alert" className="mb-3 text-sm text-destructive">
						{change.error.message}
					</p>
				)}
				<div className="flex justify-end gap-2">
					<Button variant="ghost" disabled={change.isPending} onClick={() => setTarget(undefined)}>
						{t("Cancel")}
					</Button>
					<Button
						disabled={change.isPending}
						onClick={() => {
							if (target) change.mutate(target);
						}}
					>
						{change.isPending ? t("Moving key…") : t("Move key")}
					</Button>
				</div>
			</Modal>
		</PageSection>
	);
}
