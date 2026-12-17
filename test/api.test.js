import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import bcrypt from "bcrypt";
import axios from "axios";
import jwt from "jsonwebtoken";
import { Resend } from "resend";

const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "printshop-api-test-"));
process.env.DB_PATH = path.join(temporaryDirectory, "api.db");
process.env.JWT_SECRET = "api-test-secret-that-is-at-least-32-characters-long";

const { default: db } = await import("../src/db/database.js");
const { default: initializeDatabase } = await import("../src/db/init-db.js");
const { default: app } = await import("../src/app.js");

await initializeDatabase(db);
const server = app.listen(0);
await new Promise((resolve, reject) => {
  server.once("listening", resolve);
  server.once("error", reject);
});
const baseUrl = `http://127.0.0.1:${server.address().port}`;

test("root URL serves the existing login and register and dashboard pages remain available", async () => {
  const root = await fetch(`${baseUrl}/`);
  assert.equal(root.status, 200);
  assert.match(root.headers.get("content-type"), /text\/html/);
  const html = await root.text();
  assert.match(html, /id="loginForm"/);
  assert.match(html, /href="register\.html"/);
  assert.match(html, /\/api\/users\/login/);

  for (const page of [
    "/login.html",
    "/register.html",
    "/admin-dashboard.html",
    "/dashboard.html",
    "/staff-dashboard.html",
    "/admin-staff.html",
    "/architecture"
  ]) {
    const response = await fetch(`${baseUrl}${page}`);
    assert.equal(response.status, 200, `${page} should remain reachable`);
    if (page === "/architecture") {
      assert.match(response.headers.get("content-type"), /text\/html/);
      assert.match(await response.text(), /Layered System Architecture/);
    }
  }
  const staffDashboard = await fetch(`${baseUrl}/staff-dashboard.html`);
  assert.equal(staffDashboard.status, 200);
  const staffHtml = await staffDashboard.text();
  assert.match(staffHtml, /Mark as Ready for Pickup/);
  assert.doesNotMatch(staffHtml, /Production progress|Internal production note|Save progress|Save Notes/);
  const adminOrders = await fetch(`${baseUrl}/manage-orders.html`);
  assert.equal(adminOrders.status, 200);
  assert.doesNotMatch(await adminOrders.text(), /Generate claim code & notify customer/);
});

test.after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await new Promise((resolve, reject) => db.close((error) => error ? reject(error) : resolve()));
  await fs.rm(temporaryDirectory, { recursive: true, force: true });
});

test("API auth endpoints return useful status codes and never expose password hashes", async () => {
  const invalid = await fetch(`${baseUrl}/api/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "A", email: "bad", password: "short" })
  });
  assert.equal(invalid.status, 400);

  const created = await fetch(`${baseUrl}/api/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Taylor Print",
      email: "Taylor@example.test",
      password: "sample-pass-123"
    })
  });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.user.email, "taylor@example.test");
  assert.equal(Object.hasOwn(createdBody.user, "password"), false);

  const duplicate = await fetch(`${baseUrl}/api/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Taylor Print",
      email: "taylor@example.test",
      password: "sample-pass-123"
    })
  });
  assert.equal(duplicate.status, 409);

  const badLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "taylor@example.test", password: "incorrect-password" })
  });
  assert.equal(badLogin.status, 401);

  const login = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "taylor@example.test", password: "sample-pass-123" })
  });
  assert.equal(login.status, 200);
  const session = await login.json();
  assert.equal(session.user.role, "customer");

  const unauthorized = await fetch(`${baseUrl}/api/users/me`);
  assert.equal(unauthorized.status, 401);

  const profile = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Authorization: `Bearer ${session.token}` }
  });
  assert.equal(profile.status, 200);
  assert.equal((await profile.json()).user.email, "taylor@example.test");

  const missing = await fetch(`${baseUrl}/api/not-a-route`);
  assert.equal(missing.status, 404);
  assert.equal(typeof (await missing.json()).error, "string");
});

test("login API verifies bcrypt passwords for each role and returns safe 401 errors", async (t) => {
  t.after(() => new Promise((resolve, reject) => db.run(
    "DELETE FROM users WHERE email LIKE 'login-%-fixture@example.test'",
    (error) => error ? reject(error) : resolve()
  )));
  const password = "role-login-test-password";
  const passwordHash = await bcrypt.hash(password, 4);
  const roles = ["admin", "staff", "customer"];

  for (const role of roles) {
    const email = `login-${role}-fixture@example.test`;
    await new Promise((resolve, reject) => db.run(
      "INSERT INTO users(name,email,password,role) VALUES(?,?,?,?)",
      [`Login ${role}`, email, passwordHash, role],
      (error) => error ? reject(error) : resolve()
    ));

    const response = await fetch(`${baseUrl}/api/users/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: email.toUpperCase(), password })
    });
    assert.equal(response.status, 200);
    const session = await response.json();
    assert.equal(session.user.role, role);
    assert.ok(session.token);
    assert.equal(Object.hasOwn(session.user, "password"), false);

    const profile = await fetch(`${baseUrl}/api/users/me`, {
      headers: { Authorization: `Bearer ${session.token}` }
    });
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).user.role, role);
  }

  const wrongPassword = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "login-customer-fixture@example.test", password: "wrong-password" })
  });
  const wrongBody = await wrongPassword.json();
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongBody.error, "Invalid email or password.");

  const missingAccount = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "no-such-account@example.test", password })
  });
  const missingBody = await missingAccount.json();
  assert.equal(missingAccount.status, 401);
  assert.equal(missingBody.error, wrongBody.error);

  const loginPage = await fs.readFile(new URL("../public/login.html", import.meta.url), "utf8");
  assert.match(loginPage, /data\.user\.role === "admin"[\s\S]*?\/admin-dashboard\.html/);
  assert.match(loginPage, /role === "staff"[\s\S]*?\/staff-dashboard\.html/);
  assert.match(loginPage, /: "\/dashboard\.html"/);
});

test("malformed JSON receives a consistent 400 response", async () => {
  const response = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json"
  });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /valid JSON/i);
});

