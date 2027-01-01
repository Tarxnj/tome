import { Button } from "@/components/ui/primitives";
import { readPreference, writePreference } from "@/lib/device-preferences";
import { useLabels } from "@/lib/language";
import { channelPath, type Navigate } from "@/lib/workspace-routes";
import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from "react";
import { workLocationLabel } from "@/lib/display-format";
import { isPairedDevice } from "@/lib/session-token";
import { requestData } from "@/lib/http-client";
import { approvalLabels, GuideProgressSchema, type GuideProgress, type Agent, type Skill } from "@tome/shared";
import type { modelSelection } from "../../providers/model-selection";
import { useWorkspaceScope } from "../../agents/web/workspace-scope";

const updates = new EventTarget();
function subscribe(render: () => void) {
	updates.addEventListener("guide", render);
	window.addEventListener("storage", render);
	return () => {
		updates.removeEventListener("guide", render);
		window.removeEventListener("storage", render);
	};
}

type Stage = "message" | GuideProgress["stage"];
const key = (profile: string) => `tome.session-guide.${profile}`;
const endpoint = (profile: string) => `/api/session-guide?profile=${encodeURIComponent(profile)}`;
const refresh = () => updates.dispatchEvent(new Event("guide"));
const failed = new Set<string>();
let pending = Promise.resolve();

function localStep(profile: string, stage?: Stage, chat = "") {
	writePreference(key(profile), stage ? `${stage}/${chat}` : null);
	refresh();
}

export async function savedGuide(profile: string) {
	await pending;
	return (await requestData(GuideProgressSchema, endpoint(profile))).progress;
}
export function resumeGuide(profile: string, { stage, chat }: GuideProgress) {
	failed.delete(profile);
	localStep(profile, stage, chat);
}

function save(profile: string, stage?: Stage, chat = "") {
	const previous = readPreference(key(profile))?.split("/")[1];
	localStep(profile, stage, chat);
	if (stage === "message" || !(chat || previous)) return;
	// A slow first save cannot overtake the end of the guide. Drafts never leave this device.
	pending = pending.then(async () => {
		try {
			const { progress } = await requestData(GuideProgressSchema, endpoint(profile), {
				method: "PUT",
				body: JSON.stringify({ stage: stage ?? "done", chat: chat || previous }),
				keepalive: true,
				signal: AbortSignal.timeout(8000),
			});
			if (stage && progress?.chat !== chat) failed.add(profile);
			else failed.delete(profile);
		} catch {
			failed.add(profile);
		}
		refresh();
	});
}
export function beginGuide(profile: string) {
	save(profile, "message");
}
export function guideChatStarted(profile: string, chat: string) {
	if (readPreference(key(profile)) === "message/") save(profile, "review", chat);
}

const Guide = createContext<{ profile: string; stage: string; chat: string; navigate: Navigate } | null>(null);
export function SessionGuide({ children, navigate }: { children: ReactNode; navigate: Navigate }) {
	const { id } = useWorkspaceScope();
	const value = useSyncExternalStore(subscribe, () => readPreference(key(id)));
	const [stage, chat = ""] = value?.split("/") ?? [];
	return <Guide.Provider value={stage ? { profile: id, stage, chat, navigate } : null}>{children}</Guide.Provider>;
}

export function useGuideFile(chat: string, editable: boolean) {
	const guide = useContext(Guide);
	useEffect(() => {
		if (editable && guide?.stage === "review" && guide.chat === chat) save(guide.profile, "edit", chat);
	}, [guide, chat, editable]);
	return () => {
		if (guide?.chat === chat && readPreference(key(guide.profile)) === `edit/${chat}`)
			save(guide.profile, "history", chat);
	};
}

export function enabledFileTools(profile: Agent | undefined, target: Agent | undefined) {
	return ["read", "write", "edit"].filter(
		(name) => profile?.enabledTools.includes(name) && target?.enabledTools.includes(name),
	);
}

type Setup = {
	profile: Agent | undefined;
	target: Agent | undefined;
	unavailable: boolean;
	fileTools: string[];
	skills: Skill[];
	choice: ReturnType<typeof modelSelection>;
	policy: Agent["toolPolicy"] | null | undefined;
};

function SetupReview({ setup, manageProviders }: { setup: Setup; manageProviders: () => void }) {
	const t = useLabels();
	const { isolateWorkspaces } = useWorkspaceScope();
	const { profile, target, choice, skills, fileTools, policy, unavailable } = setup;
	const machine = target?.projectMachine;
	const account = choice.connection;
	return (
		<details className="min-w-0 basis-full">
			<summary className="w-fit cursor-pointer select-none py-1.5 text-muted-foreground hover:text-foreground max-sm:py-3">
				{t("Review setup")}
			</summary>
			<dl className="grid grid-cols-[minmax(min-content,30%)_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 border-t border-border py-3 leading-relaxed [overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
				<dt>{t("Model")}</dt>
				<dd>
					{account && choice.model ? (
						<>
							<bdi>{account.label}</bdi> · <bdi>{choice.model.label}</bdi>
						</>
					) : (
						<Button size="sm" variant="outline" onClick={manageProviders}>
							{t("Manage providers")}
						</Button>
					)}
				</dd>
				<dt>{t("Profile")}</dt>
				<dd>
					<bdi>{profile?.name}</bdi>
				</dd>
				<dt>{t("Project")}</dt>
				<dd>
					<bdi>
						{unavailable
							? t("That project is unavailable. Choose a different project or clear the selection.")
							: target?.kind === "project"
								? target.name
								: t("No project")}
					</bdi>
				</dd>
				{!unavailable && (
					<>
						<dt>{t("Work location")}</dt>
						<dd>
							<bdi>{workLocationLabel(t, isPairedDevice(), machine)}</bdi>
							{!machine &&
								(isolateWorkspaces ? (
									<div>
										{t(
											"This host gives each chat its own files and terminal. The browser and connected apps are shared.",
										)}
									</div>
								) : (
									<div className="font-mono" dir="auto">
										{target?.workspaceDir}
									</div>
								))}
						</dd>
						<dt>{t("Chat approvals")}</dt>
						<dd>{policy ? t(approvalLabels[policy]) : t("Use workspace setting")}</dd>
						<dt>{t("File tool settings")}</dt>
						<dd className="flex flex-wrap gap-x-3">
							{fileTools.length ? fileTools.map((tool) => <code key={tool}>{tool}</code>) : t("None")}
						</dd>
						<dt>{t("Skills")}</dt>
						<dd>
							{skills.length ? (
								<div className="max-h-28 overflow-y-auto flex flex-wrap gap-x-3">
									{skills.map((skill) => (
										<code dir="ltr" key={skill.slug}>
											/{skill.slug}
										</code>
									))}
								</div>
							) : (
								t("None")
							)}
						</dd>
					</>
				)}
			</dl>
		</details>
	);
}

