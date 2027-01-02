import { useLabels } from "@/lib/language";
import { HostSettings } from "./host-settings";
import { Add01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRef, useState } from "react";
import { type DisplayExtension, useUiExtensions } from "./ui-extensions";
import { useConversationViews } from "@/extensions/conversation-views";
import { WorkspacePicker } from "../../workspace/web/workspace-picker";
import { ExtensionFrame } from "./extension-frame";
import { Button, Switch } from "@/components/ui/primitives";
import { isPairedDevice } from "@/lib/session-token";

export function ExtensionSettings({ navigate }: { navigate: (to: string) => void }) {
	const t = useLabels();

	const { entries, install, error, hostError, toggle, workspaces } = useUiExtensions();
	const views = useConversationViews();
	const file = useRef<HTMLInputElement>(null);
	return (
		<div className="max-w-2xl space-y-5">
			<div>
				<h1 className="text-2xl font-semibold tracking-tight">{t("Plugins")}</h1>
				<p className="mt-1 text-sm text-muted-foreground">
					{isPairedDevice()
						? t(
								"Manage host plugins on the computer running tome. You can change views and panels on this device.",
							)
						: t("Choose which features run on the host and which views appear on this device.")}
				</p>
			</div>
			<HostSettings navigate={navigate} />
			<h2 className="font-semibold">{t("This device")}</h2>
			<WorkspacePicker />
			{workspaces.map((item) => (
				<div className="flex items-center justify-between gap-3" key={item.key}>
					<div className="min-w-0">
						<h3 className="break-words text-sm font-medium">{item.view.name}</h3>
						<p className="text-xs text-muted-foreground">{t("Chat workspace")}</p>
					</div>
					<Switch
						ariaLabel={t("Enable {name}", { name: item.view.name })}
						checked={item.enabled}
						onCheckedChange={(value) => toggle(item, value)}
					/>
				</div>
			))}
			<div className="flex flex-wrap items-center gap-3">
				<input
					ref={file}
					hidden
					type="file"
					accept=".html,text/html"
					aria-label={t("Plugin file")}
					onChange={(event) => {
						const selected = event.target.files?.[0];
						event.target.value = "";
						if (selected) void install(selected);
					}}
				/>
				<Button onClick={() => file.current?.click()}>
					<HugeiconsIcon icon={Add01Icon} size={17} />
					{t("Install from file")}
				</Button>
				<p className="min-w-48 flex-1 text-xs text-muted-foreground">
					{t(
						"Add a panel or Home widget from a trusted tome HTML file. It runs on this device and can’t read your chats or add agent tools.",
					)}
				</p>
			</div>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			{hostError && (
				<p role="status" className="text-sm text-muted-foreground">
					{t("Could not load host plugins.")}
				</p>
			)}
			<section className="space-y-3">
				<h2 className="font-semibold">{t("Conversation views")}</h2>
				<p className="text-sm text-muted-foreground">
					{t(
						"Choose how tool results appear on this device. Turning off a view keeps the tools and their history.",
					)}
				</p>
				<div className="divide-y divide-border rounded-2xl border border-border bg-card px-4">
					{views.map((view) => (
						<div key={view.key} className="flex items-center justify-between gap-3 py-3">
							<div className="min-w-0">
								<h3 className="break-words text-sm font-medium">{view.title}</h3>
								<p className="text-xs text-muted-foreground">
									{[
										view.card && t("Chat card"),
										view.pane && t("Workspace panel"),
										view.pane && `/${view.command}`,
									]
										.filter(Boolean)
										.join(" · ")}
								</p>
							</div>
							<Switch
								ariaLabel={t("Enable {name}", { name: view.title })}
								checked={view.enabled}
								onCheckedChange={(value) => toggle(view, value)}
							/>
						</div>
					))}
				</div>
			</section>
			{entries.map((entry) => (
				<InstalledExtension key={entry.key} entry={entry} navigate={navigate} />
			))}
		</div>
	);
}

function InstalledExtension({ entry, navigate }: { entry: DisplayExtension; navigate: (to: string) => void }) {
	const t = useLabels();

	const { toggle, remove } = useUiExtensions();
	const [confirm, setConfirm] = useState(false);
	const [show, setShow] = useState(false);
	return (
		<section className="space-y-3 rounded-2xl border border-border bg-card p-4" aria-label={entry.name}>
			<div className="flex items-center justify-between gap-3">
				<div className="min-w-0">
					<h2 className="break-words font-semibold">{entry.name}</h2>
					<p className="text-xs text-muted-foreground">
						{entry.source === "device" ? t("This device") : t("From host")} · {entry.views.join(" · ")}
					</p>
				</div>
				<Switch
					ariaLabel={t("Enable {name}", { name: entry.name })}
					checked={entry.enabled}
					onCheckedChange={(value) => toggle(entry, value)}
				/>
			</div>
			<div className="flex flex-wrap items-center gap-2">
				{entry.enabled && entry.views.includes("panel") && (
					<Button variant="outline" size="sm" onClick={() => navigate(`/panels/${entry.key}`)}>
						{t("Open panel")}
					</Button>
				)}
				{entry.enabled && entry.views.includes("settings") && (
					<Button variant="ghost" size="sm" aria-expanded={show} onClick={() => setShow(!show)}>
						{show ? t("Hide settings") : t("Configure")}
					</Button>
				)}
				{entry.source === "device" && !confirm && (
					<Button className="ms-auto" variant="ghost" size="sm" onClick={() => setConfirm(true)}>
						{t("Remove")}
					</Button>
				)}
			</div>
			{confirm && (
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<span>{t("Remove this plugin and its saved data?")}</span>
					<Button variant="outline" size="sm" onClick={() => setConfirm(false)}>
						{t("Cancel")}
					</Button>
					<Button size="sm" onClick={() => remove(entry)}>
						{t("Remove plugin")}
					</Button>
				</div>
			)}
			{show && entry.enabled && entry.views.includes("settings") && <ExtensionFrame entry={entry} view="settings" />}
		</section>
	);
}
