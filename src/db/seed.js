import bcrypt from "bcrypt";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const envFile = path.join(projectRoot, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);
const [{ default: db }, { default: initializeDatabase }] = await Promise.all([
  import("./database.js"),
  import("./init-db.js")
]);
const namePool = [
  "Alex", "Bailey", "Casey", "Devon", "Emery", "Frankie", "Gray", "Harper",
  "Indigo", "Jamie", "Kai", "Logan", "Morgan", "Noel", "Oakley", "Parker",
  "Quinn", "Riley", "Sage", "Taylor"
];
const familyPool = [
  "Reyes", "Santos", "Cruz", "Garcia", "Mendoza", "Flores", "Ramos", "Castillo",
  "Navarro", "Rivera", "Bautista", "Villanueva", "Aquino", "Dela Rosa", "Torres",
  "Domingo", "Mercado", "Salazar", "Lim", "Francisco"
];
const serviceNames = [
  "Document Printing", "Photocopying", "Photo Printing", "Tarpaulin Printing",
  "Flyer Printing", "Brochure Printing", "Business Card Printing", "ID Printing",
  "Poster Printing", "Sticker Printing", "Lamination", "Binding",
  "Thesis Printing", "Blueprint Printing", "Menu Printing", "Invitation Printing",
  "Envelope Printing", "Certificate Printing", "Label Printing", "Booklet Printing"
];
const statusCycle = [
  "Pending", "Approved", "In Progress", "Ready for Pickup", "Completed",
  "Cancelled", "Pending", "Approved", "In Progress", "Ready for Pickup",
  "Completed", "Cancelled", "Pending", "Approved", "In Progress",
  "Ready for Pickup", "Completed", "Cancelled", "Pending", "Approved"
];

const run = (connection, sql, params = []) => new Promise((resolve, reject) => {
  connection.run(sql, params, function onRun(error, result) {
    if (error) reject(error);
    else resolve({ id: result.rows?.[0]?.id, rowCount: result.rowCount });
  });
});
const get = (connection, sql, params = []) => new Promise((resolve, reject) => {
  connection.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});

