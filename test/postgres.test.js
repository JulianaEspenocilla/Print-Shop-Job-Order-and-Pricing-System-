import test from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function parseDatabaseTarget(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("A valid PostgreSQL connection URL is required.");
  }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error("A PostgreSQL connection URL is required.");
  }

  let database;
  try {
    database = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  } catch {
    throw new Error("The PostgreSQL database name is invalid.");
  }
  if (!url.hostname || !database || database.includes("/")) {
    throw new Error("The PostgreSQL connection URL must include a host and database name.");
  }
  return {
    host: url.hostname.toLowerCase(),
    port: url.port || "5432",
    database: database.toLowerCase()
  };
}

function assertSafeTestDatabaseUrl(testUrl, applicationUrl) {
  const testTarget = parseDatabaseTarget(testUrl);
  if (!/(?:^|[_-])(?:test|testing|ci|disposable)$/i.test(testTarget.database)) {
    throw new Error("TEST_DATABASE_URL must target a database named for testing or disposable use.");
  }

  if (applicationUrl) {
    const applicationTarget = parseDatabaseTarget(applicationUrl);
    if (applicationTarget.database === testTarget.database) {
      throw new Error("TEST_DATABASE_URL must not target the application's database.");
    }
  }
  return testUrl;
}

test("PostgreSQL test URL requires an explicitly test-named database", () => {
  assert.throws(
    () => assertSafeTestDatabaseUrl("postgresql://test:test@localhost:5432/printshop", ""),
    /named for testing or disposable use/
  );
  assert.doesNotThrow(() =>
    assertSafeTestDatabaseUrl(
      "postgresql://test:test@localhost:5432/printshop_test",
      "postgresql://app:app@localhost:5432/printshop_prod"
    )
  );
});

test("PostgreSQL test URL rejects the configured application database", () => {
  assert.throws(
    () => assertSafeTestDatabaseUrl(
      "postgresql://test:test@localhost:5432/printshop_test",
      "postgresql://app:app@localhost:5432/printshop_test"
    ),
    /must not target the application's database/
  );
});

test("PostgreSQL test URL validates the scheme before connecting", () => {
  assert.throws(
    () => assertSafeTestDatabaseUrl("sqlite:///printshop_test.db", ""),
    /PostgreSQL connection URL is required/
  );
});

