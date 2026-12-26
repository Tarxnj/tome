import { LanguageProvider } from "./lib/language";
import { createRoot } from "react-dom/client";
import { Guest } from "../../plugins/sharing/web/guest";
import "./styles.css";

const scheme = window.matchMedia("(prefers-color-scheme: dark)");
function followDevice() {
	document.documentElement.classList.toggle("dark", scheme.matches);
}
followDevice();
scheme.addEventListener("change", followDevice);
const root = document.getElementById("root");
if (!root) throw new Error("Guest page root is missing.");
createRoot(root).render(
	<LanguageProvider>
		<Guest />
	</LanguageProvider>,
);
