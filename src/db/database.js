import pg from "pg";

const { Pool } = pg;
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required to connect to PostgreSQL.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ...(process.env.PGSCHEMA ? { options: `-c search_path=${process.env.PGSCHEMA}` } : {}),
  ...(process.env.NODE_ENV === "production" ? { ssl: { rejectUnauthorized: false } } : {})
});

// Small callback bridge for the existing application modules; SQL is passed
// through untouched and must use PostgreSQL placeholders and syntax.
const db = {
  query: (sql, params = []) => pool.query(sql, params),
  run(sql, params = [], callback) {
    pool.query(sql, params).then((result) => callback?.(null, result))
      .catch((error) => callback?.(error));
  },
  get(sql, params = [], callback) {
    pool.query(sql, params).then(({ rows }) => callback?.(null, rows[0]))
      .catch((error) => callback?.(error));
  },
  all(sql, params = [], callback) {
    pool.query(sql, params).then(({ rows }) => callback?.(null, rows))
      .catch((error) => callback?.(error));
  },
  close(callback) {
    pool.end().then(() => callback?.(null)).catch((error) => callback?.(error));
  },
  pool
};

export function createDatabase() { return db; }
export default db;
