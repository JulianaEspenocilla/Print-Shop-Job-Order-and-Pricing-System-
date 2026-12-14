# Print Shop Job Order and Pricing System

An order-management web application for print-shop customers, staff, and administrators.

**Live URL:** Not provided or verified. Run locally at `https://print-shop-job-order-and-pricing-system-vi9t.onrender.com`.  
**Architecture page:** [`docs/architecture.html`](docs/architecture.html) — available from the running app at `/architecture`.

## 1. Project Title, Description, Live URL, and Badges

The project title and one-line description are shown above. No live deployment URL or repository badges were verified.

## 2. Problem Statement, Objectives, and Intended Users

Print orders may include several print specifications, files, prices, and production steps. This system keeps those details together so customers can submit and track orders and shop personnel can manage them.

**Objectives**

- Let customers select a service, get a price estimate, submit an order, upload print files, and track payment and order status.
- Let Admin manage customers, staff, services, pricing, orders, payments, reports, and settings.
- Let Staff access only assigned orders and their attachments and update production status.
- Keep order and payment information in a PostgreSQL database.

**Intended users**

| Role | Main use |
|---|---|
| Admin / Shop Owner | Manages the shop and all orders and accounts. |
| Staff | Works on assigned orders and updates their production status. |
| Customer | Submits print orders, uploads files, and tracks orders and payments. |

## 3. Features

- Customer registration and sign-in.
- Service browsing, pricing estimates, and order submission.
- Print specification and attachment storage.
- Customer order history, status history, and payment status.
- Admin order review, Staff assignment, customer and Staff management, service/pricing management, payments, reports, and settings.
- Staff dashboard for assigned orders, print-file downloads, and production status changes.
- Xendit sandbox checkout flow and callback handling.
- Completion email integration through Resend when configured.

**Screenshots:** No UI screenshot files were present in the repository when this README was prepared. Add genuine screenshots under `docs/screenshots/` and embed them here before presentation; no screenshot is fabricated or linked to a missing file.

## 4. Tech Stack

| Area | Project implementation |
|---|---|
| Language | JavaScript using ES Modules |
| Runtime | Node.js 20.12.0 or newer (declared in `package.json`). |
| Framework | Express.js 5.3.x |
| Database | PostgreSQL, accessed through `pg` |
| Frontend | Static HTML, CSS, and browser JavaScript |
| Frontend library | Tailwind CSS 4.3.x is a dependency; several pages load Tailwind from its CDN. |
| npm packages | `axios`, `bcrypt`, `express`, `jsonwebtoken`, `pg`, `resend`, `tailwindcss` |
| Testing | Node.js built-in `node:test`, `node:assert/strict`, and built-in `fetch()` |
| Hosting | No deployment platform or public URL was found in the project configuration. |

The version ranges above come from `package.json`; actual installed package versions may differ within the declared ranges.

## 5. System Architecture

See the full [System Architecture page](docs/architecture.html). When the application is running, open `https://print-shop-job-order-and-pricing-system-vi9t.onrender.com/architecture`.

```mermaid
flowchart TD
  U[Admin, Staff, Customer] -->|Browser pages; HTTP/HTTPS JSON| FE[Static HTML, CSS, JavaScript]
  FE -->|API requests with login token| BE[Node.js and Express.js<br/>routes, middleware, controllers, services]
  BE -->|SQL queries| DB[(PostgreSQL<br/>users, services, pricing_rules,<br/>job_orders, order_items, uploaded_files,<br/>payments, claim_codes, notifications,<br/>order_status_history, system_settings)]
  BE -->|Sandbox invoice request and callback| X[Xendit Sandbox]
  BE -->|Completion email, when configured| R[Resend]
  BE -->|QR payload URL| QR[QR Server]
```

The repository contains a local Express application and a route for `/architecture`. A GitHub remote, deployment host, automatic deployment pipeline, and public live URL were not verified.

