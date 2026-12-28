import { webObjects } from "@tome/spine/web";
import { openSessionSocket } from "./session-socket";

export const sessionObjects = webObjects(
	(refresh, signal) => openSessionSocket("/ws/objects?heartbeat=1", refresh, signal),
	{ heartbeat: true },
);