function createSamplePdf(title) {
  const safeTitle = title.replace(/[()\\]/g, "");
  const content = `BT /F1 18 Tf 72 720 Td (${safeTitle}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

async function ensureDemoUser(connection, role, index, passwordHash) {
  const email = `${role}${String(index).padStart(2, "0")}@demo.printshop.test`;
  const name = `${namePool[index - 1]} ${familyPool[index - 1]}`;
  await run(
    connection,
    `INSERT INTO users (name, email, password, role, is_active)
     VALUES ($1, $2, $3, $4, 1)
     ON CONFLICT(email) DO UPDATE SET
       name = excluded.name, password = excluded.password,
       role = excluded.role, is_active = 1, updated_at = CURRENT_TIMESTAMP RETURNING id`,
    [name, email, passwordHash, role]
  );
  return get(connection, "SELECT id, name, email FROM users WHERE email = $1", [email]);
}

async function ensureDemoService(connection, name, index) {
  const description = `Editable demonstration rates for ${name.toLowerCase()}. Confirm actual shop pricing before use.`;
  const sizes = ["A4", "Letter", "Legal", "A3"];
  const papers = ["Standard", "Glossy", "Cardstock"];
  const options = ["Black and white", "Color", "Single-sided", "Double-sided"];
  const sampleBase = Number((1 + (index % 8) * 0.5).toFixed(2));
  await run(
    connection,
    `INSERT INTO services
      (name, description, sizes_json, paper_types_json, options_json, base_price, is_available)
     VALUES ($1, $2, $3, $4, $5, $6, 1)
     ON CONFLICT(name) DO UPDATE SET
       description = excluded.description, sizes_json = excluded.sizes_json,
       paper_types_json = excluded.paper_types_json, options_json = excluded.options_json,
       base_price = excluded.base_price, is_available = 1,
       updated_at = CURRENT_TIMESTAMP RETURNING id`,
    [name, description, JSON.stringify(sizes), JSON.stringify(papers), JSON.stringify(options), sampleBase]
  );
  const service = await get(connection, "SELECT id FROM services WHERE name = $1", [name]);
  await run(
    connection,
    `INSERT INTO pricing_rules
       (service_id, rule_key, label, amount, calculation, is_active)
     VALUES ($1, 'color', 'Color printing add-on (sample)', $2, 'per_page', 1)
     ON CONFLICT(service_id, rule_key) DO UPDATE SET
       label = excluded.label, amount = excluded.amount,
       calculation = excluded.calculation, is_active = 1 RETURNING id`,
    [service.id, Number((sampleBase * 0.75).toFixed(2))]
  );
  return { ...service, name, basePrice: sampleBase };
}

export async function seedDatabase(connection = db, {
  demoPassword = process.env.SEED_DEMO_PASSWORD || "Demo-Only-Print-2026!",
  uploadDirectory = process.env.SEED_UPLOAD_DIR || path.join(projectRoot, "uploads")
} = {}) {
  if (process.env.NODE_ENV === "production" && !process.env.SEED_DEMO_PASSWORD) {
    throw new Error("Set SEED_DEMO_PASSWORD before running the demo seed in production.");
  }
  if (typeof demoPassword !== "string" || demoPassword.length < 8 ||
      Buffer.byteLength(demoPassword, "utf8") > 72) {
    throw new Error("The demo password must be between 8 and 72 bytes.");
  }
  await initializeDatabase(connection);
  const passwordHash = await bcrypt.hash(demoPassword, 12);

  const usersByRole = {};
  for (const role of ["admin", "staff", "customer"]) {
    usersByRole[role] = [];
    for (let index = 1; index <= 20; index++) {
      usersByRole[role].push(await ensureDemoUser(connection, role, index, passwordHash));
    }
  }

  const services = [];
  for (let index = 0; index < serviceNames.length; index++) {
    services.push(await ensureDemoService(connection, serviceNames[index], index + 1));
  }

  await fs.mkdir(path.join(uploadDirectory, "demo"), { recursive: true });
  await run(connection, "DELETE FROM order_items WHERE description LIKE 'Seed demo item:%'");
  await run(connection, "DELETE FROM uploaded_files WHERE storage_key LIKE 'demo/seed-%'");
  await run(connection, "DELETE FROM notifications WHERE event_type LIKE 'demo:%'");
  await run(connection, "DELETE FROM order_status_history WHERE note LIKE 'Seed demo history:%'");

  for (let index = 1; index <= 40; index++) {
    const readySample = index > 20;
    const cycleIndex = (index - 1) % statusCycle.length;
    const status = readySample ? "Ready for Pickup" : statusCycle[cycleIndex];
    const customer = usersByRole.customer[(index - 1) % 20];
    const staff = usersByRole.staff[(index - 1) % 20];
    const service = services[(index - 1) % services.length];
    const pages = (index % 8) + 1;
    const copies = (index % 5) + 1;
    const total = Number((service.basePrice * pages * copies).toFixed(2));
    const paid = status === "Ready for Pickup" || status === "Completed";
    const orderPaymentStatus = paid ? "Paid" : status === "Cancelled" ? "Cancelled" : "Unpaid";
    const orderNumber = `DEMO-2026-${String(index).padStart(4, "0")}`;
    const claimCode = readySample ? `DEMO-CLAIM-${String(index - 20).padStart(4, "0")}` : null;

    await run(
      connection,
      `INSERT INTO job_orders
        (order_number, customer_id, assigned_staff_id, service_id, file_name,
         paper_size, paper_type, color_mode, print_sides, pages, copies,
         binding_type, special_instructions, preferred_pickup_date, subtotal,
         total_price, status, claim_code, payment_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
       ON CONFLICT(order_number) DO UPDATE SET
         customer_id = excluded.customer_id,
         assigned_staff_id = excluded.assigned_staff_id,
         service_id = excluded.service_id, file_name = excluded.file_name,
         paper_size = excluded.paper_size, paper_type = excluded.paper_type,
         color_mode = excluded.color_mode, print_sides = excluded.print_sides,
         pages = excluded.pages, copies = excluded.copies, binding_type = excluded.binding_type,
         special_instructions = excluded.special_instructions,
        preferred_pickup_date = excluded.preferred_pickup_date,
         subtotal = excluded.subtotal, total_price = excluded.total_price,
         status = excluded.status, claim_code = excluded.claim_code,
        payment_status = excluded.payment_status, updated_at = CURRENT_TIMESTAMP RETURNING id`,
      [orderNumber, customer.id, staff.id, service.id, `seed-${String(index).padStart(2, "0")}.pdf`,
        "A4", "Standard", index % 2 ? "BlackWhite" : "Color",
        index % 2 ? "single" : "double", pages, copies, "None",
        `Fictional presentation order ${index}.`, null, total, total, status, claimCode, orderPaymentStatus]
    );
    const order = await get(connection, "SELECT id FROM job_orders WHERE order_number = $1", [orderNumber]);

    await run(
      connection,
      `INSERT INTO order_items
        (job_order_id, service_id, description, specifications_json, quantity, unit_price, line_total)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [order.id, service.id, `Seed demo item: ${orderNumber}`,
        JSON.stringify({ size: "A4", paper: "Standard", color: index % 2 ? "BlackWhite" : "Color" }),
        copies, Number((total / copies).toFixed(2)), total]
    );

    const reference = `DEMO-PAY-${String(index).padStart(4, "0")}`;
    const paymentStatus = paid ? "Succeeded" : status === "Cancelled" ? "Cancelled" : "Pending";
    await run(
      connection,
      `INSERT INTO payments (job_order_id, amount, provider, reference_no, status)
       VALUES ($1, $2, 'demo', $3, $4)
       ON CONFLICT(reference_no) DO UPDATE SET
         job_order_id = excluded.job_order_id, amount = excluded.amount,
         status = excluded.status, updated_at = CURRENT_TIMESTAMP RETURNING id`,
      [order.id, total, reference, paymentStatus]
    );

    if (claimCode) {
      const codeHash = createHash("sha256").update(claimCode).digest("hex");
      const qrPayload = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(claimCode)}`;
      await run(
        connection,
        `INSERT INTO claim_codes (job_order_id, code_hash, qr_payload)
         VALUES ($1, $2, $3)
         ON CONFLICT(job_order_id) DO UPDATE SET code_hash = excluded.code_hash, qr_payload = excluded.qr_payload RETURNING id`,
        [order.id, codeHash, qrPayload]
      );
    }

    if (index <= 20) {
      const storageKey = `demo/seed-${String(index).padStart(2, "0")}.pdf`;
      const filePath = path.join(uploadDirectory, storageKey);
      await fs.writeFile(filePath, createSamplePdf(`Print Shop demo attachment ${index}`));
      await run(
        connection,
        `INSERT INTO uploaded_files (job_order_id, storage_key, original_name, mime_type, size_bytes)
         VALUES ($1, $2, $3, 'application/pdf', $4)
         ON CONFLICT(storage_key) DO UPDATE SET
           job_order_id = excluded.job_order_id, original_name = excluded.original_name,
           size_bytes = excluded.size_bytes RETURNING id`,
        [order.id, storageKey, `sample-design-${String(index).padStart(2, "0")}.pdf`,
          (await fs.stat(filePath)).size]
      );
    }

    await run(
      connection,
      `INSERT INTO order_status_history
        (job_order_id, previous_status, new_status, changed_by, note)
       VALUES ($1, NULL, $2, $3, $4) RETURNING id`,
      [order.id, status, usersByRole.admin[0].id, `Seed demo history: initial ${status} state`]
    );
    await run(
      connection,
      `INSERT INTO notifications (user_id, job_order_id, channel, event_type, status)
       VALUES ($1, $2, 'system', $3, 'sent') RETURNING id`,
      [customer.id, order.id, `demo:order-${String(index).padStart(2, "0")}`]
    );
  }

  const settings = [
    ["shop_name", "Print Shop Demo"],
    ["currency", "PHP"],
    ["timezone", "Asia/Manila"],
    ["pickup_instructions", "Bring your order number when collecting."],
    ["payment_test_mode", "true"]
  ];
  for (const [key, value] of settings) {
    await run(
      connection,
      `INSERT INTO system_settings (setting_key, setting_value) VALUES ($1, $2)
       ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value,
       updated_at = CURRENT_TIMESTAMP`,
      [key, value]
    );
  }

  return {
    users: 60,
    services: services.length,
    pricingRules: services.length,
    orders: 40,
    uploadedFiles: 20,
    payments: 40,
    claimCodes: 20,
    notifications: 40,
    statusHistory: 40,
    demoLogin: {
      email: "admin01@demo.printshop.test",
      password: demoPassword
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const summary = await seedDatabase();
    console.log("Demo database seeded:", JSON.stringify(summary, null, 2));
  } catch (error) {
    console.error("Could not seed demo data:", error.message);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
