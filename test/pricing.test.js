import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "printshop-pricing-unit-"));
process.env.DB_PATH = path.join(tempDirectory, "pricing.db");

const [{ default: db }, { default: initializeDatabase }, customerService, catalogService] = await Promise.all([
  import("../src/db/database.js"),
  import("../src/db/init-db.js"),
  import("../src/services/customerService.js"),
  import("../src/services/catalogService.js")
]);

const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error) {
    if (error) reject(error);
    else resolve({ id: this.lastID, changes: this.changes });
  });
});
const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});

let customerId;
let serviceId;
let perPageRuleId;
let perCopyRuleId;
let perOrderRuleId;
let inactiveRuleId;

before(async () => {
  await initializeDatabase(db);
  const customer = await run(
    "INSERT INTO users(name,email,password,role) VALUES(?,?,?,'customer')",
    ["Unit Test Customer", "pricing-unit@example.test", "fixture-only"]
  );
  customerId = customer.id;
  const service = await run(
    "INSERT INTO services(name,description,base_price,is_available) VALUES(?,?,0,1)",
    ["Unit Test Printing", "Temporary test fixture"]
  );
  serviceId = service.id;

  const addRule = async (key, label, amount, calculation, active = 1) => {
    const result = await run(
      `INSERT INTO pricing_rules(service_id,rule_key,label,amount,calculation,is_active)
       VALUES(?,?,?,?,?,?)`,
      [serviceId, key, label, amount, calculation, active]
    );
    return result.id;
  };
  perPageRuleId = await addRule("page_test", "Page test", 3, "per_page");
  perCopyRuleId = await addRule("copy_test", "Copy test", 2, "per_copy");
  perOrderRuleId = await addRule("order_test", "Order test", 20, "flat");
  inactiveRuleId = await addRule("inactive_test", "Inactive test", 5, "per_copy", 0);
});

after(async () => {
  await new Promise((resolve, reject) =>
    db.close((error) => error ? reject(error) : resolve())
  );
  await fs.rm(tempDirectory, { recursive: true, force: true });
});

test("estimate applies the selected per-page, per-copy, and per-order rules", async () => {
  const estimate = customerService.calculateEstimate;
  const perPage = await estimate({
    serviceId, pricingRuleId: perPageRuleId, pages: 10, copies: 2
  });
  assert.equal(perPage.total, 60);

  const perCopy = await estimate({
    serviceId, pricingRuleId: perCopyRuleId, pages: 1, copies: 5
  });
  assert.equal(perCopy.total, 10);

  const perOrder = await estimate({
    serviceId, pricingRuleId: perOrderRuleId, pages: 1, copies: 5
  });
  assert.equal(perOrder.total, 20);
});

test("estimate rejects invalid quantities and inactive pricing rules", async () => {
  await assert.rejects(
    customerService.calculateEstimate({
      serviceId, pricingRuleId: perPageRuleId, pages: 0, copies: 1
    }),
    { status: 400 }
  );
  await assert.rejects(
    customerService.calculateEstimate({
      serviceId, pricingRuleId: inactiveRuleId, pages: 1, copies: 1
    }),
    { status: 409 }
  );
});

test("estimate accepts minimum and maximum supported page/copy quantities", async () => {
  const minimum = await customerService.calculateEstimate({
    serviceId, pricingRuleId: perPageRuleId, pages: 1, copies: 1
  });
  assert.equal(minimum.total, 3);

  const maximum = await customerService.calculateEstimate({
    serviceId, pricingRuleId: perPageRuleId, pages: 5000, copies: 10000
  });
  assert.equal(maximum.total, 150_000_000);
});

test("order creation saves a successful estimate and rejects a stale total", async () => {
  const input = {
    serviceId, pricingRuleId: perPageRuleId, pages: 2, copies: 3, expectedTotal: 18
  };
  const created = await customerService.createCustomerOrder(customerId, input);
  assert.equal(created.pricing.total, 18);
  const saved = await get(
    "SELECT total_price,payment_status FROM job_orders WHERE id = ?",
    [created.orderId]
  );
  assert.deepEqual(saved, { total_price: 18, payment_status: "Unpaid" });

  await assert.rejects(
    customerService.createCustomerOrder(customerId, { ...input, expectedTotal: 17 }),
    { status: 409 }
  );
});

test("service validation accepts boundary values and rejects invalid fields", () => {
  const valid = catalogService.validateService({
    name: "AB",
    description: "D".repeat(1000),
    sizes: ["A4"],
    paperTypes: [],
    options: [],
    basePrice: 0,
    isAvailable: false
  });
  assert.equal(valid.name, "AB");
  assert.equal(valid.basePrice, 0);
  assert.equal(valid.isAvailable, false);

  assert.throws(
    () => catalogService.validateService({ name: "A", basePrice: 0 }),
    { status: 400 }
  );
  assert.throws(
    () => catalogService.validateService({
      name: "Valid Name", description: "", sizes: [], paperTypes: [], options: [],
      basePrice: 1_000_001, isAvailable: true
    }),
    { status: 400 }
  );
});

test("pricing-rule validation accepts limits and rejects unsupported rules", () => {
  const valid = catalogService.validatePricingRule({
    serviceId: 1,
    ruleKey: "a".repeat(60),
    label: "L".repeat(100),
    amount: 1_000_000,
    calculation: "flat",
    isActive: true
  });
  assert.equal(valid.amount, 1_000_000);
  assert.equal(valid.ruleKey.length, 60);

  assert.throws(
    () => catalogService.validatePricingRule({
      serviceId: 0, ruleKey: "x", label: "X", amount: -1,
      calculation: "unsupported", isActive: true
    }),
    { status: 400 }
  );
  assert.throws(
    () => catalogService.validatePricingRule({
      serviceId: 1, ruleKey: "valid_key", label: "Valid", amount: 1,
      calculation: "unsupported", isActive: true
    }),
    { status: 400 }
  );
});
