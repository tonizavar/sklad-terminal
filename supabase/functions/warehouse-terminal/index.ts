// The build generates server.mjs from the same server used by the smoke tests.
import app from "./server.mjs";

Deno.serve((request) => {
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(/^\/(?:functions\/v1\/)?warehouse-terminal(?:-v[0-9]+)?(?=\/|$)/, "") || "/";
  return app.fetch(new Request(url, request));
});
