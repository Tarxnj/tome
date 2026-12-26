import { lazyApi } from "../shared/lazy.ts";
export const tomeMessagesApi = () => lazyApi(() => import("./messages.ts"));
