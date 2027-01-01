import { matchLocale, watchColorScheme } from "@tome/kit/web";
import { languagePreference, readPreference } from "./lib/device-preferences";
import type { InterfaceLanguage } from "./languages/catalogs";
import copy from "./languages/offline";

const chosen = readPreference(languagePreference);
const languages = Object.keys(copy).filter((name): name is InterfaceLanguage => name !== "en");
const { language, direction } = matchLocale(
	["en", ...languages],
	chosen && Object.hasOwn(copy, chosen) ? [chosen] : navigator.languages,
	{ allowBaseLanguage: true },
);
const text = copy[language];
document.documentElement.lang = language;
document.documentElement.dir = direction;
document.title = text.title;
function element(id: string) {
	const found = document.getElementById(id);
	if (!found) throw new Error(`Missing offline element: ${id}`);
	return found;
}
const preference = readPreference("tome.theme");
watchColorScheme(preference === "light" || preference === "system" ? preference : "dark", (scheme) => {
	document.documentElement.dataset.theme = scheme;
});
const heading = element("heading");
const connection = element("connection");
const retry = element("retry");
const choices = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="destination"]'));
const path = window.location.pathname === "/offline.html" ? "/" : window.location.pathname;
const current = choices.find((choice) => choice.value === path);
element("resume").hidden = !!current;
if (current) current.checked = true;
for (const id of ["detail", "retry", "destination", "page", "home", "activity", "files"] as const)
	element(id).textContent = text[id];
element("fallback").hidden = true;
retry.hidden = false;
element("navigation").hidden = false;

type SessionStatus = "failed" | "opening" | "pairing";
type Connection = { kind: "waiting" | SessionStatus } | { kind: "checking"; controller: AbortController };
let state: Connection;
let timer: number | undefined;
let delay = 1000;
function show(next: Connection) {
	state = next;
	const leaving = state.kind === "opening" || state.kind === "pairing";
	heading.textContent = leaving ? text.connected : navigator.onLine ? text.unreachable : text.heading;
	connection.textContent = text[state.kind];
	if (state.kind === "waiting" || state.kind === "failed") retry.removeAttribute("disabled");
	else retry.setAttribute("disabled", "");
}
function schedule() {
	clearTimeout(timer);
	if (document.hidden || !navigator.onLine) return;
	timer = window.setTimeout(() => reconnect(false), delay);
	delay = Math.min(30000, delay * 2);
}

async function checkSession(signal: AbortSignal): Promise<SessionStatus> {
	const response = await fetch("/api/device-session", {
		method: "HEAD",
		cache: "no-store",
		mode: "same-origin",
		credentials: "same-origin",
		redirect: "error",
		signal,
	});
	if (response.status === 401 && response.headers.get("www-authenticate") === "TomeDevice") return "pairing";
	return response.status === 200 && response.headers.get("x-tome-device") === "paired" ? "opening" : "failed";
}

async function reconnect(manual: boolean) {
	if (document.hidden || (state.kind !== "waiting" && state.kind !== "failed")) return;
	clearTimeout(timer);
	if (!manual && !navigator.onLine) return;
	const controller = new AbortController();
	show({ kind: "checking", controller });
	const result = await checkSession(AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).catch(
		() => "failed" as const,
	);
	if (controller.signal.aborted) return;
	show({ kind: result });
	if (result === "failed") return schedule();
	const target = result === "opening" ? choices.find((choice) => choice.checked)?.value : path;
	if (target && target !== window.location.pathname) window.location.replace(target);
	else window.location.reload();
}

function pause() {
	clearTimeout(timer);
	if (state.kind === "opening" || state.kind === "pairing") return;
	if (state.kind === "checking") state.controller.abort();
	delay = 1000;
	show({ kind: "waiting" });
}
retry.addEventListener("click", () => reconnect(true));
window.addEventListener("online", () => reconnect(false));
window.addEventListener("offline", pause);
document.addEventListener("visibilitychange", () => (document.hidden ? pause() : reconnect(false)));
show({ kind: "waiting" });
schedule();
