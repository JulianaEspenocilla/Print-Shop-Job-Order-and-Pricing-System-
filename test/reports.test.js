import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { createExcelReport, createPdfReport } from "../src/services/reportExportService.js";

process.env.DATABASE_URL ||= "postgresql://unit:unit@127.0.0.1:5432/report_unit_test";
const { default: db } = await import("../src/db/database.js");
const imports = await import("../src/services/reportImportService.js");
const { combineReportData, mergeTemporaryReportOrders } = await import("../src/services/adminManagementService.js");

test("CSV parser handles quoted commas and escaped quotes", () => {
  assert.deepEqual(imports.parseCsv('Order ID,Service\r\nX-1,"Cards, ""glossy"""\r\n'), [
    ["Order ID", "Service"],
    ["X-1", 'Cards, "glossy"']
  ]);
});

test("import validation recognizes flexible columns and resolves duplicate headers automatically", () => {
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
  imports.markExistingOrderIds(preview, [" EXT-1 ", "ext-1"]);
  assert.equal(preview.validCount, 0);
  assert.match(preview.records[0].errors.join(" "), /already exists/);
  const ambiguous = imports.validateImportRows([
    ["Order ID", "order id", "Order Date", "Service", "Status"],
    ["A", "B", "2026-01-01", "Flyers", "Pending"]
  ]);
  assert.equal(ambiguous.mappingRequired, false);
  assert.equal(ambiguous.validCount, 1);
  assert.equal(ambiguous.records[0].orderNumber, "A");
  assert.match(ambiguous.headerWarnings.join(" "), /Multiple columns matched Order ID/);
});

test("import validation permits optional columns, skips empty rows, and defaults missing IDs and dates", () => {
  const preview = imports.validateImportRows([
    ["Reference", "Order Status"],
    ["", "Completed"],
    ["", "Pending"],
    ["", ""]
  ], "loose.csv");
  assert.equal(preview.validCount, 0);
  assert.equal(preview.rejectedCount, 2);
  assert.equal(preview.records[0].orderNumber, "");
  assert.match(preview.records[0].errors.join(" "), /no ID was generated/);
  assert.equal(preview.records[0].serviceName, "Not Specified");
  assert.equal(preview.records[0].status, "Completed");
  assert.equal(preview.records[0].amount, null);
  assert.equal(preview.records[0].orderDateDefaulted, true);
});

test("unrecognized headers are rejected with a useful reason and never request manual mapping", () => {
  const rows = [
    ["Invoice #", "When Placed", "Description", "Stage", "Cost"],
    ["NEW-1", "2026-12-01", "Flyers", "Pending", "35.00"]
  ];
  const result = imports.validateImportRows(rows, "custom.csv");
  assert.equal(result.mappingRequired, false);
  assert.equal(result.validCount, 0);
  assert.match(result.records[0].errors.join(" "), /Order ID column was not recognized/);
});

test("the supplied Jushera template headings are recognized without mapping", () => {
  const rows = [
    ["JUSHERA PRINT SHOP"],
    ["ORDER REPORT"],
    [],
    ["Order Number", "Order Date", "Customer Name", "Service", "Status", "Amount"],
    ["JPS-301", "2026-12-12", "A Customer", "Flyers", "Completed", "125.50"]
  ];
  const parsed = imports.validateImportRows(rows, "jushera-template.csv");
  assert.equal(parsed.mappingRequired, false);
  assert.equal(parsed.validCount, 1);
  assert.deepEqual(parsed.detectedColumns, {
    orderNumber: "Order Number",
    orderDate: "Order Date",
    customerName: "Customer Name",
    serviceName: "Service",
    status: "Status",
    amount: "Amount"
  });
  assert.equal(parsed.records[0].orderNumber, "JPS-301");
  assert.equal(parsed.records[0].amount, 125.5);
});