test("customer management is admin-only, read-only for personal details, and supports status filtering", async (t) => {
  const customerEmail = "managed-customer@example.test";
  const customerPassword = "managed-customer-password";
  const registered = await fetch(`${baseUrl}/api/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Managed Customer", email: customerEmail, password: customerPassword })
  });
  assert.equal(registered.status, 201);
  const managedLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: customerEmail, password: customerPassword })
  });
  const managedToken = (await managedLogin.json()).token;

  const customerLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "taylor@example.test", password: "sample-pass-123" })
  });
  const customerToken = (await customerLogin.json()).token;
  const forbiddenList = await fetch(`${baseUrl}/api/users?status=active`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(forbiddenList.status, 403);

  const passwordHash = await bcrypt.hash("admin-demo-password", 4);
  await new Promise((resolve, reject) => db.run(
    "INSERT INTO users(name,email,password,role) VALUES(?,?,?,'admin')",
    ["Demo Administrator", "admin@example.test", passwordHash],
    (error) => error ? reject(error) : resolve()
  ));
  const adminLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.test", password: "admin-demo-password" })
  });
  const adminSession = await adminLogin.json();
  const adminToken = adminSession.token;
  const adminHeaders = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };

  const list = await fetch(`${baseUrl}/api/users?status=active&search=managed&limit=10`, {
    headers: adminHeaders
  });
  assert.equal(list.status, 200);
  const page = await list.json();
  assert.equal(page.pagination.total, 1);
  assert.equal(page.customers[0].email, customerEmail);
  assert.equal(Object.hasOwn(page.customers[0], "password"), false);
  assert.equal(Object.hasOwn(page.customers[0], "role"), false);
  const customerId = page.customers[0].id;

  const unauthenticatedLookup = await fetch(`${baseUrl}/api/users/${customerId}`);
  assert.equal(unauthenticatedLookup.status, 401);

  const customerLookup = await fetch(`${baseUrl}/api/users/${customerId}`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(customerLookup.status, 403);

  const adminLookup = await fetch(`${baseUrl}/api/users/${customerId}`, {
    headers: adminHeaders
  });
  assert.equal(adminLookup.status, 200);
  const lookedUpUser = await adminLookup.json();
  assert.deepEqual(lookedUpUser, {
    id: customerId,
    name: "Managed Customer",
    email: customerEmail,
    role: "customer",
    status: "active",
    createdAt: lookedUpUser.createdAt
  });
  assert.equal(typeof lookedUpUser.createdAt, "string");
  assert.equal(Object.hasOwn(lookedUpUser, "password"), false);
  assert.equal(Object.hasOwn(lookedUpUser, "is_active"), false);

  const missingLookup = await fetch(`${baseUrl}/api/users/99999999`, {
    headers: adminHeaders
  });
  assert.equal(missingLookup.status, 404);

  const invalidLookup = await fetch(`${baseUrl}/api/users/not-a-number`, {
    headers: adminHeaders
  });
  assert.equal(invalidLookup.status, 400);

  const personalEdit = await fetch(`${baseUrl}/api/users/${customerId}`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({
      name: "Changed Name",
      email: customerEmail,
      isActive: false
    })
  });
  assert.equal(personalEdit.status, 404, "the admin personal-information update endpoint is removed");
  const unchangedCustomer = await new Promise((resolve, reject) => db.get(
    "SELECT name,email,is_active FROM users WHERE id = ?",
    [customerId],
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.deepEqual(unchangedCustomer, {
    name: "Managed Customer", email: customerEmail, is_active: 1
  });

  const deactivated = await fetch(`${baseUrl}/api/users/${customerId}/status`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ isActive: false })
  });
  assert.equal(deactivated.status, 200);

  const inactive = await fetch(`${baseUrl}/api/users?status=inactive`, { headers: adminHeaders });
  assert.ok((await inactive.json()).customers.some((user) => user.id === customerId));
  const inactiveLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: customerEmail, password: customerPassword })
  });
  assert.equal(inactiveLogin.status, 401);
  const inactiveSessionRequest = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Authorization: `Bearer ${managedToken}` }
  });
  assert.equal(inactiveSessionRequest.status, 401);

  const adminEdit = await fetch(`${baseUrl}/api/users/${adminSession.user.id}`, {
    method: "PUT",
    headers: adminHeaders,
    body: JSON.stringify({ name: "Changed Administrator", email: "admin@example.test", isActive: true })
  });
  assert.equal(adminEdit.status, 404, "the personal-information update endpoint is unavailable for every account");
  const selfProtection = await fetch(`${baseUrl}/api/users/${adminSession.user.id}`, {
    method: "DELETE",
    headers: adminHeaders
  });
  assert.equal(selfProtection.status, 409);

  const reactivated = await fetch(`${baseUrl}/api/users/${customerId}/status`, {
    method: "PATCH",
    headers: adminHeaders,
    body: JSON.stringify({ isActive: true })
  });
  assert.equal(reactivated.status, 200);
  const activeLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: customerEmail, password: customerPassword })
  });
  assert.equal(activeLogin.status, 200);

  const managementPage = await fs.readFile(new URL("../public/admin-users.html", import.meta.url), "utf8");
  assert.match(managementPage, /<title>Customer Management/);
  assert.doesNotMatch(managementPage, /createForm|Add an account|Temporary password|editDialog|editForm|openEdit|textContent = "Edit"/);
  assert.match(managementPage, /toggle\.textContent = customer\.isActive \? "Deactivate" : "Activate"/);
  assert.match(managementPage, /value="active"/);
  assert.match(managementPage, /value="inactive"/);
  t.after(() => new Promise((resolve, reject) => db.run(
    "DELETE FROM users WHERE email = ?", [customerEmail],
    (error) => error ? reject(error) : resolve()
  )));
});

test("admin service, pricing, and dashboard endpoints are protected and connected to SQLite", async (t) => {
  const customerLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "taylor@example.test", password: "sample-pass-123" })
  });
  const customerToken = (await customerLogin.json()).token;
  const forbidden = await fetch(`${baseUrl}/api/services`, {
    method: "POST",
    headers: { Authorization: `Bearer ${customerToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Test Service", basePrice: 5 })
  });
  assert.equal(forbidden.status, 403);

  const adminLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.test", password: "admin-demo-password" })
  });
  const adminToken = (await adminLogin.json()).token;
  const headers = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
  const serviceInput = {
    name: "A4 Document Printing",
    description: "Editable demonstration service",
    sizes: ["A4", "Letter"],
    paperTypes: ["Standard"],
    options: ["Black and white", "Color"],
    basePrice: 1.25,
    isAvailable: true
  };
  const invalid = await fetch(`${baseUrl}/api/services`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...serviceInput, basePrice: -1 })
  });
  assert.equal(invalid.status, 400);

  const created = await fetch(`${baseUrl}/api/services`, {
    method: "POST",
    headers,
    body: JSON.stringify(serviceInput)
  });
  assert.equal(created.status, 201);
  const service = (await created.json()).service;
  assert.equal(service.basePrice, 1.25);
  assert.deepEqual(service.sizes, ["A4", "Letter"]);
  assert.deepEqual(service.paperTypes, ["Standard"]);
  assert.deepEqual(service.options, ["Black and white", "Color"]);

  const updatedService = await fetch(`${baseUrl}/api/services/${service.id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      ...serviceInput,
      description: "Updated service description",
      sizes: ["A4", "A3"],
      options: ["Color", "Double-sided"],
      basePrice: 1.5
    })
  });
  assert.equal(updatedService.status, 200);
  const updatedServiceData = (await updatedService.json()).service;
  assert.equal(updatedServiceData.description, "Updated service description");
  assert.deepEqual(updatedServiceData.sizes, ["A4", "A3"]);
  assert.deepEqual(updatedServiceData.options, ["Color", "Double-sided"]);
  assert.equal(updatedServiceData.basePrice, 1.5);

  const invalidServiceUpdate = await fetch(`${baseUrl}/api/services/${service.id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ ...serviceInput, basePrice: -0.01 })
  });
  assert.equal(invalidServiceUpdate.status, 400);

  const duplicate = await fetch(`${baseUrl}/api/services`, {
    method: "POST",
    headers,
    body: JSON.stringify(serviceInput)
  });
  assert.equal(duplicate.status, 409);

  const publicServices = await fetch(`${baseUrl}/api/services`);
  assert.equal(publicServices.status, 200);
  assert.equal((await publicServices.json()).services.length, 1);

  const ruleInput = {
    serviceId: service.id,
    ruleKey: "color",
    label: "Color printing add-on",
    amount: 2.5,
    calculation: "per_page",
    isActive: true
  };
  const badRule = await fetch(`${baseUrl}/api/pricing`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...ruleInput, calculation: "unrecognized" })
  });
  assert.equal(badRule.status, 400);

  const ruleResponse = await fetch(`${baseUrl}/api/pricing`, {
    method: "POST",
    headers,
    body: JSON.stringify(ruleInput)
  });
  assert.equal(ruleResponse.status, 201);
  const rule = (await ruleResponse.json()).pricingRule;
  assert.equal(rule.calculation, "per_page");
  assert.equal(rule.serviceId, service.id);

  const changedRule = await fetch(`${baseUrl}/api/pricing/${rule.id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ ...ruleInput, amount: 3 })
  });
  assert.equal(changedRule.status, 200);
  assert.equal((await changedRule.json()).pricingRule.amount, 3);

  const newStaffResponse = await fetch(`${baseUrl}/api/users`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      name: "No Staff Role",
      email: "operator@example.test",
      password: "operator-demo-pass",
      role: "staff"
    })
  });
  assert.equal(newStaffResponse.status, 404, "administrators do not create accounts from customer management");
  const insertedOrder = await new Promise((resolve, reject) => db.run(
    `INSERT INTO job_orders
      (order_number, customer_id, service_id, pages, copies, total_price, status)
     VALUES ('TEST-ADMIN-001', 1, ?, 2, 3, 42, 'Pending')`,
    [service.id],
    function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
  ));

  const assignment = await fetch(`${baseUrl}/api/orders/${insertedOrder}/assignment`, {
    method: "PATCH", headers, body: JSON.stringify({ staffId: 999999 })
  });
  assert.equal(assignment.status, 400);

  const customerOrders = await fetch(`${baseUrl}/api/orders`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(customerOrders.status, 403);

  const sentMessages = [];
  const previousResendKey = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = "test-only-resend-key";
  t.after(() => {
    if (previousResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = previousResendKey;
  });
  const resendEmailsPrototype = Object.getPrototypeOf(new Resend("test-key").emails);
  t.mock.method(console, "error", () => {});
  t.mock.method(resendEmailsPrototype, "send", async (message) => {
    sentMessages.push(message);
    if (sentMessages.length === 2) throw new Error("mock Resend failure");
    return { data: { id: "test-email-id" }, error: null };
  });
  for (const status of ["Approved", "In Progress", "Ready for Pickup", "Completed"]) {
    const response = await fetch(`${baseUrl}/api/orders/${insertedOrder}/status`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ status, note: "Admin workflow test" })
    });
    assert.equal(response.status, 200, `could not transition order to ${status}`);
    const body = await response.json();
    if (status === "Ready for Pickup") {
      assert.equal(body.order.claim_code, null);
      assert.equal(sentMessages.length, 0);
      const notIssued = await new Promise((resolve, reject) => db.get(
        `SELECT
          (SELECT COUNT(*) FROM claim_codes WHERE job_order_id = ?) AS claims,
          (SELECT COUNT(*) FROM notifications WHERE job_order_id = ?) AS notifications`,
        [insertedOrder, insertedOrder],
        (error, row) => error ? reject(error) : resolve(row)
      ));
      assert.deepEqual(notIssued, { claims: 0, notifications: 0 });
    } else if (status === "Completed") {
      assert.match(body.order.claim_code, /^PS-[A-F0-9]+$/);
      assert.equal(sentMessages.length, 1);
    }
  }
  const duplicateComplete = await fetch(`${baseUrl}/api/orders/${insertedOrder}/status`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "Completed" })
  });
  assert.equal(duplicateComplete.status, 409);
  assert.equal(sentMessages.length, 1, "duplicate completion requests must not send another email");
  const completedDetails = await new Promise((resolve, reject) => db.get(
    `SELECT job_orders.claim_code, claim_codes.qr_payload, notifications.status,
            notifications.provider_reference
     FROM job_orders
     JOIN claim_codes ON claim_codes.job_order_id = job_orders.id
     JOIN notifications ON notifications.job_order_id = job_orders.id
     WHERE job_orders.id = ? AND notifications.event_type = ?`,
    [insertedOrder, `order-completed:${insertedOrder}`],
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.match(completedDetails.claim_code, /^PS-[A-F0-9]+$/);
  assert.match(completedDetails.qr_payload, new RegExp(encodeURIComponent(completedDetails.claim_code)));
  assert.equal(completedDetails.status, "sent");
  assert.equal(completedDetails.provider_reference, "test-email-id");
  assert.match(sentMessages[0].html, /TEST-ADMIN-001/);
  assert.match(sentMessages[0].html, /completed and ready for pickup/i);
  assert.match(sentMessages[0].html, new RegExp(completedDetails.claim_code));

  const invalidTransition = await fetch(`${baseUrl}/api/orders/${insertedOrder}/status`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "Printing" })
  });
  assert.equal(invalidTransition.status, 400);

  const orderList = await fetch(`${baseUrl}/api/orders?status=Completed`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(orderList.status, 200);
  assert.equal((await orderList.json()).pagination.total, 1);

  const dashboard = await fetch(`${baseUrl}/api/admin/dashboard`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(dashboard.status, 200);
  const dashboardData = await dashboard.json();
  assert.equal(dashboardData.orders.total, 1);
  assert.equal(dashboardData.orders.byStatus["Ready for Pickup"], 0);
  assert.equal(dashboardData.orders.byStatus.Pending, 0);
  assert.equal(dashboardData.orders.byStatus.Completed, 1);
  assert.equal(dashboardData.orders.byStatus.Cancelled, 0);
  assert.equal(dashboardData.sales, 0);
  assert.ok(Array.isArray(dashboardData.recentPayments));

  const failedEmailOrder = await new Promise((resolve, reject) => db.run(
    `INSERT INTO job_orders(order_number, customer_id, status, pages, copies, claim_code)
     VALUES('TEST-EMAIL-FAIL-001', 1, 'Ready for Pickup', 1, 1, 'PS-EXISTING-CODE')`,
    function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
  ));
  await new Promise((resolve, reject) => db.run(
    `INSERT INTO claim_codes(job_order_id, code_hash, qr_payload)
     VALUES(?, ?, ?)`,
    [
      failedEmailOrder,
      createHash("sha256").update("PS-EXISTING-CODE").digest("hex"),
      "https://example.test/qr?code=PS-EXISTING-CODE"
    ],
    (error) => error ? reject(error) : resolve()
  ));
  const completionAfterEmailFailure = await fetch(`${baseUrl}/api/orders/${failedEmailOrder}/status`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "Completed" })
  });
  assert.equal(completionAfterEmailFailure.status, 200);
  assert.equal((await completionAfterEmailFailure.json()).order.status, "Completed");
  assert.equal(sentMessages.length, 2);
  const failedDelivery = await new Promise((resolve, reject) => db.get(
    `SELECT job_orders.status, job_orders.claim_code, notifications.status AS notification_status
     FROM job_orders
     JOIN notifications ON notifications.job_order_id = job_orders.id
     WHERE job_orders.id = ? AND notifications.event_type = ?`,
    [failedEmailOrder, `order-completed:${failedEmailOrder}`],
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.equal(failedDelivery.status, "Completed");
  assert.equal(failedDelivery.claim_code, "PS-EXISTING-CODE");
  assert.equal(failedDelivery.notification_status, "failed");

  const disposableServiceResponse = await fetch(`${baseUrl}/api/services`, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...serviceInput, name: "Temporary Service for Delete Test" })
  });
  assert.equal(disposableServiceResponse.status, 201);
  const disposableService = (await disposableServiceResponse.json()).service;
  const deleted = await fetch(`${baseUrl}/api/services/${disposableService.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(deleted.status, 204);
  assert.equal((await (await fetch(`${baseUrl}/api/services`)).json()).services.length, 1);

  const unavailableService = await fetch(`${baseUrl}/api/services/${service.id}`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ ...serviceInput, isAvailable: false })
  });
  assert.equal(unavailableService.status, 200);
  assert.equal((await (await fetch(`${baseUrl}/api/services`)).json()).services.length, 0);

  const managed = await fetch(`${baseUrl}/api/services/manage`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal((await managed.json()).services.find((entry) => entry.id === service.id).isAvailable, false);
});

