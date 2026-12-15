import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

const money = (value) => value === null || value === undefined ? "" :
  Number(value).toLocaleString("en-PH", { style: "currency", currency: "PHP" });

function styleTable(sheet, startRow, headers, rows, widths, currencyColumns = []) {
  const header = sheet.getRow(startRow);
  headers.forEach((value, index) => { header.getCell(index + 1).value = value; });
  header.height = 24;
  header.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
    cell.alignment = { vertical: "middle", wrapText: true };
    cell.border = { bottom: { style: "thin", color: { argb: "FF1E3A8A" } } };
  });
  rows.forEach((values, rowIndex) => {
    const row = sheet.getRow(startRow + rowIndex + 1);
    values.forEach((value, columnIndex) => { row.getCell(columnIndex + 1).value = value ?? ""; });
    row.eachCell((cell, column) => {
      cell.alignment = { vertical: "top", horizontal: currencyColumns.includes(column) || typeof cell.value === "number" ? "right" : "left" };
      cell.border = {
        bottom: { style: "hair", color: { argb: "FFD1D5DB" } },
        left: { style: "hair", color: { argb: "FFE5E7EB" } },
        right: { style: "hair", color: { argb: "FFE5E7EB" } }
      };
      if (rowIndex % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      if (currencyColumns.includes(column)) cell.numFmt = '"₱"#,##0.00';
    });
  });
  widths.forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
}

function addSheetTitle(sheet, title, description, columns) {
  sheet.mergeCells(1, 1, 1, columns);
  sheet.getCell(1, 1).value = "Jushera Print Shop";
  sheet.getCell(1, 1).font = { bold: true, size: 18, color: { argb: "FF1E3A8A" } };
  sheet.mergeCells(2, 1, 2, columns);
  sheet.getCell(2, 1).value = title;
  sheet.getCell(2, 1).font = { bold: true, size: 13 };
  sheet.mergeCells(3, 1, 3, columns);
  sheet.getCell(3, 1).value = description;
  sheet.getCell(3, 1).font = { italic: true, color: { argb: "FF475569" } };
}

export async function createExcelReport(report) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Jushera Print Shop";
  workbook.created = new Date();
  const filters = `Period: ${report.period}; From: ${report.filters.from || "Any"}; To: ${report.filters.to || "Any"}`;
  const summary = workbook.addWorksheet("Summary");
  addSheetTitle(summary, "Filtered Report Summary", filters, 2);
  styleTable(summary, 5, ["Metric", "Value"], [
    ["Total orders", report.summary.total_orders],
    ["Imported orders", report.summary.imported_orders],
    ["Completed orders", report.summary.completed_orders],
    ["Cancelled orders", report.summary.cancelled_orders],
    ["Paid system orders", report.summary.paid_orders],
    ["Successful system payment revenue", report.actualSalesTotal]
  ], [42, 24], [2]);
  summary.getCell("B11").numFmt = '"₱"#,##0.00';
  for (const rowNumber of [6, 11]) {
    summary.getRow(rowNumber).font = { bold: true };
    summary.getRow(rowNumber).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };
  }

  const periods = workbook.addWorksheet("Orders by Period");
  addSheetTitle(periods, "Orders and Successful System Sales by Period", filters, 4);
  styleTable(periods, 5, ["Period", "Orders", "Imported", "Successful system sales"], report.orderGroups.map((row) => [
    row.period, Number(row.order_count), Number(row.imported_count || 0),
    Number(report.salesGroups.find((sale) => String(sale.period) === String(row.period))?.sales || 0)
  ]), [22, 15, 15, 30], [4]);

  const statuses = workbook.addWorksheet("Orders by Status");
  addSheetTitle(statuses, "Orders by Status", filters, 2);
  styleTable(statuses, 5, ["Status", "Orders"], report.statusGroups.map((row) => [row.status, Number(row.count)]), [30, 18]);

  const services = workbook.addWorksheet("Popular Services");
  addSheetTitle(services, "Most Requested Services", filters, 2);
  styleTable(services, 5, ["Service", "Orders"], report.popularServices.map((row) => [row.service_name, Number(row.order_count)]), [40, 18]);

  const orders = workbook.addWorksheet("Order Records");
  addSheetTitle(orders, "Filtered Order Records", filters, 6);
  styleTable(orders, 5, ["Order ID", "Order Date", "Service", "Status", "Source", "Amount (not payment revenue)"],
    report.orderRecords.map((row) => [
      row.order_number, new Date(`${String(row.order_date || "").slice(0, 10)}T00:00:00.000Z`), row.service_name, row.status,
      row.source, row.amount === null || row.amount === undefined ? "" : Number(row.amount)
    ]), [22, 16, 30, 24, 20, 32], [6]);
  orders.getColumn(2).numFmt = "yyyy-mm-dd";
  return workbook.xlsx.writeBuffer();
}

