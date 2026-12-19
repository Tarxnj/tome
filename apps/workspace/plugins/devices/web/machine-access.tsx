import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ProjectRules } from "../../projects/web/project-access";
import { canReadChats, type MachineStatus, type MachineGrants } from "@tome/shared";
import { successResponse } from "@/lib/http-client";
import { api } from "@/lib/workspace-api";
import { Button } from "@/components/ui/primitives";
import { request } from "./machine-network";

export function MachineAccess({ machine }: { machine: MachineStatus }) {
	const cache = useQueryClient();
	const [open, setOpen] = useState(false);
	const [draft, setDraft] = useState<{ grants: MachineGrants; revision: number }>();
	const grant = draft?.grants ?? machine.grants;
	const readable = canReadChats(grant);
	const channels = useQuery({
		queryKey: ["transfer-chats"],
		queryFn: api.listChannels,
		enabled: open && grant.chats !== "all",
		refetchInterval: 10000,
		staleTime: 0,
		gcTime: 0,
	});
	const save = useMutation({
		mutationFn: (grants: MachineGrants) =>
			request(successResponse, {
				action: "access",
				machine: machine.id,
				accessId: machine.accessId,
				revision: draft?.revision ?? machine.revision,
				grants,
			}),
		onError: () => cache.invalidateQueries({ queryKey: ["owner-machines"] }),
		onSuccess: async () => {
			await cache.invalidateQueries({ queryKey: ["owner-machines"] });
			setDraft(undefined);
		},
		retry: false,
	});
	function edit(change: Partial<MachineGrants>) {
		save.reset();
		const next = { ...grant, ...change };
		if (!canReadChats(next)) next.reply = false;
		setDraft({ grants: next, revision: draft?.revision ?? machine.revision });
	}
	return (
		<details
			className="rounded-xl border border-border px-3 py-2"
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary className="cursor-pointer font-medium">Access to this host</summary>
			<fieldset disabled={save.isPending} className="mt-3 grid min-w-0 gap-2 text-sm">
				<p className="[overflow-wrap:anywhere] text-xs text-muted-foreground">
					Choose what {machine.id} can do here. Tasks and replies can use the agent’s files and commands. The
					linked computer can read chats it starts or transfers while that permission is on.
				</p>
				<label>
					<input type="checkbox" checked={grant.run} onChange={(e) => edit({ run: e.target.checked })} /> Start
					tasks
				</label>
				<label>
					<input type="checkbox" checked={grant.imports} onChange={(e) => edit({ imports: e.target.checked })} />{" "}
					Transfer Git projects here
				</label>
				<label>
					<input
						type="checkbox"
						checked={grant.chats === "all"}
						onChange={(e) => edit({ chats: e.target.checked ? "all" : [] })}
					/>{" "}
					Read all user chats
				</label>
				{grant.chats !== "all" && open && (
					<fieldset aria-label="Select local chats" className="max-h-40 space-y-1 overflow-y-auto pl-4 text-xs">
						{channels.isError && <p role="alert">Could not load local chats.</p>}
						{channels.data
							?.filter((c) => c.startedBy === "user")
							.map((c) => {
								const selected = grant.chats === "all" ? [] : grant.chats;
								return (
									<label className="block break-words" key={c.id}>
										<input
											type="checkbox"
											checked={selected.includes(c.id)}
											onChange={(e) =>
												edit({
													chats: e.target.checked
														? [...selected, c.id]
														: selected.filter((id) => id !== c.id),
												})
											}
										/>{" "}
										{c.summary || c.opening || c.name}
									</label>
								);
							})}
					</fieldset>
				)}
				<ProjectRules
					label="Read chats"
					{...(grant.projects !== undefined && { rules: grant.projects })}
					change={(projects) => edit({ projects })}
				/>
				<label>
					<input
						type="checkbox"
						disabled={!readable}
						checked={grant.reply}
						onChange={(e) => edit({ reply: e.target.checked })}
					/>{" "}
					Reply to accessible chats
				</label>
				<div className="flex flex-wrap gap-2">
					<Button disabled={!draft} onClick={() => save.mutate(grant)}>
						Save access
					</Button>
					{(canReadChats(machine.grants) || !!Object.keys(machine.grants.projects ?? {}).length) && (
						<Button
							variant="outline"
							onClick={() => save.mutate({ chats: [], run: false, imports: false, reply: false })}
						>
							Revoke access
						</Button>
					)}
				</div>
				{draft && draft.revision !== machine.revision && !save.isPending && (
					<Button
						variant="outline"
						onClick={() => {
							setDraft(undefined);
							save.reset();
						}}
					>
						Load current access
					</Button>
				)}
				{save.error && <p role="alert">{save.error.message}</p>}
				{save.isSuccess && <p role="status">Access saved.</p>}
			</fieldset>
		</details>
	);
}
