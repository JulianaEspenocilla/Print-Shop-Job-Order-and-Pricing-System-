import bcrypt from "bcrypt";
import db from "../db/database.js";

const run = (sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error, result) {
    if (error) reject(error);
    else resolve({ id: result.rows?.[0]?.id, rowCount: result.rowCount });
  });
});
const get = (sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});
const all = (sql, params = []) => new Promise((resolve, reject) => {
  db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
});

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function validId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw fail(400, "Customer ID must be a positive integer.");
  return id;
}

export async function listManagedUsers(query = {}) {
  const page = Number(query.page ?? 1);
  const limit = Number(query.limit ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw fail(400, "Page must be positive and limit must be between 1 and 100.");
  }
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 100) : "";
  const status = query.status || "";
  if (status && !["active", "inactive"].includes(status)) {
    throw fail(400, "Filter status must be active or inactive.");
  }

  const where = ["role = 'customer'"];
  const params = [];
  if (status) {
    where.push(`is_active = $${params.length + 1}`);
    params.push(status === "active" ? 1 : 0);
  }
  if (search) {
    const p = params.length + 1;
    where.push(`(name LIKE $${p} OR email LIKE $${p + 1})`);
    params.push(`%${search}%`, `%${search}%`);
  }
  const clause = `WHERE ${where.join(" AND ")}`;
  const count = await get(`SELECT COUNT(*) AS total FROM users ${clause}`, params);
  const users = await all(
    `SELECT id, name, email, is_active, created_at
     FROM users ${clause} ORDER BY created_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, (page - 1) * limit]
  );
  return {
    customers: users.map((customer) => ({ ...customer, isActive: Boolean(customer.is_active) })),
    pagination: { page, limit, total: count.total, pages: Math.ceil(count.total / limit) }
  };
}

export async function getManagedUser(userId) {
  const id = Number(userId);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw fail(400, "User ID must be a positive integer.");
  }

  const user = await get(
    `SELECT id, name, email, role, is_active, created_at
     FROM users WHERE id = $1`,
    [id]
  );
  if (!user) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.is_active ? "active" : "inactive",
    createdAt: user.created_at
  };
}

export async function setCustomerActive(customerId, input = {}) {
  const id = validId(customerId);
  if (!input || typeof input !== "object" || typeof input.isActive !== "boolean") {
    throw fail(400, "Account status must be true or false.");
  }
  const target = await get("SELECT id, role FROM users WHERE id = $1", [id]);
  if (!target) return null;
  if (target.role !== "customer") throw fail(409, "Only customer account status can be changed here.");
  const result = await run(
    `UPDATE users SET is_active = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND role = 'customer'`,
    [Number(input.isActive), id]
  );
  if (!result.rowCount) return null;
  return { id, role: "customer", isActive: input.isActive };
}

export async function deactivateManagedUser(customerId) {
  const id = validId(customerId);
  const target = await get("SELECT id, role FROM users WHERE id = $1", [id]);
  if (!target) return false;
  if (target.role !== "customer") throw fail(409, "Administrator accounts cannot be deactivated here.");
  const result = await run(
    "UPDATE users SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND role = 'customer'",
    [id]
  );
  return result.rowCount > 0;
}

export async function listManagedStaff(query = {}) {
  const search = typeof query.search === "string" ? query.search.trim().slice(0, 100) : "";
  const status = query.status || "";
  if (status && !["active", "inactive"].includes(status)) {
    throw fail(400, "Filter status must be active or inactive.");
  }
  const where = ["role = 'staff'"];
  const params = [];
  if (status) {
    where.push(`is_active = $${params.length + 1}`);
    params.push(status === "active" ? 1 : 0);
  }
  if (search) {
    const p = params.length + 1;
    where.push(`(name LIKE $${p} OR email LIKE $${p + 1})`);
    params.push(`%${search}%`, `%${search}%`);
  }
  const staff = await all(
    `SELECT id, name, email, is_active, created_at
     FROM users WHERE ${where.join(" AND ")}
     ORDER BY created_at DESC, id DESC`,
    params
  );
  return { staff: staff.map((user) => ({ ...user, isActive: Boolean(user.is_active) })) };
}

export async function createManagedStaff(input = {}) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";
  if (name.length < 2 || name.length > 120) {
    throw fail(400, "Name must be between 2 and 120 characters.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw fail(400, "Enter a valid email address.");
  }
  if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
    throw fail(400, "Password must be at least 8 characters and no more than 72 bytes.");
  }
  const existing = await get("SELECT id FROM users WHERE email = $1", [email]);
  if (existing) throw fail(409, "An account with this email already exists.");
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    const created = await run(
      `INSERT INTO users (name, email, password, role, is_active)
       VALUES ($1, $2, $3, 'staff', 1) RETURNING id`,
      [name, email, passwordHash]
    );
    return { id: created.id, name, email, role: "staff", isActive: true };
  } catch (cause) {
    if (cause.code === "23505" ||
        (cause.code === "SQLITE_CONSTRAINT" && /users\.email/i.test(cause.message))) {
      throw fail(409, "An account with this email already exists.");
    }
    throw cause;
  }
}

export async function setStaffActive(staffId, input = {}) {
  const id = validId(staffId);
  if (!input || typeof input !== "object" || typeof input.isActive !== "boolean") {
    throw fail(400, "Account status must be true or false.");
  }
  const result = await run(
    `UPDATE users SET is_active = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND role = 'staff'`,
    [Number(input.isActive), id]
  );
  if (!result.rowCount) return null;
  return { id, role: "staff", isActive: input.isActive };
}
export async function updateAdminName(adminId, input = {}) {
  const id = Number(adminId);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw fail(400, "Admin ID must be a positive integer.");
  }

  const name = typeof input?.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 120) {
    throw fail(400, "Name must be between 2 and 120 characters.");
  }

  const target = await get("SELECT id, role FROM users WHERE id = $1", [id]);
  if (!target) return null;
  if (target.role !== "admin") {
    throw fail(409, "Only administrator accounts can have their name updated here.");
  }

  const result = await run(
    `UPDATE users SET name = $1, updated_at = CURRENT_TIMESTAMP
     WHERE id = $2 AND role = 'admin'`,
    [name, id]
  );
  if (!result.rowCount) return null;

  return await getManagedUser(id);
}