test("sales report summary Excel and CSV formats import period totals without order identifiers", async () => {
  const sourceRows = [
    ["Period", "Orders", "Successful Sales"],
    ["December 13, 2026", 41, 803.00],
    ["December 14, 2026", 5, 51.00],
    ["December 15, 2026", 1, 50.00],
    ["December 16, 2026", 3, 906.62],
    ["TOTAL", 50, 1810.62]
  ];
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Sales Report Summary").addRows(sourceRows);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  const parsedXlsx = imports.validateImportRows(
    await imports.extractRows(bytes, "Jushera_Sales_Report_2026-12.xlsx"),
    "Jushera_Sales_Report_2026-12.xlsx"
  );
  assert.equal(parsedXlsx.importType, "sales-summary");
  assert.deepEqual(parsedXlsx.detectedColumns, {
    period: "Period",
    orders: "Orders",
    successfulSales: "Successful Sales"
  });
  assert.equal(parsedXlsx.validCount, 4);
  assert.equal(parsedXlsx.validOrderCount, 50);
  assert.equal(parsedXlsx.rejectedCount, 0);
  assert.deepEqual(parsedXlsx.summaryRows[0], {
    period: "2026-12-13", orderCount: 41, successfulSales: 803
  });
  assert.equal(parsedXlsx.summaryRows[3].successfulSales, 906.62);
  assert.match(parsedXlsx.warnings.join(" "), /TOTAL summary row was skipped/);

  const csv = Buffer.from(sourceRows.map((row) =>
    row.map((value) => {
      const text = String(value);
      return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    }).join(",")
  ).join("\r\n"));
  const parsedCsv = imports.validateImportRows(
    await imports.extractRows(csv, "sales-summary.csv"), "sales-summary.csv"
  );
  assert.equal(parsedCsv.importType, "sales-summary");
  assert.equal(parsedCsv.validOrderCount, 50);
  assert.equal(parsedCsv.summaryRows.length, 4);
});

test("sales-summary preview and confirmation remain display-only and perform no database access", async () => {
  const originalAll = db.all;
  const originalRun = db.run;
  let databaseCalls = 0;
  db.all = (...args) => { databaseCalls += 1; args.at(-1)?.(new Error("Unexpected database read")); };
  db.run = () => { databaseCalls += 1; throw new Error("Unexpected database write"); };
  try {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Sales Report Summary").addRows([
      ["Period", "Orders", "Successful Sales"],
      ["December 13, 2026", 41, 803],
      ["December 14, 2026", 5, 51],
      ["December 15, 2026", 1, 50],
      ["December 16, 2026", 3, 906.62],
      ["TOTAL", 50, 1810.62]
    ]);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const preview = await imports.createReportImportPreview(bytes, "Jushera_Sales_Report_2026-12.xlsx", 99);
    assert.equal(preview.importType, "sales-summary");
    assert.equal(preview.validOrderCount, 50);
    const result = await imports.confirmReportImport(
      bytes, "Jushera_Sales_Report_2026-12.xlsx", 99, preview.previewToken
    );
    assert.equal(result.importedOrders, 50);
    assert.equal(result.importedSales, 1810.62);
    assert.equal(result.summaryRows.length, 4);
    assert.equal(databaseCalls, 0);
  } finally {
    db.all = originalAll;
    db.run = originalRun;
  }
});

test("common Order ID, date, service, status, amount, and customer aliases auto-detect", () => {
  const rows = [
    ["Job Order ID", "Created Date", "Client", "Product", "Order Status", "Total"],
    ["NEW-2", "2026-12-02", "A Client", "Cards", "Approved", "75.00"]
  ];
  const parsed = imports.validateImportRows(rows, "custom.csv");
  assert.equal(parsed.mappingRequired, false);
  assert.equal(parsed.validCount, 1);
  assert.equal(parsed.records[0].orderNumber, "NEW-2");
  assert.equal(parsed.records[0].serviceName, "Cards");
  assert.equal(parsed.records[0].status, "Approved");
  assert.equal(parsed.records[0].amount, 75);
});

test("Reports import UI has no mapping, preview, or confirmation interface", async () => {
  const html = await readFile(new URL("../public/reports.html", import.meta.url), "utf8");
  const script = await readFile(new URL("../public/reports.js", import.meta.url), "utf8");
  assert.doesNotMatch(html, /Map order columns|columnMappingDialog|Preview File|Confirm Import/);
  assert.doesNotMatch(script, /requestColumnMapping|applyMappingButton|cancelMappingButton/);
  assert.match(script, /import\/preview/);
  assert.match(script, /import\/confirm/);
  assert.match(script, /temporaryOrders\.push\(\.\.\.result\.records\)/);
});

