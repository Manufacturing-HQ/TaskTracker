"use strict";

/** Read-only BOM exports and item coverage. Uses the same permission-checked RPCs as the existing browser. */
(() => {
  const normalize = (value) => String(value ?? "").trim().toLowerCase();
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const BOM_HEADERS = ["Internal ID", "Bill Name", "Revision", "Component", "Component Quantity"];
  const COVERAGE_HEADERS = ["Internal ID", "Item Name", "Item Type", "WO Department", "Item Status", "Active", "Inventory Planning Role", "Operation Code", "Productive Task Allowed", "Demand Planning Included", "BOM Status", "BOM Count", "Component Count", "Empty BOM Count", "BOM Internal IDs", "Bill Names", "Possible Unlinked BOM IDs", "Coverage Reason"];
  const STATUS_ORDER = ["Missing BOM", "Empty BOM", "Unlinked BOM", "Review Item Type", "BOM Exists", "No BOM Expected"];

  async function fetchAll(rpc, token, name, args, limit, onProgress = () => {}) {
    const session = token();
    if (!session) throw new Error("Sign in again before loading BOM data.");
    const records = [];
    const seen = new Set();
    let total = null;
    do {
      if (token() !== session) throw new Error("Your session changed. Please refresh and try again.");
      const data = await rpc(name, {...args, p_session_token:session, p_result_limit:limit, p_result_offset:records.length});
      if (token() !== session) throw new Error("Your session changed. Please refresh and try again.");
      if (!Array.isArray(data?.records) || data.total_count == null ||
          !Number.isSafeInteger(Number(data.total_count)) || Number(data.total_count) < 0) {
        throw new Error("The server returned an incomplete result. Please retry.");
      }
      const count = Number(data.total_count);
      if (total !== null && total !== count) throw new Error("Records changed while loading. Please refresh and try again.");
      total = count;
      if ((!data.records.length && records.length < total) || records.length + data.records.length > total) {
        throw new Error("The server returned an incomplete page. Please retry.");
      }
      for (const row of data.records) {
        if (!row.id || seen.has(String(row.id))) throw new Error("Records changed or repeated while loading. Please refresh and try again.");
        seen.add(String(row.id));
        records.push(row);
      }
      onProgress(records.length, total);
    } while (records.length < total);
    return records;
  }

  function fetchBoms(rpc, token, search, progress) {
    return fetchAll(rpc, token, "search_operations_boms", {p_search_text:search || null}, 500, progress);
  }

  function fetchItems(rpc, token, progress) {
    return fetchAll(rpc, token, "search_operations_items_v2", {
      p_search_text:null, p_include_inactive:true, p_make:null, p_department:null,
      p_sort_by:"item_name", p_sort_direction:"asc"
    }, 1000, progress);
  }

  function checkedComponentCount(bom) {
    if (!Array.isArray(bom.components) || bom.component_count == null || Number(bom.component_count) !== bom.components.length) {
      throw new Error("A BOM returned incomplete component data. Please refresh and retry.");
    }
    return bom.components.length;
  }

  function bomCsv(boms) {
    const rows = [];
    let empty = 0;
    for (const bom of boms) {
      if (!checkedComponentCount(bom)) empty++;
      for (const component of bom.components) {
        rows.push([bom.internal_id, bom.bill_name, bom.revision, component.component_name, component.component_quantity]);
      }
    }
    return {headers:BOM_HEADERS, rows, empty};
  }

  function buildCoverage(items, boms) {
    const linked = new Map();
    const unlinkedByName = new Map();
    const nameCounts = new Map();
    const itemIds = new Set(items.map(item => String(item.id)));
    const orphaned = [];
    const add = (map, key, value) => {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(value);
    };
    for (const item of items) {
      const name = normalize(item.item_name);
      if (name) nameCounts.set(name, (nameCounts.get(name) || 0) + 1);
    }
    for (const bom of boms) {
      checkedComponentCount(bom);
      if (bom.parent_item_id && itemIds.has(String(bom.parent_item_id))) {
        add(linked, String(bom.parent_item_id), bom);
      } else {
        orphaned.push(bom);
        const name = normalize(bom.bill_name);
        if (name && !bom.parent_item_id) add(unlinkedByName, name, bom);
      }
    }

    const rows = items.map(item => {
      const matches = linked.get(String(item.id)) || [];
      const possible = unlinkedByName.get(normalize(item.item_name)) || [];
      const componentCount = matches.reduce((sum, bom) => sum + bom.components.length, 0);
      const emptyCount = matches.filter(bom => !bom.components.length).length;
      const type = normalize(item.item_type);
      const operation = normalize(item.operation_code);
      const role = normalize(item.inventory_planning_role);
      let status, reason;
      if (matches.length) {
        status = emptyCount ? "Empty BOM" : "BOM Exists";
        reason = emptyCount ? "At least one linked BOM has no component lines." : "Linked by Item Master record ID.";
      } else if (possible.length) {
        status = "Unlinked BOM";
        reason = nameCounts.get(normalize(item.item_name)) > 1
          ? "An unlinked bill name matches multiple item names. Verify the parent."
          : "An unlinked bill name exactly matches the item name. Verify the parent.";
      } else if (item.is_placeholder) {
        status = "No BOM Expected";
        reason = "Placeholder item.";
      } else if (type === "inventory") {
        status = "No BOM Expected";
        reason = "Inventory item, not an assembly.";
      } else if (type === "assembly" && ["p", "sa", "t"].includes(operation)) {
        status = "No BOM Expected";
        reason = "Production sub-operation item (P, SA or T).";
      } else if (type === "assembly" && role === "component" && !item.allow_productive_task && !item.include_on_demand_planning) {
        status = "No BOM Expected";
        reason = "Component-only assembly with productive tasks and demand planning disabled.";
      } else if (type === "assembly") {
        status = "Missing BOM";
        reason = "Assembly item without a linked BOM.";
      } else {
        status = "Review Item Type";
        reason = "Item type is not Assembly or Inventory; verify whether a BOM is required.";
      }
      return {
        item, status, reason, bomCount:matches.length, componentCount, emptyCount,
        bomIds:matches.map(bom=>bom.internal_id).join(" | "),
        billNames:matches.map(bom=>bom.bill_name).join(" | "),
        possibleIds:possible.map(bom=>bom.internal_id).join(" | ")
      };
    }).sort((a,b)=>STATUS_ORDER.indexOf(a.status)-STATUS_ORDER.indexOf(b.status) ||
      String(a.item.item_name).localeCompare(String(b.item.item_name)) || String(a.item.id).localeCompare(String(b.item.id)));
    return {rows, orphaned};
  }

  function activeLabel(item) {
    return item.is_placeholder ? "Placeholder" : item.is_active ? "Active" : "Inactive";
  }

  function filterRows(rows, filters) {
    const query = normalize(filters.search);
    return rows.filter(row => {
      const i = row.item;
      return (!query || [i.item_name, i.internal_id, row.bomIds, row.billNames, row.possibleIds].some(value=>normalize(value).includes(query))) &&
        (!filters.department || filters.department === (i.work_order_department || "(Blank)")) &&
        (!filters.type || filters.type === (i.item_type || "(Blank)")) &&
        (!filters.itemStatus || filters.itemStatus === (i.item_status || "(Blank)")) &&
        (!filters.active || filters.active === activeLabel(i)) &&
        (!filters.bomStatus || filters.bomStatus === row.status ||
          (filters.bomStatus === "Needs Review" && STATUS_ORDER.slice(0,4).includes(row.status)));
    });
  }

  function coverageCsv(rows) {
    return {headers:COVERAGE_HEADERS, rows:rows.map(row=>{
      const i = row.item;
      return [i.internal_id, i.item_name, i.item_type, i.work_order_department, i.item_status, activeLabel(i),
        i.inventory_planning_role, i.operation_code, i.allow_productive_task ? "Yes" : "No", i.include_on_demand_planning ? "Yes" : "No",
        row.status, row.bomCount, row.componentCount, row.emptyCount, row.bomIds, row.billNames, row.possibleIds, row.reason];
    })};
  }

  function create({rpc, token}) {
    let result = null, resultSession = null, loadPromise = null, page = 0, pageSize = 50, exportBusy = false;
    const byId = id => document.getElementById(id);
    const setText = (id, message) => { const el=byId(id); if (el) el.textContent=message; };
    const date = () => new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).replaceAll("/","-");
    const download = (filename, csv) => {
      if (!window.TaskTrackerCsv?.download) throw new Error("CSV helper is unavailable. Refresh the page and try again.");
      window.TaskTrackerCsv.download(filename, csv.headers, csv.rows);
    };

    async function exportBoms(filtered) {
      if (exportBusy) return;
      const query = filtered ? String(byId("bom-browser-search")?.value || "").trim() : "";
      const note = byId("bom-export-message");
      const buttons = [byId("bom-export-all"), byId("bom-export-filtered")].filter(Boolean);
      const message = (text, error=false) => {
        if (!note) return;
        note.hidden=false; note.textContent=text; note.dataset.type=error?"error":"";
      };
      exportBusy=true;
      buttons.forEach(b=>b.disabled=true);
      try {
        const boms = await fetchBoms(rpc, token, query, (n,total)=>message(`Preparing BOM export: ${n.toLocaleString()} of ${total.toLocaleString()} BOMs…`));
        const csv = bomCsv(boms);
        if (!csv.rows.length) {
          message(csv.empty ? `No component rows to export. ${csv.empty} empty BOM(s) cannot be represented in the import template; see BOM Coverage.` : "No BOM records match this search.");
          return;
        }
        download(`boms-${query?"filtered":"all"}-${date()}.csv`,csv);
        message(`Exported ${csv.rows.length.toLocaleString()} component rows from ${(boms.length-csv.empty).toLocaleString()} BOMs.${csv.empty?` ${csv.empty} empty BOM(s) omitted from the component CSV; see BOM Coverage.`:""}`);
      } catch (error) { message(error.message || "BOM export failed. Please retry.",true); }
      finally { exportBusy=false; buttons.forEach(b=>b.disabled=false); }
    }

    function currentFilters() {
      return {
        search:byId("bom-coverage-search")?.value, department:byId("bom-coverage-dept")?.value,
        type:byId("bom-coverage-type")?.value, itemStatus:byId("bom-coverage-item-status")?.value,
        active:byId("bom-coverage-active")?.value, bomStatus:byId("bom-coverage-status")?.value
      };
    }

    function populateFilter(id, field, title) {
      const select=byId(id);
      if (!select || !result) return;
      const value=select.value;
      const options=[...new Set(result.rows.map(row=>row.item[field] || "(Blank)"))].sort((a,b)=>a.localeCompare(b));
      select.innerHTML=`<option value="">${esc(title)}</option>`+options.map(option=>`<option value="${esc(option)}">${esc(option)}</option>`).join("");
      if (options.includes(value)) select.value=value;
    }

    function render() {
      if (!result || resultSession !== token()) return;
      const host=byId("bom-coverage-table");
      if (!host) return;
      const filtered=filterRows(result.rows,currentFilters());
      page=Math.min(page,Math.max(0,Math.ceil(filtered.length/pageSize)-1));
      const counts=Object.fromEntries(STATUS_ORDER.map(status=>[status,0]));
      filtered.forEach(row=>counts[row.status]++);
      setText("bom-coverage-summary", `${filtered.length.toLocaleString()} of ${result.rows.length.toLocaleString()} items · ${counts["Missing BOM"].toLocaleString()} missing · ${counts["Empty BOM"].toLocaleString()} empty · ${counts["Unlinked BOM"].toLocaleString()} possible unlinked · ${counts["BOM Exists"].toLocaleString()} covered · ${counts["No BOM Expected"].toLocaleString()} not expected · ${counts["Review Item Type"].toLocaleString()} review item type`);
      setText("bom-coverage-orphaned", `${result.orphaned.length.toLocaleString()} BOM record(s) have no linked Item Master parent. They are included in Export All BOMs; exact name matches are flagged for review here.`);
      const body=filtered.slice(page*pageSize,(page+1)*pageSize).map(row=>{
        const i=row.item;
        const color=row.status==="BOM Exists"?"#166534":row.status==="Missing BOM"||row.status==="Empty BOM"?"#991b1b":row.status==="No BOM Expected"?"#475569":"#92400e";
        return `<tr><td><strong>${esc(i.item_name)}</strong></td><td>${esc(i.internal_id)}</td><td>${esc(i.item_type||"—")}</td><td>${esc(i.work_order_department||"—")}</td><td>${esc(i.item_status||"—")}</td><td>${esc(activeLabel(i))}</td><td>${esc(i.inventory_planning_role||"—")}</td><td style="font-weight:800;color:${color}">${esc(row.status)}</td><td>${row.bomCount}</td><td>${row.componentCount}</td><td>${esc(row.bomIds||row.possibleIds||"—")}</td><td>${esc(row.reason)}</td></tr>`;
      }).join("");
      host.innerHTML=`<table class="ops-table" style="min-width:1350px"><thead><tr><th>Item Name</th><th>Item Internal ID</th><th>Item Type</th><th>WO Department</th><th>Item Status</th><th>Active</th><th>Inventory Planning Role</th><th>BOM Status</th><th>BOM Count</th><th>Component Count</th><th>BOM Internal IDs</th><th>Coverage Reason</th></tr></thead><tbody>${body||'<tr><td colspan="12" class="ops-empty">No items match the selected filters.</td></tr>'}</tbody></table><div class="req-pager"><div class="left"><span>Rows per page</span><select id="bom-coverage-pagesize"><option>25</option><option>50</option><option>100</option></select><span class="req-muted">Showing ${filtered.length?page*pageSize+1:0}–${Math.min((page+1)*pageSize,filtered.length)} of ${filtered.length}</span></div><div class="right"><button class="ghost" type="button" id="bom-coverage-prev" ${page===0?"disabled":""}>Previous</button><button class="ghost" type="button" id="bom-coverage-next" ${(page+1)*pageSize>=filtered.length?"disabled":""}>Next</button></div></div>`;
      const size=byId("bom-coverage-pagesize");
      if (size) {size.value=String(pageSize);size.onchange=()=>{pageSize=Number(size.value);page=0;render();};}
      byId("bom-coverage-prev")?.addEventListener("click",()=>{page--;render();});
      byId("bom-coverage-next")?.addEventListener("click",()=>{page++;render();});
      byId("bom-coverage-export-filtered").disabled=!filtered.length;
      byId("bom-coverage-export-all").disabled=!result.rows.length;
    }

    function load() {
      if (loadPromise) return loadPromise;
      const host=byId("bom-coverage-table");
      if (!host) return Promise.resolve();
      const session=token();
      result=null; resultSession=null; page=0;
      ["bom-coverage-export-filtered","bom-coverage-export-all","bom-coverage-refresh"].forEach(id=>{const el=byId(id);if(el)el.disabled=true;});
      setText("bom-coverage-summary","Loading complete Item Master and BOM records…");
      setText("bom-coverage-orphaned","");
      host.innerHTML='<div class="ops-empty">Loading BOM coverage…</div>';
      let itemsProgress="Loading items", bomsProgress="Loading BOMs";
      const progress=()=>setText("bom-coverage-summary",`${itemsProgress} · ${bomsProgress}`);
      // Wait for both requests to settle before allowing a retry, even when one fails.
      loadPromise=Promise.allSettled([
        fetchItems(rpc,token,(n,total)=>{itemsProgress=`Items ${n.toLocaleString()}/${total.toLocaleString()}`;progress();}),
        fetchBoms(rpc,token,null,(n,total)=>{bomsProgress=`BOMs ${n.toLocaleString()}/${total.toLocaleString()}`;progress();})
      ]).then(([items,boms])=>{
        if (items.status==="rejected") throw items.reason;
        if (boms.status==="rejected") throw boms.reason;
        if (token() !== session) throw new Error("Your session changed. Please refresh.");
        result=buildCoverage(items.value,boms.value);resultSession=session;
        populateFilter("bom-coverage-dept","work_order_department","All Departments");
        populateFilter("bom-coverage-type","item_type","All Item Types");
        populateFilter("bom-coverage-item-status","item_status","All Item Statuses");
        render();
      }).catch(error=>{
        result=null;resultSession=null;
        setText("bom-coverage-summary","Unable to load coverage. No partial data will be exported.");
        host.innerHTML=`<div class="msg" data-type="error">${esc(error.message||"Please refresh and retry.")}</div>`;
      }).finally(()=>{
        loadPromise=null;
        const refresh=byId("bom-coverage-refresh");if(refresh)refresh.disabled=false;
      });
      return loadPromise;
    }

    function exportCoverage(all) {
      if (!result || resultSession!==token()) {setText("bom-coverage-summary","Refresh coverage before exporting.");return;}
      const rows=all?result.rows:filterRows(result.rows,currentFilters());
      if (!rows.length) return;
      try {
        download(`bom-coverage-${all?"all":"filtered"}-${date()}.csv`,coverageCsv(rows));
        setText("bom-coverage-export-message",`Exported ${rows.length.toLocaleString()} item rows.`);
      } catch(error) {setText("bom-coverage-export-message",error.message);}
    }

    function install(section) {
      if (section.dataset.coverageBound) return;
      section.dataset.coverageBound="1";
      section.innerHTML=`
        <div class="ops-note">Compare the Item Master to linked BOM records. Missing BOM means an assembly without a linked BOM. Inventory items, placeholders, P/SA/T sub-operation items and component-only assemblies with productive tasks and demand planning disabled are classified as No BOM Expected. Inactive items remain visible and can be filtered. Exact name matches to unlinked BOMs require review.</div>
        <div class="ops-toolbar">
          <input id="bom-coverage-search" class="grow" aria-label="Search BOM coverage" placeholder="Search item name, item ID, bill name or BOM ID">
          <select id="bom-coverage-dept" aria-label="WO Department"><option value="">All Departments</option></select>
          <select id="bom-coverage-type" aria-label="Item Type"><option value="">All Item Types</option></select>
          <select id="bom-coverage-item-status" aria-label="Item Status"><option value="">All Item Statuses</option></select>
          <select id="bom-coverage-active" aria-label="Active status"><option value="">All Active Statuses</option><option>Active</option><option>Inactive</option><option>Placeholder</option></select>
          <select id="bom-coverage-status" aria-label="BOM Status"><option value="">All BOM Statuses</option><option value="Missing BOM">Missing BOMs Only</option><option>Needs Review</option>${STATUS_ORDER.filter(s=>s!=="Missing BOM").map(s=>`<option>${s}</option>`).join("")}</select>
          <button id="bom-coverage-refresh" class="ghost" type="button">Refresh</button>
          <button id="bom-coverage-export-filtered" class="ghost" type="button" disabled>Export Filtered Coverage</button>
          <button id="bom-coverage-export-all" class="primary" type="button" disabled>Export All Coverage</button>
        </div>
        <div id="bom-coverage-summary" class="ops-note" role="status" aria-live="polite"></div>
        <div id="bom-coverage-orphaned" class="ops-note"></div>
        <div id="bom-coverage-export-message" class="ops-note" role="status"></div>
        <div id="bom-coverage-table" class="ops-table-wrap"></div>`;
      const changed=()=>{page=0;setText("bom-coverage-export-message","");render();};
      byId("bom-coverage-search").addEventListener("input",changed);
      ["bom-coverage-dept","bom-coverage-type","bom-coverage-item-status","bom-coverage-active","bom-coverage-status"].forEach(id=>byId(id).addEventListener("change",changed));
      byId("bom-coverage-refresh").addEventListener("click",()=>{setText("bom-coverage-export-message","");load();});
      byId("bom-coverage-export-filtered").addEventListener("click",()=>exportCoverage(false));
      byId("bom-coverage-export-all").addEventListener("click",()=>exportCoverage(true));
    }

    return {install, load, exportBoms};
  }

  window.TaskTrackerBomCoverage={create, fetchAll, fetchBoms, fetchItems, bomCsv, buildCoverage, filterRows, coverageCsv};
})();
