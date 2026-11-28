import assert from "node:assert/strict";

const site = "https://tonizavar.github.io/sklad-terminal/terminal/";
const origin = new URL(site).origin;
const api = "https://ugbilotrqhpfgatxarce.supabase.co/functions/v1/warehouse-terminal/api";
const get = (path) => fetch(api + path, { headers: { origin } });
const field = (response) => response.result.data.json;

const page = await fetch(site);
assert.equal(page.status, 200);
const html = await page.text();
assert.match(html, /Складской терминал/);
for (const [, path] of html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)) {
  assert.equal((await fetch(new URL(path, site))).status, 200, path);
}
const version = await get("/version");
assert.equal(version.status, 200);
assert.equal(version.headers.get("access-control-allow-origin"), origin);
assert.match((await version.json()).version, /^[a-zA-Z0-9._-]{1,100}$/);
const frontendVersion = await fetch(new URL("build-id.txt", site));
assert.equal(frontendVersion.status, 200);
assert.match((await frontendVersion.text()).trim(), /^[a-zA-Z0-9._-]{1,100}$/);

const status = await get("/trpc/auth.status");
assert.equal(status.status, 200);
assert.equal(field(await status.json()).configured, true);

const anonymous = await get("/trpc/devices.pull");
assert.equal(anonymous.status, 401);
const cors = await fetch(api + "/trpc/devices.applyOperation", {
  method: "OPTIONS",
  headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-operator-session" },
});
assert.match(cors.headers.get("access-control-allow-headers") ?? "", /x-operator-session/i);
console.log("Pages assets, release version, Supabase connection, anonymous access, and CORS passed.");
