import { type Navigate, channelPath } from "../../../web/src/lib/workspace-routes";
import { AgentMemoryDialog } from "../../agents/web/agent-memory";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useWorkspace } from "@/extensions/workspace-context";
import { useDeviceTheme } from "../../appearance/web/theme";
import { useLayout } from "../../workspace/web/layout";
import {
	commandText,
	type AttachmentSummary,
	type Agent,
	type ChannelSummary,
	type ModelCatalogue,
	type Skill,
	type ThinkingLevel,
} from "@tome/shared";
import { ArrowUp02Icon, Add01Icon, Cancel01Icon, File02Icon, SparklesIcon, StopIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
	lazy,
	Suspense,
	type ReactNode,
	type ClipboardEvent,
	type DragEvent,
	type KeyboardEvent,
	useEffect,
	useId,
	useImperativeHandle,
	type Ref,
	useMemo,
	useRef,
	useState,
} from "react";
import { api } from "@/lib/workspace-api";
import { cn } from "@/lib/class-names";
import { formatBytes } from "@/lib/display-format";
import { CommandMenu } from "./command-menu";
import { ChatApprovals } from "../../approvals/web/chat-approvals";
import { type ChatCommand, suggestions } from "./chat-commands";
import { Modal } from "@/components/ui/primitives";
import { VoiceControls } from "../../voice/web/voice-controls";
import { ModelPicker } from "../../providers/web/model-picker";

import { fileToBase64 } from "../../attachments/web/file-base64";

const AgentToolDialog = lazy(async () => ({
	default: (await import("../../tools/web/agent-tool-dialog")).AgentToolDialog,
}));

