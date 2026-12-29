import { useLabels } from "@/lib/language";
import { WorkspaceFoldersSchema } from "@tome/shared";
import { Folder01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button, Input } from "@/components/ui/primitives";
import { requestData } from "@/lib/http-client";

type FolderInputProps = {
	"aria-invalid"?: boolean;
	"aria-describedby"?: string | undefined;
	id: string;
	value: string;
	onChange: (path: string) => void;
	name?: string;
	required?: boolean;
	placeholder?: string;
};

export function FolderInput({ onChange, ...input }: FolderInputProps) {
	const t = useLabels();

	const [open, setOpen] = useState(false);
	const trigger = useRef<HTMLButtonElement>(null);
	return (
		<div className="space-y-2">
			<div className="flex flex-col gap-2 min-[380px]:flex-row min-[380px]:items-center">
				<Input {...input} className="min-w-0" onChange={(e) => onChange(e.target.value)} />
				<Button ref={trigger} variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
					{t("Choose folder")}
				</Button>
			</div>
			{open && (
				<FolderBrowser
					onClose={(path) => {
						if (path) onChange(path);
						setOpen(false);
						trigger.current?.focus();
					}}
				/>
			)}
		</div>
	);
}

function FolderBrowser({ onClose }: { onClose: (path?: string) => void }) {
	const t = useLabels();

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
		<section
			aria-label={t("Folders on the host")}
			className="space-y-2 rounded-xl border border-border bg-background p-3"
		>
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
						{r === "home" ? t("Home folder") : t("Workspaces")}
					</Button>
				))}
				{parts.length > 0 && (
					<Button variant="ghost" onClick={() => setParts(parts.slice(0, -1))}>
						{t("Up one level")}
					</Button>
				)}
			</div>
			<p aria-live="polite" className="break-all text-xs text-muted-foreground">
				{error?.message ?? data?.directory ?? t("Loading folders…")}
			</p>
			{data && (
				<div className="max-h-44 overflow-y-auto">
					{data.folders.length === 0 && <p className="text-sm text-muted-foreground">{t("No subfolders")}</p>}
					{data.folders.map((folder) => (
						<button
							type="button"
							key={folder}
							className="flex w-full items-center gap-2 rounded-lg p-2 text-start text-sm hover:bg-muted focus-visible:ring-2"
							onClick={() => setParts([...parts, folder])}
						>
							<HugeiconsIcon icon={Folder01Icon} size={16} className="shrink-0" />
							<span className="break-all">{folder}</span>
						</button>
					))}
				</div>
			)}
			<div className="flex flex-wrap justify-end gap-2">
				<Button variant="outline" onClick={() => onClose()}>
					{t("Cancel")}
				</Button>
				<Button disabled={!data || parts.length === 0} onClick={() => onClose(data?.directory)}>
					{t("Use this folder")}
				</Button>
			</div>
		</section>
	);
}
