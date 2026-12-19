import { createTomeServer } from "../../../src/http/http-server.ts";

const [dataDir, file] = process.argv.slice(2);
const host = await createTomeServer({ dataDir, offeredExtensions: [file], port: 0, webDistDir: null });
const url = `${host.url}/api/host-modules`;
const headers = { "x-tome-token": host.token, "content-type": "application/json" };
const [{ id }] = await (await fetch(url, { headers })).json();
const response = await fetch(url, { method: "POST", headers, body: JSON.stringify({ id, action: "update" }) });
process.send(response.ok ? "committed" : await response.text());
