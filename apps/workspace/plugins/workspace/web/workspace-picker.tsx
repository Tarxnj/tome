import { useRef, useState } from "react";
import {
	bundledWorkspaces,
	currentWorkspace,
	installedName,
	installedWorkspaces,
	installWorkspace,
	moduleName,
	removeWorkspace,
	selectWorkspace,
} from "@/extensions/workspace-registry";
import { Button } from "@/components/ui/primitives";

type PendingModule = { name: string; source: string };
const label = (id: string) => id.replaceAll("-", " ").replace(/\b\w/g, (l) => l.toUpperCase());

export function WorkspacePicker() {
	const [id, setId] = useState(currentWorkspace);
	const [pending, setPending] = useState<PendingModule>();
	const [error, setError] = useState("");
	const input = useRef<HTMLInputElement>(null);
	const local = installedWorkspaces();
	const hasChoices = bundledWorkspaces.size > 0 || local.length > 0;
	function change(action: () => void) {
		try {
			action();
			setId(currentWorkspace());
			setPending(undefined);
			setError("");
		} catch {
			setError("Could not save the workspace. Check available storage and site permissions.");
		}
	}
	async function choose(file: File) {
		setPending(undefined);
		setError("");
		const name = file.name.replace(/\.mjs$/, "");
		if (!file.name.endsWith(".mjs") || !moduleName.test(name) || !file.size || file.size > 256 * 1024) {
			setError("Choose a .mjs file up to 256 KB with a lowercase name like studio.mjs.");
			return;
		}
		try {
			setPending({ name, source: await file.text() });
		} catch {
			setError("Could not read this file.");
		}
	}
	return (
		<section aria-label="Chat workspace settings" className="space-y-3 rounded-2xl border border-border bg-card p-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="min-w-40 flex-1">
					<h2 className="font-semibold" id="workspace-label">
						Chat workspace
					</h2>
					<p className="text-sm text-muted-foreground">
						Choose the layout, messages and message input for this device.
					</p>
				</div>
				{hasChoices && (
					<select
						aria-labelledby="workspace-label"
						className="max-w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
						value={id}
						onChange={(event) => change(() => selectWorkspace(event.target.value))}
					>
						<option value="">Standard</option>
						{[...bundledWorkspaces.keys()].map((name) => (
							<option key={name} value={name}>
								{label(name)}
							</option>
						))}
						{local.map((item) => (
							<option key={item} value={item}>
								{label(installedName(item))} (installed)
							</option>
						))}
					</select>
				)}
			</div>
			<input
				ref={input}
				hidden
				type="file"
				accept=".mjs"
				aria-label="Workspace module file"
				onChange={(event) => {
					const file = event.target.files?.[0];
					event.target.value = "";
					if (file) void choose(file);
				}}
			/>
			{pending ? (
				<div className="space-y-2 rounded-xl border border-border bg-background p-3 text-sm">
					<h3 className="font-semibold break-all">
						{local.some((item) => installedName(item) === pending.name) ? "Replace" : "Install"} {pending.name}
						.mjs?
					</h3>
					<p>
						This code runs as you when you open Home or a chat. It can read private messages, send data and take
						actions on your account. Only install code you have reviewed and trust.
					</p>
					<details>
						<summary className="cursor-pointer">Review code</summary>
						<pre className="max-h-52 overflow-auto py-2 text-xs">{pending.source}</pre>
					</details>
					<div className="flex flex-wrap gap-2">
						<Button variant="outline" size="sm" onClick={() => setPending(undefined)}>
							Cancel installation
						</Button>
						<Button size="sm" onClick={() => change(() => installWorkspace(pending.name, pending.source))}>
							Trust and install
						</Button>
					</div>
				</div>
			) : (
				<div className="flex flex-wrap gap-2">
					<Button size="sm" variant="outline" onClick={() => input.current?.click()}>
						Load workspace module
					</Button>
					{installedName(id) && (
						<Button size="sm" variant="ghost" onClick={() => change(() => removeWorkspace(id))}>
							Remove workspace
						</Button>
					)}
				</div>
			)}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
		</section>
	);
}