## 6. Course Topics Map

No course syllabus document was included in the project. The table maps common IT/software topics to the actual implementation; align the topic names with the instructor's syllabus before submission.

| Topic | Where it is used |
|---|---|
| JavaScript / Node.js | ES Modules across `src/`; server startup in `src/server.js`. |
| Web application framework | Express setup and routes in `src/app.js`, `src/routes/`. |
| REST API design | Route definitions in `src/routes/*.js`; request handlers in `src/controllers/`. |
| Authentication | `authenticateUser()` and `verifyAccessToken()` in `src/services/authService.js`. |
| Authorization / role-based access | `authenticate()` and `allowRoles()` in `src/middleware/auth.js`. |
| Password security | `bcrypt` use in `src/services/authService.js` and account services. |
| Relational database / SQL | PostgreSQL table definitions in `src/db/schema.js`; connection pool in `src/db/database.js`. |
| Database initialization and migration | `initializeDatabase()` in `src/db/init-db.js`. |
| Business rules / validation | `calculateEstimate()` and `createCustomerOrder()` in `src/services/customerService.js`; catalog validation in `src/services/catalogService.js`. |
| File handling | Upload and attachment methods in `src/services/customerService.js`; authorized routes in customer, Staff, and Admin controllers. |
| External service integration | Xendit logic in `src/controllers/paymentController.js`; email in `src/services/emailService.js`. |
| Automated testing | `test/*.test.js`, using the Node.js built-in test runner and assertions. |

## 7. RESTful API

All paths below are relative to the local base URL `https://print-shop-job-order-and-pricing-system-vi9t.onrender.com`. Protected routes require `Authorization: Bearer <token>`. JSON request bodies are shown where applicable; `—` means no JSON body. Responses are abbreviated examples based on the controllers.