test("xlsx parser selects the order worksheet, detects the supplied template, and rejects unsupported files", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Summary").addRows([
    ["Order Number", "Amount"],
    ["count", 1]
  ]);
  const sheet = workbook.addWorksheet("Orders");
  sheet.addRows([
    ["JUSHERA PRINT SHOP"],
    ["Sales report"],
    [],
    ["Order Number", "Order Date", "Customer Name", "Service", "Status", "Amount"].map((text) => ({
      richText: [{ text }]
    })),
    ...Array.from({ length: 10 }, (_, index) => [
      `EXT-${index + 1}`, "2026-04-12", `Customer ${index + 1}`, "Posters",
      index % 2 ? "Approved" : "Completed", (index + 1) * 10
    ])
  ]);
  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  const rows = await imports.extractRows(buffer, "orders.xlsx");
  const parsed = imports.validateImportRows(rows, "orders.xlsx");
  assert.equal(parsed.mappingRequired, false);
  assert.equal(parsed.headerRow, 4);
  assert.equal(parsed.validCount, 10);
  assert.equal(parsed.rejectedCount, 0);
  assert.deepEqual(rows[3], ["Order Number", "Order Date", "Customer Name", "Service", "Status", "Amount"]);
  assert.deepEqual(parsed.detectedColumns, {
    orderNumber: "Order Number",
    orderDate: "Order Date",
    customerName: "Customer Name",
    serviceName: "Service",
    status: "Status",
    amount: "Amount"
  });
  assert.equal(parsed.records[0].orderNumber, "EXT-1");
  assert.equal(parsed.detectedColumns.customerName, "Customer Name");
  assert.equal(parsed.records[0].amount, 10);
  assert.equal(parsed.records[9].orderNumber, "EXT-10");
  await assert.rejects(imports.extractRows(buffer, "orders.xls"), /Only \.xlsx and \.csv/);
  await assert.rejects(imports.extractRows(Buffer.alloc(0), "orders.csv"), /non-empty/);
  await assert.rejects(imports.extractRows(Buffer.from("not a workbook"), "broken.xlsx"), /valid \.xlsx archive/);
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

test("Excel report contains only the filtered sales summary with formatted totals", async () => {
  const bytes = await createExcelReport(reportFixture);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(bytes));
  assert.equal(workbook.worksheets.length, 1);
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.name, "Sales Report Summary");
  assert.equal(sheet.getCell("A1").value, "JUSHERA PRINT SHOP");
  assert.equal(sheet.getCell("A2").value, "SALES REPORT");
  assert.deepEqual(sheet.getRow(5).values.slice(1, 4), ["Period", "Orders", "Successful Sales"]);
  assert.equal(sheet.getCell("A6").value.toISOString().slice(0, 10), "2026-01-01");
  assert.equal(sheet.getCell("B6").value, 2);
  assert.equal(sheet.getCell("C6").value, 250);
  assert.deepEqual(sheet.getRow(7).values.slice(1, 4), ["TOTAL", 2, 250]);
  assert.equal(sheet.getCell("B6").numFmt, "#,##0");
  assert.equal(sheet.columnCount, 3);
  assert.ok(sheet.getCell("C6").numFmt.includes(String.fromCodePoint(0x20b1)));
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
  assert.equal(workbook.worksheets.length, 1);
  assert.deepEqual(workbook.worksheets[0].getRow(7).values.slice(1, 4), ["TOTAL", 3, 250]);
  const pdf = await createPdfReport(report);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.throws(() => mergeTemporaryReportOrders(reportFixture, [{
    orderNumber: "BAD", orderDate: "not-a-date", serviceName: "Flyers", status: "Pending"
  }]), /invalid order date/);
});

test("temporary imports update order dashboard sections while preserving paid orders and sales", () => {
  const base = {
    ...reportFixture,
    summary: {
      total_orders: 50,
      imported_orders: 0,
      completed_orders: 12,
      cancelled_orders: 3,
      paid_orders: 17
    },
    orderGroups: [{ period: "2026-01", order_count: 50, imported_count: 0 }],
    statusGroups: [{ status: "Pending", count: 35 }, { status: "Completed", count: 12 }, { status: "Cancelled", count: 3 }],
    serviceGroups: [{ service_name: "Flyers", order_count: 50 }],
    popularServices: [{ service_name: "Flyers", order_count: 50 }],
    orderRecords: [],
    salesGroups: [{ period: "2026-01", sales: 4321 }],
    actualSalesTotal: 4321
  };
  const imported = Array.from({ length: 10 }, (_, index) => ({
    orderNumber: `NEW-${index + 1}`,
    orderDate: `2026-01-${String(index + 10).padStart(2, "0")}`,
    serviceName: index < 5 ? "Flyers" : "Cards",
    status: index === 0 ? "Completed" : index === 1 ? "Cancelled" : "Pending",
    amount: 999
  }));

  const report = mergeTemporaryReportOrders(base, imported);
  assert.equal(report.summary.total_orders, 60);
  assert.equal(report.summary.imported_orders, 10);
  assert.equal(report.summary.completed_orders, 13);
  assert.equal(report.summary.cancelled_orders, 4);
  assert.equal(report.summary.paid_orders, 17);
  assert.equal(report.actualSalesTotal, 4321);
  assert.equal(report.salesGroups[0].sales, 4321);
  assert.equal(report.orderRecords.length, 10);
  assert.ok(report.orderRecords.every((row) => row.source === "Imported"));
  assert.equal(report.orderGroups.reduce((sum, row) => sum + row.imported_count, 0), 10);
  assert.equal(report.statusGroups.find((row) => row.status === "Completed").count, 13);
  assert.equal(report.statusGroups.find((row) => row.status === "Cancelled").count, 4);
  assert.equal(report.serviceGroups.find((row) => row.service_name === "Cards").order_count, 5);
});

