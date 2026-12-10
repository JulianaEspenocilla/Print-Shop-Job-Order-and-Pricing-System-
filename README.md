# Print Shop Job Order and Pricing System

An order-management web application for print-shop customers, staff, and administrators.

**Live URL:** Not provided or verified. Run locally at `http://localhost:3000`.  
**Architecture page:** [`docs/architecture.html`](docs/architecture.html) — available from the running app at `/architecture`.

## 1. Project Title, Description, Live URL, and Badges

The project title and one-line description are shown above. No live deployment URL or repository badges were verified.

## 2. Problem Statement, Objectives, and Intended Users

Print orders may include several print specifications, files, prices, and production steps. This system keeps those details together so customers can submit and track orders and shop personnel can manage them.

**Objectives**

- Let customers select a service, get a price estimate, submit an order, upload print files, and track payment and order status.
- Let Admin manage customers, staff, services, pricing, orders, payments, reports, and settings.
- Let Staff access only assigned orders and their attachments and update production status.
- Keep order and payment information in a SQLite database.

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
| Runtime | Node.js 24.20.0 was available during inspection. `package.json` does not declare a minimum Node.js version. |
| Framework | Express.js 5.3.x |
| Database | SQLite, accessed through `sqlite3` |
| Frontend | Static HTML, CSS, and browser JavaScript |
| Frontend library | Tailwind CSS 4.3.x is a dependency; several pages load Tailwind from its CDN. |
| npm packages | `axios`, `bcrypt`, `express`, `jsonwebtoken`, `resend`, `sqlite3`, `tailwindcss` |
| Testing | Node.js built-in `node:test`, `node:assert/strict`, and built-in `fetch()` |
| Hosting | No deployment platform or public URL was found in the project configuration. |

The version ranges above come from `package.json`; actual installed package versions may differ within the declared ranges.

## 5. System Architecture

See the full [System Architecture page](docs/architecture.html). When the application is running, open `http://localhost:3000/architecture`.

