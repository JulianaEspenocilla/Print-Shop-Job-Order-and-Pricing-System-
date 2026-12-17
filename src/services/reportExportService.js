import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";

const money = (value) => value === null || value === undefined ? "" :
  Number(value).toLocaleString("en-PH", { style: "currency", currency: "PHP" });

function addSheetTitle(sheet, title, description, columns) {
  sheet.mergeCells(1, 1, 1, columns);
  sheet.getCell(1, 1).value = "JUSHERA PRINT SHOP";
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
  const sheet = workbook.addWorksheet("Sales Report Summary");
  const groupName = { daily: "Daily", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" }[report.period] || report.period;
  const description = `Grouping: ${groupName}  |  From: ${report.filters.from || "Any"}  |  To: ${report.filters.to || "Any"}`;
  addSheetTitle(sheet, "SALES REPORT", description, 3);

  const salesByPeriod = new Map(
    (report.salesGroups || []).map((row) => [String(row.period), Number(row.sales || 0)])
  );
  const ordersByPeriod = new Map(
    (report.orderGroups || []).map((row) => [String(row.period), Number(row.order_count || 0)])
  );
  const periods = [...new Set([...ordersByPeriod.keys(), ...salesByPeriod.keys()])]
    .sort((a, b) => a.localeCompare(b));
  const periodCell = (period) => {
    if (report.period === "daily" && /^\d{4}-\d{2}-\d{2}$/.test(period)) {
      return new Date(`${period}T00:00:00.000Z`);
    }
    if (report.period === "monthly" && /^\d{4}-\d{2}$/.test(period)) {
      return new Date(`${period}-01T00:00:00.000Z`);
    }
    if (report.period === "weekly") {
      const match = period.match(/^(\d{4})-W(\d{2})$/);
      if (match) return `Week ${Number(match[2])}, ${match[1]}`;
    }
    return period;
  };
  const rows = periods.map((period) => [
    periodCell(period),
    ordersByPeriod.get(period) || 0,
    salesByPeriod.get(period) || 0
  ]);
  const totalOrders = rows.reduce((total, row) => total + row[1], 0);
  const totalSales = Math.round(rows.reduce((total, row) => total + row[2], 0) * 100) / 100;

  const headers = sheet.getRow(5);
  ["Period", "Orders", "Successful Sales"].forEach((value, index) => {
    headers.getCell(index + 1).value = value;
  });
  headers.height = 25;
  headers.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D4ED8" } };
    cell.alignment = { vertical: "middle", horizontal: "left" };
    cell.border = { bottom: { style: "medium", color: { argb: "FF1E3A8A" } } };
  });

  rows.forEach((values, index) => {
    const row = sheet.getRow(index + 6);
    values.forEach((value, column) => { row.getCell(column + 1).value = value; });
    row.eachCell((cell, column) => {
      cell.alignment = { vertical: "middle", horizontal: column === 1 ? "left" : "right" };
      cell.border = {
        bottom: { style: "thin", color: { argb: "FFD1D5DB" } },
        left: { style: "hair", color: { argb: "FFE5E7EB" } },
        right: { style: "hair", color: { argb: "FFE5E7EB" } }
      };
      if (index % 2 === 1) {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      }
      if (column === 2) cell.numFmt = "#,##0";
      if (column === 3) cell.numFmt = '"₱"#,##0.00';
    });
    if (report.period === "daily" && row.getCell(1).value instanceof Date) {
      row.getCell(1).numFmt = "mmmm d, yyyy";
    } else if (report.period === "monthly" && row.getCell(1).value instanceof Date) {
      row.getCell(1).numFmt = "mmmm yyyy";
    }
  });

  const totalRow = sheet.getRow(rows.length + 6);
  totalRow.values = ["TOTAL", totalOrders, totalSales];
  totalRow.height = 24;
  totalRow.eachCell((cell, column) => {
    cell.font = { bold: true, color: { argb: "FF0F172A" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };
    cell.alignment = { vertical: "middle", horizontal: column === 1 ? "left" : "right" };
    cell.border = {
      top: { style: "medium", color: { argb: "FF1D4ED8" } },
      bottom: { style: "double", color: { argb: "FF1D4ED8" } }
    };
    if (column === 2) cell.numFmt = "#,##0";
    if (column === 3) cell.numFmt = '"₱"#,##0.00';
  });
  sheet.getColumn(1).width = 30;
  sheet.getColumn(2).width = 16;
  sheet.getColumn(3).width = 24;
  sheet.views = [{ state: "frozen", ySplit: 5 }];
  sheet.autoFilter = { from: "A5", to: "C" + Math.max(5, rows.length + 5) };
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
