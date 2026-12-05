CREATE TABLE sklad_terminal.registration_requests (
  employee_id text PRIMARY KEY CHECK (employee_id ~ '^[A-Z0-9_.-]{2,45}$'),
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 100),
  pin_hash text NOT NULL,
  created_at bigint NOT NULL DEFAULT (floor(extract(epoch from clock_timestamp()) * 1000)::bigint)
);
ALTER TABLE sklad_terminal.registration_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sklad_terminal.registration_requests FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON TABLE sklad_terminal.registration_requests TO sklad_terminal_app;
CREATE POLICY registration_requests_app_access ON sklad_terminal.registration_requests
  FOR ALL TO sklad_terminal_app USING (true) WITH CHECK (true);
