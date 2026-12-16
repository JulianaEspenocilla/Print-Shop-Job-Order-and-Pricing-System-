import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { createExcelReport, createPdfReport } from "../src/services/reportExportService.js";

process.env.DATABASE_URL ||= "postgresql://unit:unit@127.0.0.1:5432/report_unit_test";
const imports = await import("../src/services/reportImportService.js");
const { combineReportData, mergeTemporaryReportOrders } = await import("../src/services/adminManagementService.js");

test("CSV parser handles quoted commas and escaped quotes", () => {
  assert.deepEqual(imports.parseCsv('Order ID,Service\r\nX-1,"Cards, ""glossy"""\r\n'), [
    ["Order ID", "Service"],
    ["X-1", 'Cards, "glossy"']
  ]);
});

test("import validation accepts flexible columns and rejects invalid and duplicate IDs", () => {
  const preview = imports.validateImportRows([
    ["Order ID", "Order Date", "Service", "Status", "Amount"],
    ["EXT-1", "2026-05-01", "Flyers", "Completed", "125.50"],
    ["ext-1", "2026-05-02", "Cards", "Pending", ""],
    ["EXT-3", "bad-date", "", "Unknown", "-2"]
  ], "orders.csv");
  assert.equal(preview.validCount, 1);
  assert.equal(preview.rejectedCount, 2);
  assert.equal(preview.records[0].amount, 125.5);
  assert.match(preview.records[1].errors.join(" "), /Duplicate Order ID/);
  assert.match(preview.records[2].errors.join(" "), /valid date/);
  assert.match(preview.records[2].errors.join(" "), /non-negative/);
  imports.markExistingOrderIds(preview, ["EXT-1", "ext-1"]);
  assert.equal(preview.validCount, 0);
  assert.match(preview.records[0].errors.join(" "), /already exists/);
  const ambiguous = imports.validateImportRows([
    ["Order ID", "order id", "Order Date", "Service", "Status"],
    ["A", "B", "2026-01-01", "Flyers", "Pending"]
  ]);
  assert.equal(ambiguous.mappingRequired, true);
  assert.equal(ambiguous.mappingOptions[0].field, "orderNumber");
  const chosen = imports.validateImportRows([
    ["Order ID", "order id", "Order Date", "Service", "Status"],
    ["A", "B", "2026-01-01", "Flyers", "Pending"]
  ], "orders.csv", { orderNumber: 1 });
  assert.equal(chosen.records[0].orderNumber, "B");
});

test("import validation permits optional columns, skips empty rows, and defaults missing IDs and dates", () => {
  const preview = imports.validateImportRows([
    ["Reference", "Order Status"],
    ["", "Completed"],
    ["", "Pending"],
    ["", ""]
  ], "loose.csv", {}, "ab12");
  assert.equal(preview.validCount, 2);
  assert.match(preview.records[0].orderNumber, /^IMP-ab12-2$/);
  assert.match(preview.records[1].orderNumber, /^IMP-ab12-3$/);
  assert.equal(preview.records[0].serviceName, "Not Specified");
  assert.equal(preview.records[0].status, "Completed");
  assert.equal(preview.records[0].amount, null);
  assert.equal(preview.records[0].orderDateDefaulted, true);
});

test("xlsx parser reads the first worksheet and rejects unsupported file extensions", async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Orders");
  sheet.addRow(["Order ID", "Order Date", "Service", "Status"]);
  sheet.addRow(["EXT-9", "2026-04-12", "Posters", "Approved"]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const rows = await imports.extractRows(buffer, "orders.xlsx");
  assert.deepEqual(rows[1], ["EXT-9", "2026-04-12", "Posters", "Approved"]);
  await assert.rejects(imports.extractRows(buffer, "orders.xls"), /Only \.xlsx and \.csv/);
  await assert.rejects(imports.extractRows(Buffer.alloc(0), "orders.csv"), /non-empty/);
});

test("import confirmation cannot run without a matching preview token", async () => {
  await assert.rejects(
    imports.confirmReportImport(Buffer.from("file"), "orders.csv", 1, ""),
    /Preview is missing, expired, or does not match/
  );
});

