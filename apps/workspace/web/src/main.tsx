import { registerPhone } from "./lib/phone-worker";
import { isPairedDevice } from "./lib/session-token";
import { LanguageProvider } from "./lib/language";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WorkspaceShell } from "./workspace-shell";
import "./styles.css";

if (isPairedDevice() && "serviceWorker" in navigator) {
	void registerPhone().catch(() => undefined);
}

const root = document.getElementById("root");
if (!root) throw new Error("Workspace root element is missing");
createRoot(root).render(
	<StrictMode>
		<LanguageProvider>
			<WorkspaceShell />
		</LanguageProvider>
	</StrictMode>,
);
