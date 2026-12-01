"use strict";

(() => {
  const config=window.TaskTrackerConfig,supabaseLib=window.supabase;
  if(!config||!supabaseLib)throw new Error("Task Tracker configuration failed to load.");
  const client=supabaseLib.createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
  const $=id=>document.getElementById(id),sessionKey=config.sessionStorageKey;
  let sessionToken=sessionStorage.getItem(sessionKey),sessionEmployee=null,setup=null,productiveOptions=null,activeView="EMPLOYEE",employeeOffset=0,productiveOffset=0,qaOffset=0,productiveSearchTimer=null,productiveRequestId=0;
  const pageSize=50;
  const esc=v=>String(v??"").replace(/[&<>'"]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[ch]));
  const min=v=>v===null||v===undefined?"—":`${Number(v).toFixed(2)} min`;
  const pct=v=>v===null||v===undefined?"—":`${Number(v).toFixed(2)}%`;
  const fmtDate=v=>v?new Date(`${v}T00:00:00`).toLocaleDateString():"—";
  const fmtDateTime=v=>{if(!v)return"—";const d=new Date(v);return Number.isNaN(d.getTime())?String(v):d.toLocaleString();};
  const todayIso=()=>new Date().toISOString().slice(0,10);
  const isAdmin=()=>setup?.viewer?.role==="Administrator";

  const style=document.createElement("style");
  style.textContent=`
    .history-summary-wide{display:block!important;padding:0!important;overflow:auto}.history-main-grid{display:grid;grid-template-columns:100px 120px minmax(180px,1.5fr) 120px 130px minmax(180px,1.4fr) 85px minmax(200px,1.5fr) 110px 110px minmax(180px,1.4fr) minmax(180px,1.4fr) 115px 115px 115px;min-width:1900px}.history-cell{padding:11px 10px;border-right:1px solid #e2e8f0;overflow:hidden}.history-cell:last-child{border-right:0}.history-cell .hlabel{display:block;font-size:10px;color:#64748b;text-transform:uppercase;font-weight:900;margin-bottom:5px}.history-cell .hvalue{font-size:12px;font-weight:700;white-space:normal;overflow-wrap:anywhere}.history-errors-stack>div{margin-bottom:3px}.history-errors-stack>div:last-child{margin-bottom:0}
    .qa-edit-history{font-size:12px;white-space:nowrap}.qa-history-errors>div{margin-bottom:4px}.qa-history-errors>div:last-child{margin-bottom:0}.qa-table .qa-person-col{white-space:nowrap}.qa-table .qa-comments-col{width:160px;max-width:180px;white-space:normal;overflow-wrap:anywhere}
    .productive-status{display:inline-flex;padding:4px 8px;border-radius:999px;font-size:10px;font-weight:900;background:#dbeafe;color:#1e40af}.productive-status.excluded{background:#fee2e2;color:#991b1b}.productive-status.returned{background:#ffedd5;color:#9a3412}.productive-status.paused{background:#fef3c7;color:#92400e}.productive-status.active{background:#dcfce7;color:#166534}.productive-return-action{white-space:nowrap;font-size:11px;padding:6px 8px}.history-return-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.68);display:grid;place-items:center;padding:20px;z-index:1250}.history-return-modal{width:min(560px,96vw);background:#fff;border:2px solid #64748b;border-radius:16px;padding:20px;box-shadow:0 24px 70px rgba(15,23,42,.35)}.history-return-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0}.history-return-grid>div{border:1px solid #dbe3ef;border-radius:9px;padding:9px;background:#f8fafc}.history-return-grid span{display:block;font-size:10px;font-weight:900;text-transform:uppercase;color:#64748b;margin-bottom:4px}.history-return-modal textarea{width:100%;min-height:90px;border:1px solid #94a3b8;border-radius:9px;padding:9px 10px;resize:vertical}.history-return-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:14px}.history-return-note{font-size:12px;color:#475569;background:#f8fafc;border:1px solid #dbe3ef;border-radius:9px;padding:10px;margin:10px 0}.manual-qa-badge{display:inline-flex;margin-top:5px;padding:4px 7px;border-radius:999px;background:#ede9fe;color:#5b21b6;font-size:10px;font-weight:900}.history-qa-excluded-note{margin-bottom:10px;padding:10px 12px;border:1px solid #fecaca;border-radius:9px;background:#fff1f2;color:#991b1b;font-size:12px;font-weight:800}
    .qa-history-backdrop{position:fixed;inset:0;background:rgba(15,23,42,.68);display:grid;place-items:center;padding:20px;z-index:1200}.qa-history-modal{width:min(900px,97vw);max-height:94vh;overflow:auto;background:#fff;border:2px solid #64748b;border-radius:16px;padding:20px}.qa-history-edit-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}.qa-history-edit-grid .full{grid-column:1/-1}.qa-history-edit-grid label{display:block;font-size:12px;font-weight:800;margin-bottom:5px}.qa-history-edit-grid input,.qa-history-edit-grid select,.qa-history-edit-grid textarea{width:100%;border:1px solid #94a3b8;border-radius:9px;padding:9px 10px;background:#fff}.qa-history-edit-grid textarea{min-height:90px}.qa-history-item-results{max-height:180px;overflow:auto;border:1px solid #cbd5e1;border-radius:9px;margin-top:6px}.qa-history-item-result{display:block;width:100%;border:0;border-bottom:1px solid #e2e8f0;background:#fff;padding:9px;text-align:left}.qa-history-error-groups{display:grid;gap:10px}.qa-history-error-group{border:1px solid #e2e8f0;border-radius:10px;padding:10px}.qa-history-error-row{display:grid;grid-template-columns:1fr 100px;gap:10px;align-items:center;padding:5px 0}.qa-history-edit-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}.qa-history-total{padding:10px 12px;border:1px solid #cbd5e1;border-radius:9px;background:#f8fafc;font-size:12px;font-weight:800}
    @media(max-width:760px){.qa-history-edit-grid{grid-template-columns:1fr}.qa-history-edit-grid .full{grid-column:auto}}
  `;
  document.head.appendChild(style);

  async function rpc(name,args={}){const {data,error}=await client.rpc(name,args);if(error)throw new Error(error.message||`${name} failed.`);return data;}
  function msg(text,type="info"){const el=$("message");el.textContent=text||"";el.dataset.type=type;el.hidden=!text;}
  async function listEmployees(){const rows=await rpc("list_login_employees");$("employee").innerHTML='<option value="">Select employee</option>'+ (rows||[]).map(r=>`<option value="${esc(r.employee_id)}">${esc(r.employee_name)}</option>`).join("");}
  async function restore(){if(!sessionToken)return false;try{const rows=await rpc("get_employee_session_context",{p_session_token:sessionToken});sessionEmployee=Array.isArray(rows)?rows[0]:rows;return!!sessionEmployee;}catch{sessionStorage.removeItem(sessionKey);sessionToken=null;return false;}}
  async function login(e){e.preventDefault();msg("Signing in...");const rows=await rpc("login_with_employee_pin",{p_employee_id:$("employee").value,p_pin:$("pin").value}),row=Array.isArray(rows)?rows[0]:rows;if(!row?.login_successful||!row.session_token){msg(row?.login_message||"Login failed.","error");return;}sessionToken=row.session_token;sessionStorage.setItem(sessionKey,sessionToken);sessionEmployee=row;$("pin").value="";await enter();}
  async function logout(){const token=sessionToken;sessionStorage.removeItem(sessionKey);sessionToken=null;sessionEmployee=null;if(token){try{await rpc("logout_employee_session",{p_session_token:token});}catch{}}$("app").hidden=true;$("login").hidden=false;msg("Signed out.");}
  async function enter(){setup=await rpc("get_history_workspace_options",{p_session_token:sessionToken});$("login").hidden=true;$("app").hidden=false;msg("");$("user-name").textContent=setup.viewer?.employee_name||sessionEmployee?.employee_name||"Employee";$("user-meta").textContent=[setup.viewer?.role,setup.viewer?.department].filter(Boolean).join(" · ");fillOptions();if(setup.viewer?.has_productive_history)await loadProductiveOptions();activeView=setup.viewer?.default_view||"EMPLOYEE";configureViewButtons();setDates();await showView(activeView,true);}
  function fillOptions(){const employees=setup.employee_options||[],builders=setup.builder_options||[],qas=setup.qa_rep_options||[];$("employee-filter").innerHTML=employees.map(r=>`<option value="${esc(r.employee_id)}">${esc([r.employee_name,r.department].filter(Boolean).join(" · "))}</option>`).join("");if(!setup.viewer?.is_management&&setup.viewer?.employee_id)$("employee-filter").value=setup.viewer.employee_id;$("builder-filter").innerHTML='<option value="">All Builders</option>'+builders.map(r=>`<option value="${esc(r.employee_id)}">${esc([r.employee_name,r.department].filter(Boolean).join(" · "))}</option>`).join("");$("qa-filter").innerHTML='<option value="">All QA Employees</option>'+qas.map(r=>`<option value="${esc(r.employee_id)}">${esc(r.employee_name)}</option>`).join("");$("employee-filter-wrap").hidden=!setup.viewer?.is_management;$("builder-filter-wrap").hidden=!setup.viewer?.is_management;$("qa-filter-wrap").hidden=!setup.viewer?.is_management;}
  function configureViewButtons(){const management=!!setup.viewer?.is_management,hasQa=!!setup.viewer?.has_qa_history,hasProductive=!!setup.viewer?.has_productive_history;$("view-switch").hidden=!(management||hasQa||hasProductive);$("productive-view-btn").hidden=!hasProductive;$("qa-view-btn").hidden=!hasQa;if(!management&&!hasQa&&!hasProductive)$("employee-view-btn").hidden=true;}
  function setDates(){const end=todayIso(),weekStart=new Date(),monthStart=new Date();weekStart.setDate(weekStart.getDate()-6);monthStart.setDate(monthStart.getDate()-30);const week=weekStart.toISOString().slice(0,10),month=monthStart.toISOString().slice(0,10);if($("employee-start"))$("employee-start").value=week;if($("productive-start"))$("productive-start").value=month;if($("qa-start"))$("qa-start").value=month;["employee-end","productive-end","qa-end"].forEach(id=>{if($(id))$(id).value=end;});}
  async function showView(view,reset=false){activeView=view;$("employee-view-btn").classList.toggle("active",view==="EMPLOYEE");$("productive-view-btn").classList.toggle("active",view==="PRODUCTIVE");$("qa-view-btn").classList.toggle("active",view==="QA");$("employee-history-view").hidden=view!=="EMPLOYEE";$("productive-history-view").hidden=view!=="PRODUCTIVE";$("qa-history-view").hidden=view!=="QA";$("page-subtitle").textContent=view==="EMPLOYEE"?"Employee job history with performance, QA findings, timing, and expandable session details.":view==="PRODUCTIVE"?"All Productive jobs, including active, paused, returned, Pending QA, completed, and administratively excluded records.":"Productive QA reviews by QA completion date.";if(reset){employeeOffset=0;productiveOffset=0;qaOffset=0;}if(view==="QA"&&setup.viewer?.is_management){$("qa-start").value=$("employee-start").value;$("qa-end").value=$("employee-end").value;$("builder-filter").value=$("employee-filter").value||"";}if(view==="EMPLOYEE")await loadEmployee();else if(view==="PRODUCTIVE")await loadProductive();else await loadQa();}

  function errorsStack(errors,cls="history-errors-stack"){return `<div class="${cls}">${(errors||[]).map(e=>`<div>${esc(e.error_name||"Error")} × ${esc(e.quantity??0)}</div>`).join("")||"—"}</div>`;}
  function productivity(job){if(job.task_type!=="Productive")return"N/A";if(job.qa_excluded_from_totals)return"Excluded";const actual=Number(job.actual_minutes),expected=Number(job.expected_minutes);return Number.isFinite(actual)&&actual>0&&Number.isFinite(expected)?pct(expected/actual*100):"—";}
  function employeeErrorRate(job){if(job.task_type!=="Productive")return"N/A";if(job.qa_excluded_from_totals)return"Excluded from QA";return job.qa?.reviewed_at?pct(job.qa.error_rate_percent):"Pending QA";}
  function cell(label,value,raw=false){return `<div class="history-cell"><span class="hlabel">${esc(label)}</span><div class="hvalue">${raw?value:esc(value)}</div></div>`;}
  function renderEmployee(data){const sum=data?.summary||{};$("emp-productivity").textContent=pct(sum.productivity_percent);$("emp-efficiency").textContent=pct(sum.efficiency_percent);$("emp-error").textContent=pct(sum.error_rate_percent);const jobs=data?.jobs||[],list=$("employee-list");if(!jobs.length)list.innerHTML='<div class="empty">No employee history found for this date range.</div>';else list.innerHTML=jobs.map(job=>{const productive=job.task_type==="Productive",variable=productive?(job.item_name||"—"):(job.non_productive_task||"—"),errors=job.qa?.errors||[],sessions=(job.sessions||[]).map(s=>{const gap=Number(s.time_between_tasks_minutes),hasGap=Number.isFinite(gap)&&gap>0,cls=hasGap?(s.gap_type==="WITHIN_JOB"?"gap-within":"gap-between"):"",gl=hasGap?`<span class="gap-label">${s.gap_type==="WITHIN_JOB"?"Within same job":"Between jobs"}</span>`:"";return `<tr><td>${fmtDate(s.business_date)}</td><td>${esc(s.start_time||"—")}</td><td>${esc(s.stop_time||"—")}</td><td>${esc(s.stop_reason||"—")}</td><td>${min(s.duration_minutes)}</td><td class="${cls}">${hasGap?min(gap):"—"}${gl}</td><td>${esc(s.comments||"—")}</td></tr>`;}).join("");const grid=[cell("Date",fmtDate(job.first_date)),cell("Task Type",job.task_type||"—"),cell("Variable Field",variable),cell("Job Type",productive?(job.job_type||"—"):"N/A"),cell("Work Order Number",productive?(job.work_order_number||"—"):"N/A"),cell("Item",productive?(job.item_name||"—"):"N/A"),cell("Quantity",productive?(job.assigned_quantity??"—"):"N/A"),cell("Comments",job.comments||"—"),cell("Productivity %",productivity(job)),cell("Error Rate %",employeeErrorRate(job)),cell("Errors",errorsStack(errors),true),cell("QA Comments",job.qa?.qa_comments||"—"),cell("Tracked Duration",min(job.actual_minutes)),cell("Within - Job Gap",min(job.within_job_gap_minutes)),cell("Next Task Gap",min(job.between_job_gap_minutes))].join("");return `<details class="history-card"><summary class="history-summary history-summary-wide"><div class="history-main-grid">${grid}</div></summary><div class="history-detail">${job.qa_excluded_from_totals?`<div class="history-qa-excluded-note">Voided from Pending QA / excluded from productive totals. Tracked time is retained. Reason: ${esc(job.qa_exclusion_reason||"—")} · By ${esc(job.qa_excluded_by||"—")} · ${esc(fmtDateTime(job.qa_excluded_at))}</div>`:""}<div class="table-wrap"><table><thead><tr><th>Date</th><th>Start Time</th><th>Stop Time</th><th>Stop Reason</th><th>Duration</th><th>Time Between Tasks</th><th>Comments</th></tr></thead><tbody>${sessions}</tbody></table></div></div></details>`;}).join("");renderPager("employee",data.total_count||0,employeeOffset);}
  async function loadEmployee(){const employeeId=setup.viewer?.is_management?$("employee-filter").value:setup.viewer?.employee_id;if(!employeeId){$("employee-list").innerHTML='<div class="empty">Select an employee.</div>';return;}$("employee-list").innerHTML='<div class="empty">Loading history...</div>';try{renderEmployee(await rpc("get_employee_history_timeline_page",{p_session_token:sessionToken,p_employee_id:employeeId,p_start_date:$("employee-start").value,p_end_date:$("employee-end").value,p_page_size:pageSize,p_page_offset:employeeOffset}));}catch(e){$("employee-list").innerHTML=`<div class="msg" data-type="error">${esc(e.message)}</div>`;}}

  async function loadProductiveOptions(){
    productiveOptions=await rpc("get_productive_history_options",{p_session_token:sessionToken});
    const employees=productiveOptions?.employees||[];
    const items=productiveOptions?.items||[];
    $("productive-employee-filter").innerHTML='<option value="">All Employees</option>'+employees.map(r=>`<option value="${esc(r.employee_id)}">${esc([r.employee_name,r.department].filter(Boolean).join(" · "))}</option>`).join("");
    $("productive-item-filter").innerHTML='<option value="">All Items</option>'+items.map(r=>`<option value="${esc(r.item_id)}">${esc(r.item_name)}${r.internal_id?" · "+esc(r.internal_id):""}</option>`).join("");
  }

  function canReturnFromProductiveHistory(row){
    return Boolean(
      setup?.viewer?.is_management
      && row?.entry_source!=="QA_MANUAL"
      && ["In Progress","Paused","Blocked"].includes(String(row?.job_status||""))
    );
  }

  function openReturnForReassignment(row){
    if(!canReturnFromProductiveHistory(row)) throw new Error("This Job is not eligible to be returned for reassignment.");
    const backdrop=document.createElement("div");
    backdrop.className="history-return-backdrop";
    const status=String(row.job_status||"");
    const behavior=status==="In Progress"
      ? "The employee's current active session will be stopped at the time you return the Job. No replacement session will be created."
      : "This Job will move directly to Returned. No Task Tracker session will be started, so no Tracker Minutes will be added.";
    backdrop.innerHTML=`<div class="history-return-modal">
      <h2 style="margin:0">Return for Reassignment</h2>
      <div class="history-return-note">${esc(behavior)}</div>
      <div class="history-return-grid">
        <div><span>Employee</span><strong>${esc(row.employee_name||"—")}</strong></div>
        <div><span>Current Status</span><strong>${esc(status||"—")}</strong></div>
        <div><span>Job #</span><strong>${esc(row.job_number||"—")}</strong></div>
        <div><span>Work Order</span><strong>${esc(row.work_order_number||"—")}</strong></div>
        <div style="grid-column:1/-1"><span>Item</span><strong>${esc(row.item_name||"—")}</strong></div>
      </div>
      <label style="display:block;font-size:12px;font-weight:800;margin-bottom:5px">Comment <span style="font-weight:500;color:#64748b">(recommended)</span></label>
      <textarea id="history-return-comments" placeholder="Why is this Job being returned for reassignment?"></textarea>
      <div id="history-return-message" class="msg" hidden></div>
      <div class="history-return-actions">
        <button type="button" class="ghost" id="history-return-cancel">Cancel</button>
        <button type="button" class="primary" id="history-return-confirm">Return Job</button>
      </div>
    </div>`;
    document.body.appendChild(backdrop);
    const modal=backdrop.querySelector(".history-return-modal");
    const cancel=modal.querySelector("#history-return-cancel");
    const confirmButton=modal.querySelector("#history-return-confirm");
    const comments=modal.querySelector("#history-return-comments");
    const message=modal.querySelector("#history-return-message");
    const close=()=>backdrop.remove();
    cancel.onclick=close;
    backdrop.addEventListener("click",(event)=>{if(event.target===backdrop)close();});
    confirmButton.onclick=async()=>{
      if(!window.confirm(`Return Job #${row.job_number} for reassignment?\n\nAssigned employee: ${row.employee_name}\nCurrent status: ${row.job_status}`)) return;
      confirmButton.disabled=true;
      cancel.disabled=true;
      message.hidden=true;
      try{
        const result=await rpc("return_history_job_for_reassignment",{
          p_session_token:sessionToken,
          p_job_id:row.job_id,
          p_comments:comments.value.trim()||null
        });
        close();
        msg(`Job #${result?.job_number||row.job_number} returned for reassignment by ${result?.performed_by_name||setup?.viewer?.employee_name||"management"}.`,"success");
        await loadProductive();
      }catch(error){
        message.textContent=error.message||String(error);
        message.dataset.type="error";
        message.hidden=false;
        confirmButton.disabled=false;
        cancel.disabled=false;
      }
    };
  }

  function renderProductive(data){
    const rows=data?.records||[];
    const showActions=Boolean(setup?.viewer?.is_management);
    const body=rows.map(r=>{
      const excluded=!!r.qa_excluded_from_totals;
      const statusText=r.qa_status||r.job_status||"—";
      const statusKey=String(r.job_status||"").toUpperCase();
      const statusClass=excluded?"excluded":statusKey==="RETURNED"?"returned":statusKey==="PAUSED"?"paused":statusKey==="IN PROGRESS"?"active":"";
      const status=`<span class="productive-status ${statusClass}">${esc(excluded?"Voided from Pending QA":statusText)}</span>`;
      const exclusion=excluded
        ? `<div style="margin-top:4px;color:#991b1b;font-size:10px;font-weight:800">Reason: ${esc(r.qa_exclusion_reason||"—")} · By ${esc(r.qa_excluded_by||"—")} · ${esc(fmtDateTime(r.qa_excluded_at))}</div>`
        : "";
      const workedBy=String(r.worked_by_names||"").trim();
      const workerNote=workedBy&&workedBy!==String(r.employee_name||"").trim()
        ? `<div class="subtle">Worked by: ${esc(workedBy)}</div>`
        : "";
      const productivityText=excluded?"Excluded":r.is_completed?pct(r.productivity_percent):"—";
      const expectedText=excluded?"Excluded":min(r.expected_minutes);
      const manualQa=r.entry_source==="QA_MANUAL"?'<div><span class="manual-qa-badge">Manual QA Entry</span></div>':"";
      const action=showActions
        ? `<td class="history-productive-action-cell">${canReturnFromProductiveHistory(r)?`<button type="button" class="ghost productive-return-action" data-return-job-id="${esc(r.job_id)}">Return for Reassignment</button>`:"—"}</td>`
        : "";
      return `<tr data-productive-job-id="${esc(r.job_id)}" data-entry-source="${esc(r.entry_source||"")}"><td>${fmtDate(r.activity_date)}<div class="subtle">${r.is_completed?"Completed":"Latest activity"}</div></td><td><strong>${esc(r.employee_name||"—")}</strong><div class="subtle">${esc(r.department||"")}</div>${manualQa}${workerNote}</td><td>${esc(r.job_number||"—")}</td><td><strong>${esc(r.item_name||"—")}</strong><div class="subtle">${esc(r.internal_id||"")}</div></td><td>${esc(r.work_order_number||"—")}</td><td>${esc(r.job_type||"—")}</td><td>${esc(r.assigned_quantity??"—")}</td><td>${min(r.actual_minutes)}</td><td>${expectedText}</td><td>${productivityText}</td><td>${status}${exclusion}</td><td style="white-space:normal;min-width:180px">${esc(r.comments||"—")}</td>${action}</tr>`;
    }).join("");
    const actionHead=showActions?"<th>Actions</th>":"";
    const columnCount=showActions?13:12;
    $("productive-table").innerHTML=`<div class="table-wrap"><table><thead><tr><th>Activity Date</th><th>Employee</th><th>Job #</th><th>Item</th><th>Work Order</th><th>Job Type</th><th>Qty</th><th>Tracked Time</th><th>Expected</th><th>Productivity</th><th>Status</th><th>Comments</th>${actionHead}</tr></thead><tbody>${body||`<tr><td colspan="${columnCount}" class="empty">No Productive jobs match these filters.</td></tr>`}</tbody></table></div>`;
    if(showActions){
      $("productive-table").querySelectorAll("[data-return-job-id]").forEach((button)=>{
        button.addEventListener("click",()=>{
          const row=rows.find((candidate)=>String(candidate.job_id)===String(button.dataset.returnJobId));
          if(row) openReturnForReassignment(row);
        });
      });
    }
    renderPager("productive",data?.total_count||0,productiveOffset);
  }

  async function loadProductive(){
    if(!setup.viewer?.has_productive_history)return;
    const requestId=++productiveRequestId;
    $("productive-table").innerHTML='<div class="empty">Loading Productive history...</div>';
    try{
      const data=await rpc("get_productive_history_page",{
        p_session_token:sessionToken,
        p_employee_id:$("productive-employee-filter").value||null,
        p_item_id:$("productive-item-filter").value||null,
        p_start_date:$("productive-start").value,
        p_end_date:$("productive-end").value,
        p_search_text:$("productive-search").value.trim()||null,
        p_page_size:pageSize,
        p_page_offset:productiveOffset
      });
      if(requestId!==productiveRequestId)return;
      renderProductive(data);
    }catch(e){
      if(requestId!==productiveRequestId)return;
      $("productive-table").innerHTML=`<div class="msg" data-type="error">${esc(e.message)}</div>`;
    }
  }

  function scheduleProductiveQuickSearch(){
    window.clearTimeout(productiveSearchTimer);
    productiveSearchTimer=window.setTimeout(()=>{
      productiveOffset=0;
      loadProductive();
    },250);
  }


  function renderQa(data){const rows=data?.records||[],admin=isAdmin(),body=rows.map((r,i)=>`<tr><td>${fmtDate(r.review_date)}</td><td class="qa-person-col">${esc(r.builder_name||"—")}</td><td class="qa-person-col">${esc(r.qa_rep||"—")}</td><td>${esc(r.job_type||"—")}</td><td>${esc(r.work_order_number||"—")}</td><td>${esc(r.item_name||"—")}</td><td>${esc(r.assigned_quantity??r.quantity_reviewed??"—")}</td><td>${esc(r.quantity_passed??0)}</td><td>${esc(r.quantity_rejected??0)}</td><td>${errorsStack(r.errors,"qa-history-errors")}</td><td class="qa-comments-col">${esc(r.qa_comments||"—")}</td>${admin?`<td><button type="button" class="ghost qa-edit-history" data-index="${i}">Edit</button></td>`:""}</tr>`).join("");$("qa-table").innerHTML=`<div class="table-wrap"><table class="qa-table"><thead><tr><th>Date</th><th>Builder</th><th>QA Employee</th><th>Job Type</th><th>Work Order Number</th><th>Item</th><th>Quantity</th><th>Passed</th><th>Rejected</th><th>Errors</th><th class="qa-comments-col">QA Comments</th>${admin?"<th>Admin</th>":""}</tr></thead><tbody>${body||`<tr><td colspan="${admin?12:11}" class="empty">No QA history found for this date range.</td></tr>`}</tbody></table></div>`;if(admin)$("qa-table").querySelectorAll(".qa-edit-history").forEach(b=>b.onclick=()=>openQaEditor(rows[Number(b.dataset.index)]).catch(e=>msg(e.message,"error")));renderPager("qa",data.total_count||0,qaOffset);}
  async function loadQa(){$("qa-table").innerHTML='<div class="empty">Loading QA history...</div>';try{renderQa(await rpc("get_qa_history_page",{p_session_token:sessionToken,p_start_date:$("qa-start").value,p_end_date:$("qa-end").value,p_builder_employee_id:setup.viewer?.is_management?($("builder-filter").value||null):null,p_qa_employee_id:setup.viewer?.is_management?($("qa-filter").value||null):null,p_page_size:pageSize,p_page_offset:qaOffset}));}catch(e){$("qa-table").innerHTML=`<div class="msg" data-type="error">${esc(e.message)}</div>`;}}

  async function openQaEditor(row){if(!isAdmin())throw new Error("Administrator access is required.");const options=await rpc("get_qa_review_options",{p_session_token:sessionToken});let selectedItem=row.item_id?{item_id:row.item_id,item_name:row.item_name}:null,searchTimer=null;const currentErrors=new Map((row.errors||[]).map(e=>[e.error_type_id,Number(e.quantity)||0]));const backdrop=document.createElement("div");backdrop.className="qa-history-backdrop";const errorGroups=(options?.error_categories||[]).map(cat=>`<div class="qa-history-error-group"><strong>${esc(cat.category_name)}</strong>${(cat.error_types||[]).map(t=>`<div class="qa-history-error-row"><label>${esc(t.error_name)}</label><input type="number" min="0" step="1" data-error-type-id="${esc(t.error_type_id)}" value="${currentErrors.get(t.error_type_id)||""}"></div>`).join("")}</div>`).join("");backdrop.innerHTML=`<div class="qa-history-modal"><h2 style="margin-top:0">Edit QA History · Job #${esc(row.job_number||"")}</h2><div class="muted" style="margin-bottom:14px">Administrator correction. Builder, QA completion date, and Task Type remain historical identity fields. All changes require a reason and are audited.</div><div class="qa-history-edit-grid"><div class="full"><label>Correction Reason</label><input id="qh-reason" placeholder="Required"></div><div><label>Builder</label><input value="${esc(row.builder_name||"")}" readonly></div><div><label>QA Completion Date</label><input value="${esc(fmtDate(row.review_date))}" readonly></div><div><label>Job Type</label><select id="qh-job-type">${["Build Line","Solid Keys","Aftermarket","New In Bag"].map(x=>`<option value="${x}" ${x===row.job_type?"selected":""}>${x}</option>`).join("")}</select></div><div><label>Work Order Number</label><input id="qh-wo" value="${esc(row.work_order_number||"")}"></div><div class="full"><label>Item Search</label><input id="qh-item-search" value="${esc(row.item_name||"")}"><div id="qh-item-results" class="qa-history-item-results" hidden></div><div id="qh-selected-item" class="muted" style="margin-top:5px">Selected: ${esc(row.item_name||"—")}</div></div><div><label>Quantity</label><input id="qh-qty" type="number" min="0.01" step="0.01" value="${esc(row.assigned_quantity??row.quantity_reviewed??"")}"></div><div class="qa-history-total" id="qh-total"></div><div><label>Passed</label><input id="qh-pass" type="number" min="0" step="1" value="${esc(row.quantity_passed??0)}"></div><div><label>Rejected</label><input id="qh-reject" type="number" min="0" step="1" value="${esc(row.quantity_rejected??0)}"></div><div class="full"><label>Error Details</label><div class="qa-history-error-groups">${errorGroups||"No active error types."}</div></div><div class="full"><label>QA Comments</label><textarea id="qh-comments">${esc(row.qa_comments||"")}</textarea></div></div><div id="qh-message" class="msg" hidden></div><div class="qa-history-edit-actions"><button type="button" id="qh-cancel" class="ghost">Cancel</button><button type="button" id="qh-save" class="primary">Save Correction</button></div></div>`;document.body.appendChild(backdrop);const modal=backdrop.querySelector(".qa-history-modal"),q=id=>modal.querySelector(`#${id}`),num=id=>Number(q(id).value)||0;
    function updateTotal(){const qty=num("qh-qty"),total=num("qh-pass")+num("qh-reject"),ok=Math.abs(qty-total)<.000001;q("qh-total").textContent=`Passed + Rejected: ${total} of ${qty}${ok?" ✓":" — must match Quantity"}`;q("qh-total").style.background=ok?"#ecfdf5":"#fff7ed";q("qh-total").style.color=ok?"#166534":"#9a3412";return ok;}
    q("qh-cancel").onclick=()=>backdrop.remove();[q("qh-qty"),q("qh-pass"),q("qh-reject")].forEach(el=>el.addEventListener("input",updateTotal));updateTotal();
    q("qh-item-search").oninput=()=>{selectedItem=null;q("qh-selected-item").textContent="Select an item from the search results before saving.";clearTimeout(searchTimer);searchTimer=setTimeout(async()=>{const term=q("qh-item-search").value.trim();if(!term)return;try{const rows=await rpc("search_qa_items",{p_session_token:sessionToken,p_search_text:term,p_result_limit:30}),box=q("qh-item-results");box.hidden=false;box.innerHTML=(rows||[]).map(i=>`<button type="button" class="qa-history-item-result" data-id="${esc(i.item_id)}" data-name="${esc(i.item_name)}"><strong>${esc(i.item_name)}</strong><div class="muted">${esc(i.internal_id||"")}${i.make?` · ${esc(i.make)}`:""}</div></button>`).join("")||'<div class="muted" style="padding:9px">No items found.</div>';box.querySelectorAll("button").forEach(b=>b.onclick=()=>{selectedItem={item_id:b.dataset.id,item_name:b.dataset.name};q("qh-selected-item").textContent=`Selected: ${selectedItem.item_name}`;box.hidden=true;});}catch(e){const m=q("qh-message");m.textContent=e.message;m.dataset.type="error";m.hidden=false;}},250);};
    q("qh-save").onclick=async()=>{const m=q("qh-message"),reason=q("qh-reason").value.trim();if(!reason){m.textContent="A correction reason is required.";m.dataset.type="error";m.hidden=false;return;}if(!selectedItem?.item_id){m.textContent="Select a listed Item.";m.dataset.type="error";m.hidden=false;return;}if(!updateTotal()){m.textContent="Passed plus Rejected must equal Quantity.";m.dataset.type="error";m.hidden=false;return;}const errors=[...modal.querySelectorAll("input[data-error-type-id]")].map(i=>({error_type_id:i.dataset.errorTypeId,quantity:Number(i.value)||0})).filter(e=>e.quantity>0),save=q("qh-save");save.disabled=true;save.textContent="Saving...";try{await rpc("admin_edit_qa_history_review",{p_session_token:sessionToken,p_qa_review_id:row.qa_review_id,p_correction_reason:reason,p_item_id:selectedItem.item_id,p_assigned_quantity:num("qh-qty"),p_work_order_number:q("qh-wo").value,p_job_type:q("qh-job-type").value,p_quantity_passed:num("qh-pass"),p_quantity_rejected:num("qh-reject"),p_error_entries:errors,p_qa_comments:q("qh-comments").value.trim()||null});backdrop.remove();msg("QA History correction saved and audited.","success");await loadQa();}catch(e){m.textContent=e.message;m.dataset.type="error";m.hidden=false;save.disabled=false;save.textContent="Save Correction";}};
  }

  function renderPager(prefix,total,offset){const from=total?offset+1:0,to=Math.min(offset+pageSize,total);$(`${prefix}-page-info`).textContent=`Showing ${from}–${to} of ${total}`;$(`${prefix}-prev`).disabled=offset<=0;$(`${prefix}-next`).disabled=offset+pageSize>=total;}
  $("login-form").addEventListener("submit",e=>login(e).catch(x=>msg(x.message,"error")));$("sign-out").addEventListener("click",()=>logout().catch(()=>{}));$("employee-view-btn").addEventListener("click",()=>showView("EMPLOYEE",true));$("productive-view-btn").addEventListener("click",()=>showView("PRODUCTIVE",true));$("qa-view-btn").addEventListener("click",()=>showView("QA",true));$("employee-load").addEventListener("click",()=>{employeeOffset=0;qaOffset=0;if($("qa-start"))$("qa-start").value=$("employee-start").value;if($("qa-end"))$("qa-end").value=$("employee-end").value;if(setup.viewer?.is_management&&$("builder-filter"))$("builder-filter").value=$("employee-filter").value||"";Promise.all([loadEmployee(),loadQa()]);});$("productive-load").addEventListener("click",()=>{productiveOffset=0;loadProductive();});$("productive-search").addEventListener("input",scheduleProductiveQuickSearch);$("productive-search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();window.clearTimeout(productiveSearchTimer);productiveOffset=0;loadProductive();}});$("qa-load").addEventListener("click",()=>{qaOffset=0;loadQa();});$("employee-prev").addEventListener("click",()=>{employeeOffset=Math.max(0,employeeOffset-pageSize);loadEmployee();});$("employee-next").addEventListener("click",()=>{employeeOffset+=pageSize;loadEmployee();});$("productive-prev").addEventListener("click",()=>{productiveOffset=Math.max(0,productiveOffset-pageSize);loadProductive();});$("productive-next").addEventListener("click",()=>{productiveOffset+=pageSize;loadProductive();});$("qa-prev").addEventListener("click",()=>{qaOffset=Math.max(0,qaOffset-pageSize);loadQa();});$("qa-next").addEventListener("click",()=>{qaOffset+=pageSize;loadQa();});
  async function init(){try{await listEmployees();if(await restore())await enter();}catch(e){msg(e.message,"error");}}init();
})();