import test from "node:test";
import assert from "node:assert/strict";
import { registerCustomer } from "../src/services/authService.js";

test("customer registration maps PostgreSQL duplicate-email errors to conflict", async () => {
  const db = {
    run(sql, params, callback) {
      callback({
        code: "23505",
        constraint: "users_email_key",
        message: "duplicate key value violates unique constraint"
      });
    }
  };

  await assert.rejects(
    registerCustomer(db, {
      name: "Casey Customer",
      email: "casey@example.test",
      password: "safe-pass-123"
    }),
    { status: 409, message: "An account with this email already exists." }
  );
});
