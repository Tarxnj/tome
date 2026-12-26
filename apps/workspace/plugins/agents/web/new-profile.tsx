import { useLabels } from "@/lib/language";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/workspace-api";
import { Button, Input, Modal, Textarea } from "@/components/ui/primitives";
import { useWorkspaceScope } from "./workspace-scope";

export function NewProfile({ close, navigate }: { close: () => void; navigate: (path: string) => void }) {
	const t = useLabels();

	const [name, setName] = useState("");
	const [instructions, setInstructions] = useState("");
	const { select } = useWorkspaceScope();
	const cache = useQueryClient();
	const create = useMutation({
		mutationFn: () => api.createProfile({ name: name.trim(), instructions: instructions.trim() }),
		onSuccess: async (profile) => {
			await cache.invalidateQueries({ queryKey: ["bootstrap"] });
			select(profile.id);
			close();
			navigate(`/agent/${profile.id}`);
		},
	});
	return (
		<Modal
			title={t("New profile")}
			open
			onOpenChange={(open) => {
				if (!open && !create.isPending) close();
			}}
			maxWidth="max-w-md"
		>
			<form
				className="space-y-4"
				onSubmit={(event) => {
					event.preventDefault();
					if (name.trim() && !create.isPending) create.mutate();
				}}
			>
				<p className="text-sm text-muted-foreground">
					{t("Start with separate chats, memory and instructions. Choose a model, color and tools next.")}
				</p>
				<label htmlFor="profile-name" className="block text-sm">
					{t("Profile name")}
					<Input
						id="profile-name"
						className="mt-1.5"
						placeholder={t("Researcher")}
						required
						maxLength={80}
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
				</label>
				<label htmlFor="profile-instructions" className="block text-sm">
					{t("Instructions (optional)")}
					<Textarea
						id="profile-instructions"
						className="mt-1.5"
						placeholder={t("How should this profile work?")}
						maxLength={12000}
						rows={3}
						value={instructions}
						onChange={(e) => setInstructions(e.target.value)}
					/>
				</label>
				{create.isError && (
					<p role="alert" className="text-sm text-destructive">
						{create.error.message}
					</p>
				)}
				<div className="flex justify-end gap-2">
					<Button type="button" variant="ghost" disabled={create.isPending} onClick={close}>
						{t("Cancel")}
					</Button>
					<Button type="submit" disabled={!name.trim() || create.isPending}>
						{create.isPending ? t("Creating…") : t("Create profile")}
					</Button>
				</div>
			</form>
		</Modal>
	);
}
