import { useLabels } from "@/lib/language";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { MachineList } from "@tome/shared";
import { useState } from "react";
import { requestJson } from "@/lib/http-client";
import { Button, Input } from "@/components/ui/primitives";

export function PortForwards({ targets }: { targets: MachineList }) {
	const t = useLabels();

	const cache = useQueryClient();
	const [machine, select] = useState("");
	const [port, enter] = useState("");
	const [name, setName] = useState("");
	const change = useMutation({
		mutationFn: async ({ path, body, method }: { path: string; body?: object; method?: "PATCH" }) => {
			const result = await requestJson(path, {
				method: method ?? (body ? "POST" : "DELETE"),
				body: JSON.stringify(body),
			});
			return typeof result === "object" && result !== null && "reused" in result && result.reused === true;
		},
		onSuccess: async (reused, request) => {
			if (!reused && request.body && !request.method) {
				enter("");
				setName("");
			}
			await cache.invalidateQueries({ queryKey: ["machines"] });
		},
	});
	return (
		<section className="space-y-2">
			<h2 className="font-semibold">{t("Remote machines")}</h2>
			<p className="text-xs text-muted-foreground">
				{t("Connect to a remote service from this computer. Closing the host ends the connection.")}
			</p>
			<form
				onChange={() => {
					if (change.isError || change.data) change.reset();
				}}
				onSubmit={(e) => {
					e.preventDefault();
					if (change.isPending) return;
					change.mutate({
						path: "/api/machines",
						body: { machine: machine || targets.machines[0], port: Number(port), name },
					});
				}}
			>
				<fieldset className="flex flex-wrap min-w-0 items-center gap-2" disabled={change.isPending}>
					<select
						className="rounded-md border border-border bg-background p-2 text-sm"
						aria-label={t("Machine")}
						value={machine || targets.machines[0]}
						onChange={(e) => select(e.target.value)}
					>
						{targets.machines.map((id) => (
							<option key={id}>{id}</option>
						))}
					</select>
					<Input
						className="w-28"
						aria-label={t("Remote port")}
						placeholder={t("Port")}
						required
						type="number"
						min={1}
						max={65535}
						value={port}
						onChange={(e) => enter(e.target.value)}
					/>
					<Input
						aria-label={t("Forward name")}
						placeholder={t("Name (optional)")}
						maxLength={40}
						className="w-40"
						value={name}
						onChange={(e) => setName(e.target.value)}
					/>
					<Button type="submit">{t("Forward port")}</Button>
				</fieldset>
			</form>
			{change.data && (
				<p role="status" className="text-sm text-muted-foreground">
					{t("This port is already forwarded. Use Rename to change its name.")}
				</p>
			)}
			{targets.forwards.map((item) => (
				<div key={item.port} className="flex flex-wrap items-center justify-between gap-2 text-sm">
					<div className="min-w-0 flex-1">
						{item.name && <p className="truncate font-medium">{item.name}</p>}
						<p className="break-words text-xs text-muted-foreground">
							{item.machine}:{item.remote} → <code className="select-all">127.0.0.1:{item.port}</code>
						</p>
					</div>
					<Button
						size="sm"
						variant="outline"
						disabled={change.isPending}
						onClick={() => {
							const label = window.prompt(t("Forward name"), item.name);
							if (label !== null && label !== item.name)
								change.mutate({
									path: `/api/machines?port=${item.port}`,
									body: { name: label },
									method: "PATCH",
								});
						}}
					>
						{t("Rename")}
					</Button>
					<Button
						size="sm"
						variant="outline"
						disabled={change.isPending}
						onClick={() => change.mutate({ path: `/api/machines?port=${item.port}` })}
					>
						{t("Close")}
					</Button>
				</div>
			))}
			{change.error && (
				<p role="alert" className="text-sm text-destructive">
					{change.error.message}
				</p>
			)}
		</section>
	);
}
