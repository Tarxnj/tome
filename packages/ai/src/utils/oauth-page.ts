export const oauthPageHeaders = {
	"content-type": "text/html; charset=utf-8",
	"cache-control": "no-store",
	"referrer-policy": "no-referrer",
	"content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
} as const;

function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

const states = {
	success: { title: "Sign-in complete", color: "#8ff1ce", icon: "M6 12l4 4 8-8" },
	pending: { title: "One more step", color: "#ffd699", icon: "M12 6v6l4 2" },
	error: { title: "Sign-in failed", color: "#ffa997", icon: "M7 7l10 10M17 7L7 17" },
};

function page(state: keyof typeof states, message: string, details?: string): string {
	const { title, color, icon } = states[state];
	const waves = Array.from(
		{ length: 36 },
		(_, i) =>
			`<path d="M0 ${72 + 10 * i} C390 ${-74 + 20 * i} 660 ${670 - 9 * i} 1010 ${290 + i} S1370 ${38 + 8 * i} 1440 ${34 + i * 11}"/>`,
	).join("");
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · tome</title>
<style>
*{box-sizing:border-box}
html{color-scheme:dark;background:#080b13;color:#f4f7ff;font:16px system-ui,sans-serif}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;position:relative;isolation:isolate;
background:radial-gradient(ellipse at 50% 15%,#19263a88,transparent 55%),radial-gradient(ellipse at 0% 85%,#184857a6,transparent 48%),radial-gradient(ellipse at 100% 85%,#392964a6,transparent 52%)}
header{position:absolute;top:clamp(20px,6vh,68px);display:flex;align-items:center;gap:10px;letter-spacing:-.04em;font-size:21px;font-weight:600}
.wall{position:absolute;inset:auto 0 0;width:100%;height:42%;z-index:-1;pointer-events:none}
main{max-width:min(100%,34rem);min-width:0;text-align:center;padding:7rem 1.5rem 10rem;overflow-wrap:anywhere}
.status{color:${color};border:1px solid currentColor;border-radius:50%;padding:15px;background:color-mix(in srgb,currentColor 9%,transparent);box-shadow:0 0 56px color-mix(in srgb,currentColor 17%,transparent)}
h1{font-size:clamp(2rem,5vw,3.25rem);font-weight:560;letter-spacing:-.055em;line-height:1.1;margin:24px 0 16px}
p{margin:auto;max-width:38ch;color:#bbc5d6;font-size:clamp(1rem,2vw,1.125rem);line-height:1.6;text-wrap:balance}
pre{white-space:pre-wrap;max-height:10rem;overflow:auto;text-align:left;border:1px solid #ffffff28;border-radius:.75rem;background:#080b13d9;padding:1rem;font-size:.875rem}
@media(max-width:600px),(max-height:560px){.wall{height:28%}main{padding-block:6rem 8rem}}
@media(prefers-reduced-motion:no-preference){.status{animation:enter .42s ease-out}@keyframes enter{from{opacity:0;transform:translateY(6px) scale(.9)}}}
</style>
</head>
<body>
<header><svg width="30" height="30" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true"><path d="M1 3H9C12.5 3 15 5 16 8C17 5 19.5 3 23 3H31L28 9H23C19.5 9 17.5 10 16 12C14.5 10 12.5 9 9 9H4Z M5 11H9C12 11 14.4 12 16 14.6C17.6 12 20 11 23 11H27L24 17H20V30L16 27L12 30V17H8Z"/></svg><span>tome</span></header>
<main>
<svg class="status" width="68" height="68" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon}"/></svg>
<h1>${title}</h1>
<p>${escapeHtml(message)}</p>
${details ? `<pre>${escapeHtml(details)}</pre>` : ""}
</main>
<svg class="wall" viewBox="0 0 1440 520" preserveAspectRatio="none" aria-hidden="true">
<linearGradient id="light"><stop stop-color="#7bf6db"/><stop offset=".5" stop-color="#6899ff"/><stop offset="1" stop-color="#c8a5ff"/></linearGradient>
<g fill="none" stroke="url(#light)" stroke-opacity=".36" stroke-width="1.4">${waves}</g>
</svg>
</body>
</html>`;
}

export function oauthSuccessHtml(message: string): string {
	return page("success", message);
}

export function oauthPendingHtml(message: string): string {
	return page("pending", message);
}

export function oauthErrorHtml(message: string, details?: string): string {
	return page("error", message, details);
}
