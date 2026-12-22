import assert from "node:assert/strict";
import { test } from "node:test";

import {
  GENERIC_INTERNAL_ERROR_MESSAGE,
  maskTrpcErrorShape,
  safeErrorSummary,
  sanitizeErrorText,
} from "./error-sanitize";

test("internal tRPC errors are masked, contract errors pass through", () => {
  const shape = {
    message: 'Unique constraint failed on the fields: (`email`) for ala@example.com',
    code: -32603,
    data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, stack: "at prisma..." },
  };
  const masked = maskTrpcErrorShape(shape, "INTERNAL_SERVER_ERROR");
  assert.equal(masked.message, GENERIC_INTERNAL_ERROR_MESSAGE);
  assert.equal(masked.data.stack, undefined);
  assert.equal(masked.data.httpStatus, 500);

  const contract = { message: "That username is reserved", code: -32009, data: { code: "CONFLICT" } };
  assert.equal(maskTrpcErrorShape(contract, "CONFLICT"), contract);
});

test("sanitizeErrorText strips credentials and user values", () => {
  const dirty = [
    "GET https://files.example.com/private/uploads/u1/a.png?X-Amz-Signature=deadbeef&X-Amz-Credential=AKIA failed",
    "Authorization: Bearer abc.def.ghi",
    "connect postgres://app:hunter2@db.internal:5432/blabber",
    "redis://:secret-password@cache.internal:6379",
    "duplicate key ala@example.com token=invite-secret-value",
  ].join("\n");
  const clean = sanitizeErrorText(dirty);
  for (const leaked of ["deadbeef", "AKIA", "abc.def.ghi", "hunter2", "secret-password", "ala@example.com", "invite-secret-value"]) {
    assert.equal(clean.includes(leaked), false, leaked);
  }
  assert.match(clean, /files\.example\.com\/private\/uploads\/u1\/a\.png\?\[redacted\]/);
});

test("sanitizeErrorText cuts Prisma invocation blocks with arguments", () => {
  const dirty =
    "Invalid `prisma.user.create()` invocation:\n{\n  data: { email: \"ala@example.com\", password: \"hunter2\" }\n}\nUnique constraint failed";
  const clean = sanitizeErrorText(dirty);
  assert.equal(clean, "Invalid database invocation [redacted]");
});

test("safeErrorSummary is class/code only", () => {
  const error = Object.assign(new Error("redis://:secret@host"), { code: "ECONNREFUSED" });
  assert.equal(safeErrorSummary(error), "Error (ECONNREFUSED)");
  assert.equal(safeErrorSummary(new TypeError("boom")), "TypeError");
  assert.equal(safeErrorSummary("string failure"), "unknown error");
});
