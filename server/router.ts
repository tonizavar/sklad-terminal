import { createRouter, publicQuery } from "./middleware";
import { authRouter } from "./routers/auth";
import { devicesRouter } from "./routers/devices";
import { reportsRouter } from "./routers/reports";
import { operatorsRouter } from "./routers/operators";
import { registrationRouter } from "./routers/registration";
import { backupsRouter } from "./routers/backups";

export const appRouter = createRouter({
  ping: publicQuery.query(() => ({ ok: true, ts: Date.now() })),
  auth: authRouter,
  registration: registrationRouter,
  devices: devicesRouter,
  reports: reportsRouter,
  operators: operatorsRouter,
  backups: backupsRouter,
});

export type AppRouter = typeof appRouter;
