"use strict";

/**
 * Authoritative Management Item editor and Item Master Import.
 * Productive Task eligibility and Demand Planning inclusion are managed independently for Assembly Items.
 */
(() => {
  const config = window.TaskTrackerConfig;
  const supabaseLib = window.supabase;
  if (!config || !supabaseLib) return;

  const client = supabaseLib.createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { autoRefreshToken:false, persistSession:false, detectSessionInUrl:false }
  });
  const token = () => sessionStorage.getItem(config.sessionStorageKey);
  const esc = (v) => String(v ?? "").replace(/[&<>'\"]/g, (ch) => ({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'\"':"&quot;"}[ch]));

  const fieldLabels = {
    item_name:"Item",
    sku_group:"SKU Group",
    make:"Make",
    work_order_department:"WO Department",
    build_type:"Build Type",
    operation_code:"Operation",
    item_cycle_time_minutes:"Cycle Time",
    is_active:"Active",
    item_type:"Item Type",
    inventory_planning_role:"Inventory Planning Role",
    item_category:"Item Category",
    component_type:"Component Type",
    preferred_stock_level:"Preferred Stock Level",
    usage_classification:"Usage Classification",
    item_status:"Item Status",
    ti_status:"TI Status",
    build_notes:"Build Notes",
    allow_productive_task:"Productive Task Allowed",
    include_on_demand_planning:"Demand Planning Included"
  };

  const importTemplateHeaders = [
    "Item",
    "Internal ID",
    "Item Type",
    "Inventory Planning Role",
    "Item Category",
    "Component Type",
    "Preferred Stock Level",
    "Usage Classification",
    "Make",
    "SKU Group",
    "WO Department",
    "Build Type",
    "Operation",
    "Cycle Time",
    "Item Status",
    "TI Status",
    "Build Notes",
    "Productive Task Allowed",
    "Demand Planning Included",
    "Status"
  ];

  const readyStatuses = new Set(["UPDATE","NEW ASSEMBLY","NEW INVENTORY"]);
  const readOnlyImportFields = new Set(["calculated_procurement_status","procurement_decision_date","pending_procurement_reviews","calculated_procurement_status_at","procurement_pending_count","procurement_record_count","procurement_open_count","procurement_has_decision"]);
  let importRows = [];
  let previewRows = [];
  let importFileName = "";

  async function rpc(name,args={}) {
    const {data,error} = await client.rpc(name,args);
    if (error) throw new Error(error.message || `${name} failed.`);
    return data;
  }

  function modalShell(title,body) {
    document.querySelector(".ops-modal-backdrop[data-item-editor='1']")?.remove();
    const backdrop = document.createElement("div");
    backdrop.className = "ops-modal-backdrop";
    backdrop.dataset.itemEditor = "1";
    backdrop.innerHTML = `<div class="ops-modal"><h2 style="margin-top:0">${esc(title)}</h2>${body}</div>`;
    document.body.appendChild(backdrop);
    return backdrop;
  }

  function calculatedProcurementField(row) {
    if (!row) return "";
    const storedStatus=String(row.calculated_procurement_status || "").trim() || "Unavailable";
    const status=storedStatus==="Can't Source"?"No Longer Available":storedStatus;
    const date=row.calculated_procurement_status_at?new Date(row.calculated_procurement_status_at):null;
    const decisionDate=date&&!Number.isNaN(date.getTime())?date.toLocaleString("en-US",{timeZone:"America/New_York",timeZoneName:"short"}):"";
    const pending=Number(row.procurement_pending_count);
    const details=[status==="Unavailable"?"Calculated procurement status could not be loaded. Refresh the Item list to retry.":decisionDate?`Latest recorded procurement decision: ${decisionDate}`:"Calculated from saved retail back order history."];
    if (Number.isFinite(pending)&&pending>0) details.push(`${pending} open ${pending===1?"line":"lines"} awaiting review`);
    return `<label>Calculated Procurement Status<input id="oi-calculated-procurement-status" readonly value="${esc(status)}" aria-describedby="oi-procurement-details"><span id="oi-procurement-details" class="ops-note" style="display:block;margin:6px 0 0">${esc(details.join(" · "))}</span></label>`;
  }

  function openItemModal(row) {
    const existingType = row?.item_type || "";
    const existingAllow = row ? row.allow_productive_task !== false : true;
    const existingDemand = row ? row.include_on_demand_planning !== false : true;
    const modal = modalShell(row ? "Edit Item" : "New Item", `<form id="ops-item-form" class="ops-form-grid" data-item-editor="1">
      <div class="full" style="font-size:13px;font-weight:900;border-bottom:1px solid #cbd5e1;padding:5px 0">Item Identity &amp; Classification</div>
      <label>Item Name<input id="oi-name" required value="${esc(row?.item_name || "")}"></label>
      <label>Internal ID<input id="oi-internal" required value="${esc(row?.internal_id || "")}"></label>
      <label>Item Type<select id="oi-type"><option value="">Not Set</option><option value="Assembly" ${existingType==="Assembly"?"selected":""}>Assembly</option><option value="Inventory" ${existingType==="Inventory"?"selected":""}>Inventory</option></select></label>
      <label>Inventory Planning Role<input id="oi-planning-role" value="${esc(row?.inventory_planning_role || "")}"></label>
      <label>Item Category<input id="oi-category" value="${esc(row?.item_category || "")}"></label>
      <label>Component Type<input id="oi-component-type" maxlength="120" value="${esc(row?.component_type || "")}" placeholder="Optional classification"></label>
      <div class="full" style="font-size:13px;font-weight:900;border-bottom:1px solid #cbd5e1;padding:5px 0">Inventory &amp; Demand Planning</div>
      <label>Preferred Stock Level<input id="oi-preferred-stock" type="number" min="0" step="0.01" value="${esc(row?.preferred_stock_level ?? "")}"></label>
      <label>Usage Classification<input id="oi-usage-classification" value="${esc(row?.usage_classification || "")}" placeholder="A, B, C..."></label>
      <div class="full" style="font-size:13px;font-weight:900;border-bottom:1px solid #cbd5e1;padding:5px 0">Production &amp; Build Setup</div>
      <label>Make<input id="oi-make" value="${esc(row?.make || "")}"></label>
      <label>SKU Group<input id="oi-sku" value="${esc(row?.sku_group || "")}"></label>
      <label>WO Department<input id="oi-dept" value="${esc(row?.work_order_department || "")}"></label>
      <label>Build Type<input id="oi-build" value="${esc(row?.build_type || "")}"></label>
      <label>Operation Code<select id="oi-op"><option value="">None</option>${["P","SA","T"].map((x) => `<option ${x===row?.operation_code ? "selected" : ""}>${x}</option>`).join("")}</select></label>
      <label>Cycle Time (minutes)<input id="oi-cycle" type="number" min="0" step="0.0001" value="${esc(row?.item_cycle_time_minutes ?? "")}"></label>
      <label>Item Status<input id="oi-item-status" value="${esc(row?.item_status || "")}"></label>
      ${calculatedProcurementField(row)}
      <div class="full" style="font-size:13px;font-weight:900;border-bottom:1px solid #cbd5e1;padding:5px 0">Transponder Island &amp; Historical Sourcing</div>
      <label>TI Status<input id="oi-ti-status" maxlength="120" value="${esc(row?.ti_status || "No Data")}" placeholder="No Data"></label>
      <label>Transponder Island Part Number<input id="oi-ti-part" maxlength="250" value="${esc(row?.transponder_island_part_number || "")}"></label>
      <label class="full">Transponder Island Link<input id="oi-ti-url" type="url" maxlength="2048" value="${esc(row?.transponder_island_link || "")}" placeholder="https://..."></label>
      <div class="full ops-note">TI Status is historical and informational only. It does not automatically change purchasing or sales-order decisions.</div>
      <div class="full" style="font-size:13px;font-weight:900;border-bottom:1px solid #cbd5e1;padding:5px 0">External Packaging / Production Defaults</div>
      <label class="full"><input id="oi-external-eligible" type="checkbox" ${row?.external_packaging_eligible ? "checked" : ""}> Eligible for External Packaging</label>
      <label>External Packaging Case Quantity<input id="oi-external-case" type="number" min="1" max="1000000" step="1" value="${esc(row?.external_packaging_case_quantity ?? "")}"></label>
      <label class="full">External Packaging Instructions<textarea id="oi-external-instructions" rows="3" maxlength="4000">${esc(row?.external_packaging_instructions || "")}</textarea></label>
      <div class="full" style="font-size:13px;font-weight:900;border-bottom:1px solid #cbd5e1;padding:5px 0">Work Instructions &amp; Access</div>
      <label class="full">Build Notes<textarea id="oi-notes" rows="6">${esc(row?.build_notes || "")}</textarea></label>
      <label class="full"><input id="oi-productive" type="checkbox" ${existingAllow ? "checked" : ""}> Allow employees to select for Productive Tasks</label>
      <div id="oi-productive-note" class="full ops-note"></div>
      <label class="full"><input id="oi-demand-planning" type="checkbox" ${existingDemand ? "checked" : ""}> Include on Demand Planning</label>
      <div id="oi-demand-note" class="full ops-note">Demand Planning inclusion is independent from Productive Task eligibility for Assembly Items.</div>
      <label class="full"><input id="oi-active" type="checkbox" ${row?.is_active === false ? "" : "checked"}> Active in Task Tracker</label>
      <div class="full ops-actions"><button type="button" class="ghost" id="oi-cancel">Cancel</button><button type="submit" class="primary">Save</button></div>
    </form>`);

    const type = modal.querySelector("#oi-type");
    const productive = modal.querySelector("#oi-productive");
    const demandPlanning = modal.querySelector("#oi-demand-planning");
    const note = modal.querySelector("#oi-productive-note");
    const demandNote = modal.querySelector("#oi-demand-note");
    const enforceTypeRule = () => {
      if (type.value === "Inventory") {
        productive.checked = false;
        productive.disabled = true;
        demandPlanning.checked = false;
        demandPlanning.disabled = true;
        note.textContent = "Inventory Items cannot be selected for Productive Tasks.";
        demandNote.textContent = "Inventory Items are not included in the Work Order Demand Planning tool.";
      } else {
        productive.disabled = false;
        demandPlanning.disabled = false;
        note.textContent = type.value === "Assembly" ? "Assembly Items may be enabled or disabled for Productive Task selection." : "Set Item Type when known. Current eligibility is preserved unless changed here.";
        demandNote.textContent = "Demand Planning inclusion is independent from Productive Task eligibility for Assembly Items.";
      }
    };
    type.addEventListener("change", enforceTypeRule);
    const operation = modal.querySelector("#oi-op");
    if (!row) {
      operation.addEventListener("change", () => {
        if (["P","SA","T"].includes(operation.value)) {
          demandPlanning.checked = false;
          demandNote.textContent = "Programming, Shell Assembly, and Testing task Items default to excluded from Demand Planning.";
        }
      });
    }
    enforceTypeRule();

    modal.querySelector("#oi-cancel").addEventListener("click", () => modal.remove());
    modal.querySelector("#ops-item-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const save = modal.querySelector('button[type="submit"]');
      save.disabled = true;
      try {
        await rpc("save_operations_item_editor", {
          p_session_token:token(),
          p_fields:{
          item_id:row?.id || null,
          expected_updated_at:row?.updated_at || null,
          item_name:modal.querySelector("#oi-name").value,
          internal_id:modal.querySelector("#oi-internal").value,
          sku_group:modal.querySelector("#oi-sku").value || null,
          work_order_department:modal.querySelector("#oi-dept").value || null,
          make:modal.querySelector("#oi-make").value || null,
          item_cycle_time_minutes:modal.querySelector("#oi-cycle").value === "" ? null : Number(modal.querySelector("#oi-cycle").value),
          build_type:modal.querySelector("#oi-build").value || null,
          operation_code:modal.querySelector("#oi-op").value || null,
          is_active:modal.querySelector("#oi-active").checked,
          item_type:type.value || null,
          inventory_planning_role:modal.querySelector("#oi-planning-role").value || null,
          item_category:modal.querySelector("#oi-category").value || null,
          item_status:modal.querySelector("#oi-item-status").value || null,
          build_notes:modal.querySelector("#oi-notes").value || null,
          allow_productive_task:productive.checked,
          preferred_stock_level:modal.querySelector("#oi-preferred-stock").value === "" ? null : Number(modal.querySelector("#oi-preferred-stock").value),
          usage_classification:modal.querySelector("#oi-usage-classification").value || null,
          include_on_demand_planning:demandPlanning.checked,
          component_type:modal.querySelector("#oi-component-type").value || null,
          ti_status:modal.querySelector("#oi-ti-status").value.trim() || "No Data",
          transponder_island_part_number:modal.querySelector("#oi-ti-part").value.trim() || null,
          transponder_island_link:modal.querySelector("#oi-ti-url").value.trim() || null,
          external_packaging_eligible:modal.querySelector("#oi-external-eligible").checked,
          external_packaging_case_quantity:modal.querySelector("#oi-external-case").value === "" ? null : Number(modal.querySelector("#oi-external-case").value),
          external_packaging_instructions:modal.querySelector("#oi-external-instructions").value.trim() || null
          }
        });
        modal.remove();
        document.getElementById("ops-item-refresh")?.click();
      } catch (error) {
        alert(error.message || "Unable to save Item changes.");
        save.disabled = false;
      }
    });
  }

  function canonicalHeader(value) {
    const key = String(value ?? "")
      .replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[()]/g, "")
      .replace(/[^a-z0-9]+/g, " ").trim();
    const map = {
      "internal id":"internal_id", "internalid":"internal_id",
      "item":"item_name", "item name":"item_name",
      "sku group":"sku_group", "make":"make",
      "wo department":"work_order_department", "work order department":"work_order_department",
      "build type":"build_type", "operation":"operation_code", "operation code":"operation_code",
      "cycle time":"item_cycle_time_minutes", "cycle time minutes":"item_cycle_time_minutes",
      "item cycle time":"item_cycle_time_minutes", "item cycle time minutes":"item_cycle_time_minutes",
      "status":"is_active", "active":"is_active", "active status":"is_active", "task tracker status":"is_active",
      "item type":"item_type", "inventory planning role":"inventory_planning_role",
      "item category":"item_category", "component type":"component_type", "componenttype":"component_type", "preferred stock level":"preferred_stock_level", "preferred stock":"preferred_stock_level",
      "usage classification":"usage_classification", "usage class":"usage_classification",
      "item status":"item_status", "ti status":"ti_status", "tistatus":"ti_status", "build notes":"build_notes",
      "productive task allowed":"allow_productive_task", "allow productive task":"allow_productive_task",
      "productive task":"allow_productive_task",
      "demand planning included":"include_on_demand_planning", "include on demand planning":"include_on_demand_planning",
      "demand planning":"include_on_demand_planning"
    };
    return map[key] || key.replace(/\s+/g, "_");
  }

  function parseCsv(text) {
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i=0;i<text.length;i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"') {
          if (text[i+1] === '"') { cell += '"'; i++; }
          else quoted = false;
        } else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { row.push(cell); cell=""; }
      else if (ch === '\n') { row.push(cell.replace(/\r$/, "")); rows.push(row); row=[]; cell=""; }
      else cell += ch;
    }
    row.push(cell.replace(/\r$/, ""));
    if (row.some((v) => String(v).trim() !== "")) rows.push(row);
    if (!rows.length) return [];
    const headers = rows.shift().map(canonicalHeader);
    if (!headers.includes("internal_id")) throw new Error("The import file must contain an Internal ID column.");
    return rows.filter((values) => values.some((v) => String(v).trim() !== "")).map((values) => {
      const item = {};
      headers.forEach((header,index) => { if (header && !readOnlyImportFields.has(header)) item[header] = values[index] ?? ""; });
      return item;
    });
  }

  function displayValue(value, field) {
    if (value === null || value === undefined || value === "") return "(blank)";
    if (field === "allow_productive_task" || field === "include_on_demand_planning") return value === true || value === "true" ? "Yes" : "No";
    if (field === "is_active") return value === true || value === "true" ? "Active" : "Inactive";
    return String(value);
  }

  function changeSummary(row) {
    const changes = row?.changes && typeof row.changes === "object" ? row.changes : {};
    const entries = Object.entries(changes);
    if (!entries.length) return row?.error_message ? esc(row.error_message) : "No changes";
    return entries.map(([field,change]) => `<div><strong>${esc(fieldLabels[field] || field)}</strong>: ${esc(displayValue(change?.old,field))} &rarr; ${esc(displayValue(change?.new,field))}</div>`).join("");
  }

  function previewSummary() {
    const counts = previewRows.reduce((acc,row) => { const s=String(row?.status||"UNKNOWN"); acc[s]=(acc[s]||0)+1; return acc; },{});
    return [
      `${previewRows.length} row${previewRows.length===1?"":"s"} previewed`,
      `${counts.UPDATE||0} updates`,
      `${counts["NEW ASSEMBLY"]||0} new assemblies`,
      `${counts["NEW INVENTORY"]||0} new inventory`,
      `${counts.UNCHANGED||0} unchanged`,
      `${counts.INVALID||0} invalid`
    ].join(" · ");
  }

  function renderPreview() {
    const summary = document.getElementById("ops-import-summary");
    const table = document.getElementById("ops-import-table");
    const apply = document.getElementById("ops-import-apply");
    if (!summary || !table || !apply) return;
    if (!previewRows.length) {
      summary.textContent = importRows.length ? `${importRows.length} row${importRows.length===1?"":"s"} loaded from ${importFileName||"CSV"}. Preview is required before applying.` : "Choose a CSV file to begin.";
      table.innerHTML = ""; apply.disabled = true; return;
    }
    summary.textContent = previewSummary();
    const readyCount = previewRows.filter((r) => readyStatuses.has(r.status)).length;
    apply.disabled = readyCount === 0;
    const rows = previewRows.map((row) => {
      const status = row.status || "UNKNOWN";
      const cls = readyStatuses.has(status) ? "ready" : status === "UNCHANGED" ? "same" : "bad";
      return `<tr><td>${esc(row.row_number??"")}</td><td><strong>${esc(row.internal_id||"—")}</strong></td><td>${esc(row.matched_item_name||"—")}</td><td class="${cls}"><span class="ops-badge">${esc(status)}</span></td><td>${changeSummary(row)}</td></tr>`;
    }).join("");
    table.innerHTML = `<table class="ops-table ops-import-preview"><thead><tr><th>Row</th><th>Internal ID</th><th>Matched / New Item</th><th>Status</th><th>Changes / Issue</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  async function readImportFile(event) {
    const file = event.target.files?.[0];
    importRows=[]; previewRows=[]; importFileName=file?.name||"";
    if (!file) { renderPreview(); return; }
    try {
      importRows = parseCsv(await file.text());
      if (!importRows.length) throw new Error("The CSV does not contain any data rows.");
      renderPreview();
    } catch (error) {
      document.getElementById("ops-import-summary").textContent = error.message || "Unable to read the CSV file.";
      document.getElementById("ops-import-table").innerHTML = "";
      document.getElementById("ops-import-apply").disabled = true;
    }
  }

  async function previewImport() {
    if (!importRows.length) { alert("Choose an Item Master CSV file first."); return; }
    const button=document.getElementById("ops-import-preview-btn"), apply=document.getElementById("ops-import-apply");
    button.disabled=true; apply.disabled=true;
    try {
      previewRows = await rpc("preview_item_master_import_v3", {p_session_token:token(),p_rows:importRows}) || [];
      renderPreview();
    } catch (error) {
      previewRows=[]; renderPreview(); alert(error.message || "Unable to preview Item Master import.");
    } finally { button.disabled=false; }
  }

  async function applyImport() {
    const readyCount = previewRows.filter((r) => readyStatuses.has(r.status)).length;
    if (!readyCount) { alert("Preview the file first. There are no rows ready to apply."); return; }
    if (!window.confirm(`Apply ${readyCount} Item Master row${readyCount===1?"":"s"}? INVALID rows will not be changed.`)) return;
    const apply=document.getElementById("ops-import-apply"), preview=document.getElementById("ops-import-preview-btn");
    apply.disabled=true; preview.disabled=true;
    try {
      const result = await rpc("apply_item_master_import_v3", {p_session_token:token(),p_rows:importRows});
      const created=Number(result?.created_count||0), updated=Number(result?.updated_count||0);
      previewRows = await rpc("preview_item_master_import_v3", {p_session_token:token(),p_rows:importRows}) || [];
      renderPreview();
      alert(`${created} Item${created===1?"":"s"} created and ${updated} Item${updated===1?"":"s"} updated successfully.`);
      document.getElementById("ops-item-refresh")?.click();
    } catch (error) {
      alert(error.message || "Unable to apply Item Master import.");
    } finally { preview.disabled=false; renderPreview(); }
  }

  function downloadImportTemplate() {
    const csv = `\uFEFF${importTemplateHeaders.join(",")}\r\n`;
    const blob = new Blob([csv], {type:"text/csv;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "item-master-import-template.csv";
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(url);
      link.remove();
    }, 0);
  }

  async function installItemMasterImport() {
    const section=document.getElementById("ops-import");
    if (!section || section.dataset.safeItemMasterImport === "1") return false;
    section.dataset.safeItemMasterImport="1";
    const tab=document.querySelector('.ops-tab[data-ops-tab="import"]');
    if (tab) tab.textContent="Item Master Import";
    section.innerHTML=`
      <div class="ops-note"><strong>Item Master Import.</strong> Internal ID is the permanent matching key. Existing Items are updated. New Items require Item Name and Item Type. New Assembly Items default to Productive Task Allowed and Demand Planning Included; new Inventory Items are blocked from both. Blank cells leave existing values unchanged. Use <strong>CLEAR</strong> to erase a nullable field.</div>
      <div class="ops-note">Supported headers: Item, Internal ID, Item Type, Inventory Planning Role, Item Category, Preferred Stock Level, Usage Classification, Make, SKU Group, WO Department, Build Type, Operation, Cycle Time, Item Status, TI Status, Build Notes, Productive Task Allowed, Demand Planning Included, Status.</div>
      <div class="ops-note">Calculated procurement status, decision date, and pending review counts in an Item Master export are for reference and are not imported.</div>
      <div class="ops-toolbar"><button id="ops-import-template" class="ghost" type="button">Download Import Template</button><input id="ops-import-file" type="file" accept=".csv,text/csv"><button id="ops-import-preview-btn" class="ghost" type="button">Preview Import</button><button id="ops-import-apply" class="primary" type="button" disabled>Apply Ready Rows</button></div>
      <div class="ops-note">To update historical TI Status, include Internal ID and TI Status. Blank preserves the existing status; CLEAR resets it to No Data. TI Status is informational only and does not change Procurement or Sales Order decisions.</div>
      <div class="ops-note">To update Component Type on existing items, include Internal ID and Component Type. Blank cells preserve the existing value; enter CLEAR to remove it.</div><div id="ops-import-summary" class="ops-note">Download the template or choose a CSV file to begin.</div><div id="ops-import-table" class="ops-table-wrap"></div>`;
    document.getElementById("ops-import-template").addEventListener("click",downloadImportTemplate);
    document.getElementById("ops-import-file").addEventListener("change",readImportFile);
    document.getElementById("ops-import-preview-btn").addEventListener("click",previewImport);
    document.getElementById("ops-import-apply").addEventListener("click",applyImport);
    try {
      const setup=await rpc("get_operations_master_options",{p_session_token:token()});
      document.getElementById("ops-import-apply").hidden=!setup?.viewer?.can_edit;
    } catch { document.getElementById("ops-import-apply").hidden=true; }
    return true;
  }

  async function watchForImportShell() {
    if (await installItemMasterImport()) return;
    const observer=new MutationObserver(async()=>{ if (await installItemMasterImport()) observer.disconnect(); });
    observer.observe(document.body,{childList:true,subtree:true});
  }

  window.TaskTrackerManagementMaster = Object.assign(window.TaskTrackerManagementMaster || {}, {openItemModal});
  watchForImportShell();
})();