export function MessageInput({
	appendDraft,
	agentId,
	onNavigate,
	actions = [],
	readOnly = false,
	placeholder = "Ask anything…",
	catalogue,
	skills,
	providerId,
	modelId,
	thinkingLevel,
	onModelChange,
	onManageProviders,
	approvalMode = null,
	defaultPolicy = "ask_destructive",
	onApprovalModeChange,
	busy = false,
	disabled = false,
	channelId = null,
	voiceReply,
	onSend,
	onStop,
	autoFocus = false,
	className,
	draftAccessory,
}: {
	appendDraft?: Ref<(body: string) => void>;
	agentId: string;
	onNavigate: Navigate;
	actions?: ChatCommand[];
	readOnly?: boolean;
	placeholder?: string;
	catalogue: ModelCatalogue;
	skills: Skill[];
	providerId: string | null;
	modelId: string | null;
	thinkingLevel: ThinkingLevel | null;
	onModelChange: (next: { provider: string; modelId: string; thinkingLevel: ThinkingLevel }) => void;
	onManageProviders: () => void;
	approvalMode?: ChannelSummary["approvalMode"];
	defaultPolicy?: Agent["toolPolicy"];
	onApprovalModeChange?: (mode: ChannelSummary["approvalMode"]) => void;
	busy?: boolean;
	disabled?: boolean;
	channelId?: string | null;
	voiceReply?: { id: string; text: string };
	onSend: (payload: {
		content: string;
		attachmentIds: string[];
		skillSlug: string | null;
		delivery?: "steer" | "followUp";
	}) => Promise<void> | void;
	onStop?: () => void;
	autoFocus?: boolean;
	className?: string;
	draftAccessory?: (text: string) => ReactNode;
}) {
	const [text, setText] = useState("");
	const [attachments, setAttachments] = useState<AttachmentSummary[]>([]);
	const [uploading, setUploading] = useState(false);
	const [uploadError, setUploadError] = useState<string | null>(null);
	const [selectedSkill, setSelectedSkill] = useState<Skill | null>(null);
	const [showSkillsMenu, setShowSkillsMenu] = useState(false);
	const [slashDismissedFor, setSlashDismissedFor] = useState<string | null>(null);
	const menuId = useId();
	const [activeSkillIdx, setActiveSkillIdx] = useState(0);
	const [dragging, setDragging] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [deliveryMode, setDeliveryMode] = useState<"followUp" | "steer">("followUp");

	const containerRef = useRef<HTMLFieldSetElement>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	useImperativeHandle(
		appendDraft,
		() => (body) => {
			setText((current) => [current, body].filter(Boolean).join("\n\n"));
			requestAnimationFrame(() => textareaRef.current?.focus());
		},
		[],
	);
	const fileInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (!showSkillsMenu) return;
		const onMouseDown = (e: MouseEvent) => {
			if (!containerRef.current?.contains(e.target as Node)) {
				setShowSkillsMenu(false);
			}
		};
		window.addEventListener("mousedown", onMouseDown);
		return () => window.removeEventListener("mousedown", onMouseDown);
	}, [showSkillsMenu]);

	useEffect(() => {
		if (autoFocus) textareaRef.current?.focus();
	}, [autoFocus]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: The input value and menu changes trigger this DOM update.
	useEffect(() => {
		const el = textareaRef.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(200, Math.max(30, el.scrollHeight))}px`;
	}, [text]);

	const slashQuery = useMemo(() => {
		if (!text.startsWith("/")) return null;
		if (slashDismissedFor === text) return null;
		if (!/^\/[a-z0-9-]*$/i.test(text)) return null;
		return text.slice(1).toLowerCase();
	}, [text, slashDismissedFor]);

	const picker = useRef<HTMLButtonElement>(null);
	const selection = useWorkspaceScope();
	const [dialog, setDialog] = useState<"memory" | "help" | "permissions" | "tools" | null>(null);
	const { pages, disabled: off } = useLayout();
	const { AbovePrompt, commands: localCommands } = useWorkspace();
	const { applyTheme } = useDeviceTheme();
	const commands: ChatCommand[] = [
		{ slug: "help", title: "Commands and skills", run: () => setDialog("help") },
		{ slug: "theme", title: "Customize appearance", run: () => onNavigate("/settings/appearance") },
		{
			slug: "new",
			title: "New conversation",
			run: async () => {
				const { channel } = await api.createChannel({
					agentId,
					profileId: selection.id,
					provider: providerId,
					modelId,
					thinkingLevel,
					approvalMode,
				});
				onNavigate(channelPath(channel.id));
			},
		},
		{
			slug: "model",
			title: "Choose a model and effort",
			run: () => (picker.current ? picker.current.click() : onManageProviders()),
		},
		{ slug: "permissions", title: "Chat approvals", run: () => setDialog("permissions") },
		...(selection.enabled && !selection.isolateWorkspaces && selection.id === agentId && !readOnly
			? [{ slug: "memory", title: "Edit saved preferences", run: () => setDialog("memory") }]
			: []),
		...(!off.includes("tools")
			? [{ slug: "tools", title: "Manage agent tools", run: () => setDialog("tools") }]
			: []),
		...actions,
		...(busy && onStop ? [{ slug: "stop", title: "Stop current turn", run: onStop }] : []),
		...pages.flatMap(({ path, command }): ChatCommand[] =>
			command ? [{ ...command, run: () => onNavigate(path) }] : [],
		),
		{ slug: "tasks", title: "Tasks and recent work", run: () => onNavigate("/") },
	];
	for (const command of localCommands ?? []) {
		if (commands.some((c) => c.slug === command.slug) || skills.some((c) => c.slug === command.slug)) continue;
		commands.push({
			slug: command.slug,
			title: command.title,
			acceptsArgs: true,
			run: (args) => command.run({ args, channelId, busy, applyTheme }),
		});
	}
	const matchingSkills = suggestions(slashQuery, commands, skills);
	const skillsPopupOpen = slashQuery !== null || showSkillsMenu;
	const choose = async (item: ChatCommand | Skill, args = "") => {
		if (submitting || disabled) return;
		setShowSkillsMenu(false);
		setUploadError(null);
		if ("run" in item) {
			if (args && !item.acceptsArgs) {
				setUploadError("This command takes no arguments.");
				return;
			}
			if (
				(attachments.length || selectedSkill) &&
				["fork", "new", "skills", "mcp", "tasks", "theme"].includes(item.slug)
			) {
				setUploadError("Send or remove attached files and skills before leaving this chat.");
				return;
			}
			setSubmitting(true);
			try {
				await item.run(args);
			} catch (error) {
				setUploadError(error instanceof Error ? error.message : String(error));
				return;
			} finally {
				setSubmitting(false);
			}
		} else {
			setSelectedSkill(item);
			textareaRef.current?.focus();
		}
		if (text.startsWith("/")) setText((current) => (current === text ? "" : current));
		setSlashDismissedFor(null);
	};
	const safeSkillIdx = matchingSkills.length > 0 ? Math.min(activeSkillIdx, matchingSkills.length - 1) : 0;

	// biome-ignore lint/correctness/useExhaustiveDependencies: The input value and menu changes trigger this DOM update.
	useEffect(() => {
		setActiveSkillIdx(0);
	}, [slashQuery, showSkillsMenu]);

	const handleUploadFiles = async (files: FileList | File[]) => {
		if (off.includes("attachments")) return;
		const list = Array.from(files);
		if (list.length === 0 || (!channelId && submitting)) return;
		if (list.length > 6 || uploading) {
			setUploadError(uploading ? "Wait for the current upload to finish." : "Choose up to six files at a time.");
			return;
		}
		setUploading(true);
		setUploadError(null);
		try {
			for (const file of list) {
				const dataBase64 = await fileToBase64(file);
				const att = await api.uploadAttachment({
					filename: file.name,
					mimeType: file.type || "application/octet-stream",
					dataBase64,
				});
				setAttachments((prev) => [...prev, att]);
			}
		} catch (error) {
			setUploadError(error instanceof Error ? error.message : "Upload failed");
		} finally {
			setUploading(false);
		}
	};

	const handleDrop = (e: DragEvent) => {
		e.preventDefault();
		setDragging(false);
		if (e.dataTransfer.files?.length) {
			void handleUploadFiles(e.dataTransfer.files);
		}
	};

	const handlePaste = (e: ClipboardEvent) => {
		const files = Array.from(e.clipboardData.files);
		if (files.length > 0) {
			e.preventDefault();
			void handleUploadFiles(files);
		}
	};

	const submit = async () => {
		const trimmed = text.trim();
		if ((!trimmed && attachments.length === 0 && !selectedSkill) || uploading || submitting || disabled) return;
		const parsed = slashDismissedFor !== text && text.startsWith("/") ? commandText(text) : undefined;
		const selected = parsed ? [...commands, ...skills].find((c) => c.slug === parsed.slug) : undefined;
		if (parsed && !selected) {
			setUploadError("Unknown command. Press Escape to send as text.");
			return;
		}
		if (selected && ("run" in selected || !parsed?.args)) {
			await choose(selected, parsed?.args);
			return;
		}
		setSubmitting(true);
		setShowSkillsMenu(false);
		setUploadError(null);
		try {
			const attachmentIds = attachments.map((a) => a.id);
			const skillSlug = selected?.slug ?? selectedSkill?.slug ?? null;
			await onSend({
				content: parsed?.args ?? trimmed,
				attachmentIds,
				skillSlug,
				...(busy ? { delivery: deliveryMode } : {}),
			});
			setText((current) => (current === text ? "" : current));
			setAttachments((current) => current.filter((file) => !attachmentIds.includes(file.id)));
			setSelectedSkill((current) => (current === selectedSkill ? null : current));
		} catch (error) {
			setUploadError(error instanceof Error ? error.message : String(error));
		} finally {
			setSubmitting(false);
		}
	};

	const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
		if (e.nativeEvent.isComposing) return;
		if (e.key === "Escape") {
			if (text.startsWith("/")) {
				setSlashDismissedFor(text);
				setUploadError(null);
			}
			setShowSkillsMenu(false);
			return;
		}
		const skill = matchingSkills[safeSkillIdx];
		if (skillsPopupOpen && skill) {
			if (e.key === "ArrowDown") {
				e.preventDefault();
				setActiveSkillIdx((i) => (i + 1) % matchingSkills.length);
				return;
			}
			if (e.key === "ArrowUp") {
				e.preventDefault();
				setActiveSkillIdx((i) => (i - 1 + matchingSkills.length) % matchingSkills.length);
				return;
			}
		}
		if (e.key === "Enter" && !e.shiftKey) {
			const skill = matchingSkills[safeSkillIdx];
			if (skillsPopupOpen && skill) {
				e.preventDefault();
				void choose(skill);
				return;
			}
			e.preventDefault();
			void submit();
		}
	};

	const canSend =
		(text.trim().length > 0 || attachments.length > 0 || selectedSkill !== null) &&
		!uploading &&
		!submitting &&
		!disabled;

	return (
		<fieldset
			className={cn(
				"@container relative rounded-[1.4rem] border border-border bg-card shadow-sm transition-[border-color,box-shadow] focus-within:border-foreground/25 focus-within:shadow-md",
				dragging && "border-ring ring-2 ring-ring/25",
				className,
			)}
			aria-label="Message input"
			disabled={!channelId && submitting}
			data-slot="message-input"
			data-typing={text.trim().length > 0 ? "" : undefined}
			onDragLeave={(e) => {
				if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
					setDragging(false);
				}
			}}
			onDragOver={(e) => {
				e.preventDefault();
				setDragging(true);
			}}
			onDrop={handleDrop}
			ref={containerRef}
		>
			{readOnly && (
				<div className="px-3 pt-2 text-xs text-muted-foreground">
					<strong>Read-only chat</strong>
				</div>
			)}
			{dialog === "memory" && <AgentMemoryDialog key={agentId} agentId={agentId} close={() => setDialog(null)} />}
			{dialog === "tools" && (
				<Suspense
					fallback={
						<span role="status" className="text-xs text-muted-foreground">
							Opening tool access…
						</span>
					}
				>
					<AgentToolDialog agentId={agentId} close={() => setDialog(null)} />
				</Suspense>
			)}
			<Modal
				open={dialog === "help" || dialog === "permissions"}
				onOpenChange={(open) => {
					if (!open) setDialog(null);
				}}
				title={dialog === "permissions" ? "Chat approvals" : "Commands"}
			>
				{dialog === "permissions" && onApprovalModeChange ? (
					<ChatApprovals
						mode={approvalMode}
						inherited={defaultPolicy}
						onChange={(mode) => {
							onApprovalModeChange(mode);
							setDialog(null);
						}}
					/>
				) : (
					<dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm">
						{[...commands, ...skills].map((item) => (
							<div className="contents" key={("run" in item ? "action" : "skill") + item.slug}>
								<dt className="font-mono">/{item.slug}</dt>
								<dd>{item.title}</dd>
							</div>
						))}
					</dl>
				)}
			</Modal>
			{skillsPopupOpen && (
				<CommandMenu
					id={menuId}
					label={slashQuery === null ? "Skills" : "Commands and skills"}
					items={matchingSkills}
					selected={safeSkillIdx}
					onSelect={setActiveSkillIdx}
					onChoose={choose}
				/>
			)}
			{(selectedSkill || attachments.length > 0 || uploadError) && (
				<div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
					{selectedSkill && (
						<span className="inline-flex items-center gap-1.5 rounded-full bg-in-progress/12 px-2.5 py-1 text-xs font-medium text-in-progress">
							<HugeiconsIcon icon={SparklesIcon} size={12} />
							<span>/{selectedSkill.slug}</span>
							<button
								aria-label="Remove skill"
								className="rounded-full hover:bg-in-progress/20 p-0.5 cursor-pointer"
								onClick={() => setSelectedSkill(null)}
								type="button"
							>
								<HugeiconsIcon icon={Cancel01Icon} size={11} />
							</button>
						</span>
					)}
					{attachments.map((att) => (
						<span
							className="inline-flex items-center gap-2 rounded-lg border border-border bg-secondary/60 px-2 py-1 text-xs text-foreground"
							key={att.id}
						>
							{att.modality === "image" ? (
								<img alt={att.filename} className="size-6 rounded object-cover" src={att.url} />
							) : (
								<HugeiconsIcon className="text-muted-foreground" icon={File02Icon} size={14} />
							)}
							<span className="max-w-[140px] truncate">{att.filename}</span>
							<span className="text-[10px] text-muted-foreground">{formatBytes(att.sizeBytes)}</span>
							<button
								aria-label={`Remove ${att.filename}`}
								className="rounded hover:bg-accent p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
								onClick={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
								type="button"
							>
								<HugeiconsIcon icon={Cancel01Icon} size={11} />
							</button>
						</span>
					))}
					{uploadError && <span className="text-xs text-destructive">{uploadError}</span>}
				</div>
			)}

			<div className="px-4 pt-3.5">
				{AbovePrompt && <AbovePrompt draft={text} busy={busy} channelId={channelId} />}
				{draftAccessory?.(text)}
				<textarea
					aria-label="Message"
					aria-autocomplete="list"
					aria-controls={skillsPopupOpen ? menuId : undefined}
					aria-activedescendant={
						skillsPopupOpen && matchingSkills.length ? `${menuId}-${safeSkillIdx}` : undefined
					}
					className="w-full resize-none bg-transparent text-base sm:text-[15px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 outline-none"
					disabled={disabled}
					onChange={(e) => {
						setText(e.target.value);
						setSlashDismissedFor(null);
					}}
					onKeyDown={handleKeyDown}
					onPaste={handlePaste}
					placeholder={placeholder}
					ref={textareaRef}
					rows={1}
					value={text}
				/>
			</div>

			<div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1 px-2.5 pb-2.5 pt-1 @min-[20rem]:flex">
				<div className="flex shrink-0 items-center gap-0.5">
					{!off.includes("attachments") && (
						<>
							<input
								className="hidden"
								multiple
								onChange={(e) => {
									if (e.target.files) void handleUploadFiles(e.target.files);
									e.target.value = "";
								}}
								ref={fileInputRef}
								type="file"
							/>
							<button
								aria-label="Attach files"
								className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
								disabled={uploading}
								onClick={() => fileInputRef.current?.click()}
								title="Attach files or images"
								type="button"
							>
								<HugeiconsIcon icon={Add01Icon} size={19} />
							</button>
						</>
					)}
					{!off.includes("voice") && (
						<VoiceControls
							canCall={Boolean(channelId)}
							{...(voiceReply !== undefined && { reply: voiceReply })}
							onDictate={(said) => {
								setText((previous) => [previous, said].filter(Boolean).join(" "));
								textareaRef.current?.focus();
							}}
							onTurn={async (said) => {
								await onSend({
									content: said,
									attachmentIds: [],
									skillSlug: null,
									...(busy ? { delivery: deliveryMode } : {}),
								});
							}}
						/>
					)}

					{skills.length > 0 && (
						<button
							aria-label="Use a skill"
							className={cn(
								"inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors cursor-pointer",
								showSkillsMenu
									? "bg-accent text-foreground"
									: "text-muted-foreground hover:bg-accent hover:text-foreground",
							)}
							onClick={() => {
								setShowSkillsMenu((v) => !v);
							}}
							title="Insert a skill (/)"
							type="button"
						>
							<HugeiconsIcon icon={SparklesIcon} size={14} />
							<span className="hidden @min-[34rem]:inline">Skills</span>
						</button>
					)}
				</div>
				<div className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-1 border-t border-border/60 @min-[20rem]:justify-start pt-1 @min-[17rem]:flex-nowrap @min-[20rem]:flex-1 @min-[20rem]:border-0 @min-[20rem]:pt-0">
					{(channelId || !catalogue.needsSetup) && (
						<ModelPicker
							triggerRef={picker}
							catalogue={catalogue}
							modelId={modelId}
							onChange={onModelChange}
							onManageProviders={onManageProviders}
							providerId={providerId}
							thinkingLevel={thinkingLevel}
						/>
					)}
				</div>

				<div className="col-start-2 row-start-1 flex shrink-0 items-center justify-end gap-1.5">
					{busy && (
						<button
							className={cn(
								"inline-flex h-7 items-center rounded-full border px-2.5 text-[11px] font-medium transition-colors cursor-pointer",
								deliveryMode === "steer"
									? "border-in-progress/50 bg-in-progress/12 text-in-progress"
									: "border-border bg-secondary/60 text-muted-foreground hover:text-foreground",
							)}
							onClick={() => setDeliveryMode((m) => (m === "followUp" ? "steer" : "followUp"))}
							title={
								deliveryMode === "steer"
									? "Steer: interrupts the active turn between tool calls"
									: "Queue: sends after the current turn finishes"
							}
							type="button"
						>
							{deliveryMode === "steer" ? "Steer now" : "Queue"}
						</button>
					)}
					{busy && onStop && !canSend ? (
						<button
							aria-label="Stop"
							className="inline-flex size-8 items-center justify-center rounded-full bg-foreground text-background hover:opacity-90 transition-opacity cursor-pointer"
							onClick={onStop}
							title="Stop generating"
							type="button"
						>
							<HugeiconsIcon icon={StopIcon} size={14} />
						</button>
					) : (
						<button
							aria-label="Send message"
							className={cn(
								"inline-flex size-8 items-center justify-center rounded-full transition-colors",
								canSend
									? "bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
									: "bg-muted text-muted-foreground cursor-not-allowed",
							)}
							disabled={!canSend}
							onClick={() => void submit()}
							title={busy ? "Queue follow-up message" : "Send message"}
							type="button"
						>
							<HugeiconsIcon icon={ArrowUp02Icon} size={16} />
						</button>
					)}
				</div>
			</div>
		</fieldset>
	);
}
