export const schemaStatements = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 120),
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'staff', 'customer')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    sizes_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(sizes_json)),
    paper_types_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(paper_types_json)),
    options_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(options_json)),
    base_price REAL NOT NULL DEFAULT 0 CHECK(base_price >= 0),
    is_available INTEGER NOT NULL DEFAULT 1 CHECK(is_available IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS pricing_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    rule_key TEXT NOT NULL,
    label TEXT NOT NULL,
    amount REAL NOT NULL CHECK(amount >= 0),
    calculation TEXT NOT NULL DEFAULT 'flat' CHECK(calculation IN ('flat', 'per_page', 'per_copy', 'multiplier')),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK(is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(service_id, rule_key)
  )`,
  `CREATE TABLE IF NOT EXISTS job_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_number TEXT UNIQUE,
    customer_id INTEGER NOT NULL REFERENCES users(id),
    assigned_staff_id INTEGER REFERENCES users(id),
    service_id INTEGER REFERENCES services(id),
    file_name TEXT,
    paper_size TEXT,
    paper_type TEXT,
    color_mode TEXT,
    print_sides TEXT NOT NULL DEFAULT 'single',
    pages INTEGER NOT NULL DEFAULT 1 CHECK(pages > 0),
    copies INTEGER NOT NULL DEFAULT 1 CHECK(copies > 0),
    binding_type TEXT,
    special_instructions TEXT NOT NULL DEFAULT '',
    preferred_pickup_date TEXT,
    subtotal REAL NOT NULL DEFAULT 0 CHECK(subtotal >= 0),
    total_price REAL NOT NULL DEFAULT 0 CHECK(total_price >= 0),
    production_progress INTEGER NOT NULL DEFAULT 0
      CHECK(production_progress BETWEEN 0 AND 100),
    production_note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'Pending'
      CHECK(status IN ('Pending','Approved','In Progress','Ready for Pickup','Completed','Cancelled')),
    claim_code TEXT UNIQUE,
    payment_status TEXT NOT NULL DEFAULT 'Unpaid'
      CHECK(payment_status IN ('Unpaid','Pending','Paid','Failed','Cancelled')),
    cancelled_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_order_id INTEGER NOT NULL REFERENCES job_orders(id) ON DELETE CASCADE,
    service_id INTEGER NOT NULL REFERENCES services(id),
    description TEXT NOT NULL,
    specifications_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(specifications_json)),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    unit_price REAL NOT NULL CHECK(unit_price >= 0),
    line_total REAL NOT NULL CHECK(line_total >= 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS uploaded_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_order_id INTEGER NOT NULL REFERENCES job_orders(id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL UNIQUE,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL CHECK(size_bytes > 0),
    file_data BLOB,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_order_id INTEGER NOT NULL REFERENCES job_orders(id),
    amount REAL NOT NULL CHECK(amount >= 0),
    provider TEXT NOT NULL DEFAULT 'manual',
    reference_no TEXT UNIQUE,
    provider_event_id TEXT UNIQUE,
    provider_invoice_id TEXT,
    status TEXT NOT NULL DEFAULT 'Pending'
      CHECK(status IN ('Pending','Succeeded','Failed','Cancelled')),
    checkout_url TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS claim_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_order_id INTEGER NOT NULL UNIQUE REFERENCES job_orders(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    qr_payload TEXT NOT NULL,
    issued_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    redeemed_at TEXT,
    redeemed_by INTEGER REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id),
    job_order_id INTEGER REFERENCES job_orders(id) ON DELETE SET NULL,
    channel TEXT NOT NULL CHECK(channel IN ('email','system')),
    event_type TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sent','failed')),
    provider_reference TEXT,
    error_message TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS order_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_order_id INTEGER NOT NULL REFERENCES job_orders(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    changed_by INTEGER REFERENCES users(id),
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS system_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`
];

export const indexStatements = [
  "CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON job_orders(customer_id, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_orders_status_created ON job_orders(status, created_at DESC)",
  "CREATE INDEX IF NOT EXISTS idx_orders_staff_status ON job_orders(assigned_staff_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_payments_order_status ON payments(job_order_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_status_history_order ON order_status_history(job_order_id, created_at)"
];

// The starter database may already contain earlier versions of these tables.
// Add missing fields without deleting existing student/demo records.
export const legacyColumns = {
  users: {
    is_active: "INTEGER NOT NULL DEFAULT 1",
    created_at: "TEXT",
    updated_at: "TEXT"
  },
  job_orders: {
    order_number: "TEXT",
    assigned_staff_id: "INTEGER",
    service_id: "INTEGER",
    paper_type: "TEXT",
    print_sides: "TEXT NOT NULL DEFAULT 'single'",
    special_instructions: "TEXT NOT NULL DEFAULT ''",
    preferred_pickup_date: "TEXT",
    subtotal: "REAL NOT NULL DEFAULT 0",
    production_progress: "INTEGER NOT NULL DEFAULT 0",
    production_note: "TEXT NOT NULL DEFAULT ''",
    cancelled_at: "TEXT",
    created_at: "TEXT",
    updated_at: "TEXT"
  },
  payments: {
    provider_event_id: "TEXT",
    checkout_url: "TEXT",
    provider_invoice_id: "TEXT",
    created_at: "TEXT",
    updated_at: "TEXT"
  },
  uploaded_files: {
    file_data: "BLOB"
  }
};
