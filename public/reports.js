let currentReport;
let temporaryOrders = [];
let importInProgress = false;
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
    if (format === "xlsx") {
      const reportMonth = currentReport.filters.from?.slice(0, 7) ||
        currentReport.filters.to?.slice(0, 7) || new Date().toISOString().slice(0, 7);
      link.download = `Jushera_Sales_Report_${reportMonth}.xlsx`;
    } else {
      link.download = `jushera-${currentReport.period}-report.${format}`;
    }
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    byId("message").textContent = error.message;
  }
}

function temporaryIds() {
  return temporaryOrders.map((row) => row.orderNumber);
}

async function sendImport(path, file, previewToken = "") {
  await Admin.requireAdmin();
  return Admin.api(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
      "X-Temporary-Order-Ids": JSON.stringify(temporaryIds()),
      ...(previewToken ? { "X-Import-Preview-Token": previewToken } : {})
    },
    body: await file.arrayBuffer()
  });
}

byId("filterForm").addEventListener("submit", loadReport);
byId("excelButton").addEventListener("click", () => downloadReport("xlsx"));
byId("pdfButton").addEventListener("click", () => downloadReport("pdf"));
byId("clearImportedButton").addEventListener("click", async () => {
  temporaryOrders = [];
  byId("clearImportedButton").hidden = true;
  byId("importMessage").textContent = "Temporary imported rows cleared.";
  await loadReport();
});
byId("importButton").addEventListener("click", () => byId("importFile").click());
byId("importFile").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  if (importInProgress) return;
  importInProgress = true;
  byId("importButton").disabled = true;
  byId("importMessage").textContent = `Reading ${file.name}…`;
  try {
    const preview = await sendImport("/api/admin/reports/import/preview", file);
    if (!preview.previewToken) throw new Error("The file preview could not be confirmed. Please choose the file again.");
    if (temporaryOrders.length + preview.validCount > 1000) {
      throw new Error("This page can hold up to 1,000 temporary imported rows. Clear some imported data before continuing.");
    }
    const result = await sendImport("/api/admin/reports/import/confirm", file, preview.previewToken);
    temporaryOrders.push(...result.records);
    const importedLabel = `${result.imported} ${result.imported === 1 ? "record" : "records"} added`;
    const duplicateLabel = `${result.duplicates} ${result.duplicates === 1 ? "duplicate" : "duplicates"} skipped`;
    const rejectedLabel = `${result.rejected} invalid ${result.rejected === 1 ? "row" : "rows"} rejected`;
    const duplicateMessage = result.duplicates
      ? " Duplicate Order Numbers already exist in the system, this import session, or this file and were not counted again."
      : "";
    const reasons = (result.errors || []).slice(0, 2)
      .map(({ rowNumber, errors }) => `Row ${rowNumber}: ${errors.join(", ")}`).join(" ");
    const warningMessage = (result.warnings || []).length
      ? ` ${result.warnings.join(" ")}` : "";
    const reasonMessage = reasons
      ? ` Rejection details: ${reasons}${result.errors.length > 2 ? " Additional invalid rows were also rejected." : ""}` : "";
    byId("importMessage").textContent =
      `Import complete: ${importedLabel}, ${duplicateLabel}, ${rejectedLabel}.${duplicateMessage}${warningMessage}${reasonMessage}`;
    byId("clearImportedButton").hidden = temporaryOrders.length === 0;
    if (result.imported > 0) await loadReport();
  } catch (error) {
    byId("importMessage").textContent = `Import failed: ${error.message}`;
  } finally {
    importInProgress = false;
    byId("importButton").disabled = false;
  }
});
byId("logoutButton").addEventListener("click", Admin.logout);
loadReport();
