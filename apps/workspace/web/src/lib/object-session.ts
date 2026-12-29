import { workspaceObjectLimits } from "@tome/shared";
import { webObjects } from "@tome/kit/web";
import { openSessionSocket } from "./session-socket";

export const sessionObjects = webObjects(
	(refresh, signal) => openSessionSocket("/ws/objects?heartbeat=1", refresh, signal),
	{ ...workspaceObjectLimits, heartbeat: true },
);
