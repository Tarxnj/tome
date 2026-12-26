import { LanguageProvider } from "./lib/language";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { WorkspaceShell } from "./workspace-shell";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Workspace root element is missing");
createRoot(root).render(
	<StrictMode>
		<LanguageProvider>
			<WorkspaceShell />
		</LanguageProvider>
	</StrictMode>,
);
