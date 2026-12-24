-- Test fixture only. Not a Prisma migration and never loaded by Incommon.
CREATE TABLE lab_device (
  id text PRIMARY KEY, owner_id text NOT NULL, revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE lab_group (
  id text PRIMARY KEY,
  epoch bigint NOT NULL CHECK (epoch >= 0),
  seq bigint NOT NULL DEFAULT 0 CHECK (seq >= 0),
  closed boolean NOT NULL DEFAULT false
);
-- Roster is immutable; only the trusted fixture seeds it, never a request.
CREATE TABLE lab_roster (
  group_id text NOT NULL REFERENCES lab_group(id),
  device_id text NOT NULL REFERENCES lab_device(id), coordinator boolean NOT NULL,
  PRIMARY KEY (group_id, device_id)
);
CREATE UNIQUE INDEX lab_coordinator ON lab_roster (group_id) WHERE coordinator;
CREATE TABLE lab_package (
  ref bytea PRIMARY KEY CHECK (octet_length(ref) = 32),
  device_id text NOT NULL REFERENCES lab_device(id),
  body bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 65536),
  expires_at timestamptz NOT NULL, claimed boolean NOT NULL DEFAULT false
);
CREATE INDEX lab_package_ready ON lab_package(device_id, expires_at) WHERE NOT claimed;
CREATE TABLE lab_message (
  group_id text NOT NULL, seq bigint NOT NULL,
  device_id text NOT NULL, receipt uuid NOT NULL, epoch bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('application','commit')),
  body bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 65536),
  PRIMARY KEY (group_id, seq), UNIQUE (group_id, device_id, receipt),
  FOREIGN KEY (group_id, device_id) REFERENCES lab_roster(group_id, device_id)
);
CREATE TABLE lab_welcome (
  group_id text NOT NULL, seq bigint NOT NULL, device_id text NOT NULL,
  body bytea NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 65536),
  PRIMARY KEY (group_id,seq,device_id),
  FOREIGN KEY (group_id,seq) REFERENCES lab_message(group_id,seq),
  FOREIGN KEY (group_id,device_id) REFERENCES lab_roster(group_id,device_id)
);
