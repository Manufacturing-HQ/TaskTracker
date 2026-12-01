"use strict";

(() => {
  const config=window.TaskTrackerConfig;
  const supabaseLib=window.supabase;
  if(!config||!supabaseLib) throw new Error("Task Tracker configuration failed to load.");

  const client=supabaseLib.createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
  const $=(id)=>document.getElementById(id);
  const sessionKey=config.sessionStorageKey;
  let sessionToken=sessionStorage.getItem(sessionKey);
  let sessionEmployee=null;
  let setupEmployees=[];
  let setupSupervisors=[];

  const esc=(value)=>String(value??"").replace(/[&<>"']/g,(ch)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  const roleOf=(row)=>row?.employee_role||row?.role||"";
  function easternDate(){
    const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
    const map=Object.fromEntries(parts.map((part)=>[part.type,part.value]));
    return `${map.year}-${map.month}-${map.day}`;
  }
  function previousBusinessDate(){
    const today=easternDate();
    const date=new Date(today+"T12:00:00");
    date.setDate(date.getDate()-1);
    while([0,6].includes(date.getDay())) date.setDate(date.getDate()-1);
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  }

  async function rpc(name,args={}){
    const {data,error}=await client.rpc(name,args);
    if(error) throw new Error(error.message||`${name} failed.`);
    return data;
  }

  function setMessage(text,type="info"){
    const el=$("page-message");
    el.textContent=text||"";
    el.dataset.type=type;
    el.hidden=!text;
  }

  function setLoginMessage(text,type="info"){
    const el=$("login-message");
    el.textContent=text||"";
    el.dataset.type=type;
    el.hidden=!text;
  }

  async function listEmployees(){
    const rows=await rpc("list_login_employees");
    $("employee-login").innerHTML='<option value="">Select employee</option>'+ (rows||[]).map((row)=>`<option value="${esc(row.employee_id)}">${esc(row.employee_name)}</option>`).join("");
  }

  async function restore(){
    if(!sessionToken) return false;
    try{
      const rows=await rpc("get_employee_session_context",{p_session_token:sessionToken});
      const row=Array.isArray(rows)?rows[0]:rows;
      if(!row||roleOf(row)!=="Administrator") return false;
      sessionEmployee=row;
      return true;
    }catch{
      sessionStorage.removeItem(sessionKey);
      sessionToken=null;
      return false;
    }
  }

  async function login(event){
    event.preventDefault();
    setLoginMessage("Signing in...");
    const rows=await rpc("login_with_employee_pin",{p_employee_id:$("employee-login").value,p_pin:$("pin").value});
    const row=Array.isArray(rows)?rows[0]:rows;
    if(!row?.login_successful||!row.session_token){
      setLoginMessage(row?.login_message||"Login failed.","error");
      return;
    }
    if(roleOf(row)!=="Administrator"){
      try{await rpc("logout_employee_session",{p_session_token:row.session_token});}catch{}
      setLoginMessage("Task Tracker Audit History is available to Administrators only.","error");
      return;
    }
    sessionToken=row.session_token;
    sessionStorage.setItem(sessionKey,sessionToken);
    sessionEmployee=row;
    $("pin").value="";
    await enter();
  }

  async function signOut(){
    const token=sessionToken;
    sessionStorage.removeItem(sessionKey);
    sessionToken=null;
    sessionEmployee=null;
    if(token){try{await rpc("logout_employee_session",{p_session_token:token});}catch{}}
    window.location.replace("index.html");
  }

  function setDefaultDates(){
    if($("end-date").value&&$("start-date").value) return;
    const end=previousBusinessDate();
    const date=new Date(end+"T12:00:00");
    date.setDate(date.getDate()-29);
    const start=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
    $("start-date").value=start;
    $("end-date").value=end;
    $("end-date").max=end;
  }

  function renderSupervisorOptions(){
    const current=$("supervisor-filter").value;
    $("supervisor-filter").innerHTML='<option value="">All Supervisors</option>'+setupSupervisors.map((row)=>`<option value="${esc(row.supervisor_id)}">${esc(row.supervisor_name)}${row.department?" · "+esc(row.department):""}</option>`).join("");
    if(current&&[...$("supervisor-filter").options].some((o)=>o.value===current)) $("supervisor-filter").value=current;
  }

  function renderEmployeeOptions(){
    const supervisorId=$("supervisor-filter").value;
    const current=$("employee-filter").value;
    const rows=setupEmployees.filter((row)=>!supervisorId||String(row.supervisor_id||"")===String(supervisorId));
    $("employee-filter").innerHTML='<option value="">All Employees</option>'+rows.map((row)=>`<option value="${esc(row.employee_id)}">${esc(row.employee_name)}${row.department?" · "+esc(row.department):""}</option>`).join("");
    if(current&&rows.some((row)=>String(row.employee_id)===String(current))) $("employee-filter").value=current;
  }

  function statusHtml(row){
    if(row.status_code==="PENDING") return '<span class="status-pill status-pending">Pending</span>';
    if(row.status_code==="NO_ISSUES") return '<span class="status-pill status-good">No Issues Found</span>';
    if(row.status_code==="NO_WORK") return '<span class="status-pill status-nowork">No Work / Not Scheduled</span>';
    const findings=Array.isArray(row.findings)?row.findings:[];
    if(findings.length) return '<div class="finding-list">'+findings.map((finding)=>`<span class="finding-pill">${esc(finding.display_name)}</span>`).join("")+'</div>';
    return '<span class="finding-pill">Issues Found</span>';
  }

  function formatDate(value){
    if(!value) return "—";
    const d=new Date(value+"T00:00:00");
    return Number.isNaN(d.getTime())?String(value):d.toLocaleDateString();
  }

  function formatDateTime(value){
    if(!value) return "—";
    const d=new Date(value);
    return Number.isNaN(d.getTime())?String(value):d.toLocaleString();
  }

  function renderRows(rows){
    const body=$("history-body");
    if(!rows.length){
      body.innerHTML='<tr><td colspan="6" class="empty">No audit history matches the selected filters.</td></tr>';
      return;
    }
    body.innerHTML=rows.map((row)=>`<tr>
      <td><strong>${esc(formatDate(row.business_date))}</strong></td>
      <td><strong>${esc(row.employee_name||"—")}</strong><span class="subtle">${esc(row.department||"")}</span></td>
      <td>${esc(row.supervisor_name||"Unassigned")}</td>
      <td>${statusHtml(row)}</td>
      <td>${esc(row.reviewed_by_name||"—")}</td>
      <td>${esc(formatDateTime(row.submitted_at))}</td>
    </tr>`).join("");
  }

  function renderCounts(rows){
    const counts={PENDING:0,NO_ISSUES:0,ISSUES_FOUND:0,NO_WORK:0};
    rows.forEach((row)=>{if(Object.prototype.hasOwnProperty.call(counts,row.status_code)) counts[row.status_code]+=1;});
    $("count-pending").textContent=counts.PENDING;
    $("count-good").textContent=counts.NO_ISSUES;
    $("count-issues").textContent=counts.ISSUES_FOUND;
    $("count-nowork").textContent=counts.NO_WORK;
  }

  async function loadHistory(){
    setMessage("");
    const start=$("start-date").value;
    const end=$("end-date").value;
    if(!start||!end) throw new Error("Select a start date and end date.");
    $("results-line").textContent="Loading audit history...";
    $("history-body").innerHTML='<tr><td colspan="6" class="empty">Loading...</td></tr>';

    const data=await rpc("get_task_tracker_audit_history_admin",{
      p_session_token:sessionToken,
      p_start_date:start,
      p_end_date:end,
      p_supervisor_id:$("supervisor-filter").value||null,
      p_employee_id:$("employee-filter").value||null,
      p_status:$("status-filter").value||null
    });

    setupSupervisors=Array.isArray(data?.supervisors)?data.supervisors:[];
    setupEmployees=Array.isArray(data?.employees)?data.employees:[];
    const rows=Array.isArray(data?.rows)?data.rows:[];

    renderSupervisorOptions();
    renderEmployeeOptions();
    renderCounts(rows);
    renderRows(rows);
    $("results-line").textContent=`${rows.length} employee-day record${rows.length===1?"":"s"} · ${formatDate(start)} through ${formatDate(end)}`;
  }

  async function enter(){
    $("login").hidden=true;
    $("app").hidden=false;
    $("user-name").textContent=sessionEmployee.employee_name||sessionEmployee.name||"Administrator";
    $("user-meta").textContent=[roleOf(sessionEmployee),sessionEmployee.department].filter(Boolean).join(" · ");
    setDefaultDates();
    await loadHistory();
  }

  async function init(){
    try{
      await listEmployees();
      if(await restore()) await enter();
    }catch(error){
      setLoginMessage(error.message||String(error),"error");
    }
  }

  $("login-form").addEventListener("submit",(event)=>login(event).catch((error)=>setLoginMessage(error.message||String(error),"error")));
  $("sign-out").addEventListener("click",()=>signOut().catch(()=>window.location.replace("index.html")));
  $("load").addEventListener("click",()=>loadHistory().catch((error)=>setMessage(error.message||String(error),"error")));
  $("supervisor-filter").addEventListener("change",()=>{
    renderEmployeeOptions();
    loadHistory().catch((error)=>setMessage(error.message||String(error),"error"));
  });
  $("employee-filter").addEventListener("change",()=>loadHistory().catch((error)=>setMessage(error.message||String(error),"error")));
  $("status-filter").addEventListener("change",()=>loadHistory().catch((error)=>setMessage(error.message||String(error),"error")));

  init();
})();