| Method | Path | Description | Request body / query | Sample response | Role |
|---|---|---|---|---|---|
| POST | `/api/users/register` | Register a Customer | `{ "name": "Test Customer", "email": "customer@example.test", "password": "test-password" }` | `{ "message": "Account created successfully.", "user": { "id": 1, "role": "customer" } }` | Public; always Customer |
| POST | `/api/users/login` | Sign in | `{ "email": "customer@example.test", "password": "test-password" }` | `{ "message": "Login successful.", "token": "...", "user": { "id": 1, "role": "customer" } }` | Public |
| GET | `/api/users/me` | Get signed-in account | — | `{ "user": { "id": 1, "name": "Test Customer", "role": "customer" } }` | Admin, Staff, Customer |
| GET | `/api/users` | List managed customer accounts | Search/status/pagination query | `{ "customers": [], "pagination": {} }` | Admin |
| GET | `/api/users/:id` | Get managed customer | — | Customer account object | Admin |
| PATCH | `/api/users/:id/status` | Activate/deactivate Customer | `{ "isActive": false }` | `{ "user": {} }` | Admin |
| DELETE | `/api/users/:id` | Deactivate managed account | — | `204 No Content` | Admin |
| GET | `/api/users/staff` | List Staff accounts | Search/status/pagination query | `{ "staff": [], "pagination": {} }` | Admin |
| POST | `/api/users/staff` | Create Staff account | `{ "name": "Shop Staff", "email": "staff@example.test", "password": "..." }` | `{ "user": {} }` | Admin |
| PATCH | `/api/users/staff/:id/status` | Activate/deactivate Staff | `{ "isActive": false }` | `{ "user": {} }` | Admin |
| GET | `/api/services` | List available services | — | `{ "services": [] }` | Public |
| GET | `/api/services/:id` | Get service | — | `{ "service": {} }` | Public |
| GET | `/api/services/manage` | List services including unavailable | — | `{ "services": [] }` | Admin |
| POST | `/api/services` | Create service | Service fields | `{ "service": {} }` | Admin |
| PUT | `/api/services/:id` | Update service | Service fields | `{ "service": {} }` | Admin |
| DELETE | `/api/services/:id` | Archive service | — | `204 No Content` | Admin |
| GET | `/api/pricing` | List active pricing rules | — | `{ "pricingRules": [] }` | Public |
| POST | `/api/pricing/estimate` | Calculate an order estimate | Service, quantities, options, pricing rule IDs | `{ "estimate": { "total": 0, "breakdown": [] } }` | Public |
| GET | `/api/pricing/manage` | List all pricing rules | — | `{ "pricingRules": [] }` | Admin |
| POST | `/api/pricing` | Create pricing rule | Pricing-rule fields | `{ "pricingRule": {} }` | Admin |
| PUT | `/api/pricing/:id` | Update pricing rule | Pricing-rule fields | `{ "pricingRule": {} }` | Admin |
| DELETE | `/api/pricing/:id` | Delete pricing rule | — | `204 No Content` | Admin |
| GET | `/api/customer/dashboard` | Customer dashboard data | — | Dashboard totals and recent orders | Customer |
| GET | `/api/customer/orders` | List own orders | Search/status/pagination query | `{ "orders": [], "pagination": {} }` | Customer |
| POST | `/api/customer/orders` | Create an order | Service, pricing selection, quantities, specifications, expected total | `{ "orderId": 1, "status": "Pending", "pricing": {} }` | Customer |
| GET | `/api/customer/orders/:id` | Get own order details | — | `{ "order": {}, "statusHistory": [] }` | Owning Customer |
| PATCH | `/api/customer/orders/:id/cancel` | Cancel eligible own order | — | `{ "message": "...", "order": {} }` | Owning Customer |
| POST | `/api/customer/orders/:id/attachments` | Upload a file (raw request body; `X-File-Name` header) | File bytes and content type | `{ "attachment": { "id": 1, "originalName": "file.pdf" } }` | Owning Customer |
| GET | `/api/customer/attachments/:attachmentId` | Download own attachment | — | Original file bytes | Owning Customer |
| GET | `/api/staff/orders` | List assigned orders | Pagination query | `{ "orders": [], "pagination": {} }` | Staff |
| GET | `/api/staff/orders/:id` | Get assigned order details | — | `{ "order": {} }` | Assigned Staff |
| PATCH | `/api/staff/orders/:id/production` | Start production for eligible assigned order | `{ "status": "In Progress" }` | `{ "order": {} }` | Assigned Staff |
| PATCH | `/api/staff/orders/:id/ready` | Mark eligible assigned order ready | — | `{ "order": {} }` | Assigned Staff |
| GET | `/api/staff/orders/:orderId/attachments/:attachmentId` | Download assigned order file | — | Original file bytes | Assigned Staff |
| GET | `/api/orders` | List all managed orders | Status/search/pagination query | `{ "orders": [], "pagination": {} }` | Admin |
| GET | `/api/orders/:id` | Get managed order details | — | `{ "order": {} }` | Admin |
| PATCH | `/api/orders/:id/assignment` | Assign/reassign Staff | `{ "staffId": 2 }` or `{ "staffId": null }` | `{ "order": {} }` | Admin |
| PATCH / PUT | `/api/orders/:id/status` | Change order status | `{ "status": "Completed", "note": "" }` | `{ "order": {} }` | Admin |
| GET | `/api/orders/:orderId/attachments/:attachmentId` | Download order file | — | Original file bytes | Admin |
| GET | `/api/orders/dashboard/stats` | Get order dashboard statistics | — | Counts and revenue | Any authenticated role; Customer results are scoped, while Admin/Staff receive all-order totals |
| POST | `/api/payments/create` | Create/reuse a sandbox checkout | `{ "orderId": 1 }` | `{ "payment": { "checkoutUrl": "...", "status": "Pending", "testMode": true } }` | Owning Customer |
| POST | `/api/payments/xendit-webhook` | Receive and verify payment callback | Xendit callback JSON; `x-callback-token` header | `{ "received": true }` | Xendit callback; token verified |
| GET | `/api/admin/dashboard` | Admin dashboard data | — | Dashboard summary | Admin |
| GET | `/api/admin/payments` | List payments | Status/pagination query | `{ "payments": [], "pagination": {} }` | Admin |
| PATCH | `/api/admin/payments/:id/confirm` | Confirm a payment using existing admin flow | `{ "referenceNo": "..." }` | `{ "payment": {} }` | Admin |
| GET | `/api/admin/reports` | Get report data | Period/date query | Report summary | Admin |
| GET | `/api/admin/settings` | Read system settings | — | `{ "settings": {} }` | Admin |
| PUT | `/api/admin/settings` | Update system settings | Setting values | `{ "settings": {} }` | Admin |
| POST | `/api/email/test` | Send test email to signed-in Admin | — | `{ "message": "Test email sent." }` | Admin |
| GET | `/api/health` | Health check | — | `{ "status": "ok" }` | Public |

