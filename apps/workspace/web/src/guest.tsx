import { watchColorScheme } from "@tome/spine/web";
import { LanguageProvider } from "./lib/language";
import { createRoot } from "react-dom/client";
import { Guest } from "../../plugins/sharing/web/guest";
import "./styles.css";

watchColorScheme("system", (scheme) => document.documentElement.classList.toggle("dark", scheme === "dark"));
const root = document.getElementById("root");
if (!root) throw new Error("Guest page root is missing.");
createRoot(root).render(
	<LanguageProvider>
		<Guest />
	</LanguageProvider>,
);
