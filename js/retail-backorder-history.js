"use strict";

(() => {
  const timezone = "America/New_York";
  const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[character]));
  const label = value => value === "Can't Source" ? "No Longer Available" : value === "Unknown" ? "Unknown / not recorded" : String(value ?? "");
  const number = value => Number(value || 0).toLocaleString("en-US");
  const timestamp = value => value ? new Date(value).toLocaleString("en-US", {timeZone:timezone}) : "";

  function easternDate(value = new Date()) {
    const parts = new Intl.DateTimeFormat("en-US", {timeZone:timezone, year:"numeric", month:"2-digit", day:"2-digit"}).formatToParts(new Date(value));
    const part = type => parts.find(value => value.type === type)?.value;
    return `${part("year")}-${part("month")}-${part("day")}`;
  }

  function dateLabel(value) {
    if (!value) return "";
    return new Date(value).toLocaleDateString("en-US", {timeZone:timezone, month:"short", day:"numeric", year:"numeric"});
  }

  function calculatedStatusMarkup(record, {asOf = false} = {}) {
    if (!record || typeof record.calculated_procurement_status !== "string" || !record.calculated_procurement_status.trim()) {
      return '<span class="muted">Status unavailable</span>';
    }
    const status = record.calculated_procurement_status;
    const tone = ["Ordered","Covered in House","Solid Keys","Web Order"].includes(status) ? "good"
      : ["Can't Source","Purchase Price Too High","Invalid"].includes(status) ? "bad"
      : ["Pending Procurement Review","Out of Stock"].includes(status) ? "wait" : "";
    const pendingKnown = record.procurement_counts_complete !== false && record.procurement_pending_count != null && Number.isFinite(Number(record.procurement_pending_count));
    const pending = pendingKnown ? Number(record.procurement_pending_count) : null;
    const detail = record.procurement_has_decision && record.calculated_procurement_status_at
      ? "Last decision: " + timestamp(record.calculated_procurement_status_at)
      : status === "Unknown" ? "Historical decision could not be confirmed"
      : Number(record.procurement_record_count || 0) > 0 ? "No Procurement decision recorded" : "No retained back order history";
    const scope = asOf ? " through the report end date" : "";
    const pendingText = pendingKnown ? `${number(pending)} open ${pending === 1 ? "line" : "lines"} awaiting review` : "Open pending count not recorded";
    return `<div class="calculated-status" title="Most recent explicit Procurement decision across all retained requests for this item${scope}. Open requests awaiting review are counted separately."><span class="pill ${tone}">${esc(label(status))}</span><span class="calculated-status-meta">${esc(detail)}</span><span class="calculated-status-pending" data-empty="${pending == null || pending === 0}">${pendingText}${asOf ? " at end date" : ""}</span></div>`;
  }

  function normalizeReport(payload) {
    if (!payload || !Array.isArray(payload.rows) || !Array.isArray(payload.status_columns) || !payload.status_columns.length || !payload.range || !payload.totals) {
      throw new Error("The history report response was incomplete. Run the report again.");
    }
    const keys = new Set();
    const columns = payload.status_columns.map(column => {
      if (typeof column?.key !== "string" || !column.key || keys.has(column.key)) throw new Error("The history report returned invalid status columns.");
      keys.add(column.key);
      return {key:column.key, label:label(column.label || column.key)};
    });
    const count = value => {
      const result = Number(value ?? 0);
      if (!Number.isSafeInteger(result) || result < 0) throw new Error("The history report returned an invalid count.");
      return result;
    };
    if (payload.totals.distinct_orders == null || payload.totals.flagged_lines == null) throw new Error("The history report totals were incomplete.");
    const rows = payload.rows.map(row => {
      if (row.flagged_lines == null || row.distinct_orders == null) throw new Error("The history report returned incomplete order counts.");
      const counts = Object.fromEntries(columns.map(column => [column.key, count(row.status_counts?.[column.key])]));
      const lines = count(row.flagged_lines);
      if (Object.values(counts).reduce((sum, value) => sum + value, 0) !== lines) throw new Error("The history report counts do not match. Run the report again.");
      return {...row, item_name:String(row.item_name || "Unidentified item"), flagged_lines:lines, distinct_orders:count(row.distinct_orders), status_counts:counts};
    });
    if (rows.reduce((sum, row) => sum + row.flagged_lines, 0) !== count(payload.totals.flagged_lines)) {
      throw new Error("The history report totals do not match its rows. Run the report again.");
    }
    for (const column of columns) {
      if (payload.totals.status_counts?.[column.key] == null || count(payload.totals.status_counts[column.key]) !== rows.reduce((sum, row) => sum + row.status_counts[column.key], 0)) {
        throw new Error("The history report status totals do not match its rows. Run the report again.");
      }
    }
    return {...payload, rows, status_columns:columns, totals:{...payload.totals, flagged_lines:count(payload.totals.flagged_lines), distinct_orders:count(payload.totals.distinct_orders)}};
  }

  function create({rpc}) {
    const $ = id => document.getElementById("retail-history-" + id);
    const pageSize = 75;
    let data = null, busy = false, visible = false, invalidated = true, requestSerial = 0, page = 1;
    let sort = {key:"flagged_lines", direction:-1};
    let earliestFlag = null;

    const today = easternDate();
    const initialFrom = new Date(today + "T12:00:00Z");
    initialFrom.setUTCDate(initialFrom.getUTCDate() - 29);
    $("from").value = initialFrom.toISOString().slice(0, 10);
    $("to").value = today;
    $("from").max = today;
    $("to").max = today;

    function showMessage(text = "", kind = "info") {
      $("message").textContent = text;
      $("message").dataset.kind = kind;
      $("message").hidden = !text;
    }

    function setBusy(value) {
      busy = value;
      $("run").disabled = value;
      $("run").textContent = value ? "Loading..." : "Run Report";
      $("all").disabled = value || !earliestFlag;
      $("panel").setAttribute("aria-busy", String(value));
      $("export").disabled = value || !data || !filteredRows().length;
    }

    function readCriteria() {
      const from = $("from").value, to = $("to").value;
      for (const value of [from, to]) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value + "T12:00:00Z")) || new Date(value + "T12:00:00Z").toISOString().slice(0, 10) !== value) {
          throw new Error("Choose a valid From date and To date.");
        }
      }
      if (from > to) throw new Error("The From date must be on or before the To date.");
      if (to > easternDate()) throw new Error("The To date must be today or earlier in Eastern time.");
      const mode = $("mode").value;
      if (!["LATEST", "AS_OF"].includes(mode)) throw new Error("Choose a valid status timing option.");
      return {p_from_date:from, p_to_date:to, p_status_mode:mode, p_sales_order_type:$("type").value || null, p_group_by_sales_order_type:$("group").value === "ITEM_TYPE"};
    }

    function describeDates() {
      $("date-note").textContent = $("mode").value === "AS_OF"
        ? "Dates use Eastern time. Status at end date uses the recorded Procurement status through the end of the To date. Unknown means the saved history cannot confirm the status at that date."
        : "Dates use Eastern time. Latest recorded status includes decisions made after the selected end date.";
    }

    function clearResults(text) {
      data = null;
      page = 1;
      $("stats").hidden = true;
      $("scope").textContent = "";
      $("count").textContent = "";
      $("coverage").textContent = "";
      $("table").innerHTML = `<div class="empty">${esc(text)}</div>`;
      $("prev").disabled = true;
      $("next").disabled = true;
      $("export").disabled = true;
    }

    function markDirty() {
      requestSerial++;
      invalidated = true;
      clearResults("Filters changed. Run Report to show the selected dates and options.");
      setBusy(false);
      showMessage();
      describeDates();
    }

    function filteredRows() {
      const query = $("search").value.trim().toLowerCase();
      return (data?.rows || []).filter(row => !query || row.item_name.toLowerCase().includes(query));
    }

    function totalsFor(list) {
      const counts = Object.fromEntries((data?.status_columns || []).map(column => [column.key, 0]));
      list.forEach(row => Object.keys(counts).forEach(key => { counts[key] += row.status_counts[key]; }));
      const keys = new Set(list.map(row => row.item_key || row.item_id || row.item_name.trim().toLowerCase()));
      return {lines:list.reduce((sum, row) => sum + row.flagged_lines, 0), items:keys.size, counts,
        orders:list.length === data?.rows.length ? Number(data.totals.distinct_orders) : null};
    }

    function sortedRows(list) {
      function value(row) {
        return sort.key.startsWith("status:") ? row.status_counts[sort.key.slice(7)] : row[sort.key];
      }
      return [...list].sort((left, right) => {
        const a = value(left), b = value(right);
        const difference = typeof a === "number" && typeof b === "number" ? a - b : label(a).localeCompare(label(b), undefined, {numeric:true, sensitivity:"base"});
        return difference * sort.direction || left.item_name.localeCompare(right.item_name) || String(left.sales_order_type || "").localeCompare(String(right.sales_order_type || ""));
      });
    }

    function countCell(value, extraClass = "") {
      return `<td class="numeric ${extraClass}" data-zero="${value === 0}">${number(value)}</td>`;
    }

    function renderReport() {
      if (!data) return;
      const list = filteredRows(), totals = totalsFor(list), grouped = data.range.group_by_sales_order_type;
      const display = sortedRows(list), pages = Math.max(1, Math.ceil(list.length / pageSize));
      page = Math.max(1, Math.min(page, pages));
      const columns = [
        {key:"item_name", label:"Item"},
        ...(grouped ? [{key:"sales_order_type", label:"Sales Order Type"}] : []),
        {key:"calculated_procurement_status", label:data.range.status_mode === "AS_OF" ? "Item Status at End Date" : "Calculated Procurement Status"},
        {key:"flagged_lines", label:"Order Lines"},
        {key:"distinct_orders", label:"Orders"},
        ...data.status_columns.map(column => ({key:"status:" + column.key, label:column.label}))
      ];
      const heading = columns.map(column => {
        const active = sort.key === column.key;
        return `<th scope="col" aria-sort="${active ? sort.direction === 1 ? "ascending" : "descending" : "none"}"><button type="button" class="sort-head" data-history-sort="${esc(column.key)}" title="Sort by ${esc(column.label)}">${esc(column.label)} <span class="sort-arrow">${active ? sort.direction === 1 ? "▲" : "▼" : "↕"}</span></button></th>`;
      }).join("");
      const body = display.slice((page - 1) * pageSize, page * pageSize).map(row => `<tr><td class="report-item">${esc(row.item_name)}</td>${grouped ? `<td>${esc(row.sales_order_type || "Unspecified")}</td>` : ""}<td>${calculatedStatusMarkup(row, {asOf:data.range.status_mode === "AS_OF"})}</td>${countCell(row.flagged_lines, "total-lines")}${countCell(row.distinct_orders)}${data.status_columns.map(column => countCell(row.status_counts[column.key])).join("")}</tr>`).join("");
      const totalLabel = $("search").value.trim() ? "Filtered total" : "Report total";
      const ordersTotal = totals.orders == null ? '<td class="numeric" title="Orders can include multiple items. A distinct total is available for the complete report.">—</td>' : countCell(totals.orders);
      const footer = `<tfoot><tr><th scope="row">${totalLabel}</th>${grouped ? "<td></td>" : ""}<td></td>${countCell(totals.lines)}${ordersTotal}${data.status_columns.map(column => countCell(totals.counts[column.key])).join("")}</tr></tfoot>`;
      $("table").innerHTML = list.length ? `<table><thead><tr>${heading}</tr></thead><tbody>${body}</tbody>${footer}</table>` : '<div class="empty">No back order records match these dates and filters.</div>';
      const stats = [[totals.items, "Items"], [totals.lines, "Order lines"], [totals.counts["Pending Procurement Review"] || 0, "Pending review"], [totals.counts.Unknown || 0, "Unknown / not recorded"]];
      $("stats").innerHTML = stats.map(([value, text]) => `<div class="report-stat"><strong>${number(value)}</strong><span>${esc(text)}</span></div>`).join("");
      $("stats").hidden = false;
      const mode = data.range.status_mode === "AS_OF" ? "Status at end date" : "Latest recorded status";
      $("scope").textContent = `${data.range.from_date} through ${data.range.to_date} · ${mode} · Counts are order lines. Totals and CSV include every matching row.`;
      $("count").textContent = `${number(list.length)} ${grouped ? "item / order type groups" : "items"} · Page ${page} of ${pages}`;
      $("prev").disabled = page <= 1;
      $("next").disabled = page >= pages;
      $("export").disabled = busy || !list.length;
    }

    function updateCoverage() {
      const coverage = data?.coverage || {};
      earliestFlag = coverage.first_flagged_at || null;
      const notes = [];
      if (coverage.tracking_started_at) notes.push("History tracking started " + dateLabel(coverage.tracking_started_at) + ".");
      if (coverage.first_flagged_at) notes.push("Earliest saved first flag: " + dateLabel(coverage.first_flagged_at) + ".");
      if (coverage.warning) notes.push(String(coverage.warning));
      else if (coverage.partial_backfill) notes.push("Older records were only partially backfilled; this report does not represent every earlier back order.");
      notes.push(data.range.status_mode === "AS_OF"
        ? "Item status and its open pending count use all retained item history through the end date, including requests first flagged before the From date."
        : "Calculated item status and its open pending count use all retained item history, independently of this report's date and order-type filters.");
      $("coverage").textContent = notes.join(" ");
      $("coverage").className = coverage.includes_pre_tracking_period ? "note badge-note" : "note";
      $("all").disabled = busy || !earliestFlag;
    }

    async function runReport() {
      let criteria;
      try { criteria = readCriteria(); }
      catch (error) { showMessage(error.message, "error"); return false; }
      const serial = ++requestSerial, signature = JSON.stringify(criteria);
      invalidated = false;
      clearResults("Loading back order history...");
      showMessage();
      describeDates();
      setBusy(true);
      try {
        const payload = await rpc("get_retail_backorder_history_report", criteria);
        if (serial !== requestSerial || !visible) return false;
        if (signature !== JSON.stringify(readCriteria())) { markDirty(); return false; }
        data = normalizeReport(payload);
        const selectedType = criteria.p_sales_order_type || "";
        const orderTypes = Array.isArray(data.order_types) ? [...new Set(data.order_types.filter(value => typeof value === "string"))] : [];
        if (selectedType && !orderTypes.includes(selectedType)) orderTypes.push(selectedType);
        $("type").innerHTML = '<option value="">All types</option>' + orderTypes.map(value => `<option value="${esc(value)}">${esc(value || "Unspecified")}</option>`).join("");
        $("type").value = selectedType;
        updateCoverage();
        renderReport();
        return true;
      } catch (error) {
        if (serial !== requestSerial || !visible) return false;
        clearResults("The history report could not be loaded. Adjust the filters or run it again.");
        showMessage(error?.message || "The history report could not be loaded.", "error");
        return false;
      } finally {
        if (serial === requestSerial) setBusy(false);
      }
    }

    function exportReport() {
      if (busy || !data) return;
      const list = sortedRows(filteredRows());
      if (!list.length) return;
      if (!window.TaskTrackerCsv) { showMessage("CSV export is unavailable. Refresh the page and try again.", "error"); return; }
      const grouped = data.range.group_by_sales_order_type, totals = totalsFor(list);
      const mode = data.range.status_mode === "AS_OF" ? "Status at end date" : "Latest recorded status";
      const prefix = [data.range.from_date, data.range.to_date, mode, data.range.sales_order_type || "All types", timestamp(data.generated_at)];
      const headers = ["First Flagged From (Eastern)", "First Flagged To (Eastern)", "Status Timing", "Sales Order Type Filter", "Generated At (Eastern)", "Item", ...(grouped ? ["Sales Order Type"] : []), data.range.status_mode === "AS_OF" ? "Item Procurement Status at End Date" : "Calculated Procurement Status", "Decision Date (Eastern)", data.range.status_mode === "AS_OF" ? "Open Item Lines Awaiting Review at End Date" : "Open Item Lines Awaiting Review", "Order Lines", "Orders", ...data.status_columns.map(column => column.label)];
      const records = list.map(row => [...prefix, row.item_name, ...(grouped ? [row.sales_order_type || "Unspecified"] : []), label(row.calculated_procurement_status), timestamp(row.calculated_procurement_status_at), row.procurement_counts_complete === false || row.procurement_pending_count == null ? null : Number(row.procurement_pending_count), row.flagged_lines, row.distinct_orders, ...data.status_columns.map(column => row.status_counts[column.key])]);
      records.push([...prefix, $("search").value.trim() ? "FILTERED TOTAL" : "REPORT TOTAL", ...(grouped ? [""] : []), "", "", "", totals.lines, totals.orders, ...data.status_columns.map(column => totals.counts[column.key])]);
      const filename = `retail-backorder-history-${data.range.from_date}-to-${data.range.to_date}-${data.range.status_mode.toLowerCase()}${grouped ? "-by-type" : ""}.csv`;
      try { window.TaskTrackerCsv.download(filename, headers, records); }
      catch (error) { showMessage(error?.message || "CSV export failed. Please try again.", "error"); }
    }

    // Report controls. Report data stays separate from the editable order register.
    $("form").addEventListener("submit", event => { event.preventDefault(); runReport(); });
    ["from", "to", "mode", "group", "type"].forEach(id => $(id).addEventListener("change", markDirty));
    $("search").addEventListener("input", () => { page = 1; renderReport(); });
    $("all").addEventListener("click", () => {
      if (!earliestFlag || busy) return;
      $("from").value = easternDate(earliestFlag);
      $("to").value = easternDate();
      runReport();
    });
    $("export").addEventListener("click", exportReport);
    $("prev").addEventListener("click", () => { page = Math.max(1, page - 1); renderReport(); });
    $("next").addEventListener("click", () => { page++; renderReport(); });
    $("table").addEventListener("click", event => {
      const button = event.target.closest("[data-history-sort]");
      if (!button || !data) return;
      const key = button.dataset.historySort;
      sort = {key, direction:sort.key === key ? -sort.direction : ["item_name", "sales_order_type", "calculated_procurement_status"].includes(key) ? 1 : -1};
      page = 1;
      renderReport();
    });

    return {
      open() { visible = true; if (invalidated && !busy) void runReport(); },
      close() { visible = false; if (busy) { requestSerial++; invalidated = true; setBusy(false); } },
      invalidate() { invalidated = true; if (busy) { requestSerial++; setBusy(false); } },
      refresh() { return runReport(); }
    };
  }

  window.TaskTrackerRetailHistory = {create, calculatedStatusMarkup};
})();
