import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { MachineList } from "@tome/shared";
import { useState } from "react";
import { requestJson } from "@/lib/http-client";
import { Button, Input } from "@/components/ui/primitives";

export function PortForwards({ targets }: { targets: MachineList }) {
	const cache = useQueryClient();
	const [machine, select] = useState("");
	const [port, enter] = useState("");
	const [name, setName] = useState("");
	const change = useMutation({
		mutationFn: ({ path, body, method }: { path: string; body?: object; method?: "PATCH" }) =>
			requestJson(path, { method: method ?? (body ? "POST" : "DELETE"), body: JSON.stringify(body) }),
		onSuccess: async (_, request) => {
			if (request.body && !request.method) {
				enter("");
				setName("");
			}
			await cache.invalidateQueries({ queryKey: ["machines"] });
		},
	});
	return (
		<section className="space-y-2">
			<h2 className="font-semibold">Remote machines</h2>
			<p className="text-xs text-muted-foreground">
				Connect to a remote service from this computer. Closing the host ends the connection.
			</p>
			<form
				className="flex flex-wrap items-center gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					change.mutate({
						path: "/api/machines",
						body: { machine: machine || targets.machines[0], port: Number(port), name },
					});
				}}
			>
				<select
					className="rounded-md border border-border bg-background p-2 text-sm"
					aria-label="Machine"
					value={machine || targets.machines[0]}
					onChange={(e) => select(e.target.value)}
				>
					{targets.machines.map((id) => (
						<option key={id}>{id}</option>
					))}
				</select>
				<Input
					className="w-28"
					aria-label="Remote port"
					placeholder="Port"
					required
					type="number"
					min={1}
					max={65535}
					value={port}
					onChange={(e) => enter(e.target.value)}
				/>
				<Input
					aria-label="Forward name"
					placeholder="Name (optional)"
					maxLength={40}
					className="w-40"
					value={name}
					onChange={(e) => setName(e.target.value)}
				/>
				<Button type="submit" disabled={change.isPending}>
					Forward port
				</Button>
			</form>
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
							const label = window.prompt("Forward name", item.name);
							if (label !== null && label !== item.name)
								change.mutate({
									path: `/api/machines?port=${item.port}`,
									body: { name: label },
									method: "PATCH",
								});
						}}
					>
						Rename
					</Button>
					<Button
						size="sm"
						variant="outline"
						disabled={change.isPending}
						onClick={() => change.mutate({ path: `/api/machines?port=${item.port}` })}
					>
						Close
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
