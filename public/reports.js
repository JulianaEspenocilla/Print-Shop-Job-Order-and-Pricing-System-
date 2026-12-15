let currentReport;
let selectedImportFile = null;
let currentPreview = null;
const byId = (id) => document.getElementById(id);
const cell = (tag, text) => {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = "border-t p-3";
  return element;
};

function reportQuery() {
  const form = new FormData(byId("filterForm"));
  return new URLSearchParams([...form.entries()].filter(([, value]) => value));
}

async function loadReport(event) {
  event?.preventDefault();
  byId("message").textContent = "Loading report…";
  try {
    await Admin.requireAdmin();
    currentReport = await Admin.api(`/api/admin/reports?${reportQuery()}`);
    for (const [id, key] of [
      ["orders", "total_orders"], ["completed", "completed_orders"],
      ["cancelled", "cancelled_orders"], ["paid", "paid_orders"],
      ["imported", "imported_orders"]
    ]) byId(id).textContent = currentReport.summary[key];

    const sales = new Map(currentReport.salesGroups.map((row) => [String(row.period), Number(row.sales)]));
    const periods = byId("periodRows");
    periods.replaceChildren();
    for (const row of currentReport.orderGroups) {
      const tr = document.createElement("tr");
      tr.append(cell("td", row.period), cell("td", String(row.order_count)),
        cell("td", String(row.imported_count || 0)), cell("td", Admin.money(sales.get(String(row.period)) || 0)));
      periods.append(tr);
    }
    if (!currentReport.orderGroups.length) periods.append(cell("td", "No orders for this date range."));

    const statuses = byId("statuses");
    statuses.replaceChildren();
    for (const row of currentReport.statusGroups) {
      const p = document.createElement("p");
      p.className = "flex justify-between border-b py-2";
      p.append(cell("span", row.status), cell("span", String(row.count)));
      statuses.append(p);
    }
    const serviceRows = byId("serviceRows");
    serviceRows.replaceChildren();
    for (const row of currentReport.popularServices) {
      const tr = document.createElement("tr");
      tr.append(cell("td", row.service_name), cell("td", String(row.order_count)));
      serviceRows.append(tr);
    }
    const records = byId("recordRows");
    records.replaceChildren();
    for (const row of currentReport.orderRecords) {
      const tr = document.createElement("tr");
      tr.append(cell("td", row.order_number), cell("td", row.order_date), cell("td", row.service_name),
        cell("td", row.status), cell("td", row.source),
        cell("td", row.amount === null || row.amount === undefined ? "—" : Admin.money(row.amount)));
      records.append(tr);
    }
    if (!currentReport.orderRecords.length) records.append(cell("td", "No order records for this date range."));
    byId("message").textContent =
      `Report loaded (${currentReport.period}). Actual successful-payment revenue: ${Admin.money(currentReport.actualSalesTotal)}.`;
  } catch (error) {
    byId("message").textContent = error.message;
  }
}

async function downloadReport(format) {
  if (!currentReport) {
    byId("message").textContent = "Load a report before downloading.";
    return;
  }
  try {
    await Admin.requireAdmin();
    const response = await fetch(`/api/admin/reports/export.${format}?${reportQuery()}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token") || ""}` }
    });
    if (!response.ok) throw new Error("Report download failed.");
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `jushera-${currentReport.period}-report.${format}`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    byId("message").textContent = error.message;
  }
}