export function GuideHint(
	props:
		| { page: "home"; insert: (text: string) => void; setup: Setup; manageProviders: () => void }
		| { page: "chat"; chat: string; openFiles?: (() => void) | undefined }
		| { page: "files"; chat: string },
) {
	const guide = useContext(Guide);
	const t = useLabels();
	const { id, chats, profiles, projects } = useWorkspaceScope();
	const offline = useSyncExternalStore(subscribe, () => failed.has(id));
	useEffect(() => {
		if (guide?.stage === "history" && props.page === "home") save(guide.profile, "return", guide.chat);
	}, [guide, props.page]);
	if (!guide) return null;
	const { stage, chat, profile, navigate } = guide;
	const end = () => save(profile);
	function hint(step: number, title: string, body: string, controls?: ReactNode, details?: ReactNode) {
		return (
			<section
				aria-label={t("Guided session")}
				className={`${props.page === "files" ? "m-2" : "mb-2"} flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-border bg-secondary/50 px-3 py-2 text-start text-xs`}
			>
				<div className="min-w-0 flex-1 basis-52" role="status">
					<div className="flex items-center gap-2 font-medium">
						<span className="font-mono text-muted-foreground">{step}/4</span>
						{title}
					</div>
					{offline && <p role="alert">{t("Guide changes are saved on this device only.")}</p>}
					<div className="mt-1 leading-relaxed text-muted-foreground">{body}</div>
				</div>
				<div className="flex flex-wrap items-center gap-1">
					{controls}
					<Button size="sm" className="max-sm:min-h-11" variant="ghost" onClick={end}>
						{step === 4 ? t("Finish guide") : t("End guide")}
					</Button>
				</div>
				{details}
			</section>
		);
	}
	function action(label: string, run: () => void) {
		return (
			<Button size="sm" className="max-sm:min-h-11" variant="outline" onClick={run}>
				{label}
			</Button>
		);
	}
	if (props.page === "home") {
		if (stage === "message")
			return hint(
				1,
				t("Send your first message"),
				t("Choose a model below. Review the folder and prompt before sending."),
				action(t("Insert example"), () =>
					props.insert(
						!props.setup.unavailable &&
							!props.setup.target?.projectMachine &&
							props.setup.fileTools.includes("write")
							? t(
									"Create a three-item checklist for a trip in a new Markdown file. Leave existing files untouched.",
								)
							: t("Give me a three-item travel checklist here in chat without creating files."),
					),
				),
				<SetupReview setup={props.setup} manageProviders={props.manageProviders} />,
			);
		if (!chats.some((c) => c.id === chat))
			return hint(
				1,
				t("Chat unavailable"),
				t("Choose a new conversation for this guide."),
				action(t("Restart guide"), () => beginGuide(profile)),
			);
		return hint(
			stage === "return" || stage === "history" ? 3 : 2,
			t("Reopen your conversation"),
			t("You can also find it in your chat history."),
			action(t("Reopen chat"), () => navigate(channelPath(chat))),
		);
	}
	if (chat !== props.chat) return null;
	if (stage === "return")
		return hint(
			4,
			t("You’re ready"),
			t("Continue here or start a new conversation whenever you like."),
			!isPairedDevice() &&
				action(t("Pair a phone"), () => {
					end();
					navigate("/settings/devices");
				}),
		);
	if (stage === "history")
		return hint(
			3,
			t("Find this chat again"),
			t("Go home, then reopen this conversation."),
			action(t("Back to home"), () => navigate("/")),
		);
	if (stage !== "review" && stage !== "edit") return null;
	if (stage === "review") {
		const personal = profiles.find((p) => p.id === profile);
		const projectId = chats.find((c) => c.id === chat)?.projectId;
		const target = projectId ? projects.find((p) => p.id === projectId) : personal;
		if (target?.projectMachine || !enabledFileTools(personal, target).includes("write"))
			return hint(
				2,
				t("Review the reply"),
				t("Ask a follow-up or continue to find this conversation in your history."),
				action(t("Continue"), () => save(profile, "history", chat)),
			);
	}
	return hint(
		2,
		stage === "edit" ? t("Try a small edit") : t("Review the file"),
		stage === "edit"
			? t("Choose Edit file, change a line and save when the agent is idle.")
			: t("Check any approval request. Open a text file in Files when it’s ready."),
		<>
			{props.page === "chat" && props.openFiles && action(t("Files"), props.openFiles)}
			{action(t("Skip file step"), () => save(profile, "history", chat))}
		</>,
	);
}