const reportFixture = {
  period: "monthly",
  filters: { from: "2026-01-01", to: "2026-01-31" },
  summary: {
    total_orders: 2, imported_orders: 1, completed_orders: 1,
    cancelled_orders: 0, paid_orders: 1
  },
  actualSalesTotal: 250,
  orderGroups: [{ period: "2026-01", order_count: 2, imported_count: 1 }],
  salesGroups: [{ period: "2026-01", sales: 250 }],
  statusGroups: [{ status: "Completed", count: 1 }, { status: "Pending", count: 1 }],
  popularServices: [{ service_name: "Flyers", order_count: 2 }],
  orderRecords: [
    { order_number: "SYS-1", order_date: "2026-01-02", service_name: "Flyers", status: "Completed", source: "System Order", amount: 125 },
    { order_number: "EXT-1", order_date: "2026-01-03", service_name: "Flyers", status: "Pending", source: "Imported", amount: 125 }
  ]
};

test("Excel report is a readable workbook with title, source labels, and totals", async () => {
  const bytes = await createExcelReport(reportFixture);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(bytes));
  assert.equal(workbook.getWorksheet("Summary").getCell("A1").value, "Jushera Print Shop");
  assert.equal(workbook.getWorksheet("Summary").getCell("B6").value, 2);
  assert.equal(workbook.getWorksheet("Order Records").getCell("E7").value, "Imported");
  assert.match(workbook.getWorksheet("Summary").getCell("B11").numFmt, /₱/);
});

test("PDF report is generated as a multipage-capable PDF document", async () => {
  const bytes = await createPdfReport(reportFixture);
  assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
  assert.ok(bytes.length > 1000);
});

test("report aggregation includes imported orders but leaves payment revenue unchanged", () => {
  const report = combineReportData({
    period: "daily",
    from: "2026-01-01",
    to: "2026-01-31",
    summary: { total_orders: 40, completed_orders: 8, cancelled_orders: 2, paid_orders: 10 },
    orderGroups: [{ period: "2026-01-15", order_count: 40 }],
    salesGroups: [{ period: "2026-01-15", sales: 5000 }],
    statusGroups: [{ status: "Completed", count: 8 }, { status: "Pending", count: 30 }],
    popularServices: [{ service_name: "Flyers", order_count: 40 }],
    importedRows: [
      { order_number: "EXT-1", order_date: "2026-01-15", service_name: "Flyers", status: "Completed", amount: 2000 },
      { order_number: "EXT-2", order_date: "2026-01-16", service_name: "Cards", status: "Pending", amount: 3000 }
    ],
    systemRecords: [{
      order_number: "SYS-1", order_date: new Date("2026-01-15T00:00:00Z"),
      service_name: "Flyers", status: "Completed", amount: 100
    }],
    actualSales: { total: "5000" }
  });
  assert.equal(report.summary.total_orders, 42);
  assert.equal(report.summary.imported_orders, 2);
  assert.equal(report.summary.completed_orders, 9);
  assert.equal(report.summary.paid_orders, 10);
  assert.equal(report.actualSalesTotal, 5000);
  assert.equal(report.orderGroups.find((row) => row.period === "2026-01-15").order_count, 41);
  assert.equal(report.orderGroups.find((row) => row.period === "2026-01-16").imported_count, 1);
  assert.equal(report.statusGroups.find((row) => row.status === "Completed").count, 9);
  assert.deepEqual(new Set(report.orderRecords.map((row) => row.source)), new Set(["System Order", "Imported"]));
});

test("temporary imports are included in filtered reports without changing successful payment revenue", async () => {
  const report = mergeTemporaryReportOrders(reportFixture, [{
    orderNumber: "TEMP-1", orderDate: "2026-01-20", serviceName: "Banners",
    status: "Completed", amount: 999, source: "Imported"
  }]);
  assert.equal(report.summary.total_orders, 3);
  assert.equal(report.summary.imported_orders, 2);
  assert.equal(report.summary.completed_orders, 2);
  assert.equal(report.actualSalesTotal, reportFixture.actualSalesTotal);
  assert.equal(report.orderRecords.find((row) => row.order_number === "TEMP-1").source, "Imported");
  assert.equal(report.popularServices.find((row) => row.service_name === "Banners").order_count, 1);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await createExcelReport(report)));
  assert.ok(workbook.getWorksheet("Order Records").getSheetValues()
    .some((values) => values.includes("TEMP-1") && values.includes("Imported")));
  const pdf = await createPdfReport(report);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.throws(() => mergeTemporaryReportOrders(reportFixture, [{
    orderNumber: "BAD", orderDate: "not-a-date", serviceName: "Flyers", status: "Pending"
  }]), /invalid order date/);
});
