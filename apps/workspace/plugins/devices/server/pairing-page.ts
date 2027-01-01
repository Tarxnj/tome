import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";

// Refresh the public offline page even if unpairing left the worker registered.
const installShell = `if ("serviceWorker" in navigator) navigator.serviceWorker.register("/phone-worker.js",{updateViaCache:"none"}).then(reg=>reg.active?.postMessage("check-shell")).catch(()=>console.warn("Offline startup unavailable."));`;
const useLink = `
	const pass = location.hash.slice(1);
	history.replaceState(null, "", "/pair-device");
	if (/^[A-Za-z0-9_-]{43}$/.test(pass)) {
		const form = document.querySelector("form");
		form.addEventListener("formdata", event => event.formData.set("token", pass));
		form.hidden = false;
		document.querySelector("[role=alert]").hidden = true;
	}
`;

export function pairingPage(
	res: ServerResponse,
	state: "pair" | "retry" | "continue" | "owner-retry" | "link" | "link-retry" = "pair",
	offerLogin = false,
): void {
	const script = state === "link" ? useLink : state === "pair" ? installShell : "";
	const scriptHash = createHash("sha256").update(script).digest("base64");
	res.writeHead(state.endsWith("retry") ? 401 : 200, {
		"content-type": "text/html; charset=utf-8",
		"cache-control": "no-store",
		"referrer-policy": "same-origin",
		"content-security-policy": `default-src 'none'; manifest-src 'self'; img-src 'self'; form-action 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; script-src 'sha256-${scriptHash}'; worker-src 'self'`,
	});
	const form =
		state === "link" || state === "link-retry"
			? `
	<h1>Pair this device</h1>
	<p role="alert">This link is missing, expired or already used. Create a new link in Settings → Devices on your computer.</p>
	<form method="post" action="/pair" hidden>
		<p>Continue only if you created this link on your computer. This device can use your chats and connected accounts, edit files and run tools.</p>
		<label for="name">Device name</label>
		<input id="name" name="name" maxlength="60" value="My phone" autocomplete="off" required>
		<button>Pair this device</button>
	</form>`
			: `
	<h1>Pair this phone</h1>
	<p>On your computer, open <b>Settings → Devices</b> and select <b>Get pairing code</b>.</p>
	${state === "retry" ? '<p role="alert">Check the digits. The code may have expired or already been used.</p>' : ""}
	<form method="post" action="/pair">
		<label for="code">Pairing code</label>
		<input id="code" name="code" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="one-time-code" required placeholder="00000000">
		<label for="name">Device name</label>
		<input id="name" name="name" maxlength="60" value="My phone" autocomplete="off" required>
		<button>Pair this device</button>
	</form>
	<details${state === "retry" ? " open" : ""}>
		<summary>Already entered a code?</summary>
		<p>If your computer shows <b>Waiting for device</b>, reopen tome in this browser. If this form returns, allow cookies for this site. On your computer, revoke the waiting device and get a new code.</p>
	</details>
	<small>Pair only your own phone. It can use your chats, edit files and run tools.</small>
	${
		offerLogin
			? `<details${state === "owner-retry" ? " open" : ""}>
		<summary>Sign in with an owner key</summary>
		<p>Open your own workspace on this host. Use a separate browser profile for each person.</p>
		${state === "owner-retry" ? '<p role="alert">Check your owner key or ask the computer administrator for a new one.</p>' : ""}
		<form method="post" action="/owner-login">
			<label for="owner-key">Owner key</label>
			<input id="owner-key" name="key" type="password" autocomplete="current-password" maxlength="43" required>
			<label for="owner-device">Sign-in label</label>
			<input id="owner-device" name="name" autocomplete="off" maxlength="60" required value="My browser">
			<button>Open my workspace</button>
		</form>
	</details>`
			: ""
	}`;
	res.end(`<!doctype html><html lang="en"><head>
	<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
	<title>Connect to tome</title><link rel="manifest" href="/tome.webmanifest"><link rel="apple-touch-icon" href="/tome-icon.png">
	<style>
	:root{color-scheme:dark;font:16px/1.5 system-ui;--ink:#f5f5f5;--muted:#b4b4b4;--border:#393939;--surface:#1b1b1b;--base:#101010;--focus:#fff}
	*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--base);display:grid;min-height:100svh;place-items:center;padding:18px}
	main{max-width:25rem;width:100%;padding:clamp(22px,6vw,34px);background:var(--surface);border:1px solid var(--border);border-radius:22px;box-shadow:0 12px 40px #13172908}
	header{display:flex;gap:10px;align-items:center;font-size:1.1rem;font-weight:650}img{border-radius:10px}
	h1{margin:26px 0 8px;line-height:1.14;letter-spacing:-.04em;font-size:1.8rem}
	p,small{color:var(--muted);font-size:.92rem;margin:0}small{display:block;font-size:.8rem;margin-top:18px}b{color:var(--ink);font-weight:550}
	label{display:block;margin:20px 0 6px;font-size:.9rem;font-weight:550}
	input,button,a{display:block;width:100%;font:inherit;padding:12px 14px;border:1px solid var(--border);border-radius:11px;background:var(--surface);color:var(--ink)}
	input{min-width:0;background:var(--base)}input:focus-visible,button:focus-visible,a:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
	#code{font:600 1.4rem ui-monospace,monospace;letter-spacing:.24em;text-align:center}
	button,a{margin-top:24px;background:var(--ink);border:0;color:var(--surface);font-weight:600;text-align:center;text-decoration:none;cursor:pointer}
	details{margin-top:16px;font-size:.92rem}summary{cursor:pointer}details p{margin-top:6px}
	[role=alert]{margin-top:16px;color:#ffaca8}
	</style></head><body><main>
	<header><img src="/tome-icon.png" width="38" height="38" alt="">tome</header>
	${state === "continue" ? '<h1>Continue to tome</h1><p>Open your workspace or pair this phone with your computer.</p><a href="/">Open tome</a>' : form}
	</main>${script ? `<script>${script}</script>` : ""}</body></html>`);
}
