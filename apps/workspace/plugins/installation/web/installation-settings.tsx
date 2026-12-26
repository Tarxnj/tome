import { useLabels } from "@/lib/language";
import { Type } from "typebox";
import { maintenance, MaintenanceSchema, type MaintenanceAction, trySchema } from "@tome/shared";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { requestData } from "@/lib/http-client";
import { Button } from "@/components/ui/primitives";

export function InstallationSettings() {
	const t = useLabels();

	const [choice, choose] = useState<MaintenanceAction>("restart");
	const request = useMutation({
		mutationFn: () =>
			requestData(
				Type.Object({ message: Type.String(), restarting: Type.Optional(Type.Boolean()) }),
				"/api/installation",
				{
					method: "POST",
					body: JSON.stringify({ action: choice }),
				},
			),
		retry: false,
		onSuccess(result) {
			if (result.restarting)
				window.addEventListener("tome:reconnected", () => window.location.reload(), { once: true });
		},
	});
	const busy = request.isPending || request.data?.restarting !== undefined;
	return (
		<details className="rounded-xl border border-border p-4">
			<summary className="cursor-pointer font-medium text-sm">{t("Manage installation")}</summary>
			<div className="mt-4 space-y-3">
				<select
					aria-label={t("Installation action")}
					disabled={busy}
					className="w-full rounded-md border border-border bg-background p-2 text-sm"
					value={choice}
					onChange={(event) => {
						const parsed = trySchema(MaintenanceSchema, { action: event.target.value });
						if (parsed.success) {
							choose(parsed.data.action);
							request.reset();
						}
					}}
				>
					{Object.entries(maintenance).map(([action, item]) => (
						<option key={action} value={action}>
							{t(item.title)}
						</option>
					))}
				</select>
				<p className="text-sm">{t(maintenance[choice].detail)}</p>
				<p className="text-xs text-muted-foreground">
					{t(
						"Finish active work first. Confirm in the terminal where you started tome. Confirmation closes the host and disconnects other devices.",
					)}
				</p>
				<Button disabled={busy} variant="outline" onClick={() => request.mutate()}>
					{t("Review in terminal")}
				</Button>
				{request.isPending && <p role="status">{t("Waiting for confirmation on the host…")}</p>}
				{request.error && <p role="alert">{request.error.message}</p>}
				{request.data && <p role="status">{request.data.message}</p>}
			</div>
		</details>
	);
}
