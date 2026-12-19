import { EventHub as Hub } from "@tome/spine/sync";
import type { ServerEvent } from "@tome/shared";

/** Broadcast the workspace protocol to authenticated devices. */
export class EventHub<Event = ServerEvent> extends Hub<Event> {}