function pdfTable(doc, title, headers, rows, widths) {
  const margin = 40;
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);
  const rowHeight = 22;
  const drawHeader = () => {
    if (doc.y + rowHeight > doc.page.height - margin) doc.addPage();
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#1e3a8a");
    let x = margin;
    headers.forEach((header, index) => {
      doc.rect(x, doc.y, widths[index], rowHeight).fill("#dbeafe");
      doc.fillColor("#1e3a8a").text(String(header), x + 4, doc.y + 6, { width: widths[index] - 8, height: rowHeight, ellipsis: true });
      x += widths[index];
    });
    doc.y += rowHeight;
  };
  doc.font("Helvetica-Bold").fontSize(13).fillColor("#0f172a").text(title);
  doc.moveDown(0.45);
  drawHeader();
  rows.forEach((row, rowIndex) => {
    if (doc.y + rowHeight > doc.page.height - margin) { doc.addPage(); drawHeader(); }
    let x = margin;
    row.forEach((value, index) => {
      const y = doc.y;
      if (rowIndex % 2) doc.rect(x, y, widths[index], rowHeight).fill("#f1f5f9");
      doc.rect(x, y, widths[index], rowHeight).lineWidth(0.3).stroke("#cbd5e1");
      doc.fillColor("#0f172a").font("Helvetica").fontSize(8)
        .text(value === null || value === undefined ? "" : String(value), x + 4, y + 6, {
          width: widths[index] - 8, height: rowHeight, ellipsis: true
        });
      x += widths[index];
    });
    doc.y += rowHeight;
  });
  doc.y += 18;
}

export function createPdfReport(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 40, bufferPages: true });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.font("Helvetica-Bold").fontSize(22).fillColor("#1e3a8a").text("Jushera Print Shop");
    doc.font("Helvetica-Bold").fontSize(16).fillColor("#0f172a").text("Filtered Reports");
    doc.font("Helvetica").fontSize(9).fillColor("#475569")
      .text(`Generated ${new Date().toLocaleString()} · Grouped ${report.period} · From ${report.filters.from || "Any"} to ${report.filters.to || "Any"}`);
    doc.moveDown();
    pdfTable(doc, "Summary", ["Metric", "Value"], [
      ["Total orders", report.summary.total_orders],
      ["Imported orders", report.summary.imported_orders],
      ["Completed", report.summary.completed_orders],
      ["Cancelled", report.summary.cancelled_orders],
      ["Paid system orders", report.summary.paid_orders],
      ["Successful system payment revenue", money(report.actualSalesTotal)]
    ], [300, 420]);
    pdfTable(doc, "Orders and successful system sales by period", ["Period", "Orders", "Imported", "Sales"], report.orderGroups.map((row) => [
      row.period, row.order_count, row.imported_count || 0,
      money(report.salesGroups.find((sale) => String(sale.period) === String(row.period))?.sales || 0)
    ]), [230, 130, 130, 230]);
    pdfTable(doc, "Orders by status", ["Status", "Count"], report.statusGroups.map((row) => [row.status, row.count]), [360, 360]);
    pdfTable(doc, "Most requested services", ["Service", "Orders"], report.popularServices.map((row) => [row.service_name, row.order_count]), [500, 220]);
    pdfTable(doc, "Filtered order records", ["Order ID", "Date", "Service", "Status", "Source", "Amount"], report.orderRecords.map((row) => [
      row.order_number, String(row.order_date || "").slice(0, 10), row.service_name, row.status, row.source,
      row.amount === null || row.amount === undefined ? "" : money(row.amount)
    ]), [120, 85, 155, 115, 105, 140]);
    const range = doc.bufferedPageRange();
    for (let index = range.start; index < range.start + range.count; index += 1) {
      doc.switchToPage(index);
      doc.font("Helvetica").fontSize(8).fillColor("#64748b")
        .text(`Jushera Print Shop · Page ${index + 1} of ${range.count}`, 40, doc.page.height - 28, {
          width: doc.page.width - 80, align: "right", lineBreak: false
        });
    }
    doc.end();
  });
}