function csv(value) {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

byId("filterForm").addEventListener("submit", loadReport);
byId("exportButton").addEventListener("click", () => {
  if (!currentReport) {
    byId("message").textContent = "Load a report before exporting.";
    return;
  }
  const sales = new Map(currentReport.salesGroups.map((row) => [String(row.period), row.sales]));
  const lines = [
    ["Period", "Orders", "Imported Orders", "Successful System Sales"],
    ...currentReport.orderGroups.map((row) => [
      row.period, row.order_count, row.imported_count || 0, sales.get(String(row.period)) || 0
    ])
  ].map((row) => row.map(csv).join(","));
  const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `jushera-${currentReport.period}-report.csv`;
  link.click();
  URL.revokeObjectURL(url);
});
byId("excelButton").addEventListener("click", () => downloadReport("xlsx"));
byId("pdfButton").addEventListener("click", () => downloadReport("pdf"));

const importMessage = byId("importMessage");
const previewRows = byId("previewRows");
const confirmButton = byId("confirmImportButton");
byId("importSectionButton").addEventListener("click", () => {
  byId("importSection").scrollIntoView({ behavior: "smooth", block: "start" });
  byId("importFile").focus({ preventScroll: true });
});
byId("importFile").addEventListener("change", (event) => {
  selectedImportFile = event.target.files[0] || null;
  currentPreview = null;
  confirmButton.disabled = true;
  previewRows.replaceChildren();
  byId("previewSummary").textContent = "";
  importMessage.textContent = "";
  byId("selectedFileInfo").textContent = selectedImportFile
    ? `${selectedImportFile.name} · ${(selectedImportFile.size / 1024).toFixed(1)} KB`
    : "";
});

async function sendImport(path, previewToken = "") {
  if (!selectedImportFile) throw new Error("Choose a CSV or XLSX file first.");
  await Admin.requireAdmin();
  return Admin.api(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(selectedImportFile.name),
      ...(previewToken ? { "X-Import-Preview-Token": previewToken } : {})
    },
    body: await selectedImportFile.arrayBuffer()
  });
}

byId("previewButton").addEventListener("click", async () => {
  confirmButton.disabled = true;
  currentPreview = null;
  previewRows.replaceChildren();
  importMessage.textContent = "Validating file…";
  try {
    currentPreview = await sendImport("/api/admin/reports/import/preview");
    for (const row of currentPreview.records) {
      const tr = document.createElement("tr");
      const values = [row.rowNumber, row.orderNumber, row.orderDate, row.serviceName,
        row.status, row.amount ?? "—", row.errors.join(" ") || "Valid"];
      for (const value of values) {
        const td = cell("td", String(value));
        if (row.errors.length) td.classList.add("text-rose-700");
        tr.append(td);
      }
      previewRows.append(tr);
    }
    byId("previewSummary").textContent =
      `${currentPreview.validCount} valid · ${currentPreview.rejectedCount} rejected · Nothing has been imported yet.`;
    confirmButton.disabled = currentPreview.validCount === 0;
    importMessage.textContent = "Review the rows, then explicitly confirm to save valid records.";
  } catch (error) {
    importMessage.textContent = error.message;
  }
});

confirmButton.addEventListener("click", async () => {
  if (!currentPreview?.validCount) return;
  if (!confirm(`Import ${currentPreview.validCount} valid report-only records? No operational orders or payment records will be created.`)) return;
  confirmButton.disabled = true;
  importMessage.textContent = "Importing…";
  try {
    const result = await sendImport("/api/admin/reports/import/confirm", currentPreview.previewToken);
    importMessage.textContent =
      `Import complete: ${result.imported} imported, ${result.duplicates} duplicates, ${result.rejected} rejected.`;
    if (result.errors?.length) {
      byId("previewSummary").textContent = result.errors
        .map((row) => `Row ${row.rowNumber}: ${row.errors.join(" ")}`).join(" · ");
    }
    selectedImportFile = null;
    currentPreview = null;
    byId("importFile").value = "";
    byId("selectedFileInfo").textContent = "";
    await loadReport();
  } catch (error) {
    confirmButton.disabled = false;
    importMessage.textContent = error.message;
  }
});

byId("templateButton").addEventListener("click", () => {
  const content = "Order ID,Order Date,Service,Status,Amount\r\nEXT-1001,2026-01-15,Flyers,Completed,125.00\r\n";
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "jushera-report-import-template.csv";
  link.click();
  URL.revokeObjectURL(url);
});
byId("logoutButton").addEventListener("click", Admin.logout);
loadReport();
