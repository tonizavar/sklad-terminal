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
  if (cookie) headers["x-operator-session"] = cookie;
  if (!get) headers["content-type"] = "application/json";
  const url = new URL("/functions/v1/warehouse-terminal-v3/api/trpc/" + proc, "https://localhost:3338");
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
  return { ...r, header: r.data.token };
}
function item(serial) {
  return { serial, model: "Point", status: "free", holder: "", shift: "—", issuedAt: null, lastMove: null, defect: "", version: "initial", deletedAt: null };
}
function operation(terminalId, serial, before, after, action, id = randomUUID()) {
  return { id, terminalId, changes: [{ serial, before, after, action, worker: after?.holder || before?.holder || "", ts: new Date().toISOString() }] };
}

test("Hosted edge: owner invitation, shared PostgreSQL, idempotent replay, reset and revoke", async () => {
  const negative = await request("devices.pull", { after: 0 }, { get: true });
  assert.equal(negative.status, 401);
  const site = await fetch(origin + "/sklad-terminal/terminal/");
  assert.equal(site.status, 200);
  assert.match(await site.text(), /Content-Security-Policy/);
  const api = "https://localhost:3338/functions/v1/warehouse-terminal-v3/api";
  const version = await fetch(api + "/version", {headers: {origin}});
  assert.equal(version.status, 200);
  assert.equal(version.headers.get("access-control-allow-origin"), origin);
  assert.equal((await fetch(api + "/log", { method:"POST" })).status, 404);
  const a = await login(ownerId, ownerPin, postA);
  assert.match(a.data.token, /^[a-f0-9]{64}$/);
  assert.equal(a.cookie, null);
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

test("employees register themselves; only an owner admits them and can reset the PIN", async () => {
  const name = "LABREG01";
  const pin = "39456173";
  const a = await login(ownerId, "85312466", postA);
  const submit = await rpc("registration.submit", { employeeId:name, displayName:"Учебный сотрудник",pin });
  assert.equal(submit.data.status,"received");
  assert.equal((await login(name,pin,postB)).data.status,"invalid");
  assert.equal((await request("registration.pending",undefined,{get:true})).status,401);
  const pending = await rpc("registration.pending",undefined,{get:true,cookie:a.header});
  assert.equal(pending.data[0].employeeId,name);
  assert.equal(pending.data[0].pinHash,undefined);
  await rpc("registration.review",{employeeId:name,approve:true},{cookie:a.header});
  const employee=await login(name,pin,postB);
  assert.equal(employee.data.profile.role,"operator");
  assert.equal(employee.data.profile.mustChangePin,false);
  assert.equal((await request("registration.pending",undefined,{get:true,cookie:employee.header})).status,403);
  const reset=await rpc("operators.resetPin",{employeeId:name},{cookie:a.header});
  assert.match(reset.data.temporaryPin,/^[0-9]{12}$/);
  assert.equal((await request("auth.session",undefined,{get:true,cookie:employee.header})).status,401);
  assert.equal((await login(name,pin,postB)).data.status,"invalid");
  const temporary=await login(name,reset.data.temporaryPin,postB);
  assert.equal(temporary.data.profile.mustChangePin,true);
  await rpc("auth.changePin",{newPin:"14627893"},{cookie:temporary.header});
  assert.equal((await login(name,reset.data.temporaryPin,postB)).data.status,"invalid");
  assert.equal((await login(name,"14627893",postB)).data.profile.mustChangePin,false);
});