For exact validation and field names, see the corresponding route, controller, and service files. Error responses use JSON with an `error` property.

## 8. External APIs

| Service | Documentation / link | Purpose in this project | Key required? |
|---|---|---|---|
| Xendit Invoice API | [Xendit API documentation](https://docs.xendit.co/) | Creates hosted payment invoices using `https://api.xendit.co/v2/invoices`; callback route verifies updates. | Yes. Server-side sandbox secret and callback token are configured through environment variables. |
| Resend | [Resend Node.js documentation](https://resend.com/nodejs) | Sends order completion email when configured. | Optional. Set `RESEND_API_KEY` and, for a verified sender, `EMAIL_FROM`. |
| QR Server | [QR Server API](https://goqr.me/api/) | A QR payload URL is saved for pickup claim codes. | No project API key is shown in the code. |

**Payment mode:** The implementation accepts Xendit sandbox configuration only. Do not use production credentials with this project. Public webhook delivery and production payment operation have not been verified. The customer's return to the website is not treated as payment verification.

## 9. Installation and Run

Prerequisites: Node.js 20.12.0 or newer, npm, and a PostgreSQL database.

Install the exact dependencies from the lockfile:

```bash
npm ci
```

Copy `.env.example` to `.env`. Set `DATABASE_URL` to a PostgreSQL connection string and replace `JWT_SECRET` with a private random value at least 32 characters long. Start the server:

```bash
npm start
```

For development with Node's watch mode:

```bash
npm run dev
```

The server creates or updates the required PostgreSQL schema during startup. Open `https://print-shop-job-order-and-pricing-system-vi9t.onrender.com`; the health endpoint is `https://print-shop-job-order-and-pricing-system-vi9t.onrender.com/api/health` and the architecture page is `https://print-shop-job-order-and-pricing-system-vi9t.onrender.com/architecture`.

## 10. Environment Variables

Set environment variables in the host dashboard in deployment. Do not commit `.env` or paste secret values into source files.

| Variable | Required? | Purpose |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string. Use the URL for the database you intend this service to use. |
| `JWT_SECRET` | Yes | Signs login tokens; the server will not start if it is missing or shorter than 32 characters. |
| `NODE_ENV` | Render: yes | Set to `production` on Render to enable PostgreSQL TLS options. |
| `PORT` | No | Render supplies this automatically. The local default is `3000`. |
| `PUBLIC_BASE_URL` | Payments only | Public HTTPS URL of the deployed app, used to create payment return links. |
| `DEFAULT_ADMIN_PASSWORD` | Only for account seeding | Password for the initial `admin@printshop.com` account created by `npm run seed:accounts`. This script does not reset an existing account. Do not run it unless intended. |
| `RESEND_API_KEY` | Email only | Resend API key. Without it, email sending returns a configuration error; it is not needed to start the app. |
| `EMAIL_FROM` | Optional for email | Verified sender address for Resend; defaults to `onboarding@resend.dev`. |
| `XENDIT_MODE` | Payments only | Must be `sandbox`; this application currently accepts sandbox mode only. |
| `XENDIT_SECRET_KEY` | Payments only | Xendit sandbox API credential. |
| `XENDIT_CALLBACK_TOKEN` | Payments only | Shared token used to verify Xendit callbacks. |
| `PAYMENT_SUCCESS_URL` | Optional for payments | Overrides the success return URL; otherwise `PUBLIC_BASE_URL/payment.html` is used. |
| `PAYMENT_FAILURE_URL` | Optional for payments | Overrides the failure return URL; otherwise `PUBLIC_BASE_URL/payment.html` is used. |
| `PGSCHEMA` | No | Optional PostgreSQL schema search path. Leave unset for the default schema. |
| `SEED_DEMO_PASSWORD` | Demo seeding only | Required to run `npm run seed` in production. Never use demo seeding for a database with records to preserve. |

`XENDIT_MODE=sandbox` and safe placeholders are shown in `.env.example`. Payment checkout and email are optional integrations: the app can start without their credentials, but their relevant operations will not succeed until configured. Do not put credentials in frontend files.

## 11. Database Setup and Sample Data

The app uses PostgreSQL. Table definitions and relationships are in [`src/db/schema.js`](src/db/schema.js); idempotent initialization and compatibility updates are in [`src/db/init-db.js`](src/db/init-db.js). The server runs this initialization at startup; `npm run db:migrate` runs the same initializer explicitly.

```mermaid
erDiagram
  users ||--o{ job_orders : places
  users ||--o{ job_orders : assigned_staff
  services ||--o{ pricing_rules : has
  services ||--o{ job_orders : selected_for
  job_orders ||--o{ order_items : contains
  job_orders ||--o{ uploaded_files : has
  job_orders ||--o{ payments : paid_by
  job_orders ||--o| claim_codes : has
  job_orders ||--o{ notifications : triggers
  job_orders ||--o{ order_status_history : records
```

`npm run seed` runs the demo seeder. **Do not run it against a database containing data you need to preserve.** It initializes the configured PostgreSQL database, upserts demo accounts and services, and replaces its own demo orders and related demo rows/files. Use a separate, disposable PostgreSQL database for demo seeding. The seeder has not been run against the deployment database.

The following are counts the seed script is written to create or ensure; these are **not a count of the current local database**. The actual database was not queried for this documentation.

| Table / seeded data | Seed-script count |
|---|---:|
| `users` — Admin | 20 |
| `users` — Customer | 20 |
| `users` — Staff | 0 |
| `services` | 20 |
| `pricing_rules` | 20 |
| `job_orders` | 40 |
| `order_items` | 40 |
| `uploaded_files` | 20 |
| `payments` | 40 |
| `claim_codes` | 20 |
| `notifications` | 40 |
| `order_status_history` | 40 |
| `system_settings` | 5 |

The current seeder does **not** meet a requirement for 20 Staff accounts, and it creates only five settings records. Do not represent those counts as 20. A separate approved change to demo data would be needed if the course requires 20 records in every role/table.

**Demo-only login accounts created by `npm run seed`:**

| Role | Email | Password |
|---|---|---|
| Admin | `admin01@demo.printshop.test` | `Demo-Only-Print-2026!` by default; set `SEED_DEMO_PASSWORD` before seeding to choose a different password. |
| Customer | `customer01@demo.printshop.test` | Same demo password as above. |
| Staff | No Staff account is created by the current demo seeder. Admin must create one through the application. |

These are test/demo credentials only. Change the demo password for local demonstrations and never reuse it for a real account. The separate `npm run seed:accounts` command uses `DEFAULT_ADMIN_PASSWORD`.

## 12. Testing

Run the configured tests:

```bash
npm test
```

Tests use `node:test` and `node:assert/strict`. PostgreSQL integration tests require `TEST_DATABASE_URL` pointing to a **disposable PostgreSQL database** whose database name ends in a distinct `test`, `testing`, `ci`, or `disposable` segment (for example, `printshop_test`). The test code uses this variable only, rejects a target with the same database name as `DATABASE_URL`, creates a uniquely named temporary schema, and drops only that schema afterward. It exercises initialization, customer/admin authentication, order creation/cancellation/status changes, manual and Xendit callback payment updates, file storage/retrieval, and idempotent seeding within that temporary schema. The test database itself must contain no important data. Never use a production URL. Set `TEST_DATABASE_URL` in the test process environment; when using a remote Render database, set `NODE_ENV=production` so the test pool uses the application's TLS settings. Without `TEST_DATABASE_URL`, PostgreSQL integration tests are reported as skipped. PostgreSQL URL-safety and compatibility unit tests do not require a database.

Some older tests in `test/` still assume a SQLite adapter and remain outside the active test command; they have not been deleted. The PostgreSQL integration test covers the main demo workflows, but its results require a disposable `TEST_DATABASE_URL` and have not been run against a live PostgreSQL server in this environment.

## 13. Deploying on Render

The included [`render.yaml`](render.yaml) defines one free Node web service; it does not create a PostgreSQL database. The service uses `npm ci` to install dependencies, `npm start` to run the existing server, and `/api/health` for health checks. `package.json` requires Node.js 20.12.0 or newer.

1. Make sure the project is pushed to the GitHub repository you intend to deploy.
2. In Render, create or select a PostgreSQL database. Do not use a production database for testing. Copy its connection URL.
3. In Render, create a **Blueprint** from the repository and review the service before creating it. The Blueprint asks for `DATABASE_URL` and `JWT_SECRET`; provide the database URL and a private random secret of at least 32 characters. Do not replace an existing production JWT secret unless you intend to invalidate current login tokens.
4. Confirm the web service settings: build command `npm ci`, start command `npm start`, health check path `/api/health`. Set `NODE_ENV` to `production`.
5. Wait for the deployment to finish, then open `https://<your-service>.onrender.com/api/health`. A successful response is `{"status":"ok"}`.
6. If the database is new and you need the built-in admin account, set `DEFAULT_ADMIN_PASSWORD` and run `npm run seed:accounts` **once** in the Render shell. This only creates the account if absent; it does not reset an existing account. Do not run the demo seeder against data you want to keep.
7. For email, add `RESEND_API_KEY` and optionally `EMAIL_FROM` using a sender verified with Resend.
8. For sandbox payments, add `XENDIT_MODE=sandbox`, `XENDIT_SECRET_KEY`, `XENDIT_CALLBACK_TOKEN`, and `PUBLIC_BASE_URL=https://<your-service>.onrender.com`. Set return URLs if needed, then configure the Xendit callback URL as `https://<your-service>.onrender.com/api/payments/xendit-webhook`. Payments remain in sandbox; production payment mode is not supported by this application.

The database URL and secrets must be set in Render's environment settings, not committed to this repository. A deployed Render service and its health endpoint have not been verified from this repository.

## 14. AI Slop vs. Engineered Comparison

This activity compares a standalone, mock-only Create Order screen with the existing customer Create Order workflow. The AI Slop artifact is intentionally left as generated from one short prompt; it is isolated from the production frontend, database, authentication, and payment services. It must not be deployed.

- **Prompt:** [`ai-slop/PROMPT.txt`](ai-slop/PROMPT.txt)
- **Unreviewed mock screen:** [`ai-slop/create-order.html`](ai-slop/create-order.html)
- **AI Slop checks:** [`ai-slop/checks.js`](ai-slop/checks.js)
- **Comparison page:** [Architecture — AI Slop comparison](/architecture#ai-slop-comparison)
- **Screenshot files:** `public/comparison-assets/`

Screenshots were captured at matching viewports using the isolated mock and the existing application. The engineered workflow screenshot shows a test order created only in a disposable test database; it is not a real customer order.

| View | AI Slop | Properly Engineered System |
|---|---|---|
| Desktop · 1440 × 1000 | ![AI Slop Create Order desktop](public/comparison-assets/ai-slop-desktop.png) | ![Engineered Create Order desktop](public/comparison-assets/engineered-desktop.png) |
| Mobile · 390 × 844 | ![AI Slop Create Order mobile](public/comparison-assets/ai-slop-mobile.png) | ![Engineered Create Order mobile](public/comparison-assets/engineered-mobile.png) |
| Workflow · 1440 × 1000 | ![AI Slop local-only mock submission](public/comparison-assets/ai-slop-workflow.png) | ![Engineered disposable-database order details](public/comparison-assets/engineered-workflow.png) |

### Observed comparison

| Criteria | AI Slop | Properly Engineered System |
|---|---|---|
| Code structure | One standalone HTML file with inline CSS, mock values, and an inline local submit handler. | Existing page uses the shared customer helper and established Express API/service flow. |
| Readability | Short, but the form and behavior are not separated into reusable or named application logic. | Named functions separate estimate, option rendering, initialization, and order submission. |
| Validation | Copies use a text input; file restrictions and numeric boundaries are absent. | Native required/min/max fields, supported file types, and backend order/pricing validation are used. |
| Error handling | The submit handler always displays “Order placed!” locally and cannot report server errors. | API errors are shown to the customer and failed estimates prevent submission. |
| Security | No authentication or backend request exists; the mock does not create a protected order. | Existing authenticated API and backend authorization are used; the artifact test does not claim a security audit. |
| Accessibility | Form controls lack associated labels; the submit message alone has a live region. | Explicit labels and a polite live status message are present; this activity did not perform a full accessibility audit. |
| Responsiveness | Its mobile CSS fixes the main content to 760px, causing horizontal overflow at 390px. | Form and estimate stack on narrow screens; the captured existing navigation remains crowded and should be reviewed separately. |
| Performance | Static local mock with no network work, but uses a fixed total rather than a real calculation. | Loads actual services/pricing and requests the server estimate; this comparison did not run a performance benchmark. |
| Tests | `node --test ai-slop/checks.js`: **0 passed, 5 failed**. Checks identify missing numeric bounds, estimate logic, file constraints, labels, and API submission. | `npm test`: **66 passed, 0 failed**. This is the existing project suite; it does not mean every UI interaction was browser-automated. |
| Documentation | One prompt is retained, but the mock itself has no application or API documentation. | Architecture comparison, real workflow references, prompt, screenshots, and actual test outputs are documented here and on the Architecture page. |

Test output captured on December 10, 2026:

- [Engineered project test output — 66 passed, 0 failed](docs/engineered-test-results.txt)
- [AI Slop checks — 0 passed, 5 failed](docs/ai-slop-test-results.txt) (expected demonstration failures, not part of `npm test`)

The five failing AI Slop checks are deliberate evaluation findings. No production defect was introduced to cause them. The AI Slop tests are run separately and are not discovered by the project's normal `npm test` command.

## 15. AI Usage Disclosure

- **AI tool:** OpenAI Codex coding assistant — used to inspect project source and draft/update technical documentation.
- **Specialized skills:** No specialized Codex skill was used for this README task.
- **Verification:** Technical details were checked against the current project files. Unknown deployment details, missing screenshots, and seeder limitations are identified rather than filled with guesses.

## 16. Contributors

Contributor names, GitHub usernames, and assigned project roles were not included in the project files available for review. Replace the placeholders below with the actual team roster before submission.

| Member name | GitHub username | Project role / contribution |
|---|---|---|
| To be completed by project team | To be completed | To be completed |

