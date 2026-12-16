let currentReport;
let selectedImportFile = null;
let currentPreview = null;
let temporaryOrders = [];
let columnMapping = {};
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
    const query = reportQuery();
    currentReport = temporaryOrders.length
      ? await Admin.api(`/api/admin/reports?${query}`, {
        method: "POST", body: JSON.stringify({ temporaryOrders })
      })
      : await Admin.api(`/api/admin/reports?${query}`);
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
    byId("clearImportedButton").hidden = temporaryOrders.length === 0;
    byId("message").textContent =
      `Report loaded (${currentReport.period}). Actual successful-payment revenue: ${Admin.money(currentReport.actualSalesTotal)}. Temporary imported rows: ${temporaryOrders.length}.`;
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
    const query = reportQuery();
    const response = temporaryOrders.length
      ? await fetch(`/api/admin/reports/export.${format}?${query}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${localStorage.getItem("token") || ""}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ temporaryOrders })
      })
      : await fetch(`/api/admin/reports/export.${format}?${query}`, {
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

function temporaryIds() {
  return temporaryOrders.map((row) => row.orderNumber);
}

async function sendImport(path, previewToken = "") {
  if (!selectedImportFile) throw new Error("Choose a CSV or XLSX file first.");
  await Admin.requireAdmin();
  return Admin.api(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(selectedImportFile.name),
      "X-Column-Mapping": JSON.stringify(columnMapping),
      "X-Temporary-Order-Ids": JSON.stringify(temporaryIds()),
      ...(previewToken ? { "X-Import-Preview-Token": previewToken } : {})
    },
    body: await selectedImportFile.arrayBuffer()
  });
}

function renderMappingOptions(options) {
  const host = byId("columnMappings");
  host.replaceChildren();
  for (const option of options) {
    const label = document.createElement("label");
    label.className = "block text-sm";
    label.textContent = `Choose the ${option.label} column (duplicate headings found): `;
    const select = document.createElement("select");
    select.className = "ml-2 rounded border p-2";
    for (const candidate of option.candidates) {
      const item = document.createElement("option");
      item.value = candidate.index;
      item.textContent = `${candidate.header}${candidate.samples.length ? ` — ${candidate.samples.join(", ")}` : ""}`;
      select.append(item);
    }
    const ignore = document.createElement("option");
    ignore.value = "";
    ignore.textContent = "Ignore this field";
    select.append(ignore);
    select.value = String(option.candidates[0].index);
    select.addEventListener("change", () => {
      columnMapping[option.field] = select.value === "" ? null : Number(select.value);
    });
    columnMapping[option.field] = Number(select.value);
    label.append(select);
    host.append(label);
  }
}

byId("filterForm").addEventListener("submit", loadReport);
byId("excelButton").addEventListener("click", () => downloadReport("xlsx"));
byId("pdfButton").addEventListener("click", () => downloadReport("pdf"));
byId("clearImportedButton").addEventListener("click", async () => {
  temporaryOrders = [];
  currentPreview = null;
  byId("importMessage").textContent = "Temporary imported rows cleared.";
  await loadReport();
});
byId("importSectionButton").addEventListener("click", () => {
  byId("importSection").scrollIntoView({ behavior: "smooth", block: "start" });
  byId("importFile").focus({ preventScroll: true });
});
byId("importFile").addEventListener("change", (event) => {
  selectedImportFile = event.target.files[0] || null;
  currentPreview = null;
  columnMapping = {};
  byId("confirmImportButton").disabled = true;
  byId("previewRows").replaceChildren();
  byId("columnMappings").replaceChildren();
  byId("previewSummary").textContent = "";
  byId("selectedFileInfo").textContent = selectedImportFile
    ? `${selectedImportFile.name} · ${(selectedImportFile.size / 1024).toFixed(1)} KB`
    : "";
});
byId("previewButton").addEventListener("click", async () => {
  const confirmButton = byId("confirmImportButton");
  confirmButton.disabled = true;
  currentPreview = null;
  byId("previewRows").replaceChildren();
  byId("importMessage").textContent = "Reading and validating file…";
  try {
    currentPreview = await sendImport("/api/admin/reports/import/preview");
    renderMappingOptions(currentPreview.mappingOptions || []);
    if (currentPreview.mappingRequired) {
      byId("previewSummary").textContent = "Choose which duplicate columns to use, then click Preview File again.";
      byId("importMessage").textContent = "Some headings are repeated. No column data was discarded.";
      return;
    }
    for (const row of currentPreview.records) {
      const tr = document.createElement("tr");
      const detail = [...row.errors, ...(row.warnings || [])].join(" · ") || "Valid";
      const values = [row.rowNumber, row.orderNumber, row.orderDate, row.serviceName,
        row.status, row.amount ?? "—", detail];
      for (const value of values) {
        const td = cell("td", String(value));
        if (row.errors.length) td.classList.add("text-rose-700");
        tr.append(td);
      }
      byId("previewRows").append(tr);
    }
    byId("previewSummary").textContent =
      `${currentPreview.validCount} valid · ${currentPreview.rejectedCount} rejected · Nothing has been added yet.`;
    confirmButton.disabled = currentPreview.validCount === 0;
    byId("importMessage").textContent = "Review the rows and warnings, then confirm to add valid rows temporarily to this page.";
  } catch (error) {
    byId("importMessage").textContent = error.message;
  }
});
byId("confirmImportButton").addEventListener("click", async () => {
  if (!currentPreview?.validCount) return;
  if (!confirm(`Add ${currentPreview.validCount} valid records temporarily to Reports? They will not be saved to the database.`)) return;
  byId("confirmImportButton").disabled = true;
  byId("importMessage").textContent = "Adding report-only rows in temporary page memory…";
  try {
    const result = await sendImport("/api/admin/reports/import/confirm", currentPreview.previewToken);
    temporaryOrders.push(...result.records);
    byId("importMessage").textContent =
      `Import complete: ${result.imported} added temporarily, ${result.duplicates} duplicates, ${result.rejected} rejected. Refreshing or leaving this page clears temporary data.`;
    byId("previewSummary").textContent = result.errors?.length
      ? result.errors.map((row) => `Row ${row.rowNumber}: ${row.errors.join(" ")}`).join(" · ")
      : `${result.imported} valid rows added to this page's report.`;
    selectedImportFile = null;
    currentPreview = null;
    byId("importFile").value = "";
    byId("selectedFileInfo").textContent = "";
    await loadReport();
  } catch (error) {
    byId("confirmImportButton").disabled = false;
    byId("importMessage").textContent = error.message;
  }
});
byId("templateButton").addEventListener("click", () => {
  const content = "Order Number,Date,Product,Order Status,Total\r\nEXT-1001,2026-01-15,Flyers,Completed,125.00\r\n";
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "jushera-report-import-template.csv";
  link.click();
  URL.revokeObjectURL(url);
});
byId("logoutButton").addEventListener("click", Admin.logout);
loadReport();
