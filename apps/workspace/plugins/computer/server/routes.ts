import { handleComputerRequest } from "./requests.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { safeDecodeParam } from "../../../src/http/http-body.js";
export const computerApp: AppExtension = {
	name: "computer",
	toolGroups: ["browser"],
	start({ db, computer, runtime }) {
		return {
			async handle({ req, res, url, method }) {
				const path = url.pathname;
				const compMatch = path.match(/^\/api\/computers\/([^/]+)\/(.+)$/);
				if (compMatch?.[2]) {
					const agentId = safeDecodeParam(compMatch[1]);
					const sub = compMatch[2];
					await handleComputerRequest(req, res, url, method, agentId, sub, db, computer, runtime);
					return true;
				}

				return false;
			},
		};
	},
};