test("administrator payment confirmation, reports, and settings are live and role-protected", async () => {
  const login = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.test", password: "admin-demo-password" })
  });
  const adminToken = (await login.json()).token;
  const customerLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "taylor@example.test", password: "sample-pass-123" })
  });
  const customerToken = (await customerLogin.json()).token;
  const headers = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };
  const order = await new Promise((resolve, reject) => db.get(
    "SELECT id, total_price, payment_status FROM job_orders ORDER BY id LIMIT 1",
    (error, row) => error ? reject(error) : resolve(row)
  ));
  const paymentId = await new Promise((resolve, reject) => db.run(
    "INSERT INTO payments(job_order_id,amount,provider,status) VALUES(?,?,'manual','Pending')",
    [order.id, order.total_price],
    function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
  ));

  const denied = await fetch(`${baseUrl}/api/admin/payments`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(denied.status, 403);
  const listed = await fetch(`${baseUrl}/api/admin/payments?status=Pending`, { headers });
  assert.equal(listed.status, 200);
  assert.ok((await listed.json()).payments.some((payment) => payment.id === paymentId));

  const customerConfirm = await fetch(`${baseUrl}/api/admin/payments/${paymentId}/confirm`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${customerToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ referenceNo: "DEMO-REF-001" })
  });
  assert.equal(customerConfirm.status, 403);

  const invalidReference = await fetch(`${baseUrl}/api/admin/payments/${paymentId}/confirm`, {
    method: "PATCH", headers, body: JSON.stringify({ referenceNo: "x" })
  });
  assert.equal(invalidReference.status, 400);

  const gatewayPaymentId = await new Promise((resolve, reject) => db.run(
    "INSERT INTO payments(job_order_id,amount,provider,reference_no,status) VALUES(?,?,'xendit-sandbox','XENDIT-MANUAL-BLOCK-TEST','Pending')",
    [order.id, order.total_price],
    function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
  ));
  const forbiddenGatewayConfirm = await fetch(`${baseUrl}/api/admin/payments/${gatewayPaymentId}/confirm`, {
    method: "PATCH", headers, body: JSON.stringify({ referenceNo: "UNVERIFIED-XENDIT-REF" })
  });
  assert.equal(forbiddenGatewayConfirm.status, 409);
  const untouchedGatewayPayment = await new Promise((resolve, reject) => db.get(
    "SELECT status, reference_no FROM payments WHERE id = ?",
    [gatewayPaymentId],
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.deepEqual(untouchedGatewayPayment, {
    status: "Pending", reference_no: "XENDIT-MANUAL-BLOCK-TEST"
  });

  const confirmed = await fetch(`${baseUrl}/api/admin/payments/${paymentId}/confirm`, {
    method: "PATCH", headers, body: JSON.stringify({ referenceNo: "DEMO-REF-001" })
  });
  assert.equal(confirmed.status, 200);
  assert.equal((await confirmed.json()).payment.status, "Succeeded");
  const persistedConfirmation = await new Promise((resolve, reject) => db.get(
    `SELECT payments.status AS payment_status, job_orders.payment_status AS order_payment_status
     FROM payments JOIN job_orders ON job_orders.id = payments.job_order_id
     WHERE payments.id = ?`,
    [paymentId],
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.deepEqual(persistedConfirmation, {
    payment_status: "Succeeded",
    order_payment_status: "Paid"
  });
  const refreshedList = await fetch(`${baseUrl}/api/admin/payments?status=Succeeded`, { headers });
  assert.ok((await refreshedList.json()).payments.some((payment) => payment.id === paymentId));

  const duplicateConfirm = await fetch(`${baseUrl}/api/admin/payments/${paymentId}/confirm`, {
    method: "PATCH", headers, body: JSON.stringify({ referenceNo: "DEMO-REF-001" })
  });
  assert.equal(duplicateConfirm.status, 409);

  const paymentPage = await fs.readFile(new URL("../public/admin-payments.html", import.meta.url), "utf8");
  assert.match(paymentPage, /<th class="p-3">Order<\/th>/);
  assert.match(paymentPage, /<th class="p-3">Status<\/th>/);
  assert.doesNotMatch(paymentPage, />Provider</);
  assert.doesNotMatch(paymentPage, /Awaiting verified Xendit callback/);

  const yearlyReport = await fetch(`${baseUrl}/api/admin/reports?period=yearly`, { headers });
  assert.equal(yearlyReport.status, 200);
  assert.equal((await yearlyReport.json()).period, "yearly");
  const report = await fetch(`${baseUrl}/api/admin/reports?period=daily`, { headers });
  assert.equal(report.status, 200);
  assert.ok((await report.json()).summary.total_orders >= 1);

  const settings = await fetch(`${baseUrl}/api/admin/settings`, { headers });
  assert.equal(settings.status, 200);
  const saved = await fetch(`${baseUrl}/api/admin/settings`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ shop_name: "Demo Print Studio", pickup_notice: "Show your claim code." })
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).settings.shop_name.value, "Demo Print Studio");
  const secretSetting = await fetch(`${baseUrl}/api/admin/settings`, {
    method: "PUT", headers, body: JSON.stringify({ XENDIT_SECRET_KEY: "do-not-store" })
  });
  assert.equal(secretSetting.status, 400);
});