```mermaid
flowchart TD
  U[Admin, Staff, Customer] -->|Browser pages; HTTP/HTTPS JSON| FE[Static HTML, CSS, JavaScript]
  FE -->|API requests with login token| BE[Node.js and Express.js<br/>routes, middleware, controllers, services]
  BE -->|SQL queries| DB[(SQLite<br/>users, services, pricing_rules,<br/>job_orders, order_items, uploaded_files,<br/>payments, claim_codes, notifications,<br/>order_status_history, system_settings)]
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
| Relational database / SQL | Table definitions in `src/db/schema.js`; SQLite connection in `src/db/database.js`. |
| Database initialization and migration | `initializeDatabase()` in `src/db/init-db.js`. |
| Business rules / validation | `calculateEstimate()` and `createCustomerOrder()` in `src/services/customerService.js`; catalog validation in `src/services/catalogService.js`. |
| File handling | Upload and attachment methods in `src/services/customerService.js`; authorized routes in customer, Staff, and Admin controllers. |
| External service integration | Xendit logic in `src/controllers/paymentController.js`; email in `src/services/emailService.js`. |
| Automated testing | `test/*.test.js`, using the Node.js built-in test runner and assertions. |

## 7. RESTful API

All paths below are relative to the local base URL `http://localhost:3000`. Protected routes require `Authorization: Bearer <token>`. JSON request bodies are shown where applicable; `—` means no JSON body. Responses are abbreviated examples based on the controllers.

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
| Resend | [Resend Node.js documentation](https://resend.com/nodejs) | Sends order completion email when configured. | Yes. `RESEND_API_KEY` is read by the email service but is not currently listed in `.env.example`. |
| QR Server | [QR Server API](https://goqr.me/api/) | A QR payload URL is saved for pickup claim codes. | No project API key is shown in the code. |

**Payment mode:** The implementation accepts Xendit sandbox configuration only. Do not use production credentials with this project. Public webhook delivery and production payment operation have not been verified. The customer's return to the website is not treated as payment verification.

## 9. Installation and Run

Prerequisites: Node.js and npm. Node.js 24.20.0 was used for the recorded local test run; the project does not declare a minimum runtime version.

```bash
npm install
```

Create a local `.env` based on `.env.example`, then set at least a strong `JWT_SECRET`. Start the app:

```bash
npm start
```

For development with Node's watch mode:

```bash
npm run dev
```

Open `http://localhost:3000`. The architecture page is at `http://localhost:3000/architecture`. `npm start` runs the `prestart` script, which invokes `npm install` before starting the server.

## 10. Environment Variables

This table matches the variables currently present in `.env.example`. Never commit real secrets.

| Variable | Example in `.env.example` | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP server port. |
| `JWT_SECRET` | Placeholder | Signs and verifies login tokens; server requires at least 32 characters. |
| `DB_PATH` | `./printshop.db` | SQLite database file location. |
| `DEFAULT_ADMIN_PASSWORD` | Placeholder | Password used by `npm run seed:accounts` for its configured Admin account. |
| `XENDIT_MODE` | `sandbox` | Must be `sandbox` for the implemented checkout integration. |
| `XENDIT_SECRET_KEY` | Development-key placeholder | Xendit sandbox API credential. |
| `XENDIT_CALLBACK_TOKEN` | Placeholder | Shared token used to verify callbacks. |
| `PUBLIC_BASE_URL` | Placeholder URL | Public base URL used when building payment redirects. |
| `PAYMENT_SUCCESS_URL` | Placeholder URL | Optional success redirect URL. |
| `PAYMENT_FAILURE_URL` | Placeholder URL | Optional failure redirect URL. |

The source also reads `RESEND_API_KEY`, `EMAIL_FROM`, and `SEED_DEMO_PASSWORD`. These are not currently included in `.env.example`; configure them only if using those features. Never place secrets in frontend files.

## 11. Database Setup and Sample Data

The app uses SQLite. Table definitions and relationships are in [`src/db/schema.js`](src/db/schema.js); initialization and compatibility updates are in [`src/db/init-db.js`](src/db/init-db.js).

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

`npm run seed` runs the demo seeder. **Do not run it against a database containing data you need to preserve.** It initializes the configured database, upserts demo accounts and services, and replaces its own demo orders and related demo rows/files. Use a disposable database by setting `DB_PATH` to a temporary file. The seed script has not been run as part of preparing this README.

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

Run the built-in Node.js test runner:

```bash
npm test
```

Tests use `node:test` and `node:assert/strict`. API tests start Express on an available temporary port, use a temporary SQLite database, and mock external email/payment requests where applicable. Coverage includes authentication, customer and Admin API behavior, order/pricing validation, Staff and order authorization in applicable test files, database initialization/migration, email behavior, and payment callback validation.

`npm test` was run on December 10, 2026 for the AI Slop vs. Engineered System activity: **66 passed, 0 failed**. The actual output from this run is saved in [`docs/engineered-test-results.txt`](docs/engineered-test-results.txt). The older [`docs/test-results.txt`](docs/test-results.txt) was not overwritten.

## 13. Deployment

No deployment provider, GitHub remote, CI/CD configuration, public live URL, or provider free-tier limit was verified in the project. Therefore this project is documented as locally runnable, not confirmed as publicly deployed.

**Deployment steps once a provider is selected:**

1. Push the reviewed project to the intended GitHub repository.
2. Choose a Node.js host and configure its start command as `npm start`.
3. Set the required environment variables on the host; do not upload `.env`.
4. Provide persistent storage for the SQLite database file, or select a managed database before scaling beyond a single-instance demonstration.
5. Set the public base and payment redirect URLs.
6. Configure the Xendit sandbox callback URL and token, then verify callbacks in a test environment.
7. Configure Resend sender details and verify email delivery.
8. Test the deployed site and `/architecture` route before sharing the URL.

**Free-tier limits encountered:** None verified; no hosting provider was configured or tested.

## 14. AI Slop vs. Engineered Comparison

This activity compares a standalone, mock-only Create Order screen with the existing customer Create Order workflow. The AI Slop artifact is intentionally left as generated from one short prompt; it is isolated from the production frontend, database, authentication, and payment services. It must not be deployed.

- **Prompt:** [`ai-slop/PROMPT.txt`](ai-slop/PROMPT.txt)
- **Unreviewed mock screen:** [`ai-slop/create-order.html`](ai-slop/create-order.html)
- **AI Slop checks:** [`ai-slop/checks.js`](ai-slop/checks.js)
- **Comparison page:** [Architecture — AI Slop comparison](/architecture#ai-slop-comparison)
- **Screenshot files:** `public/comparison-assets/`

Screenshots were captured at matching viewports using the isolated mock and the existing application. The engineered workflow screenshot shows a test order created only in a disposable SQLite database; it is not a real customer order.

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