test("temporary sales-summary data updates order periods but not statuses, services, or system revenue", () => {
  const report = mergeTemporaryReportOrders({
    ...reportFixture,
    period: "daily",
    filters: { from: "2026-12-01", to: "2026-12-31" },
    summary: {
      total_orders: 50, imported_orders: 0, completed_orders: 12,
      cancelled_orders: 3, paid_orders: 17
    },
    actualSalesTotal: 4321,
    orderGroups: [{ period: "2026-12-13", order_count: 50, imported_count: 0, imported_sales: 0 }],
    salesGroups: [{ period: "2026-12-13", sales: 4321 }],
    statusGroups: [{ status: "Completed", count: 12 }, { status: "Cancelled", count: 3 }],
    serviceGroups: [{ service_name: "Flyers", order_count: 50 }],
    popularServices: [{ service_name: "Flyers", order_count: 50 }],
    orderRecords: []
  }, [], [
    { period: "2026-12-13", orderCount: 41, successfulSales: 803 },
    { period: "2026-12-14", orderCount: 5, successfulSales: 51 },
    { period: "2026-12-15", orderCount: 1, successfulSales: 50 },
    { period: "2026-12-16", orderCount: 3, successfulSales: 906.62 }
  ]);

  assert.equal(report.summary.total_orders, 100);
  assert.equal(report.summary.imported_orders, 50);
  assert.equal(report.summary.completed_orders, 12);
  assert.equal(report.summary.cancelled_orders, 3);
  assert.equal(report.summary.paid_orders, 17);
  assert.equal(report.summary.imported_summary_sales, 1810.62);
  assert.equal(report.actualSalesTotal, 4321);
  assert.equal(report.salesGroups[0].sales, 4321);
  assert.equal(report.orderGroups.find((row) => row.period === "2026-12-13").order_count, 91);
  assert.equal(report.orderGroups.find((row) => row.period === "2026-12-13").imported_sales, 803);
  assert.equal(report.orderGroups.find((row) => row.period === "2026-12-16").imported_count, 3);
  assert.equal(report.statusGroups.find((row) => row.status === "Completed").count, 12);
  assert.equal(report.statusGroups.find((row) => row.status === "Cancelled").count, 3);
  assert.deepEqual(report.serviceGroups, [{ service_name: "Flyers", order_count: 50 }]);
  assert.equal(report.orderRecords.length, 0);
});

test("Excel period labels and totals respect daily, weekly, monthly, and yearly grouping", async () => {
  const cases = [
    ["daily", "2026-12-12", "2026-12-12"],
    ["weekly", "2026-W50", "Week 50, 2026"],
    ["monthly", "2026-12", "2026-12-01"],
    ["yearly", "2026", "2026"]
  ];
  for (const [period, key, label] of cases) {
    const report = {
      ...reportFixture,
      period,
      filters: { from: "2026-12-01", to: "2026-12-31" },
      orderGroups: [{ period: key, order_count: 4 }],
      salesGroups: [{ period: key, sales: 3 }]
    };
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Buffer.from(await createExcelReport(report)));
    const sheet = workbook.worksheets[0];
    const value = sheet.getCell("A6").value;
    assert.equal(value instanceof Date ? value.toISOString().slice(0, 10) : value, label);
    assert.equal(sheet.getCell("B6").value, 4);
    assert.equal(sheet.getCell("C6").value, 3);
    assert.deepEqual(sheet.getRow(7).values.slice(1, 4), ["TOTAL", 4, 3]);
    assert.match(sheet.getCell("A3").value, /Grouping:/);
    assert.match(sheet.getCell("A3").value, /2026-12-01/);
    assert.match(sheet.getCell("A3").value, /2026-12-31/);
  }
});
test("xlsx importer finds Order Records after the summary sheet in a Jushera report export", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Summary").addRows([["Metric", "Value"], ["Total orders", 1]]);
  const records = workbook.addWorksheet("Order Records");
  records.addRows([
    ["Jushera Print Shop"],
    ["Filtered Order Records"],
    ["Period: daily"],
    [],
    ["Order ID", "Order Date", "Service", "Status", "Source", "Amount"],
    ["JPS-100", "2026-12-01", "Flyers", "Completed", "System Order", 125]
  ]);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  const rows = await imports.extractRows(bytes, "jushera-daily-report (1).xlsx");
  const preview = imports.validateImportRows(rows, "jushera-daily-report (1).xlsx");
  assert.equal(preview.validCount, 1);
  assert.equal(preview.records[0].orderNumber, "JPS-100");
});

