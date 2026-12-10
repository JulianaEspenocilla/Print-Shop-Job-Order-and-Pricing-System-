import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const isolatedModuleDbDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "printshop-auth-module-test-"));
process.env.DB_PATH = path.join(isolatedModuleDbDirectory, "module-default.db");
const [
  { createDatabase, default: moduleDefaultDb },
  { initializeDatabase },
  { authenticateUser, registerCustomer, validateLogin, validateRegistration, verifyAccessToken }
] = await Promise.all([
  import("../src/db/database.js"),
  import("../src/db/init-db.js"),
  import("../src/services/authService.js")
]);

after(async () => {
  await new Promise((resolve, reject) =>
    moduleDefaultDb.close((error) => error ? reject(error) : resolve()));
  await fs.rm(isolatedModuleDbDirectory, { recursive: true, force: true });
});

const secret = "unit-test-secret-that-is-at-least-32-characters";

async function withDatabase(t, callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "printshop-auth-test-"));
  const db = createDatabase(path.join(directory, "auth.db"));
  t.after(async () => {
    await new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
    await fs.rm(directory, { recursive: true, force: true });
  });
  await initializeDatabase(db);
  await callback(db);
}

test("registration validation accepts normal and boundary values", () => {
  assert.equal(validateRegistration({
    name: "  Jo  ",
    email: "JO@example.test",
    password: "12345678"
  }).valid, true);

  assert.equal(validateRegistration({
    name: "J".repeat(120),
    email: "customer@example.test",
    password: "😀".repeat(18)
  }).valid, true);
});

test("registration validation rejects missing, malformed, and over-limit values", () => {
  assert.equal(validateRegistration({}).valid, false);
  assert.equal(validateRegistration(null).valid, false);
  assert.equal(validateRegistration([]).valid, false);
  assert.equal(validateRegistration({
    name: "A",
    email: "not-an-email",
    password: "short"
  }).valid, false);
  assert.equal(validateRegistration({
    name: "A".repeat(121),
    email: "a@example.test",
    password: "😀".repeat(19)
  }).valid, false);
});

test("login validation checks both fields", () => {
  assert.equal(validateLogin({ email: "a@example.test", password: "x" }).valid, true);
  assert.equal(validateLogin({ email: "wrong", password: "x" }).valid, false);
  assert.equal(validateLogin({ email: "a@example.test", password: "" }).valid, false);
  assert.equal(validateLogin(null).valid, false);
});

test("customer registration hashes password, normalizes email, and rejects duplicates", async (t) => {
  await withDatabase(t, async (db) => {
    const user = await registerCustomer(db, {
      name: " Casey Customer ",
      email: "CASEY@EXAMPLE.TEST",
      password: "safe-pass-123"
    });
    assert.deepEqual(
      { name: user.name, email: user.email, role: user.role },
      { name: "Casey Customer", email: "casey@example.test", role: "customer" }
    );

    await assert.rejects(
      registerCustomer(db, {
        name: "Another Customer",
        email: "casey@example.test",
        password: "safe-pass-123"
      }),
      { status: 409 }
    );
    await assert.rejects(
      registerCustomer(db, { name: "Bad", email: "bad", password: "short" }),
      { status: 400 }
    );

    const stored = await new Promise((resolve, reject) => {
      db.get("SELECT password FROM users WHERE id = ?", [user.id],
        (error, row) => error ? reject(error) : resolve(row));
    });
    assert.notEqual(stored.password, "safe-pass-123");
  });
});

test("login issues a signed token for a valid account", async (t) => {
  await withDatabase(t, async (db) => {
    await registerCustomer(db, {
      name: "Jordan Example",
      email: "jordan@example.test",
      password: "correct-horse-1"
    });
    const result = await authenticateUser(db, {
      email: "JORDAN@example.test",
      password: "correct-horse-1"
    }, secret);
    const claims = verifyAccessToken(result.token, secret);
    assert.equal(result.user.role, "customer");
    assert.equal(claims.sub, String(result.user.id));
    assert.throws(() => verifyAccessToken("not-a-token", secret));
  });
});

test("login rejects unknown users, wrong passwords, and missing JWT configuration", async (t) => {
  await withDatabase(t, async (db) => {
    await registerCustomer(db, {
      name: "Morgan Example",
      email: "morgan@example.test",
      password: "correct-horse-1"
    });
    await assert.rejects(
      authenticateUser(db, { email: "missing@example.test", password: "correct-horse-1" }, secret),
      { status: 401 }
    );
    await assert.rejects(
      authenticateUser(db, { email: "morgan@example.test", password: "wrong-password" }, secret),
      { status: 401 }
    );
    await assert.rejects(
      authenticateUser(db, { email: "morgan@example.test", password: "correct-horse-1" }, "short"),
      { status: 500 }
    );
  });
});