test("PostgreSQL connection, schema, auth, order, payment, and file workflows", {
  skip: !process.env.TEST_DATABASE_URL &&
    "Set TEST_DATABASE_URL to a disposable PostgreSQL database with a test-named database."
}, async () => {
  const testUrl = assertSafeTestDatabaseUrl(
    process.env.TEST_DATABASE_URL,
    process.env.DATABASE_URL
  );
  const target = parseDatabaseTarget(testUrl);
  process.env.DATABASE_URL = testUrl;

  const { Pool } = pg;
  const admin = new Pool({
    connectionString: testUrl,
    ...(process.env.NODE_ENV === "production" ? { ssl: { rejectUnauthorized: false } } : {})
  });
  const schema = `printshop_test_${randomUUID().replaceAll("-", "")}`;
  let schemaCreated = false;
  let uploadDirectory;
  let db;

  try {
    const connection = await admin.query("SELECT current_database() AS database_name");
    assert.equal(String(connection.rows[0].database_name).toLowerCase(), target.database);
    await admin.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    process.env.PGSCHEMA = schema;

    const callbackToken = `test-callback-${randomUUID()}`;
    process.env.XENDIT_CALLBACK_TOKEN = callbackToken;
    const jwtSecret = "Integration-Test-JWT-Secret-Only-2026!!";
    const [
      { default: database },
      { default: initializeDatabase },
      { registerCustomer, authenticateUser, verifyAccessToken },
      {
        createCustomerOrder,
        cancelCustomerOrder,
        saveCustomerAttachment,
        getCustomerAttachment
      },
      { changeOrderStatus },
      { confirmAdminPayment, getAdminReport, mergeTemporaryReportOrders },
      { createReportImportPreview, confirmReportImport },
      { receiveXenditWebhook }
    ] = await Promise.all([
      import("../src/db/database.js"),
      import("../src/db/init-db.js"),
      import("../src/services/authService.js"),
      import("../src/services/customerService.js"),
      import("../src/services/orderAdminService.js"),
      import("../src/services/adminManagementService.js"),
      import("../src/services/reportImportService.js"),
      import("../src/controllers/paymentController.js")
    ]);
    db = database;

    const connected = await db.query("SELECT 1 AS connected");
    assert.equal(connected.rows[0].connected, 1);
    await initializeDatabase(db);
    await initializeDatabase(db);

    const { rows: tables } = await db.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()"
    );
    const requiredTables = [
      "users", "services", "pricing_rules", "job_orders", "order_items",
      "uploaded_files", "payments", "claim_codes", "notifications",
      "order_status_history", "system_settings", "report_import_batches", "imported_report_orders"
    ];
    assert.ok(requiredTables.every((name) => tables.some((row) => row.table_name === name)));

    const customer = await registerCustomer(db, {
      name: "Postgres Test Customer",
      email: `customer-${schema}@example.test`,
      password: "Customer-Test-Password-2026!"
    });
    const customerLogin = await authenticateUser(db, {
      email: customer.email,
      password: "Customer-Test-Password-2026!"
    }, jwtSecret);
    assert.equal(customerLogin.user.role, "customer");
    assert.equal(verifyAccessToken(customerLogin.token, jwtSecret).sub, String(customer.id));
    await assert.rejects(
      registerCustomer(db, {
        name: "Duplicate Customer",
        email: customer.email,
        password: "Customer-Test-Password-2026!"
      }),
      { status: 409 }
    );

    const firstAdminPassword = "Integration-Test-Admin-Password-2026!";
    const childEnv = {
      ...process.env,
      DATABASE_URL: testUrl,
      PGSCHEMA: schema,
      DEFAULT_ADMIN_PASSWORD: firstAdminPassword
    };
    execFileSync(process.execPath, ["src/db/seed-default-accounts.js"], {
      cwd: process.cwd(), env: childEnv, stdio: "ignore"
    });
    const adminBeforeRerun = await db.query(
      "SELECT id, password FROM users WHERE email = $1 AND role = 'admin'",
      ["admin@printshop.com"]
    );
    assert.equal(adminBeforeRerun.rows.length, 1);
    execFileSync(process.execPath, ["src/db/seed-default-accounts.js"], {
      cwd: process.cwd(),
      env: { ...childEnv, DEFAULT_ADMIN_PASSWORD: "Different-Test-Password-2026!" },
      stdio: "ignore"
    });
    const adminAfterRerun = await db.query(
      "SELECT id, password FROM users WHERE email = $1 AND role = 'admin'",
      ["admin@printshop.com"]
    );
    assert.equal(adminAfterRerun.rows.length, 1, "seeding must not duplicate the configured admin");
    assert.equal(adminAfterRerun.rows[0].password, adminBeforeRerun.rows[0].password);
    const adminLogin = await authenticateUser(db, {
      email: "admin@printshop.com",
      password: firstAdminPassword
    }, jwtSecret);
    assert.equal(adminLogin.user.role, "admin");
    assert.equal(verifyAccessToken(adminLogin.token, jwtSecret).role, "admin");

    const serviceResult = await db.query(
      `INSERT INTO services
        (name, description, sizes_json, paper_types_json, options_json, base_price, is_available)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [`Postgres Test ${schema}`, "Integration-test service", "[]", "[]", "[]", 0, 1]
    );
    const serviceId = serviceResult.rows[0].id;
    const ruleResult = await db.query(
      `INSERT INTO pricing_rules
        (service_id, rule_key, label, amount, calculation, is_active)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [serviceId, "per_copy", "Test copy rate", 12.5, "per_copy", 1]
    );
    const orderInput = { serviceId, pricingRuleId: ruleResult.rows[0].id, copies: 2 };

    const cancellableOrder = await createCustomerOrder(customer.id, orderInput);
    const cancelledOrder = await cancelCustomerOrder(customer.id, cancellableOrder.orderId);
    assert.equal(cancelledOrder.status, "Cancelled");
    await assert.rejects(
      cancelCustomerOrder(customer.id, cancellableOrder.orderId),
      { status: 409 }
    );

    const managedOrder = await createCustomerOrder(customer.id, orderInput);
    const approvedOrder = await changeOrderStatus(
      managedOrder.orderId, "Approved", adminLogin.user.id, "Integration test approval"
    );
    assert.equal(approvedOrder.status, "Approved");
    const inProgressOrder = await changeOrderStatus(
      managedOrder.orderId, "In Progress", adminLogin.user.id, "Integration test production"
    );
    assert.equal(inProgressOrder.status, "In Progress");

    const operationalOrderCount = Number((await db.query("SELECT COUNT(*) AS count FROM job_orders")).rows[0].count);
    const paymentCountBeforeImport = Number((await db.query("SELECT COUNT(*) AS count FROM payments")).rows[0].count);
    const importRecordCountBefore = Number((await db.query("SELECT COUNT(*) AS count FROM imported_report_orders")).rows[0].count);
    const importBatchCountBefore = Number((await db.query("SELECT COUNT(*) AS count FROM report_import_batches")).rows[0].count);
    const reportBeforeImport = await getAdminReport({});
    const reportDate = new Date().toISOString().slice(0, 10);
    const csvImport = Buffer.from(
      `Order ID,Order Date,Service,Status,Amount\r\nEXT-${schema},${reportDate},Imported Flyers,Completed,999.00\r\n${cancellableOrder.orderNumber},${reportDate},Duplicate,Pending,1.00\r\n`,
      "utf8"
    );
    const importPreview = await createReportImportPreview(csvImport, "integration.csv", adminLogin.user.id);
    assert.equal(importPreview.validCount, 1);
    assert.equal(importPreview.rejectedCount, 1);
    const importResult = await confirmReportImport(
      csvImport, "integration.csv", adminLogin.user.id, importPreview.previewToken
    );
    assert.equal(importResult.imported, 1);
    assert.equal(importResult.duplicates, 1);
    const reportAfterImport = mergeTemporaryReportOrders(reportBeforeImport, importResult.records);
    assert.equal(reportAfterImport.summary.total_orders, reportBeforeImport.summary.total_orders + 1);
    assert.equal(reportAfterImport.summary.imported_orders, reportBeforeImport.summary.imported_orders + 1);
    assert.equal(reportAfterImport.actualSalesTotal, reportBeforeImport.actualSalesTotal);
    assert.ok(reportAfterImport.orderRecords.some((row) => row.order_number === `EXT-${schema}` && row.source === "Imported"));
    const filteredBaseReport = await getAdminReport({ from: reportDate, to: reportDate });
    const filteredImportedReport = mergeTemporaryReportOrders(filteredBaseReport, importResult.records);
    assert.equal(filteredImportedReport.summary.imported_orders, filteredBaseReport.summary.imported_orders + 1);
    assert.equal(Number((await db.query("SELECT COUNT(*) AS count FROM job_orders")).rows[0].count), operationalOrderCount);
    assert.equal(Number((await db.query("SELECT COUNT(*) AS count FROM payments")).rows[0].count), paymentCountBeforeImport);
    assert.equal(Number((await db.query("SELECT COUNT(*) AS count FROM imported_report_orders")).rows[0].count), importRecordCountBefore);
    assert.equal(Number((await db.query("SELECT COUNT(*) AS count FROM report_import_batches")).rows[0].count), importBatchCountBefore);

    const pdfOne = Buffer.from("%PDF-1.4\nPostgres upload one\n");
    const pdfTwo = Buffer.from("%PDF-1.4\nPostgres upload two\n");
    const attachmentOne = await saveCustomerAttachment(
      customer.id, managedOrder.orderId, pdfOne, "test-one.pdf", "application/pdf"
    );
    const attachmentTwo = await saveCustomerAttachment(
      customer.id, managedOrder.orderId, pdfTwo, "test-two.pdf", "application/pdf"
    );
    assert.ok(attachmentTwo.id > attachmentOne.id);
    const retrievedFile = await getCustomerAttachment(customer.id, attachmentOne.id);
    assert.deepEqual(retrievedFile.file_data, pdfOne);

    const manualPaymentResult = await db.query(
      `INSERT INTO payments (job_order_id, amount, provider, status)
       VALUES ($1, $2, 'manual', 'Pending') RETURNING id`,
      [managedOrder.orderId, managedOrder.pricing.total]
    );
    const confirmedPayment = await confirmAdminPayment(
      manualPaymentResult.rows[0].id,
      `MANUAL-${schema}`
    );
    assert.equal(confirmedPayment.status, "Succeeded");
    const paidOrder = await db.query(
      "SELECT payment_status FROM job_orders WHERE id = $1",
      [managedOrder.orderId]
    );
    assert.equal(paidOrder.rows[0].payment_status, "Paid");

    const xenditOrder = await createCustomerOrder(customer.id, orderInput);
    const externalId = `XENDIT-${schema}`;
    const invoiceId = `INVOICE-${schema}`;
    const xenditPayment = await db.query(
      `INSERT INTO payments
        (job_order_id, amount, provider, reference_no, provider_invoice_id, status)
       VALUES ($1, $2, 'xendit-sandbox', $3, $4, 'Pending') RETURNING id`,
      [xenditOrder.orderId, xenditOrder.pricing.total, externalId, invoiceId]
    );
    const callbackResponse = {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      }
    };
    await receiveXenditWebhook({
      get: () => callbackToken,
      body: {
        external_id: externalId,
        status: "PAID",
        id: invoiceId,
        paid_amount: xenditOrder.pricing.total,
        currency: "PHP"
      }
    }, callbackResponse);
    assert.equal(callbackResponse.statusCode, 200);
    assert.equal(callbackResponse.body.received, true);
    const xenditState = await db.query(
      `SELECT payments.status, job_orders.payment_status
       FROM payments JOIN job_orders ON job_orders.id = payments.job_order_id
       WHERE payments.id = $1`,
      [xenditPayment.rows[0].id]
    );
    assert.equal(xenditState.rows[0].status, "Succeeded");
    assert.equal(xenditState.rows[0].payment_status, "Paid");

    uploadDirectory = await mkdtemp(path.join(os.tmpdir(), "printshop-seed-test-"));
    const demoEnv = {
      ...childEnv,
      SEED_DEMO_PASSWORD: "Integration-Demo-Only-2026!",
      SEED_UPLOAD_DIR: uploadDirectory
    };
    execFileSync(process.execPath, ["src/db/seed.js"], {
      cwd: process.cwd(), env: demoEnv, stdio: "ignore"
    });
    execFileSync(process.execPath, ["src/db/seed.js"], {
      cwd: process.cwd(), env: demoEnv, stdio: "ignore"
    });
    const demoOrders = await db.query(
      "SELECT COUNT(*)::int AS count FROM job_orders WHERE order_number LIKE 'DEMO-2026-%'"
    );
    const demoItems = await db.query(
      "SELECT COUNT(*)::int AS count FROM order_items WHERE description LIKE 'Seed demo item:%'"
    );
    assert.equal(demoOrders.rows[0].count, 40);
    assert.equal(demoItems.rows[0].count, 40, "demo seed reruns should not duplicate order items");
  } finally {
    if (db) await db.pool.end();
    if (schemaCreated) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    await admin.end();
    if (uploadDirectory) await rm(uploadDirectory, { recursive: true, force: true });
  }
});
