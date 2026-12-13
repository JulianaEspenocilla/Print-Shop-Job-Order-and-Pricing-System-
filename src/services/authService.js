import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_BYTES = 72;

export function validateRegistration(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
  const errors = [];
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";

  if (name.length < 2 || name.length > 120) {
    errors.push("Name must be between 2 and 120 characters.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    errors.push("Enter a valid email address.");
  }
  if (password.length < PASSWORD_MIN_LENGTH) {
    errors.push(`Password must contain at least ${PASSWORD_MIN_LENGTH} characters.`);
  }
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    errors.push("Password must be no more than 72 bytes.");
  }

  return { valid: errors.length === 0, errors, value: { name, email, password } };
}

export function validateLogin(input = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) input = {};
  const errors = [];
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  const password = typeof input.password === "string" ? input.password : "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    errors.push("Enter a valid email address.");
  }
  if (password.length === 0 || Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    errors.push("Enter a valid password.");
  }
  return { valid: errors.length === 0, errors, value: { email, password } };
}

const run = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.run(sql, params, function onRun(error, result) {
    if (error) reject(error);
    else resolve({ id: result.rows?.[0]?.id, rowCount: result.rowCount });
  });
});

const get = (db, sql, params = []) => new Promise((resolve, reject) => {
  db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
});

export async function registerCustomer(db, input) {
  const result = validateRegistration(input);
  if (!result.valid) {
    const error = new Error(result.errors[0]);
    error.status = 400;
    error.details = result.errors;
    throw error;
  }

  const { name, email, password } = result.value;
  const passwordHash = await bcrypt.hash(password, 12);
  try {
    const inserted = await run(
      db,
      `INSERT INTO users (name, email, password, role)
       VALUES ($1, $2, $3, 'customer') RETURNING id`,
      [name, email, passwordHash]
    );
    return { id: inserted.id, name, email, role: "customer" };
  } catch (cause) {
    if (cause.code === "23505" ||
        (cause.code === "SQLITE_CONSTRAINT" && /users\.email/i.test(cause.message))) {
      const error = new Error("An account with this email already exists.");
      error.status = 409;
      throw error;
    }
    throw cause;
  }
}

export async function authenticateUser(db, input, jwtSecret = process.env.JWT_SECRET) {
  const result = validateLogin(input);
  if (!result.valid) {
    const error = new Error(result.errors[0]);
    error.status = 400;
    error.details = result.errors;
    throw error;
  }
  if (typeof jwtSecret !== "string" || jwtSecret.length < 32) {
    const error = new Error("Authentication is not configured. Set a JWT_SECRET of at least 32 characters.");
    error.status = 500;
    throw error;
  }

  const { email, password } = result.value;
  const user = await get(
    db,
    "SELECT id, name, email, password, role, is_active FROM users WHERE email = $1",
    [email]
  );
  const passwordMatches = user ? await bcrypt.compare(password, user.password) : false;
  if (!user || !passwordMatches || user.is_active === 0 ||
      !["admin", "staff", "customer"].includes(user.role)) {
    const error = new Error("Invalid email or password.");
    error.status = 401;
    throw error;
  }

  const token = jwt.sign(
    { sub: String(user.id), role: user.role },
    jwtSecret,
    { expiresIn: "8h", issuer: "print-shop-system", audience: "print-shop-users" }
  );
  return {
    token,
    user: { id: user.id, name: user.name, email: user.email, role: user.role }
  };
}

export function verifyAccessToken(token, jwtSecret = process.env.JWT_SECRET) {
  if (typeof jwtSecret !== "string" || jwtSecret.length < 32) {
    throw new Error("Authentication is not configured.");
  }
  return jwt.verify(token, jwtSecret, {
    issuer: "print-shop-system",
    audience: "print-shop-users"
  });
}
