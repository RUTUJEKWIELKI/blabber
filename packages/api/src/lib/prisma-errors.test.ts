import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { isRecordNotFound, isUniqueViolation } from "./prisma-errors";

describe("prisma error predicates", () => {
  test("recognizes P2002 / P2025 by code, not message", () => {
    assert.equal(isUniqueViolation({ code: "P2002" }), true);
    assert.equal(isUniqueViolation(Object.assign(new Error("dup"), { code: "P2002" })), true);
    assert.equal(isRecordNotFound({ code: "P2025" }), true);
  });

  test("rejects other errors and non-objects", () => {
    assert.equal(isUniqueViolation({ code: "P2025" }), false);
    assert.equal(isUniqueViolation(new Error("P2002")), false);
    assert.equal(isUniqueViolation(null), false);
    assert.equal(isUniqueViolation("P2002"), false);
    assert.equal(isRecordNotFound(undefined), false);
    assert.equal(isRecordNotFound({ code: 2025 }), false);
  });
});
