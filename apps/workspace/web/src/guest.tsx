import { createRoot } from "react-dom/client";
import { Guest } from "../../plugins/sharing/web/guest";
import "./styles.css";

document.documentElement.classList.toggle("dark", window.matchMedia("(prefers-color-scheme: dark)").matches);
const root = document.getElementById("root");
if (!root) throw new Error("Guest page root is missing.");
createRoot(root).render(<Guest />);
