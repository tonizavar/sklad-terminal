import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const origin = process.env.TERMINAL_ORIGIN;
const ownerId = process.env.TERMINAL_OWNER_ID;
const ownerPin = process.env.TERMINAL_OWNER_PIN;
if (!origin || !ownerId?.startsWith("LAB") || !ownerPin || !["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname)) {
  throw new Error("Run only against a fresh loopback lab with a synthetic LAB owner.");
}
const postA = "test-post-alpha", postB = "test-post-bravo";
async function request(proc, data, { cookie, get = false } = {}) {
  const headers = { origin };
  if (cookie) headers.cookie = cookie;
  if (!get) headers["content-type"] = "application/json";
  const url = new URL("/api/trpc/" + proc, origin);
  if (get && data !== undefined) url.searchParams.set("input", JSON.stringify({ json: data }));
  const r = await fetch(url, { method: get ? "GET" : "POST", headers, body: get ? undefined : JSON.stringify({ json: data }) });
  const result = await r.json();
  return { status: r.status, data: result.result?.data?.json, cookie: r.headers.get("set-cookie"), detail: result.error?.json?.message };
}
async function rpc(proc, data, opts) {
  const r = await request(proc, data, opts);
  assert.equal(r.status, 200, proc + " " + r.detail);
  return r;
}
async function login(employeeId, pin, terminalId) {
  const r = await rpc("auth.login", { employeeId, pin, terminalId });
  return { ...r, header: r.cookie?.split(";")[0] };
}
function item(serial) {
  return { serial, model: "Point", status: "free", holder: "", shift: "—", issuedAt: null, lastMove: null, defect: "", version: "initial", deletedAt: null };
}
function operation(terminalId, serial, before, after, action, id = randomUUID()) {
  return { id, terminalId, changes: [{ serial, before, after, action, worker: after?.holder || before?.holder || "", ts: new Date().toISOString() }] };
}

test("LAN: owner invitation, shared PostgreSQL, idempotent replay, reset and revoke", async () => {
  const negative = await request("devices.pull", { after: 0 }, { get: true });
  assert.equal(negative.status, 401);
  assert.equal((await fetch(origin + "/people")).status, 200);
  assert.equal((await fetch(origin + "/.env.lan")).status, 404);
  assert.equal((await fetch(origin + "/api/log", { method:"POST" })).status, 404);
  const a = await login(ownerId, ownerPin, postA);
  assert.equal(a.data.token, null);
  assert.match(a.cookie, /Secure/i);
  assert.match(a.cookie, /HttpOnly/i);
  assert.match(a.cookie, /SameSite=Strict/i);
  assert.equal(a.data.profile.mustChangePin, true);
  assert.equal((await request("devices.pull", { after: 0 }, { get:true, cookie:a.header })).status, 403);
  await rpc("auth.changePin", { newPin:"85312466" }, { cookie:a.header });
  const name = "LABPOSTB";
  await rpc("operators.create", { employeeId:name, displayName:"Лабораторный пост",pin:"53108836" }, { cookie:a.header });
  const b = await login(name,"53108836",postB);
  assert.equal(b.data.profile.mustChangePin, true);
  await rpc("auth.changePin",{newPin:"57412966"},{cookie:b.header});
  assert.equal((await request("operators.list",undefined,{get:true,cookie:b.header})).status,403);
  const serial = "0123400001";
  const reg = operation(postA, serial, null, item(serial), "Регистрация");
  assert.equal((await rpc("devices.applyOperation",reg,{cookie:a.header})).data.status,"applied");
  const pull = async (after, cookie) => (await rpc("devices.pull",{after},{get:true,cookie})).data;
  const firstB = await pull(0,b.header);
  const registered = firstB.devices.find(d=>d.serial===serial);
  assert.equal(registered?.status,"free");
  const issue = operation(postB,serial,registered,{...registered,status:"issued",holder:"LAB-BADGE-42",shift:"День"},"Выдача");
  const shared = await Promise.all([rpc("devices.applyOperation",issue,{cookie:b.header}),rpc("devices.applyOperation",issue,{cookie:b.header})]);
  assert.deepEqual(shared.map(x=>x.data.status),["applied","applied"]);
  const delta = await pull(firstB.cursor,a.header);
  const issued = delta.devices.find(d=>d.serial===serial);
  assert.equal(issued?.holder,"LAB-BADGE-42");
  assert.ok(delta.devices.every(d=>d.revision<=delta.cursor));
  const stale = operation(postA, serial, registered, {...registered, status:"issued",holder:"LAB-BADGE-99",shift:"День"},"Выдача");
  assert.equal((await rpc("devices.applyOperation",stale,{cookie:a.header})).data.status,"conflict");
  const history = await rpc("devices.history",{serial,limit:10},{get:true,cookie:a.header});
  assert.equal(history.data.filter(row=>row.action==="Выдача").length,1);
  const back = operation(postA,serial,issued,{...issued,status:"free",holder:""},"Возврат");
  assert.equal((await rpc("devices.applyOperation",back,{cookie:a.header})).data.status,"applied");
  assert.equal((await pull(delta.cursor,b.header)).devices[0].status,"free");
  await rpc("operators.resetPin",{employeeId:name,temporaryPin:"87591460"},{cookie:a.header});
  assert.equal((await request("auth.session",undefined,{get:true,cookie:b.header})).status,401);
  assert.equal((await login(name,"57412966",postB)).data.status,"invalid");
  const afterReset=await login(name,"87591460",postB);
  assert.equal(afterReset.data.profile.mustChangePin,true);
  await rpc("auth.changePin",{newPin:"61438975"},{cookie:afterReset.header});
  await rpc("operators.setActive",{employeeId:name,active:false},{cookie:a.header});
  assert.equal((await request("auth.session",undefined,{get:true,cookie:afterReset.header})).status,401);
  assert.equal((await login(name,"61438975",postB)).data.status,"invalid");
});
