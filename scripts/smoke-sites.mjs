import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { createTRPCProxyClient, httpLink } from "@trpc/client";
import superjson from "superjson";

const runtime = new Miniflare({
  modules: true,
  scriptPath: "dist/server/index.js",
  compatibilityDate: "2025-09-01",
  compatibilityFlags: ["nodejs_compat"],
  d1Databases: { DB: "smoke" },
});

try {
  const db = await runtime.getD1Database("DB");
  for (const name of (await readdir("drizzle")).filter((file) => file.endsWith(".sql")).sort()) {
    const migration = await readFile(`drizzle/${name}`, "utf8");
    await db.batch(migration.split("--> statement-breakpoint").map((sql) => db.prepare(sql.trim())));
  }
  const origin = String(await runtime.ready).replace(/\/$/, "");
  let ownerToken;
  const connect = (token) => createTRPCProxyClient({
    links: [httpLink({
      url: `${origin}/api/trpc`,
      transformer: superjson,
      headers: () => ({ "x-operator-session": token() ?? "" }),
    })],
  });
  const api = connect(() => ownerToken);

  const landing = await fetch(`${origin}/`);
  assert.equal(landing.status, 200);
  const html = await landing.text();
  for (const [, path] of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
    assert.equal((await fetch(`${origin}${path}`)).status, 200);
  }
  assert.equal((await fetch(`${origin}/equipment`, { headers: { Accept: "text/html" } })).status, 200);
  assert.equal((await fetch(`${origin}/api/version`)).status, 200);
  assert.equal((await fetch(`${origin}/api/import`, { method: "POST" })).status, 404);
  assert.equal((await api.auth.status.query()).configured, false);
  await assert.rejects(api.devices.pull.query({}), /OPERATOR_LOGIN_REQUIRED/);
  const terminalId = "smoke-terminal";
  const owner = { employeeId: "SMOKE-OWNER", pin: "739028", terminalId };
  const setup = await api.auth.setup.mutate(owner);
  assert.equal(setup.profile.role, "owner");
  ownerToken = setup.token;
  const staff = await api.auth.register.mutate({
    employeeId: "SMOKE-STAFF", displayName: "Тестовый оператор", pin: "861934", terminalId,
  });
  const operator = connect(() => staff.token);
  const serial = "0123456789";
  const device = { serial, status: "free", version: "initial" };
  const change = (before, after, action) => ({ serial, before, after, action, ts: new Date().toISOString() });
  const operation = (id, ...changes) => ({ id: `smoke-${id}`, terminalId, changes });
  const create = operation("create", change(null, device, "Регистрация"));
  await assert.rejects(operator.devices.applyOperation.mutate(create), /OWNER_REQUIRED/);
  const [first, replay] = await Promise.all([api.devices.applyOperation.mutate(create), api.devices.applyOperation.mutate(create)]);
  assert.deepEqual(first, { status: "applied" });
  assert.deepEqual(replay, first);
  const initial = await api.devices.pull.query({});
  assert.equal(initial.devices.length, 1);
  const beforeIssue = initial.devices[0];
  assert.deepEqual(
    await operator.devices.applyOperation.mutate(operation(
      "issue", change(beforeIssue, { ...beforeIssue, status: "issued", holder: "ТЕСТОВЫЙ СОТРУДНИК" }, "Выдача"),
    )),
    { status: "applied" },
  );
  const delta = await api.devices.pull.query({ after: initial.cursor });
  const issued = delta.devices[0];
  assert.equal(issued.status, "issued");
  assert.deepEqual(
    await operator.devices.applyOperation.mutate(operation("return", change(issued, { ...issued, status: "free" }, "Приём"))),
    { status: "applied" },
  );
  assert.equal((await api.devices.history.query({ serial })).length, 3);
  assert.equal((await api.reports.fleet.query()).length, 1);
  assert.equal((await api.reports.debts.query()).rows.length, 0);
  await api.reports.violationSummary.query();
  const backup = await api.backups.create.mutate();
  assert.equal((await api.backups.list.query())[0].name, backup.name);
  const snapshot = await api.backups.download.query({ name: backup.name });
  assert.equal(snapshot.devices.length, 1);
  assert.equal(snapshot.movements.length, 3);
  await api.backups.remove.mutate({ name: backup.name });
  assert.equal((await api.backups.list.query()).length, 0);
  await api.auth.logout.mutate();
  await assert.rejects(api.auth.session.query(), /OPERATOR_LOGIN_REQUIRED/);
  const login = await api.auth.login.mutate(owner);
  assert.equal(login.status, "ok");
  console.log("Passed: shell, assets, auth, owner permissions, concurrent retry, fleet delta, issue, return, reports and backups.");
} finally {
  await runtime.dispose();
}