test("test-payment creation ignores browser amounts and Xendit callbacks require verification", async (t) => {
  const login = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "taylor@example.test", password: "sample-pass-123" })
  });
  const token = (await login.json()).token;
  const badCreate = await fetch(`${baseUrl}/api/payments/create`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: 0.01 })
  });
  assert.equal(badCreate.status, 400);

  const missingToken = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ external_id: "UNKNOWN", id: "invoice-1", status: "PAID" })
  });
  assert.equal(missingToken.status, 401);

  const order = await new Promise((resolve, reject) => db.get(
    "SELECT id, total_price FROM job_orders ORDER BY id LIMIT 1",
    (error, row) => error ? reject(error) : resolve(row)
  ));
  await new Promise((resolve, reject) => db.run(
    `INSERT INTO payments(job_order_id,amount,provider,reference_no,status)
     SELECT id,total_price,'xendit-sandbox','XENDIT-TEST-REF','Pending'
     FROM job_orders WHERE id = ?`,
    [order.id],
    (error) => error ? reject(error) : resolve()
  ));
  process.env.XENDIT_CALLBACK_TOKEN = "unit-test-callback-token";
  const invalidAmount = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-callback-token": process.env.XENDIT_CALLBACK_TOKEN },
    body: JSON.stringify({ external_id: "XENDIT-TEST-REF", id: "invoice-demo-99", status: "PAID", paid_amount: order.total_price + 1 })
  });
  assert.equal(invalidAmount.status, 400);
  const callback = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-callback-token": process.env.XENDIT_CALLBACK_TOKEN },
    body: JSON.stringify({ external_id: "XENDIT-TEST-REF", id: "invoice-demo-99", status: "PAID", paid_amount: order.total_price })
  });
  assert.equal(callback.status, 200);
  const confirmed = await new Promise((resolve, reject) => db.get(
    "SELECT status FROM payments WHERE reference_no='XENDIT-TEST-REF'",
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.equal(confirmed.status, "Succeeded");
  const orderPaymentStatus = await new Promise((resolve, reject) => db.get(
    "SELECT payment_status FROM job_orders WHERE id = ?",
    [order.id],
    (error, row) => error ? reject(error) : resolve(row.payment_status)
  ));
  assert.equal(orderPaymentStatus, "Paid");
  await new Promise((resolve, reject) => db.run(
    "UPDATE job_orders SET payment_status = 'Pending' WHERE id = ?",
    [order.id],
    error => error ? reject(error) : resolve()
  ));
  const duplicateCallback = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-callback-token": process.env.XENDIT_CALLBACK_TOKEN },
    body: JSON.stringify({ external_id: "XENDIT-TEST-REF", id: "invoice-demo-99", status: "PAID", paid_amount: order.total_price })
  });
  assert.equal(duplicateCallback.status, 200);
  assert.equal((await duplicateCallback.json()).duplicate, true);
  const duplicateReconciledStatus = await new Promise((resolve, reject) => db.get(
    "SELECT payment_status FROM job_orders WHERE id = ?",
    [order.id],
    (error, row) => error ? reject(error) : resolve(row.payment_status)
  ));
  assert.equal(duplicateReconciledStatus, "Paid");

  process.env.XENDIT_MODE = "sandbox";
  process.env.XENDIT_SECRET_KEY = "xnd_development-test-only";
  process.env.PUBLIC_BASE_URL = "https://printshop.example.test";
  delete process.env.PAYMENT_SUCCESS_URL;
  delete process.env.PAYMENT_FAILURE_URL;
  try {
    const makeOrder = async (number) => new Promise((resolve, reject) => db.run(
      `INSERT INTO job_orders(order_number,customer_id,total_price,subtotal)
       VALUES(?,1,321.5,321.5)`,
      [number],
      function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
    ));
    const unconfiguredOrderId = await makeOrder("PAYMENT-MISSING-CONFIG");
    delete process.env.XENDIT_MODE;
    const savedConsoleError = console.error;
    console.error = () => {};
    let unconfigured;
    try {
      unconfigured = await fetch(`${baseUrl}/api/payments/create`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: unconfiguredOrderId })
      });
    } finally {
      console.error = savedConsoleError;
    }
    assert.equal(unconfigured.status, 503);
    process.env.XENDIT_MODE = "sandbox";

    const goodOrderId = await makeOrder("PAYMENT-MOCK-SUCCESS");
    let providerCalls = 0;
    const providerMock = t.mock.method(axios, "post", async (_url, body, options) => {
      providerCalls += 1;
      assert.equal(body.amount, 321.5, "gateway amount must come from saved order data");
      assert.match(options.auth.username, /^xnd_development-/);
      assert.equal(new URL(body.success_redirect_url).searchParams.get("id"), String(goodOrderId));
      assert.equal(new URL(body.failure_redirect_url).searchParams.get("failure"), "1");
      return { data: { id: "invoice-mock-1", invoice_url: "https://sandbox.example.test/checkout" } };
    });
    const goodResponse = await fetch(`${baseUrl}/api/payments/create`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: goodOrderId, amount: 0.01 })
    });
    assert.equal(goodResponse.status, 201);
    const goodPayment = await goodResponse.json();
    assert.equal(goodPayment.payment.amount, 321.5);
    assert.equal(goodPayment.payment.checkoutUrl, "https://sandbox.example.test/checkout");
    const savedInvoice = await new Promise((resolve, reject) => db.get(
      "SELECT provider_invoice_id FROM payments WHERE id = ?",
      [goodPayment.payment.id],
      (error, row) => error ? reject(error) : resolve(row)
    ));
    assert.equal(savedInvoice.provider_invoice_id, "invoice-mock-1");
    const sameRequest = await fetch(`${baseUrl}/api/payments/create`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: goodOrderId })
    });
    assert.equal(sameRequest.status, 200);
    assert.equal((await sameRequest.json()).payment.id, goodPayment.payment.id);
    assert.equal(providerCalls, 1, "retry should reuse the existing hosted checkout");
    const wrongInvoice = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-callback-token": process.env.XENDIT_CALLBACK_TOKEN },
      body: JSON.stringify({ external_id: goodPayment.payment.referenceNo, id: "different-invoice", status: "PAID", paid_amount: 321.5 })
    });
    assert.equal(wrongInvoice.status, 400);
    const successfulMockCallback = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-callback-token": process.env.XENDIT_CALLBACK_TOKEN },
      body: JSON.stringify({ external_id: goodPayment.payment.referenceNo, id: "invoice-mock-1", status: "PAID", paid_amount: 321.5, currency: "PHP" })
    });
    assert.equal(successfulMockCallback.status, 200);
    const syncedOrderStatus = await new Promise((resolve, reject) => db.get(
      "SELECT payment_status FROM job_orders WHERE id = ?",
      [goodOrderId],
      (error, row) => error ? reject(error) : resolve(row.payment_status)
    ));
    assert.equal(syncedOrderStatus, "Paid");
    await new Promise((resolve, reject) => db.run(
      "UPDATE job_orders SET payment_status = 'Pending' WHERE id = ?",
      [goodOrderId],
      error => error ? reject(error) : resolve()
    ));
    const duplicatePay = await fetch(`${baseUrl}/api/payments/create`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ orderId: goodOrderId })
    });
    assert.equal(duplicatePay.status, 409);
    const restoredPaidStatus = await new Promise((resolve, reject) => db.get(
      "SELECT payment_status FROM job_orders WHERE id = ?",
      [goodOrderId],
      (error, row) => error ? reject(error) : resolve(row.payment_status)
    ));
    assert.equal(restoredPaidStatus, "Paid");

    const expiredOrderId = await makeOrder("PAYMENT-MOCK-EXPIRED");
    const expiredPaymentId = await new Promise((resolve, reject) => db.run(
      `INSERT INTO payments(job_order_id,amount,provider,reference_no,status)
       VALUES(?,321.5,'xendit-sandbox','PAYMENT-EXPIRED-REF','Pending')`,
      [expiredOrderId],
      function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
    ));
    const expiredCallback = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-callback-token": process.env.XENDIT_CALLBACK_TOKEN },
      body: JSON.stringify({ external_id: "PAYMENT-EXPIRED-REF", id: "invoice-expired-1", status: "EXPIRED" })
    });
    assert.equal(expiredCallback.status, 200);
    const expiredStatus = await new Promise((resolve, reject) => db.get(
      "SELECT status FROM payments WHERE id = ?",
      [expiredPaymentId],
      (error, row) => error ? reject(error) : resolve(row.status)
    ));
    assert.equal(expiredStatus, "Failed");

    const failedOrderId = await makeOrder("PAYMENT-MOCK-FAILURE");
    providerMock.mock.mockImplementation(async () => { throw new Error("mock provider outage"); });
    const originalConsoleError = console.error;
    console.error = () => {};
    let failedResponse;
    try {
      failedResponse = await fetch(`${baseUrl}/api/payments/create`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: failedOrderId })
      });
    } finally {
      console.error = originalConsoleError;
    }
    assert.equal(failedResponse.status, 502);
    const failedPayment = await new Promise((resolve, reject) => db.get(
      "SELECT status FROM payments WHERE job_order_id = ?",
      [failedOrderId],
      (error, row) => error ? reject(error) : resolve(row)
    ));
    assert.equal(failedPayment.status, "Failed");

    const cancelledOrderId = await makeOrder("PAYMENT-MOCK-CANCELLED");
    const cancelledPaymentId = await new Promise((resolve, reject) => db.run(
      `INSERT INTO payments(job_order_id,amount,provider,reference_no,status)
       VALUES(?,321.5,'xendit-sandbox','PAYMENT-CANCELLED-REF','Pending')`,
      [cancelledOrderId],
      function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
    ));
    const cancelledCallback = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-callback-token": process.env.XENDIT_CALLBACK_TOKEN },
      body: JSON.stringify({ external_id: "PAYMENT-CANCELLED-REF", id: "invoice-cancelled-1", status: "VOIDED" })
    });
    assert.equal(cancelledCallback.status, 200);
    const cancelledStatus = await new Promise((resolve, reject) => db.get(
      "SELECT status FROM payments WHERE id = ?",
      [cancelledPaymentId],
      (error, row) => error ? reject(error) : resolve(row.status)
    ));
    assert.equal(cancelledStatus, "Cancelled");
  } finally {
    delete process.env.XENDIT_MODE;
    delete process.env.XENDIT_SECRET_KEY;
    delete process.env.PUBLIC_BASE_URL;
    delete process.env.PAYMENT_SUCCESS_URL;
    delete process.env.PAYMENT_FAILURE_URL;
  }
});

