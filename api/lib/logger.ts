import { currentRequestId } from "./requestcontext";
import { scrubCtx, scrubValue } from "./scrub";

type Level = "debug" | "info" | "warn" | "error";

// Reserved fields the caller must not be able to override from ctx — same gate
// clientlog.ts applies to browser-supplied context. Without it, a ctx carrying
// `level`/`msg`/`ts` would rewrite the line's own identity (and could relabel a
// `warn` as `error`, or forge a timestamp).
const RESERVED_KEYS = new Set(["ts", "level", "msg", "requestId"]);

function write(level: Level, msg: string, ctx?: Record<string, unknown>): void {
  // Serialization is inside the try: a cyclic or BigInt-bearing ctx throws, and
  // logging must never take a request down with it (the file sink below is
  // explicitly best-effort for the same reason).
  let line: string;
  try {
    // The request id is added here rather than at each call site: app code keeps
    // calling log.error(msg, ctx) and the correlation comes for free. It is
    // spread FIRST so an explicit ctx.requestId still wins.
    const requestId = currentRequestId();
    const extra = Object.fromEntries(
      Object.entries(scrubCtx(ctx) ?? {}).filter(([k]) => !RESERVED_KEYS.has(k))
    );
    line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      ...(requestId ? { requestId } : {}),
      // The message is scrubbed too: secrets frequently arrive inside it (a URL
      // with a query token), not only in ctx.
      msg: scrubValue(msg),
      ...extra,
    });
  } catch {
    return;
  }
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  // debug and info both go to stdout via console.log: the sandbox file sink is
  // what distinguishes them (the `level` field), and console.debug is a no-op
  // under some defaults, which would drop the line from stdout too.
  else console.log(line);

}

export function appendLine(line: string): void {
  console.log(line);
}

export const log = {
  info: (msg: string, ctx?: Record<string, unknown>) => write("info", msg, ctx),
  warn: (msg: string, ctx?: Record<string, unknown>) => write("warn", msg, ctx),
  error: (msg: string, ctx?: Record<string, unknown>) =>
    write("error", msg, ctx),
  // debug exists so app code has a file-backed level below info. Without it the
  // natural fallback is console.debug, which the sandbox file sink never sees —
  // so "verbose logging in the app" would silently be invisible to the agent.
  debug: (msg: string, ctx?: Record<string, unknown>) => write("debug", msg, ctx),
};


