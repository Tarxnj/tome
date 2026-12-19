import { WorkspaceFoldersSchema } from "@tome/shared";
import { Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Input } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

type FolderInputProps = {
	id: string;
	value: string;
	onChange: (path: string) => void;
	name?: string;
	required?: boolean;
	placeholder?: string;
};

export function FolderInput({ onChange, ...input }: FolderInputProps) {
	const [open, setOpen] = useState(false);
	return (
		<div className="space-y-2">
			<div className="flex flex-col gap-2 min-[380px]:flex-row min-[380px]:items-center">
				<Input {...input} className="min-w-0" onChange={(e) => onChange(e.target.value)} />
				<Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
					Choose folder
				</Button>
			</div>
			{open && (
				<FolderBrowser
					onClose={(path) => {
						if (path) onChange(path);
						setOpen(false);
					}}
				/>
			)}
		</div>
	);
}

function FolderBrowser({ onClose }: { onClose: (path?: string) => void }) {
	const [root, setRoot] = useState("home");
	const [parts, setParts] = useState<string[]>([]);
	const query = new URLSearchParams({ root, path: parts.join("/") }).toString();
	const { data, error } = useQuery({
		queryKey: ["workspace-folders", query],
		queryFn: ({ signal }) => requestData(WorkspaceFoldersSchema, `/api/workspace-folders?${query}`, { signal }),
		retry: false,
		gcTime: 0,
	});
	return (
		<section aria-label="Folders on the host" className="space-y-2 rounded-xl border border-border bg-background p-3">
			<div className="flex flex-wrap gap-1">
				{["home", "workspaces"].map((r) => (
					<Button
						key={r}
						variant="outline"
						aria-pressed={root === r}
						onClick={() => {
							setRoot(r);
							setParts([]);
						}}
					>
						{r === "home" ? "Home folder" : "Workspaces"}
					</Button>
				))}
				{parts.length > 0 && (
					<Button variant="ghost" onClick={() => setParts(parts.slice(0, -1))}>
						Up one level
					</Button>
				)}
			</div>
			<p aria-live="polite" className="break-all text-xs text-muted-foreground">
				{error?.message ?? data?.directory ?? "Loading folders…"}
			</p>
			{data && (
				<div className="max-h-44 overflow-y-auto">
					{data.folders.length === 0 && <p className="text-sm text-muted-foreground">No subfolders</p>}
					{data.folders.map((folder) => (
						<button
							type="button"
							key={folder}
							className="flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-muted focus-visible:ring-2"
							onClick={() => setParts([...parts, folder])}
						>
							<HugeiconsIcon icon={Folder01Icon} size={16} className="shrink-0" />
							<span className="break-all">{folder}</span>
						</button>
					))}
				</div>
			)}
			<div className="flex justify-end gap-2">
				<Button variant="outline" onClick={() => onClose()}>
					Cancel
				</Button>
				<Button disabled={!data || parts.length === 0} onClick={() => onClose(data?.directory)}>
					Use this folder
				</Button>
			</div>
		</section>
	);
}
