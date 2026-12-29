import { useLabels } from "@/lib/language";
import { FolderInput } from "../../workspace/web/folder-input";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import {
	APP_PRESETS,
	appForAddress,
	mcpEndpointProblem,
	GMAIL_READ_SCOPE,
	googleAppScope,
	sameAppEndpoint,
	type CreateMcpServerInput,
	type Agent,
	type McpAuthentication,
	type McpServerConfig,
} from "@tome/shared";
import {
	ArrowLeft01Icon,
	ArrowRight01Icon,
	Calendar03Icon,
	GithubIcon,
	GoogleDriveIcon,
	Mail01Icon,
	Plug01Icon,
} from "@hugeicons/core-free-icons";
import { type IconSvgElement, HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";
import { cn } from "@/lib/class-names";
import { api } from "@/lib/workspace-api";
import { AppAuthentication, McpForm } from "./app-authentication";
import { formatArguments, parseArguments, parseEnvironment } from "./mcp-config";
import { ServerFile } from "./server-file";
import { AppDirectory } from "./app-directory";
import { AppWorkspaceAccess } from "./workspace-access";
import { Button, Input, Modal, Textarea } from "@/components/ui/primitives";

type AppPreset = (typeof APP_PRESETS)[number];
const icons = {
	GitHub: GithubIcon,
	Gmail: Mail01Icon,
	"Google Calendar": Calendar03Icon,
	"Google Drive": GoogleDriveIcon,
} satisfies Record<AppPreset["name"], IconSvgElement>;
const field = "block space-y-1.5 text-xs font-medium";
const select = "h-9 w-full rounded-md border border-border bg-card px-2 text-sm";

function focusReview(button: HTMLButtonElement | null) {
	if (!button) return;
	button.focus({ preventScroll: true });
	button.closest('[role="dialog"]')?.scrollTo(0, 0);
}

function localArguments(text: string) {
	try {
		return parseArguments(text);
	} catch (error) {
		return error instanceof Error ? error : new Error("Check the command arguments.");
	}
}

export function ConnectAppDialog({
	existing,
	agents,
	onClose,
	onCreated,
}: {
	existing?: McpServerConfig | undefined;
	agents: Agent[];
	onClose: () => void;
	onCreated: (app: McpServerConfig, offerLogin?: boolean) => void;
}) {
	const t = useLabels();

	const { id: personalId } = useWorkspaceScope();
	const formId = useId();
	const [choice, setChoice] = useState<AppPreset | "custom" | null>(existing ? "custom" : null);
	const [name, setName] = useState(existing?.name ?? "");
	const [transport, setTransport] = useState<"stdio" | "http">(existing?.transport ?? "http");
	const [command, setCommand] = useState(existing?.command ?? "");
	const [cwd, setCwd] = useState(existing?.transport === "stdio" ? (existing.cwd ?? "") : "");
	const [argsText, setArgsText] = useState(() => formatArguments(existing?.args ?? []));
	const [envText, setEnvText] = useState("");
	const [importedEnv, setImportedEnv] = useState<Record<string, string>>();
	const [url, setUrl] = useState(existing?.reenterAddress ? "" : (existing?.url ?? ""));
	const [auth, setAuth] = useState<McpAuthentication>({ method: "automatic" });
	const [agentIds, setAgentIds] = useState<string[]>(existing?.agentIds ?? [personalId]);
	const [compose, setCompose] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const preset = choice && choice !== "custom" ? choice : undefined;
	const local = choice === "custom" && transport === "stdio";
	const args = local ? localArguments(argsText) : [];
	const destination = local
		? { transport: "stdio" as const, command: command.trim(), ...(cwd && { cwd }), url: null }
		: { transport: "http" as const, url: preset?.url ?? url.trim(), command: null };
	const google = destination.url && googleAppScope(destination.url);
	const changed =
		!existing ||
		existing.reenterAddress ||
		args instanceof Error ||
		!sameAppEndpoint(existing, { ...destination, args });
	const activeAuth = changed && !local && !google ? auth : undefined;
	const address = destination.url && URL.parse(destination.url);
	const addressIssue = address && mcpEndpointProblem(address, !!activeAuth && activeAuth.method !== "automatic");
	const canSubmit =
		!addressIssue &&
		(changed || name.trim() !== existing?.name) &&
		(preset || Boolean(name.trim() && (local ? command.trim() : url.trim()))) &&
		(activeAuth?.method !== "token" || Boolean(activeAuth.bearerToken.trim()));

	function editCommand(set: (text: string) => void, text: string) {
		if (envText) setEnvText("");
		set(text);
	}

	async function connect() {
		if (!canSubmit || saving) return;
		setSaving(true);
		setError("");
		try {
			if (args instanceof Error) throw args;
			const input: CreateMcpServerInput = {
				name: preset?.name ?? name.trim(),
				...destination,
				args,
				env: local && changed ? (importedEnv ?? parseEnvironment(envText)) : {},
				agentIds,
				...(activeAuth?.method === "browser" && {
					browserSignIn: true,
					...(activeAuth.clientId?.trim() && { clientId: activeAuth.clientId.trim() }),
				}),
				...(activeAuth?.method === "token" && { bearerToken: activeAuth.bearerToken.trim() }),
				...(changed && google === GMAIL_READ_SCOPE && compose ? { gmailCompose: true } : {}),
			};
			const app = existing ? await api.configureApp(existing, input) : await api.createApp(input);
			onCreated(app, changed);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
			setSaving(false);
		}
	}
	return (
		<Modal
			open
			onOpenChange={(open) => {
				if (!open && !saving) onClose();
			}}
			title={
				existing
					? t("Edit connection")
					: preset
						? t("Connect {name}", { name: preset.name })
						: choice === "custom"
							? t("Connect a custom MCP app")
							: t("Connect an app")
			}
		>
			{!choice ? (
				<div className="space-y-4">
					<AppDirectory
						choose={(app) => {
							const match = appForAddress(app.url);
							if (!match) {
								setName(app.name.slice(0, 80));
								setUrl(app.url);
								setTransport("http");
							}
							setChoice(match ?? "custom");
							setAuth({ method: match ? "browser" : "automatic" });
						}}
					/>
					<div className="grid gap-2 sm:grid-cols-2">
						{[...APP_PRESETS, "custom" as const].map((item) => {
							const custom = item === "custom";
							return (
								<button
									type="button"
									key={custom ? item : item.name}
									className={cn(
										"group flex min-h-16 sm:min-h-20 items-center gap-3 rounded-lg border border-border px-3 py-2 sm:py-3 text-start hover:border-ring/60 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring",
										custom && "sm:col-span-2 sm:min-h-16",
									)}
									onClick={() => {
										setAuth({ method: custom ? "automatic" : "browser" });
										setChoice(item);
									}}
								>
									<HugeiconsIcon
										className="shrink-0 text-muted-foreground"
										icon={custom ? Plug01Icon : icons[item.name]}
										size={21}
									/>
									<span className="min-w-0 flex-1">
										<span className="block text-sm font-medium">
											{custom ? t("Custom MCP app") : item.name}
										</span>
										<span className="mt-0.5 block text-xs text-muted-foreground">
											{custom ? t("Remote server or local command") : item.description}
										</span>
									</span>
									<HugeiconsIcon
										className="shrink-0 text-muted-foreground rtl:-scale-x-100"
										icon={ArrowRight01Icon}
										size={13}
									/>
								</button>
							);
						})}
					</div>
					<ServerFile
						choose={(item) => {
							setChoice("custom");
							setName(item.name);
							setTransport(item.transport);
							if (item.transport === "http") {
								setUrl(item.url);
								setAuth(item.auth);
							} else {
								setCommand(item.command);
								setCwd(item.cwd ?? "");
								setArgsText(formatArguments(item.args));
								if (Object.keys(item.env).length) setImportedEnv(item.env);
							}
						}}
					/>
				</div>
			) : (
				<McpForm saving={saving} save={connect}>
					{existing ? (
						<p className="text-sm text-muted-foreground wrap-anywhere">
							{changed
								? t("Changing the destination clears sign-in and tool approvals.")
								: t("Renaming keeps you signed in.")}{" "}
							{t("Workspace access and")} <code>mcp__{existing.slug}</code> {t("stay the same.")}
						</p>
					) : (
						<Button
							ref={focusReview}
							size="sm"
							variant="ghost"
							onClick={() => {
								setChoice(null);
								setUrl("");
								setName("");
								setCommand("");
								setCwd("");
								setArgsText("");
								setTransport("http");
								setAuth({ method: "automatic" });
								setCompose(false);
								setEnvText("");
								setImportedEnv(undefined);
								setAgentIds([personalId]);
								setError("");
							}}
						>
							<HugeiconsIcon icon={ArrowLeft01Icon} className="rtl:-scale-x-100" size={14} />{" "}
							{t("Choose another app")}
						</Button>
					)}
					{preset && <p className="break-all text-xs text-muted-foreground">{preset.url}</p>}
					{choice === "custom" && (
						<>
							<label className={field} htmlFor={`${formId}-name`}>
								<span>{t("App name")}</span>
								<Input id={`${formId}-name`} required value={name} onChange={(e) => setName(e.target.value)} />
							</label>
							<label className={field}>
								<span>{t("Connection type")}</span>
								<select
									className={select}
									value={transport}
									onChange={(e) => {
										setTransport(e.target.value === "stdio" ? "stdio" : "http");
										setImportedEnv(undefined);
										setEnvText("");
										setAuth({ method: "automatic" });
									}}
								>
									<option value="http">{t("Remote server (HTTP)")}</option>
									<option value="stdio">{t("Local command (stdio)")}</option>
								</select>
							</label>
							{local ? (
								<>
									<label className={field} htmlFor={`${formId}-command`}>
										<span>{t("Command")}</span>
										<Input
											id={`${formId}-command`}
											required
											value={command}
											readOnly={!!importedEnv}
											onChange={(e) => editCommand(setCommand, e.target.value)}
										/>
									</label>
									<label className={field} htmlFor={`${formId}-args`}>
										<span>{t("Arguments")}</span>
										<Input
											id={`${formId}-args`}
											value={argsText}
											readOnly={!!importedEnv}
											onChange={(e) => editCommand(setArgsText, e.target.value)}
										/>
									</label>
									<div className={field}>
										<label htmlFor={`${formId}-cwd`}>{t("Working folder (optional)")}</label>
										{importedEnv ? (
											<Input id={`${formId}-cwd`} readOnly value={cwd} placeholder={t("Host default")} />
										) : (
											<FolderInput
												id={`${formId}-cwd`}
												value={cwd}
												onChange={(path) => editCommand(setCwd, path)}
												placeholder={t("Host default")}
											/>
										)}
									</div>
									{!changed ? null : importedEnv ? (
										<div className="space-y-1 text-xs">
											<p className="wrap-anywhere">
												{t("Uses {variables} from this file.", {
													variables: Object.keys(importedEnv).join(", "),
												})}
											</p>
											<button
												type="button"
												className="text-muted-foreground underline"
												onClick={() => setImportedEnv(undefined)}
											>
												{t("Remove variables and edit command")}
											</button>
										</div>
									) : (
										<label className={field} htmlFor={`${formId}-env`}>
											<span>{t("Environment variables (KEY=VALUE per line)")}</span>
											<Textarea
												id={`${formId}-env`}
												value={envText}
												onChange={(e) => setEnvText(e.target.value)}
												rows={3}
											/>
										</label>
									)}
									<p className="text-xs text-muted-foreground">
										{t(
											"Only connect a command you trust. It runs on the host while the app is enabled. Keep secrets out of arguments.",
										)}
									</p>
								</>
							) : (
								<label className={field} htmlFor={`${formId}-url`}>
									<span>{t("Endpoint URL")}</span>
									<Input
										id={`${formId}-url`}
										type="url"
										required
										value={url}
										aria-invalid={!!addressIssue}
										placeholder="https://example.com/mcp"
										onChange={(e) => {
											setUrl(e.target.value);
											if (auth.method === "token") setAuth({ method: "token", bearerToken: "" });
											if (auth.method === "browser") setAuth({ method: "browser" });
										}}
									/>
								</label>
							)}
						</>
					)}
					{!changed ? null : google ? (
						google === GMAIL_READ_SCOPE ? (
							<label className={field}>
								<span>{t("Mailbox access")}</span>
								<select
									className={select}
									value={compose ? "compose" : "read"}
									onChange={(e) => setCompose(e.target.value === "compose")}
								>
									<option value="read">{t("Read only")}</option>
									<option value="compose">{t("Read, draft and send")}</option>
								</select>
							</label>
						) : (
							<p className="text-sm text-muted-foreground">{t("Google sign-in requests read-only access.")}</p>
						)
					) : (
						activeAuth && (
							<AppAuthentication
								value={activeAuth}
								onChange={setAuth}
								{...(preset && "tokenUrl" in preset ? { tokenUrl: preset.tokenUrl } : {})}
							/>
						)
					)}
					{!existing && <AppWorkspaceAccess agents={agents} ids={agentIds} onChange={setAgentIds} />}
					{(addressIssue || error) && (
						<p role="alert" className="text-xs text-destructive">
							{addressIssue || error}
						</p>
					)}
					<div className="flex justify-end gap-2">
						<Button variant="outline" onClick={onClose}>
							{t("Cancel")}
						</Button>
						<Button type="submit" disabled={!canSubmit}>
							{saving
								? existing
									? t("Saving…")
									: t("Connecting…")
								: existing
									? t("Save changes")
									: google
										? t("Set up Google sign-in")
										: activeAuth?.method === "browser"
											? t("Set up sign-in")
											: t("Connect")}
						</Button>
					</div>
				</McpForm>
			)}
		</Modal>
	);
}