test("CSV and XLSX preview-confirm workflows use DB reads and never write imported rows", async () => {
  const originalAll = db.all;
  const originalRun = db.run;
  const reads = [];
  const existingIds = new Set();
  let writes = 0;
  db.all = (sql, params, callback) => {
    reads.push(sql);
    const rows = sql.includes("FROM job_orders")
      ? [...existingIds].filter((id) => params[0].includes(id.trim().toLowerCase()))
        .map((order_number) => ({ order_number }))
      : [];
    callback(null, rows);
  };
  db.run = (...args) => { writes += 1; args.at(-1)?.(new Error("Unexpected database write")); };
  try {
    const csvRows = Array.from({ length: 10 }, (_, index) =>
      `CSV-${index + 1},2026-12-01,Customer ${index + 1},Cards,Pending,42.50`);
    const bytes = Buffer.from(
      ["Order Number", "Order Date", "Customer Name", "Service", "Status", "Amount"].join(",") +
      "\r\n" + csvRows.join("\r\n") + "\r\n"
    );
    const preview = await imports.createReportImportPreview(bytes, "orders.csv", 99);
    assert.equal(preview.validCount, 10);
    assert.equal(preview.records[0].orderNumber, "CSV-1");
    const result = await imports.confirmReportImport(
      bytes, "orders.csv", 99, preview.previewToken
    );
    assert.equal(result.imported, 10);
    assert.equal(result.records.length, 10);
    assert.equal(result.records[9].orderNumber, "CSV-10");
    assert.equal(result.records[0].amount, 42.5);
    assert.equal(writes, 0);
    assert.equal(reads.length, 4);
    assert.match(reads[0], /job_orders/);
    assert.match(reads[1], /imported_report_orders/);

    const workbook = new ExcelJS.Workbook();
    const xlsxRows = workbook.addWorksheet("Orders");
    xlsxRows.addRow(["JUSHERA PRINT SHOP"]);
    xlsxRows.addRow([]);
    xlsxRows.addRow(["Order Number", "Order Date", "Customer Name", "Service", "Status", "Amount"]
      .map((text) => ({ richText: [{ text }] })));
    xlsxRows.addRows(Array.from({ length: 10 }, (_, index) => [
      `XLSX-${index + 1}`, "2026-12-02", `Customer ${index + 1}`, "Posters", "Approved", 75
    ]));
    const xlsx = Buffer.from(await workbook.xlsx.writeBuffer());
    const xlsxPreview = await imports.createReportImportPreview(xlsx, "orders.xlsx", 99);
    assert.equal(xlsxPreview.validCount, 10);
    const xlsxResult = await imports.confirmReportImport(
      xlsx, "orders.xlsx", 99, xlsxPreview.previewToken
    );
    assert.equal(xlsxResult.imported, 10);
    assert.equal(xlsxResult.records[0].orderNumber, "XLSX-1");
    assert.equal(xlsxResult.records[9].orderNumber, "XLSX-10");
    assert.equal(writes, 0);
    assert.equal(reads.length, 8);

    existingIds.add(" CSV-DUPE ");
    const duplicateFile = Buffer.from("Order Number,Date,Service,Status\ncsv-dupe,2026-12-03,Cards,Pending\n");
    const duplicatePreview = await imports.createReportImportPreview(duplicateFile, "duplicate.csv", 99);
    assert.equal(duplicatePreview.validCount, 0);
    const duplicateResult = await imports.confirmReportImport(
      duplicateFile, "duplicate.csv", 99, duplicatePreview.previewToken
    );
    assert.equal(duplicateResult.imported, 0);
    assert.equal(duplicateResult.duplicates, 1);
    assert.equal(duplicateResult.rejected, 0);
    assert.equal(duplicateResult.records.length, 0);
    assert.equal(writes, 0);
  } finally {
    db.all = originalAll;
    db.run = originalRun;
  }
});
