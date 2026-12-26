import { lazyApi } from "../shared/lazy.ts";
export const googleInteractionsApi = () => lazyApi(() => import("./interactions.ts"));