test("Admin manages Staff and Staff can update only assigned production orders", async (t) => {
  const cleanupEmails = ["staff-admin-fixture@example.test", "staff-one-fixture@example.test",
    "staff-two-fixture@example.test", "staff-customer-fixture@example.test"];
  t.after(async () => {
    await new Promise((resolve, reject) => db.run(
      "DELETE FROM notifications WHERE job_order_id IN (SELECT id FROM job_orders WHERE order_number LIKE 'STAFF-%')",
      (error) => error ? reject(error) : resolve()
    ));
    await new Promise((resolve, reject) => db.run(
      "DELETE FROM order_status_history WHERE job_order_id IN (SELECT id FROM job_orders WHERE order_number LIKE 'STAFF-%')",
      (error) => error ? reject(error) : resolve()
    ));
    await new Promise((resolve, reject) => db.run(
      "DELETE FROM uploaded_files WHERE job_order_id IN (SELECT id FROM job_orders WHERE order_number LIKE 'STAFF-%')",
      (error) => error ? reject(error) : resolve()
    ));
    await new Promise((resolve, reject) => db.run(
      "DELETE FROM job_orders WHERE order_number LIKE 'STAFF-%'",
      (error) => error ? reject(error) : resolve()
    ));
    const placeholders = cleanupEmails.map(() => "?").join(",");
    await new Promise((resolve, reject) => db.run(
      `DELETE FROM users WHERE email IN (${placeholders})`,
      cleanupEmails,
      (error) => error ? reject(error) : resolve()
    ));
  });
  const adminPassword = "staff-admin-secure-password";
  const adminHash = await bcrypt.hash(adminPassword, 4);
  await new Promise((resolve, reject) => db.run(
    "INSERT INTO users(name,email,password,role) VALUES('Staff Test Admin',?,?, 'admin')",
    [cleanupEmails[0], adminHash], (error) => error ? reject(error) : resolve()
  ));
  const login = async (email, password) => {
    const response = await fetch(`${baseUrl}/api/users/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    assert.equal(response.status, 200);
    return (await response.json()).token;
  };
  const adminToken = await login(cleanupEmails[0], adminPassword);
  const adminHeaders = { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" };

  const created = await fetch(`${baseUrl}/api/users/staff`, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ name: "Staff One", email: cleanupEmails[1], password: "staff-one-password", role: "admin" })
  });
  assert.equal(created.status, 201);
  const staffUser = (await created.json()).user;
  assert.equal(staffUser.role, "staff", "the endpoint must not accept a requested privilege escalation");
  const createdTwo = await fetch(`${baseUrl}/api/users/staff`, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ name: "Staff Two", email: cleanupEmails[2], password: "staff-two-password" })
  });
  assert.equal(createdTwo.status, 201);
  const staffTwo = (await createdTwo.json()).user;
  const staffList = await fetch(`${baseUrl}/api/users/staff`, { headers: adminHeaders });
  assert.equal(staffList.status, 200);
  assert.equal((await staffList.json()).staff.length, 2);
  const staffToken = await login(cleanupEmails[1], "staff-one-password");
  const otherStaffToken = await login(cleanupEmails[2], "staff-two-password");

  const customerCreated = await fetch(`${baseUrl}/api/users/register`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Staff Test Customer", email: cleanupEmails[3], password: "staff-customer-password", role: "staff" })
  });
  assert.equal(customerCreated.status, 201);
  assert.equal((await customerCreated.json()).user.role, "customer");
  const customerToken = await login(cleanupEmails[3], "staff-customer-password");

  const customerId = (await (await fetch(`${baseUrl}/api/users/me`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  })).json()).user.id;
  const insertOrder = (number, status, assignedStaffId = null) => new Promise((resolve, reject) => db.run(
    `INSERT INTO job_orders(order_number,customer_id,status,assigned_staff_id,pages,copies,production_progress,production_note)
     VALUES(?,?,?, ?,2,1,0,'Preserve this existing internal note')`,
    [number, customerId, status, assignedStaffId],
    function done(error) { error ? reject(error) : resolve(this.lastID); }
  ));
  const assignedOrder = await insertOrder("STAFF-ASSIGNED-001", "Approved", staffUser.id);
  const otherOrder = await insertOrder("STAFF-OTHER-001", "Approved", staffTwo.id);
  const unassignedOrder = await insertOrder("STAFF-UNASSIGNED-001", "Approved");
  await new Promise((resolve, reject) => db.run(
    `INSERT INTO uploaded_files(job_order_id,storage_key,original_name,mime_type,size_bytes,file_data)
     VALUES(?,?,?,?,?,?)`,
    [assignedOrder, "staff-test-file-unique", "design.pdf", "application/pdf", 4, Buffer.from("%PDF")],
    (error) => error ? reject(error) : resolve()
  ));
  const attachmentId = (await new Promise((resolve, reject) => db.get(
    "SELECT id FROM uploaded_files WHERE storage_key='staff-test-file-unique'",
    (error, row) => error ? reject(error) : resolve(row)
  ))).id;

  const staffHeaders = { Authorization: `Bearer ${staffToken}`, "Content-Type": "application/json" };
  assert.equal((await fetch(`${baseUrl}/api/staff/orders`)).status, 401);
  assert.equal((await fetch(`${baseUrl}/api/staff/orders`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  })).status, 403);
  const assignedList = await fetch(`${baseUrl}/api/staff/orders`, { headers: staffHeaders });
  assert.equal(assignedList.status, 200);
  const assignedOrdersBody = await assignedList.json();
  assert.deepEqual(assignedOrdersBody.orders.map((order) => order.id), [assignedOrder]);
  assert.equal(Object.hasOwn(assignedOrdersBody.orders[0], "production_progress"), false);
  assert.equal(Object.hasOwn(assignedOrdersBody.orders[0], "production_note"), false);
  const assignedDetails = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}`, { headers: staffHeaders });
  assert.equal(assignedDetails.status, 200);
  const assignedOrderDetails = (await assignedDetails.json()).order;
  assert.equal(Object.hasOwn(assignedOrderDetails, "production_progress"), false);
  assert.equal(Object.hasOwn(assignedOrderDetails, "production_note"), false);
  for (const forbiddenId of [otherOrder, unassignedOrder]) {
    const detail = await fetch(`${baseUrl}/api/staff/orders/${forbiddenId}`, { headers: staffHeaders });
    assert.equal(detail.status, 404);
  }
  const adminAssignment = await fetch(`${baseUrl}/api/orders/${unassignedOrder}/assignment`, {
    method: "PATCH", headers: adminHeaders, body: JSON.stringify({ staffId: staffUser.id })
  });
  assert.equal(adminAssignment.status, 200);
  const newlyAssigned = await fetch(`${baseUrl}/api/staff/orders/${unassignedOrder}`, {
    headers: { Authorization: `Bearer ${staffToken}` }
  });
  assert.equal(newlyAssigned.status, 200);
  assert.equal((await newlyAssigned.json()).order.id, unassignedOrder);
  const reassigned = await fetch(`${baseUrl}/api/orders/${unassignedOrder}/assignment`, {
    method: "PATCH", headers: adminHeaders, body: JSON.stringify({ staffId: staffTwo.id })
  });
  assert.equal(reassigned.status, 200);
  const staffNowForbidden = await fetch(`${baseUrl}/api/staff/orders/${unassignedOrder}`, { headers: staffHeaders });
  assert.equal(staffNowForbidden.status, 404);
  const forbiddenAdmin = await fetch(`${baseUrl}/api/admin/dashboard`, { headers: staffHeaders });
  assert.equal(forbiddenAdmin.status, 403);
  const forbiddenPayments = await fetch(`${baseUrl}/api/admin/payments`, { headers: staffHeaders });
  assert.equal(forbiddenPayments.status, 403);
  const forbiddenPaymentCreate = await fetch(`${baseUrl}/api/payments/create`, {
    method: "POST", headers: staffHeaders, body: JSON.stringify({ orderId: assignedOrder })
  });
  assert.equal(forbiddenPaymentCreate.status, 403);
  const forbiddenWebhook = await fetch(`${baseUrl}/api/payments/xendit-webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-callback-token": "not-the-provider-token" },
    body: JSON.stringify({ external_id: "STAFF-ORDER", id: "STAFF-INVOICE", status: "PAID" })
  });
  assert.equal(forbiddenWebhook.status, 401);
  const forbiddenUsers = await fetch(`${baseUrl}/api/users`, { headers: staffHeaders });
  assert.equal(forbiddenUsers.status, 403);
  for (const path of ["/api/admin/reports", "/api/admin/settings", "/api/orders"]) {
    const response = await fetch(`${baseUrl}${path}`, { headers: staffHeaders });
    assert.equal(response.status, 403, `Staff should not access ${path}`);
  }
  const forbiddenAssignment = await fetch(`${baseUrl}/api/orders/${assignedOrder}/assignment`, {
    method: "PATCH", headers: staffHeaders, body: JSON.stringify({ staffId: staffTwo.id })
  });
  assert.equal(forbiddenAssignment.status, 403);

  const forbiddenApproval = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/production`, {
    method: "PATCH", headers: staffHeaders, body: JSON.stringify({ status: "Approved" })
  });
  assert.equal(forbiddenApproval.status, 400);
  const forbiddenTransition = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/production`, {
    method: "PATCH", headers: staffHeaders, body: JSON.stringify({ status: "Ready for Pickup" })
  });
  assert.equal(forbiddenTransition.status, 400);
  const forbiddenProgress = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/production`, {
    method: "PATCH", headers: staffHeaders, body: JSON.stringify({ productionProgress: 25 })
  });
  assert.equal(forbiddenProgress.status, 400);

  const update = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/production`, {
    method: "PATCH", headers: staffHeaders,
    body: JSON.stringify({ status: "In Progress" })
  });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).order.status, "In Progress");
  const ready = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/ready`, {
    method: "PATCH", headers: staffHeaders
  });
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).order.status, "Ready for Pickup");
  const duplicateReady = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/ready`, {
    method: "PATCH", headers: staffHeaders
  });
  assert.equal(duplicateReady.status, 409);
  const otherStaffReady = await fetch(`${baseUrl}/api/staff/orders/${otherOrder}/ready`, {
    method: "PATCH", headers: staffHeaders
  });
  assert.equal(otherStaffReady.status, 404);
  const stored = await new Promise((resolve, reject) => db.get(
    "SELECT production_progress,production_note FROM job_orders WHERE id=?",
    [assignedOrder], (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.equal(stored.production_progress, 0);
  assert.equal(stored.production_note, "Preserve this existing internal note");
  const statusHistory = await new Promise((resolve, reject) => db.get(
    "SELECT note FROM order_status_history WHERE job_order_id=? ORDER BY id DESC LIMIT 1",
    [assignedOrder], (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.deepEqual(statusHistory, { note: "" }, "Staff internal notes are never added to customer-visible history");

  const staffFile = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/attachments/${attachmentId}`, {
    headers: { Authorization: `Bearer ${staffToken}` }
  });
  assert.equal(staffFile.status, 200);
  assert.equal(await staffFile.text(), "%PDF");
  const forbiddenFile = await fetch(`${baseUrl}/api/staff/orders/${assignedOrder}/attachments/${attachmentId}`, {
    headers: { Authorization: `Bearer ${otherStaffToken}` }
  });
  assert.equal(forbiddenFile.status, 404);

  const customerDetails = await fetch(`${baseUrl}/api/customer/orders/${assignedOrder}`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(customerDetails.status, 200);
  const customerOrder = (await customerDetails.json()).order;
  assert.equal(customerOrder.production_note, "");
  assert.equal(customerOrder.status, "Ready for Pickup");
  assert.equal(customerOrder.statusHistory.at(-1).new_status, "Ready for Pickup");
  assert.equal(customerOrder.statusHistory.at(-1).note, "");

  const adminDetails = await fetch(`${baseUrl}/api/orders/${assignedOrder}`, { headers: adminHeaders });
  assert.equal(adminDetails.status, 200);
  const adminOrder = (await adminDetails.json()).order;
  assert.equal(adminOrder.production_note, "Preserve this existing internal note");
  assert.equal(adminOrder.status, "Ready for Pickup");

  const reactivated = await fetch(`${baseUrl}/api/users/staff/${staffTwo.id}/status`, {
    method: "PATCH", headers: adminHeaders, body: JSON.stringify({ isActive: false })
  });
  assert.equal(reactivated.status, 200);
  const rejectInactiveAssignment = await fetch(`${baseUrl}/api/orders/${unassignedOrder}/assignment`, {
    method: "PATCH", headers: adminHeaders, body: JSON.stringify({ staffId: staffTwo.id })
  });
  assert.equal(rejectInactiveAssignment.status, 400);
  const loginInactive = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: cleanupEmails[2], password: "staff-two-password" })
  });
  assert.equal(loginInactive.status, 401);
  const activated = await fetch(`${baseUrl}/api/users/staff/${staffTwo.id}/status`, {
    method: "PATCH", headers: adminHeaders, body: JSON.stringify({ isActive: true })
  });
  assert.equal(activated.status, 200);
  const loginReactivated = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: cleanupEmails[2], password: "staff-two-password" })
  });
  assert.equal(loginReactivated.status, 200);
});


