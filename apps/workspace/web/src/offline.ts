import { matchLocale } from "@tome/kit/web";
import { languagePreference, readPreference } from "./lib/device-preferences";
import type { InterfaceLanguage } from "./languages/catalogs";
import copy from "./languages/offline";

const chosen = readPreference(languagePreference);
const languages = Object.keys(copy).filter((name): name is InterfaceLanguage => name !== "en");
const { language, direction } = matchLocale(
	["en", ...languages],
	chosen && Object.hasOwn(copy, chosen) ? [chosen] : navigator.languages,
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
element("heading").textContent = text.heading;
element("detail").textContent = text.detail;
const retry = element("retry");
retry.textContent = text.retry;
const connection = element("connection");
connection.textContent = text.privacy;
let checking = false;
let timer: number | undefined;
let delay = 1000;
function schedule() {
	clearTimeout(timer);
	if (document.hidden) return;
	timer = window.setTimeout(() => reconnect(false), delay);
	delay = Math.min(30000, delay * 2);
}
async function reconnect(manual: boolean) {
	if (document.hidden || checking) return;
	clearTimeout(timer);
	if (!manual && !navigator.onLine) return schedule();
	checking = true;
	retry.setAttribute("disabled", "");
	if (manual) connection.textContent = text.checking;
	try {
		const response = await fetch("/tome.webmanifest", {
			cache: "no-store",
			credentials: "omit",
			redirect: "error",
			signal: AbortSignal.timeout(8000),
		});
		const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
		if (response.status !== 200 || type !== "application/manifest+json") throw new Error("Host unavailable");
		window.location.reload();
	} catch {
		connection.textContent = text.failed;
		checking = false;
		retry.removeAttribute("disabled");
		schedule();
	}
}
retry.addEventListener("click", () => reconnect(true));
window.addEventListener("online", () => reconnect(false));
document.addEventListener("visibilitychange", () => (document.hidden ? clearTimeout(timer) : reconnect(false)));
schedule();
