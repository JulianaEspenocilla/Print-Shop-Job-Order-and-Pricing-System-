let currentReport;
let temporaryOrders = [];
let importInProgress = false;
let resolveColumnMapping;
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

async function sendImport(path, file, mapping = {}, previewToken = "") {
  await Admin.requireAdmin();
  return Admin.api(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-File-Name": encodeURIComponent(file.name),
      "X-Column-Mapping": JSON.stringify(mapping),
      "X-Temporary-Order-Ids": JSON.stringify(temporaryIds()),
      ...(previewToken ? { "X-Import-Preview-Token": previewToken } : {})
    },
    body: await file.arrayBuffer()
  });
}

function requestColumnMapping(options) {
  const host = byId("columnMappings");
  host.replaceChildren();
  byId("mappingError").textContent = "";
  for (const option of options) {
    const label = document.createElement("label");
    label.className = "block text-sm font-medium";
    label.textContent = `${option.label}${option.field === "orderNumber" ? " (required)" : ""}`;
    const select = document.createElement("select");
    select.dataset.field = option.field;
    select.className = "mt-1 block w-full rounded border p-2 font-normal";
    if (option.manual) {
      const prompt = document.createElement("option");
      prompt.value = "";
      prompt.textContent = "Choose a column";
      select.append(prompt);
    }
    for (const candidate of option.candidates) {
      const item = document.createElement("option");
      item.value = candidate.index;
      const samples = candidate.samples?.length ? ` — e.g. ${candidate.samples.join(", ")}` : "";
      item.textContent = `${candidate.header}${samples}`;
      select.append(item);
    }
    const ignore = document.createElement("option");
    ignore.value = "";
    ignore.textContent = option.manual ? "Do not use this column" : "Ignore this field";
    select.append(ignore);
    if (!option.manual && option.candidates.length) {
      select.value = String(option.candidates[0].index);
    }
    label.append(select);
    host.append(label);
  }
  const dialog = byId("columnMappingDialog");
  dialog.showModal();
  return new Promise((resolve) => { resolveColumnMapping = resolve; });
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
byId("applyMappingButton").addEventListener("click", () => {
  const mapping = {};
  const selectors = byId("columnMappings").querySelectorAll("select");
  for (const select of selectors) {
    mapping[select.dataset.field] = select.value === "" ? null : Number(select.value);
  }
  const orderNumberSelect = byId("columnMappings").querySelector('[data-field="orderNumber"]');
  if (orderNumberSelect && orderNumberSelect.value === "") {
    byId("mappingError").textContent = "Select the column containing unique Order IDs to continue.";
    return;
  }
  byId("columnMappingDialog").close();
  resolveColumnMapping?.(mapping);
});
byId("cancelMappingButton").addEventListener("click", () => {
  byId("columnMappingDialog").close();
  resolveColumnMapping?.(null);
});
byId("columnMappingDialog").addEventListener("cancel", (event) => {
  event.preventDefault();
  byId("columnMappingDialog").close();
  resolveColumnMapping?.(null);
});
byId("importFile").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  if (importInProgress) return;
  importInProgress = true;
  byId("importButton").disabled = true;
  byId("importMessage").textContent = `Reading ${file.name}…`;
  try {
    let mapping = {};
    let preview = await sendImport("/api/admin/reports/import/preview", file, mapping);
    if (preview.mappingRequired) {
      mapping = await requestColumnMapping(preview.mappingOptions || []);
      if (!mapping) {
        byId("importMessage").textContent = "Import cancelled; no rows were added.";
        return;
      }
      preview = await sendImport("/api/admin/reports/import/preview", file, mapping);
    }
    if (!preview.previewToken) throw new Error("The file preview could not be confirmed. Please choose the file again.");
    if (temporaryOrders.length + preview.validCount > 1000) {
      throw new Error("This page can hold up to 1,000 temporary imported rows. Clear some imported data before continuing.");
    }
    const result = await sendImport(
      "/api/admin/reports/import/confirm", file, mapping, preview.previewToken
    );
    temporaryOrders.push(...result.records);
    const importedLabel = `${result.imported} ${result.imported === 1 ? "record" : "records"} added`;
    const duplicateLabel = `${result.duplicates} ${result.duplicates === 1 ? "duplicate" : "duplicates"} skipped`;
    const rejectedLabel = `${result.rejected} invalid ${result.rejected === 1 ? "row" : "rows"} rejected`;
    const existingIdsMessage = result.imported === 0 && result.duplicates > 0
      ? " These Order IDs are already present in the system and were not counted again."
      : "";
    const outcome = result.imported > 0 ? "Import successful" : "Import processed";
    byId("importMessage").textContent =
      `${outcome}: ${importedLabel}, ${duplicateLabel}, ${rejectedLabel}.${existingIdsMessage}`;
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