test("customers can cancel only their own pending orders and admins can see cancellation time", async () => {
  const registerAndLogin = async (name, email, password) => {
    const registered = await fetch(`${baseUrl}/api/users/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, email, password })
    });
    assert.equal(registered.status, 201);
    const login = await fetch(`${baseUrl}/api/users/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    assert.equal(login.status, 200);
    return (await login.json()).token;
  };
  const ownerToken = await registerAndLogin("Cancel Order Owner", "cancel-owner@example.test", "cancel-owner-password");
  const otherToken = await registerAndLogin("Other Customer", "cancel-other@example.test", "cancel-other-password");
  const ownerProfile = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Authorization: `Bearer ${ownerToken}` }
  });
  const ownerId = (await ownerProfile.json()).user.id;

  const adminPasswordHash = await bcrypt.hash("cancel-admin-password", 4);
  await new Promise((resolve, reject) => db.run(
    "INSERT INTO users(name,email,password,role) VALUES('Cancellation Admin','cancel-admin@example.test',?,'admin')",
    [adminPasswordHash],
    (error) => error ? reject(error) : resolve()
  ));
  const adminLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "cancel-admin@example.test", password: "cancel-admin-password" })
  });
  const adminToken = (await adminLogin.json()).token;

  const createOrder = async (number, customerId, status) => new Promise((resolve, reject) => db.run(
    `INSERT INTO job_orders(order_number,customer_id,total_price,subtotal,status,payment_status)
     VALUES(?,?,300,300,?,'Pending')`,
    [number, customerId, status],
    function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
  ));
  const pendingId = await createOrder("CANCEL-PENDING-001", ownerId, "Pending");
  await new Promise((resolve, reject) => db.run(
    `INSERT INTO payments(job_order_id,amount,provider,reference_no,status)
     VALUES(?,300,'manual','CANCEL-PENDING-PAYMENT','Pending')`,
    [pendingId],
    (error) => error ? reject(error) : resolve()
  ));
  const headers = { Authorization: `Bearer ${ownerToken}`, "Content-Type": "application/json" };

  const unauthenticated = await fetch(`${baseUrl}/api/customer/orders/${pendingId}/cancel`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}"
  });
  assert.equal(unauthenticated.status, 401);
  const cancelled = await fetch(`${baseUrl}/api/customer/orders/${pendingId}/cancel`, {
    method: "PATCH", headers, body: "{}"
  });
  assert.equal(cancelled.status, 200);
  const cancelledBody = (await cancelled.json()).order;
  assert.equal(cancelledBody.status, "Cancelled");
  assert.ok(cancelledBody.cancelled_at);
  assert.equal(cancelledBody.payment_status, "Pending", "cancelling must not alter payment state");

  const history = await new Promise((resolve, reject) => db.get(
    `SELECT previous_status,new_status,changed_by,note
     FROM order_status_history WHERE job_order_id = ? ORDER BY id DESC LIMIT 1`,
    [pendingId],
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.deepEqual(
    { previous: history.previous_status, next: history.new_status, changedBy: history.changed_by },
    { previous: "Pending", next: "Cancelled", changedBy: ownerId }
  );
  const preservedPayment = await new Promise((resolve, reject) => db.get(
    "SELECT status,amount FROM payments WHERE reference_no='CANCEL-PENDING-PAYMENT'",
    (error, row) => error ? reject(error) : resolve(row)
  ));
  assert.deepEqual(preservedPayment, { status: "Pending", amount: 300 });

  for (const status of ["Approved", "In Progress", "Cancelled"]) {
    const blockedId = await createOrder(`CANCEL-BLOCK-${status.replace(/\W+/g, "-")}`, ownerId, status);
    const blocked = await fetch(`${baseUrl}/api/customer/orders/${blockedId}/cancel`, {
      method: "PATCH", headers, body: "{}"
    });
    assert.equal(blocked.status, 409, `${status} orders must not be cancelled`);
  }
  const anotherCustomersOrder = await createOrder("CANCEL-OTHER-001", ownerId, "Pending");
  const forbidden = await fetch(`${baseUrl}/api/customer/orders/${anotherCustomersOrder}/cancel`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${otherToken}`, "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(forbidden.status, 404);
  const nonCustomer = await fetch(`${baseUrl}/api/customer/orders/${pendingId}/cancel`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
    body: "{}"
  });
  assert.equal(nonCustomer.status, 403);

  const customerList = await fetch(`${baseUrl}/api/customer/orders?status=Cancelled`, {
    headers: { Authorization: `Bearer ${ownerToken}` }
  });
  assert.ok((await customerList.json()).orders.some((order) => order.id === pendingId));
  const adminList = await fetch(`${baseUrl}/api/orders?status=Cancelled`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(adminList.status, 200);
  const adminCancelled = (await adminList.json()).orders.find((order) => order.id === pendingId);
  assert.equal(adminCancelled.status, "Cancelled");
  assert.ok(adminCancelled.cancelled_at);

  const page = await fs.readFile(new URL("../public/my-orders.html", import.meta.url), "utf8");
  assert.match(page, /order\.status==="Pending"/);
  assert.match(page, /Keep My Order/);
  assert.match(page, /Confirm Cancellation/);
  assert.match(page, /keepOrder[\s\S]*?cancelDialog"\)\.close\(\)/);
});

test("customer can estimate, create, upload, track, and securely access own orders", async () => {
  const customerLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "taylor@example.test", password: "sample-pass-123" })
  });
  const customerToken = (await customerLogin.json()).token;
  const service = await new Promise((resolve, reject) => db.run(
    `INSERT INTO services(name,description,sizes_json,paper_types_json,options_json,base_price,is_available)
     VALUES('API Photo Print','Testable service','["A4","A3"]','["Standard","Glossy"]','["Color"]',10,1)`,
    function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
  ));
  const insertRule = (ruleKey, label, amount, calculation) => new Promise((resolve, reject) => db.run(
    `INSERT INTO pricing_rules(service_id,rule_key,label,amount,calculation)
     VALUES(?,?,?,?,?)`,
    [service, ruleKey, label, amount, calculation],
    function onInsert(error) { error ? reject(error) : resolve(this.lastID); }
  ));
  const colorRule = await insertRule("color", "Color per page", 2, "per_page");
  await insertRule("size_a3", "A3 size charge", 3, "flat");
  await insertRule("binding_softbound", "Soft binding", 5, "flat");
  const laminationRule = await insertRule("lamination", "Lamination per copy", 4, "per_copy");
  await insertRule("paper_glossy", "Glossy paper", 1, "flat");
  await insertRule("double_sided", "Double-sided printing", 2, "per_copy");
  const multiplierRule = await insertRule("rush_factor", "Rush production factor", 1.1, "multiplier");
  const quoteInput = {
    serviceId: service,
    paperSize: "A3",
    paperType: "Standard",
    colorMode: "Color",
    printSides: "single",
    pages: 2,
    copies: 3,
    bindingType: "Softbound",
    pricingRuleIds: [laminationRule]
  };
  const estimateResponse = await fetch(`${baseUrl}/api/pricing/estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(quoteInput)
  });
  assert.equal(estimateResponse.status, 200);
  const estimate = (await estimateResponse.json()).estimate;
  assert.equal(estimate.unitCost, 8);
  assert.equal(estimate.copiesSubtotal, 24);
  assert.equal(estimate.flatCharges, 8);
  assert.equal(estimate.subtotal, 32);
  assert.equal(estimate.total, 32);
  assert.equal(estimate.breakdown.some((line) => line.label === "Color per page"), true);

  const advancedEstimateResponse = await fetch(`${baseUrl}/api/pricing/estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...quoteInput,
      paperType: "Glossy",
      printSides: "double",
      pricingRuleIds: [laminationRule, multiplierRule]
    })
  });
  assert.equal(advancedEstimateResponse.status, 200);
  const advancedEstimate = (await advancedEstimateResponse.json()).estimate;
  assert.equal(advancedEstimate.unitCost, 11);
  assert.equal(advancedEstimate.copiesSubtotal, 33);
  assert.equal(advancedEstimate.flatCharges, 9);
  assert.equal(advancedEstimate.subtotal, 42);
  assert.equal(advancedEstimate.total, 42);
  assert.ok(advancedEstimate.breakdown.some((line) => line.label === "Glossy paper"));
  assert.ok(advancedEstimate.breakdown.some((line) => line.label === "Double-sided printing"));
  assert.ok(advancedEstimate.breakdown.some((line) => line.multiplier === 1.1));

  const chargeExamples = [
    { key: "example_per_page", label: "Per-page example", amount: 3, calculation: "per_page", pages: 10, copies: 2, total: 60 },
    { key: "example_per_copy", label: "Per-copy example", amount: 2, calculation: "per_copy", pages: 1, copies: 5, total: 10 },
    { key: "example_per_order", label: "Per-order example", amount: 20, calculation: "flat", pages: 1, copies: 5, total: 20 }
  ];
  const chargeRuleIds = {};
  for (const example of chargeExamples) {
    const ruleId = await insertRule(example.key, example.label, example.amount, example.calculation);
    chargeRuleIds[example.calculation] = ruleId;
    const response = await fetch(`${baseUrl}/api/pricing/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serviceId: service, pricingRuleId: ruleId, pages: example.pages, copies: example.copies
      })
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).estimate.total, example.total);
  }
  const missingPages = await fetch(`${baseUrl}/api/pricing/estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serviceId: service, pricingRuleId: chargeRuleIds.per_page, copies: 2 })
  });
  assert.equal(missingPages.status, 400);
  await new Promise((resolve, reject) => db.run("UPDATE pricing_rules SET is_active = 0 WHERE id = ?", [chargeRuleIds.per_page], error => error ? reject(error) : resolve()));
  const inactiveOption = await fetch(`${baseUrl}/api/pricing/estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serviceId: service, pricingRuleId: chargeRuleIds.per_page, pages: 10, copies: 2 })
  });
  assert.equal(inactiveOption.status, 409);
  await new Promise((resolve, reject) => db.run("UPDATE pricing_rules SET is_active = 1 WHERE id = ?", [chargeRuleIds.per_page], error => error ? reject(error) : resolve()));

  const boundaryEstimate = await fetch(`${baseUrl}/api/pricing/estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...quoteInput, colorMode: "BlackWhite", pages: 5000, copies: 10000, pricingRuleIds: [] })
  });
  assert.equal(boundaryEstimate.status, 200);
  const tooManyPages = await fetch(`${baseUrl}/api/pricing/estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...quoteInput, pages: 5001 })
  });
  assert.equal(tooManyPages.status, 400);
  const invalidService = await fetch(`${baseUrl}/api/pricing/estimate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...quoteInput, serviceId: 999999 })
  });
  assert.equal(invalidService.status, 404);

  const noAuth = await fetch(`${baseUrl}/api/customer/orders`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(quoteInput)
  });
  assert.equal(noAuth.status, 401);
  const created = await fetch(`${baseUrl}/api/customer/orders`, {
    method: "POST",
    headers: { Authorization: `Bearer ${customerToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      ...quoteInput,
      expectedTotal: estimate.total,
      specialInstructions: "Print in portrait orientation.",
      preferredPickupDate: "2026-12-20"
    })
  });
  assert.equal(created.status, 201);
  const order = await created.json();
  assert.equal(order.pricing.total, 32);
  assert.equal(order.status, "Pending");

  const simplifiedOrderResponse = await fetch(`${baseUrl}/api/customer/orders`, {
    method: "POST",
    headers: { Authorization: `Bearer ${customerToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      serviceId: service,
      pricingRuleId: chargeRuleIds.per_page,
      pages: 10,
      copies: 2,
      expectedTotal: 60
    })
  });
  assert.equal(simplifiedOrderResponse.status, 201);
  const simplifiedOrder = await simplifiedOrderResponse.json();
  assert.equal(simplifiedOrder.pricing.total, 60);
  const simplifiedDetailsResponse = await fetch(`${baseUrl}/api/customer/orders/${simplifiedOrder.orderId}`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  const simplifiedDetails = (await simplifiedDetailsResponse.json()).order;
  assert.equal(simplifiedDetails.total_price, 60);
  assert.equal(simplifiedDetails.pricingBreakdown[0].specifications.pricingRuleId, chargeRuleIds.per_page);

  const stalePrice = await fetch(`${baseUrl}/api/customer/orders`, {
    method: "POST",
    headers: { Authorization: `Bearer ${customerToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...quoteInput, expectedTotal: 1 })
  });
  assert.equal(stalePrice.status, 409);

  const pdf = Buffer.from("%PDF-1.4\nDemo attachment");
  const upload = await fetch(`${baseUrl}/api/customer/orders/${order.orderId}/attachments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${customerToken}`,
      "Content-Type": "application/pdf",
      "X-File-Name": encodeURIComponent("customer-print.pdf")
    },
    body: pdf
  });
  assert.equal(upload.status, 201);
  const attachment = (await upload.json()).attachment;
  assert.equal(attachment.originalName, "customer-print.pdf");
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const secondUpload = await fetch(`${baseUrl}/api/customer/orders/${order.orderId}/attachments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${customerToken}`,
      "Content-Type": "image/png",
      "X-File-Name": encodeURIComponent("customer-logo.png")
    },
    body: png
  });
  assert.equal(secondUpload.status, 201);
  const secondAttachment = (await secondUpload.json()).attachment;
  const download = await fetch(`${baseUrl}/api/customer/attachments/${attachment.id}`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), pdf);
  const adminLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@example.test", password: "admin-demo-password" })
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = (await adminLogin.json()).token;
  const adminOrdersResponse = await fetch(`${baseUrl}/api/orders?page=1&limit=100`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(adminOrdersResponse.status, 200);
  const adminOrders = (await adminOrdersResponse.json()).orders;
  const adminOrder = adminOrders.find((row) => row.id === order.orderId);
  assert.deepEqual(
    adminOrder.attachments.map((file) => file.original_name).sort(),
    ["customer-logo.png", "customer-print.pdf"]
  );
  assert.deepEqual(
    adminOrders.find((row) => row.id === simplifiedOrder.orderId).attachments,
    []
  );
  const adminFileUrl = `${baseUrl}/api/orders/${order.orderId}/attachments/${attachment.id}`;
  const unauthenticatedAdminDownload = await fetch(adminFileUrl);
  assert.equal(unauthenticatedAdminDownload.status, 401);
  const customerAdminDownload = await fetch(adminFileUrl, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(customerAdminDownload.status, 403);
  const wrongOrderDownload = await fetch(
    `${baseUrl}/api/orders/${simplifiedOrder.orderId}/attachments/${attachment.id}`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(wrongOrderDownload.status, 404);
  const adminDownload = await fetch(adminFileUrl, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(adminDownload.status, 200);
  assert.match(adminDownload.headers.get("content-disposition"), /customer-print\.pdf/);
  assert.deepEqual(Buffer.from(await adminDownload.arrayBuffer()), pdf);
  const adminImageDownload = await fetch(
    `${baseUrl}/api/orders/${order.orderId}/attachments/${secondAttachment.id}`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(adminImageDownload.status, 200);
  assert.equal(adminImageDownload.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await adminImageDownload.arrayBuffer()), png);
  const adminOrdersPage = await fs.readFile(new URL("../public/manage-orders.html", import.meta.url), "utf8");
  assert.match(adminOrdersPage, /Attachments<\/th>/);
  assert.match(adminOrdersPage, /No attachments/);
  assert.match(adminOrdersPage, /download\.addEventListener/);
  assert.match(adminOrdersPage, /Preview/);
  const otherAccount = await fetch(`${baseUrl}/api/users/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Another Customer", email: "another@example.test", password: "another-password" })
  });
  assert.equal(otherAccount.status, 201);
  const otherLogin = await fetch(`${baseUrl}/api/users/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "another@example.test", password: "another-password" })
  });
  const otherCustomerToken = (await otherLogin.json()).token;
  const privateOrder = await fetch(`${baseUrl}/api/customer/orders/${order.orderId}`, {
    headers: { Authorization: `Bearer ${otherCustomerToken}` }
  });
  assert.equal(privateOrder.status, 404);
  const privateFile = await fetch(`${baseUrl}/api/customer/attachments/${attachment.id}`, {
    headers: { Authorization: `Bearer ${otherCustomerToken}` }
  });
  assert.equal(privateFile.status, 404);
  const privatePayment = await fetch(`${baseUrl}/api/payments/create`, {
    method: "POST",
    headers: { Authorization: `Bearer ${otherCustomerToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: order.orderId })
  });
  assert.equal(privatePayment.status, 403);

  const invalidFile = await fetch(`${baseUrl}/api/customer/orders/${order.orderId}/attachments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${customerToken}`,
      "Content-Type": "application/pdf",
      "X-File-Name": "not-a-pdf.pdf"
    },
    body: Buffer.from("not really a PDF")
  });
  assert.equal(invalidFile.status, 400);
  const maxPdf = Buffer.alloc(5 * 1024 * 1024);
  maxPdf.write("%PDF-1.4\n");
  const maximumUpload = await fetch(`${baseUrl}/api/customer/orders/${order.orderId}/attachments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${customerToken}`,
      "Content-Type": "application/pdf",
      "X-File-Name": "maximum-test.pdf"
    },
    body: maxPdf
  });
  assert.equal(maximumUpload.status, 201);
  const oversizedPdf = Buffer.alloc(5 * 1024 * 1024 + 1);
  oversizedPdf.write("%PDF-1.4\n");
  const oversizedUpload = await fetch(`${baseUrl}/api/customer/orders/${order.orderId}/attachments`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${customerToken}`,
      "Content-Type": "application/pdf",
      "X-File-Name": "oversized-test.pdf"
    },
    body: oversizedPdf
  });
  assert.equal(oversizedUpload.status, 413);

  const list = await fetch(`${baseUrl}/api/customer/orders?search=API%20Photo&status=Pending`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(list.status, 200);
  assert.ok((await list.json()).orders.some((row) => row.id === order.orderId));
  const details = await fetch(`${baseUrl}/api/customer/orders/${order.orderId}`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(details.status, 200);
  const detail = (await details.json()).order;
  assert.equal(detail.total_price, 32);
  assert.equal(detail.pricingBreakdown[0].specifications.breakdown.length, 4);
  assert.equal(detail.attachments[0].original_name, "customer-print.pdf");
  const stats = await fetch(`${baseUrl}/api/customer/dashboard`, {
    headers: { Authorization: `Bearer ${customerToken}` }
  });
  assert.equal(stats.status, 200);
  const dashboard = await stats.json();
  for (const key of ["totalOrders", "pendingOrders", "processingOrders", "completedOrders"]) {
    assert.ok(Number.isSafeInteger(dashboard[key]) && dashboard[key] >= 0, `${key} must be a non-negative count`);
  }
  assert.ok(dashboard.totalOrders >= 1);
  assert.ok(dashboard.pendingOrders >= 1);
  assert.ok(Array.isArray(dashboard.recentOrders));
  assert.ok(dashboard.recentOrders.length <= 5);
  assert.ok(dashboard.recentOrders.some((recent) => recent.id === order.orderId));
});
