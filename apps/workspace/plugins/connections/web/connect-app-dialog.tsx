import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { APP_PRESETS, GMAIL_READ_SCOPE, type Agent, type McpServerConfig } from "@tome/shared";
import {
	ArrowLeft01Icon,
	ArrowRight01Icon,
	Calendar03Icon,
	GithubIcon,
	GoogleDriveIcon,
	Mail01Icon,
	Plug01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";
import { cn } from "@/lib/class-names";
import { api } from "@/lib/workspace-api";
import { AppDirectory } from "./app-directory";
import { AppWorkspaceAccess } from "./workspace-access";
import { Button, Input, Modal, Textarea } from "@/components/ui/primitives";

type AppPreset = (typeof APP_PRESETS)[number];
const icons = {
	GitHub: GithubIcon,
	Gmail: Mail01Icon,
	"Google Calendar": Calendar03Icon,
	"Google Drive": GoogleDriveIcon,
} satisfies Record<AppPreset["name"], typeof Plug01Icon>;
const field = "block space-y-1.5 text-xs font-medium";
const select = "h-9 w-full rounded-md border border-border bg-card px-2 text-sm";

function parseShellArgs(raw: string): string[] {
	const args: string[] = [];
	let current = "";
	let quoted = false;
	let quote: '"' | "'" | null = null;
	let escaped = false;
	for (const ch of raw) {
		if (escaped) {
			current += ch;
			escaped = false;
			continue;
		}
		if (ch === "\\" && quote !== "'") {
			escaped = true;
			continue;
		}
		if (quote) {
			if (ch === quote) quote = null;
			else current += ch;
			continue;
		}
		if (ch === '"' || ch === "'") {
			quote = ch;
			quoted = true;
			continue;
		}
		if (/\s/.test(ch)) {
			if (quoted || current.length > 0) {
				args.push(current);
				current = "";
				quoted = false;
			}
			continue;
		}
		current += ch;
	}
	if (quote) throw new Error("Unclosed quote in command arguments.");
	if (escaped) current += "\\";
	if (quoted || current.length > 0) args.push(current);
	return args;
}

export function ConnectAppDialog({
	agents,
	onClose,
	onCreated,
}: {
	agents: Agent[];
	onClose: () => void;
	onCreated: (app: McpServerConfig) => void;
}) {
	const { id: personalId } = useWorkspaceScope();
	const formId = useId();
	const [choice, setChoice] = useState<AppPreset | "custom" | null>(null);
	const [name, setName] = useState("");
	const [transport, setTransport] = useState<"stdio" | "http">("http");
	const [command, setCommand] = useState("");
	const [argsText, setArgsText] = useState("");
	const [envText, setEnvText] = useState("");
	const [url, setUrl] = useState("");
	const [bearer, setBearer] = useState("");
	const [browserSignIn, setBrowserSignIn] = useState(true);
	const [agentIds, setAgentIds] = useState<string[]>([personalId]);
	const [compose, setCompose] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const preset = choice && choice !== "custom" ? choice : undefined;
	const google = preset && "googleScope" in preset ? preset.googleScope : undefined;
	const local = choice === "custom" && transport === "stdio";
	const canSubmit = preset
		? Boolean(google || browserSignIn || bearer.trim())
		: Boolean(name.trim() && (local ? command.trim() : url.trim()));

	async function connect() {
		if (!canSubmit || saving) return;
		setSaving(true);
		setError("");
		try {
			const env: Record<string, string> = {};
			if (local)
				for (const line of envText.split("\n")) {
					const i = line.indexOf("=");
					const key = i > 0 ? line.slice(0, i).trim() : "";
					if (key) env[key] = line.slice(i + 1).trim();
				}
			const app = await api.createApp({
				name: preset?.name ?? name.trim(),
				...(local
					? { transport: "stdio", command: command.trim(), url: null }
					: { transport: "http", url: preset?.url ?? url.trim(), command: null }),
				args: local ? parseShellArgs(argsText) : [],
				env,
				agentIds,
				...(!local && !google && browserSignIn ? { browserSignIn: true } : {}),
				...(!local && !google && !browserSignIn && bearer.trim() ? { bearerToken: bearer.trim() } : {}),
				...(google === GMAIL_READ_SCOPE && compose ? { gmailCompose: true } : {}),
			});
			onCreated(app);
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
			setSaving(false);
		}
	}
	return (
		<Modal
			open
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
			title={preset ? `Connect ${preset.name}` : choice === "custom" ? "Connect a custom MCP app" : "Connect an app"}
		>
			{!choice ? (
				<div className="space-y-4">
					<AppDirectory
						choose={(app) => {
							const match = APP_PRESETS.find((p) => p.url === app.url);
							if (!match) {
								setName(app.name.slice(0, 80));
								setUrl(app.url);
								setTransport("http");
							}
							setChoice(match ?? "custom");
							setBrowserSignIn(true);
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
										"group flex min-h-16 sm:min-h-20 items-center gap-3 rounded-lg border border-border px-3 py-2 sm:py-3 text-left hover:border-ring/60 hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring",
										custom && "sm:col-span-2 sm:min-h-16",
									)}
									onClick={() => {
										setBrowserSignIn(!custom);
										setChoice(item);
									}}
								>
									<HugeiconsIcon
										className="shrink-0 text-muted-foreground"
										icon={custom ? Plug01Icon : icons[item.name]}
										size={21}
									/>
									<span className="min-w-0 flex-1">
										<span className="block text-sm font-medium">{custom ? "Custom MCP app" : item.name}</span>
										<span className="mt-0.5 block text-xs text-muted-foreground">
											{custom ? "Remote server or local command" : item.description}
										</span>
									</span>
									<HugeiconsIcon
										className="shrink-0 text-muted-foreground"
										icon={ArrowRight01Icon}
										size={13}
									/>
								</button>
							);
						})}
					</div>
				</div>
			) : (
				<form
					className="space-y-4"
					onSubmit={(e) => {
						e.preventDefault();
						void connect();
					}}
				>
					<Button
						size="sm"
						variant="ghost"
						disabled={saving}
						onClick={() => {
							setChoice(null);
							setUrl("");
							setName("");
							setCommand("");
							setArgsText("");
							setTransport("http");
							setBearer("");
							setCompose(false);
							setEnvText("");
							setError("");
						}}
					>
						<HugeiconsIcon icon={ArrowLeft01Icon} size={14} /> Choose another app
					</Button>
					{preset && <p className="break-all text-xs text-muted-foreground">{preset.url}</p>}
					{choice === "custom" && (
						<>
							<label className={field} htmlFor={`${formId}-name`}>
								<span>App name</span>
								<Input id={`${formId}-name`} required value={name} onChange={(e) => setName(e.target.value)} />
							</label>
							<label className={field}>
								<span>Connection type</span>
								<select
									className={select}
									value={transport}
									onChange={(e) => {
										setTransport(e.target.value === "stdio" ? "stdio" : "http");
										setBearer("");
									}}
								>
									<option value="http">Remote server (HTTP)</option>
									<option value="stdio">Local command (stdio)</option>
								</select>
							</label>
							{local ? (
								<>
									<label className={field} htmlFor={`${formId}-command`}>
										<span>Command</span>
										<Input
											id={`${formId}-command`}
											required
											value={command}
											onChange={(e) => setCommand(e.target.value)}
										/>
									</label>
									<label className={field} htmlFor={`${formId}-args`}>
										<span>Arguments</span>
										<Input
											id={`${formId}-args`}
											value={argsText}
											onChange={(e) => setArgsText(e.target.value)}
										/>
									</label>
									<label className={field} htmlFor={`${formId}-env`}>
										<span>Environment variables (KEY=VALUE per line)</span>
										<Textarea
											id={`${formId}-env`}
											value={envText}
											onChange={(e) => setEnvText(e.target.value)}
											rows={3}
										/>
									</label>
								</>
							) : (
								<label className={field} htmlFor={`${formId}-url`}>
									<span>Endpoint URL</span>
									<Input
										id={`${formId}-url`}
										type="url"
										required
										value={url}
										placeholder="https://example.com/mcp"
										onChange={(e) => {
											setUrl(e.target.value);
											setBearer("");
										}}
									/>
								</label>
							)}
						</>
					)}
					{google ? (
						google === GMAIL_READ_SCOPE ? (
							<label className={field}>
								<span>Mailbox access</span>
								<select
									className={select}
									value={compose ? "compose" : "read"}
									onChange={(e) => setCompose(e.target.value === "compose")}
								>
									<option value="read">Read only</option>
									<option value="compose">Read, draft and send</option>
								</select>
							</label>
						) : (
							<p className="text-sm text-muted-foreground">Google sign-in requests read-only access.</p>
						)
					) : (
						!local && (
							<div className="space-y-2">
								<label className={field}>
									Connection method
									<select
										className={select}
										value={browserSignIn ? "browser" : "token"}
										onChange={(e) => {
											setBearer("");
											setBrowserSignIn(e.target.value === "browser");
										}}
									>
										<option value="browser">Browser sign-in</option>
										<option value="token">{preset ? "Access token" : "Access token or anonymous"}</option>
									</select>
								</label>
								{!browserSignIn && (
									<label className={field} htmlFor={`${formId}-token`}>
										<span>{preset ? "Access token" : "Access token (optional)"}</span>
										<Input
											id={`${formId}-token`}
											type="password"
											autoComplete="off"
											value={bearer}
											onChange={(e) => setBearer(e.target.value)}
											required={Boolean(preset)}
										/>
									</label>
								)}
								{!browserSignIn && preset && "tokenUrl" in preset && (
									<a
										className="text-xs font-medium underline underline-offset-4"
										target="_blank"
										rel="noreferrer"
										href={preset.tokenUrl}
									>
										Get a token from {preset.name}
									</a>
								)}
							</div>
						)
					)}
					<AppWorkspaceAccess agents={agents} ids={agentIds} onChange={setAgentIds} />
					{error && (
						<p role="alert" className="text-xs text-destructive">
							{error}
						</p>
					)}
					<div className="flex justify-end gap-2">
						<Button variant="outline" disabled={saving} onClick={onClose}>
							Cancel
						</Button>
						<Button type="submit" disabled={saving || !canSubmit}>
							{saving
								? "Connecting…"
								: google
									? "Set up Google sign-in"
									: !local && browserSignIn
										? "Set up sign-in"
										: "Connect"}
						</Button>
					</div>
				</form>
			)}
		</Modal>
	);
}
