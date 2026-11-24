"""Upload the one-row-per-INSERT MySQL dump included with Складской терминал."""
import argparse
import base64
import gzip
from concurrent.futures import ThreadPoolExecutor
from collections import Counter
from datetime import datetime, timezone
from getpass import getpass
import json
import os
import re
from urllib.request import Request, urlopen

INSERT_HEAD = re.compile(r"INSERT INTO `(\w+)` \(([^)]+)\) VALUES")
INSERT = re.compile(r"INSERT INTO `(\w+)` \(([^)]+)\) VALUES \((.*)\);")
TOKEN = re.compile(r"\s*(?:'((?:[^'\\]|\\.|'')*)'|(NULL|-?\d+))\s*(?:,|$)")
ESCAPES = {"0": "\0", "n": "\n", "r": "\r", "t": "\t", "b": "\b", "Z": "\x1a"}
DATES = {
    "issued_at", "last_move", "deleted_at", "returned_at", "created_at", "occurred_at",
    "captured_at", "expires_at", "revoked_at", "hidden_at", "last_seen_at",
}
TABLES = {
    "audit_events", "backups", "counters", "debt_violations", "devices", "login_attempts",
    "movements", "operations", "operators", "terminals",
}


def values(source):
    position = 0
    row = []
    while position < len(source):
        token = TOKEN.match(source, position)
        if not token:
            raise ValueError("Unsupported INSERT value")
        quoted, scalar = token.groups()
        if quoted is not None:
            row.append(re.sub(r"''|\\(.)", lambda m: "'" if m[1] is None else ESCAPES.get(m[1], m[1]), quoted))
        else:
            row.append(None if scalar == "NULL" else int(scalar))
        position = token.end()
    return row


def epoch_milliseconds(value):
    try:
        date = datetime.fromisoformat(value)
    except ValueError:
        date = datetime.strptime(value.split(" (", 1)[0], "%a %b %d %Y %H:%M:%S GMT%z")
    if date.tzinfo is None:
        date = date.replace(tzinfo=timezone.utc)
    return int(date.timestamp() * 1000)


def records(path):
    with open(path, encoding="utf-8-sig") as dump:
        header = None
        for line_number, source in enumerate(dump, 1):
            line = source.rstrip()
            if header:
                if not line.startswith("(") or not line.endswith(("),", ");")):
                    raise ValueError(f"Unsupported multiline INSERT at line {line_number}")
                table, columns = header
                raw = line[1:-2]
                if line.endswith(";"):
                    header = None
            elif line.startswith("INSERT INTO "):
                single = INSERT.fullmatch(line)
                if single:
                    table, columns, raw = single.groups()
                else:
                    start = INSERT_HEAD.fullmatch(line)
                    if not start:
                        raise ValueError(f"Unsupported INSERT at line {line_number}")
                    header = start.groups()
                    continue
            else:
                continue
            if table != "operator_sessions":
                yield table, re.findall(r"`(\w+)`", columns), values(raw)


def recovery_key(table, row):
    if table == "audit_events":
        return (int(row["id"]), row["event_key"], row["action"])
    return row["name" if table == "backups" else "id"]


def read_dump(path, recovery_path, unrecoverable):
    recovery = {}
    if recovery_path:
        for table, columns, row in records(recovery_path):
            if table in {"audit_events", "operations", "backups"}:
                record = dict(zip(columns, row))
                recovery[table, recovery_key(table, record)] = record
    for table, columns, row in records(path):
        if table not in TABLES or len(columns) != len(row):
            raise ValueError(f"Unsupported row in {table}")
        recovered = recovery.get((table, recovery_key(table, dict(zip(columns, row)))), {}) if table in {"audit_events", "backups", "operations"} else {}
        json_columns = {
            "audit_events": ("details",), "operations": ("payload", "result"), "backups": ("snapshot",),
        }.get(table, ())
        for column in json_columns:
            index = columns.index(column)
            if row[index] == "[object Object]":
                row[index] = recovered.get(column)
                if row[index] is None:
                    unrecoverable[f"{table}.{column}"] += 1
        if table == "backups" and row[columns.index("snapshot")] is None:
            continue
        for index, (column, value) in enumerate(zip(columns, row)):
            if column in DATES and value is not None:
                row[index] = epoch_milliseconds(value)
            if column in {"active", "pin_change_required", "successful"}:
                row[index] = int(value)
            if column in json_columns:
                if column == "snapshot":
                    compressed = gzip.compress(value.encode("utf-8"), mtime=0)
                    row[index] = json.dumps({"gzip": base64.b64encode(compressed).decode("ascii")})
                elif value is None:
                    row[index] = "null" if table == "operations" else None
                else:
                    json.loads(value)
        if table in {"devices", "debt_violations"}:
            columns.append("holder_key")
            row.append(row[columns.index("holder")].strip().upper())
        yield table, tuple(columns), row

def batches(path, recovery, unrecoverable):
    active = None
    rows = []
    size = 0
    for table, columns, row in read_dump(path, recovery, unrecoverable):
        key = table, columns
        row_size = len(json.dumps(row, ensure_ascii=False).encode())
        if rows and (key != active or len(rows) == 75 or size + row_size > 400_000):
            yield *active, rows
            rows = []
            size = 0
        active = key
        rows.append(row)
        size += row_size
    if rows:
        yield *active, rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dump")
    parser.add_argument("--url", help="Site origin. Omit to validate the dump only.")
    parser.add_argument("--recovery", help="Older, compatible full SQL dump with valid JSON values.")
    args = parser.parse_args()
    unrecoverable = Counter()
    counts = Counter()
    inserted = Counter()
    headers = {"Content-Type": "application/json"}
    if args.url:
        if not args.url.startswith(("https://", "http://127.0.0.1:")):
            parser.error("Use HTTPS for imports outside the local machine")
        secret = os.environ.get("IMPORT_SECRET") or getpass("Import secret: ")
        headers["Authorization"] = f"Bearer {secret}"
        bypass = os.environ.get("SITES_AUTH_TOKEN")
        if bypass:
            headers["OAI-Sites-Authorization"] = f"Bearer {bypass}"

    def upload(batch):
        table, columns, rows = batch
        body = json.dumps({"table": table, "columns": columns, "rows": rows}, ensure_ascii=False).encode()
        request = Request(args.url.rstrip("/") + "/api/import", data=body, headers=headers, method="POST")
        with urlopen(request, timeout=60) as response:
            result = json.load(response)
        if result["processed"] != len(rows):
            raise RuntimeError(f"Incomplete batch for {table}")
        return table, result["inserted"]

    items = list(batches(args.dump, args.recovery, unrecoverable))
    for table, _, rows in items:
        counts[table] += len(rows)
    if args.url:
        with ThreadPoolExecutor(max_workers=6) as pool:
            for table, count in pool.map(upload, items):
                inserted[table] += count
    print(json.dumps({"validated": counts, "inserted": inserted, "unrecoverable": unrecoverable}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
