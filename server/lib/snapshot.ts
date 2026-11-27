import { Buffer } from "node:buffer";
import { gzipSync, gunzipSync } from "node:zlib";

export function packSnapshot(snapshot: unknown) {
  const json = JSON.stringify(snapshot);
  return { gzip: gzipSync(json).toString("base64") };
}

export function unpackSnapshot(snapshot: unknown): unknown {
  if (snapshot && typeof snapshot === "object" && "gzip" in snapshot && typeof snapshot.gzip === "string") {
    return JSON.parse(gunzipSync(Buffer.from(snapshot.gzip, "base64")).toString("utf8"));
  }
  return snapshot;
}
