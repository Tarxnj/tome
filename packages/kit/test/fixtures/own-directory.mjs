import { tryProcessLock } from "../../src/sqlite/ownership.ts";
const owner = tryProcessLock(process.argv[2]);
process.send(Boolean(owner));
process.on("disconnect", () => owner?.release());
