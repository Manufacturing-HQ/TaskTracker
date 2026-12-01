"use strict";

(() => {
  const config=window.TaskTrackerConfig;
  const supabaseLib=window.supabase;
  const csv=window.TaskTrackerCsv;
  if(!config||!supabaseLib) throw new Error("Task Tracker configuration failed to load.");

  const client=supabaseLib.createClient(config.supabaseUrl,config.supabasePublishableKey,{
    auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}
  });
  const $=(id)=>document.getElementById(id);
  const token=sessionStorage.getItem(config.sessionStorageKey);

  let bootstrap=null;
  let items=[];
  let itemMap=new Map();
  let rows=[];
  let queue=[];
  let draftKey=null;
  let allowNextUnload=false;
  const DRAFT_VERSION=1;

  function esc(value){
    return String(value??"")
      .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
      .replaceAll('"',"&quot;").replaceAll("'","&#039;");
  }

  function num(value){
    const n=Number(value||0);
    return Number.isFinite(n)?n.toLocaleString("en-US",{maximumFractionDigits:2}):String(value||0);
  }

  function dateText(value){
    if(!value) return "—";
    const d=new Date(String(value).length===10?value+"T12:00:00":value);
    return Number.isNaN(d.getTime())?String(value):d.toLocaleDateString("en-US");
  }

  async function rpc(name,args={}){
    const {data,error}=await client.rpc(name,args);
    if(error) throw new Error(error.message||(name+" failed."));
    return data;
  }

  function setMessage(text,type="info"){
    const el=$("message");
    el.textContent=text||"";
    el.dataset.type=type;
    el.hidden=!text;
  }

  function showError(error){
    setMessage(error?.message||String(error),"error");
    window.scrollTo({top:0,behavior:"smooth"});
  }

  function isComponentMatchJobType(jobType){
    const value=String(jobType||"").trim().toLowerCase();
    return value==="priority standard"||value==="nib"||value==="new in bag"||value==="aftermarket";
  }

  function rowHasUserWork(row){
    if(!row) return false;
    const item=String(row.item_name||"").trim();
    const qty=String(row.quantity??"").trim();
    const dept=String(row.priority_department||"").trim();
    const memo=String(row.work_order_memo||"").trim();
    const expectedMemo=memoForJobType(row.work_order_job_type);
    return Boolean(item||qty||dept||(memo&&memo!==expectedMemo));
  }

  function hasUnsubmittedWork(){
    return rows.some(rowHasUserWork);
  }

  function setDraftStatus(text,saved=false){
    const el=$("draft-status");
    if(!el) return;
    el.textContent=text;
    el.classList.toggle("saved",Boolean(saved));
  }

  function clearDraft(){
    if(draftKey){
      try{localStorage.removeItem(draftKey);}catch{}
    }
    setDraftStatus("Draft autosave ready",false);
  }

  function saveDraft(){
    if(!draftKey) return;
    if(!hasUnsubmittedWork()){
      clearDraft();
      return;
    }
    try{
      const payload={
        version:DRAFT_VERSION,
        saved_at:new Date().toISOString(),
        defaults:{
          work_order_type:$("default-wo-type")?.value||"Production",
          work_order_job_type:$("default-job-type")?.value||"Build Line"
        },
        rows:rows.map((row)=>({
          item_name:String(row.item_name||""),
          matched_from_component:String(row.matched_from_component||""),
          quantity:String(row.quantity??""),
          work_order_type:String(row.work_order_type||"Production"),
          work_order_job_type:String(row.work_order_job_type||""),
          priority_department:String(row.priority_department||""),
          work_order_memo:String(row.work_order_memo||"")
        }))
      };
      localStorage.setItem(draftKey,JSON.stringify(payload));
      setDraftStatus("Draft saved "+new Date().toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"}),true);
    }catch(error){
      console.warn("Stage Work Orders draft save failed:",error);
      setDraftStatus("Draft could not be saved",false);
    }
  }

  function restoreDraft(){
    if(!draftKey) return false;
    let saved;
    try{
      const raw=localStorage.getItem(draftKey);
      if(!raw) return false;
      saved=JSON.parse(raw);
    }catch(error){
      console.warn("Stage Work Orders draft restore failed:",error);
      clearDraft();
      return false;
    }
    if(saved?.version!==DRAFT_VERSION||!Array.isArray(saved.rows)){
      clearDraft();
      return false;
    }

    const jobTypes=Array.isArray(bootstrap?.job_types)?bootstrap.job_types:[];
    const priorityDepartments=Array.isArray(bootstrap?.priority_departments)?bootstrap.priority_departments:[];
    const defaultJobType=jobTypes.includes(saved?.defaults?.work_order_job_type)
      ? saved.defaults.work_order_job_type
      : ($("default-job-type")?.value||jobTypes[0]||"Build Line");
    const defaultWoType=["Production","Priority"].includes(saved?.defaults?.work_order_type)
      ? saved.defaults.work_order_type
      : "Production";

    if($("default-wo-type")) $("default-wo-type").value=defaultWoType;
    if($("default-job-type")&&jobTypes.includes(defaultJobType)) $("default-job-type").value=defaultJobType;

    rows=saved.rows.map((row)=>{
      const jobType=jobTypes.includes(row?.work_order_job_type)?row.work_order_job_type:defaultJobType;
      return {
        item_name:String(row?.item_name||""),
        matched_from_component:String(row?.matched_from_component||""),
        quantity:String(row?.quantity??""),
        work_order_type:["Production","Priority"].includes(row?.work_order_type)?row.work_order_type:defaultWoType,
        work_order_job_type:jobType,
        priority_department:priorityDepartments.includes(row?.priority_department)?row.priority_department:"",
        work_order_memo:String(row?.work_order_memo||memoForJobType(jobType))
      };
    });

    if(!rows.length) rows=[emptyRow()];
    if(!hasUnsubmittedWork()){
      clearDraft();
      return false;
    }

    const savedAt=saved.saved_at?new Date(saved.saved_at):null;
    const savedLabel=savedAt&&!Number.isNaN(savedAt.getTime())
      ? savedAt.toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"})
      : "earlier";
    setDraftStatus("Draft restored from "+savedLabel,true);
    return true;
  }

  function resolveItemInput(name,jobType){
    const raw=String(name||"").trim();
    if(!raw) return null;

    if(isComponentMatchJobType(jobType)&&/^u/i.test(raw)){
      const finishedName=raw.slice(1).trim();
      const finished=itemMap.get(finishedName.toLowerCase())||null;
      if(finished){
        return {item:finished,matched_from_component:raw};
      }
    }

    const exact=itemMap.get(raw.toLowerCase())||null;
    return exact?{item:exact,matched_from_component:null}:null;
  }

  function applyItemInputResolution(row,input,tr){
    const raw=String(input.value||"").trim();
    row.item_name=input.value;
    row.matched_from_component="";

    const resolved=resolveItemInput(raw,row.work_order_job_type);
    if(resolved?.matched_from_component){
      row.item_name=resolved.item.item_name;
      row.matched_from_component=resolved.matched_from_component;
      input.value=resolved.item.item_name;
    }

    const note=tr.querySelector(".item-match-note");
    if(note){
      note.hidden=!row.matched_from_component;
      note.textContent=row.matched_from_component
        ?"Matched from component: "+row.matched_from_component
        :"";
    }
  }

  function confirmPageLeave(){
    if(!hasUnsubmittedWork()) return true;
    return window.confirm(
      "You have unsubmitted Work Order rows. Your draft is saved and will be restored when you return. Leave this page?"
    );
  }

  function memoForJobType(jobType){
    switch(String(jobType||"").trim()){
      case "Aftermarket":
        return "Job Type = Aftermarket";
      case "Priority Standard":
      case "NIB":
        return "Job Type = New In Bag";
      case "Build Line":
        return "Job Type = Build Line";
      case "Solid Keys":
        return "Job Type = Solid Keys";
      default:
        return String(jobType||"").trim();
    }
  }

  function emptyRow(){
    const jobType=$("default-job-type")?.value||"Build Line";
    return {
      item_name:"",
      matched_from_component:"",
      quantity:"",
      work_order_type:$("default-wo-type")?.value||"Production",
      work_order_job_type:jobType,
      priority_department:"",
      work_order_memo:memoForJobType(jobType)
    };
  }

  function addRows(count=1){
    for(let i=0;i<count;i++) rows.push(emptyRow());
    renderEntryRows();
    saveDraft();
  }

  function renderJobTypeOptions(selected){
    const values=Array.isArray(bootstrap?.job_types)?bootstrap.job_types:[];
    return values.map((v)=>'<option value="'+esc(v)+'" '+(v===selected?"selected":"")+'>'+esc(v)+'</option>').join("");
  }

  function renderPriorityOptions(selected){
    const values=Array.isArray(bootstrap?.priority_departments)?bootstrap.priority_departments:[];
    return '<option value="">—</option>'+values.map((v)=>'<option value="'+esc(v)+'" '+(v===selected?"selected":"")+'>'+esc(v)+'</option>').join("");
  }

  function renderEntryRows(){
    $("entry-body").innerHTML=rows.map((row,index)=>
      '<tr data-entry-index="'+index+'">'+
        '<td>'+(index+1)+'</td>'+
        '<td><div class="item-entry-wrap"><input class="item-input" list="item-list" data-field="item_name" value="'+esc(row.item_name)+'" placeholder="Search Item"><div class="item-match-note" '+(row.matched_from_component?"":"hidden")+'>'+esc(row.matched_from_component?"Matched from component: "+row.matched_from_component:"")+'</div></div></td>'+
        '<td><div class="qty-fill-wrap"><input class="qty-input" type="number" min="1" step="1" data-field="quantity" value="'+esc(row.quantity)+'"><button class="qty-fill-handle" type="button" data-fill-qty="'+index+'" title="Fill this quantity down into blank rows" aria-label="Fill quantity down"></button></div></td>'+
        '<td><select data-field="work_order_type"><option value="Production" '+(row.work_order_type==="Production"?"selected":"")+'>Production</option><option value="Priority" '+(row.work_order_type==="Priority"?"selected":"")+'>Priority</option></select></td>'+
        '<td><select class="job-input" data-field="work_order_job_type">'+renderJobTypeOptions(row.work_order_job_type)+'</select></td>'+
        '<td><select class="dept-input" data-field="priority_department">'+renderPriorityOptions(row.priority_department)+'</select></td>'+
        '<td><input class="memo-input" data-field="work_order_memo" value="'+esc(row.work_order_memo)+'"></td>'+
        '<td><button type="button" class="secondary" data-duplicate="'+index+'">Duplicate</button> <button type="button" class="danger" data-remove="'+index+'">Remove</button></td>'+
      '</tr>'
    ).join("");

    $("entry-body").querySelectorAll("[data-entry-index]").forEach((tr)=>{
      const index=Number(tr.dataset.entryIndex);
      tr.querySelectorAll("[data-field]").forEach((input)=>{
        const update=()=>{
          const field=input.dataset.field;
          if(field==="item_name"){
            applyItemInputResolution(rows[index],input,tr);
            saveDraft();
            return;
          }

          rows[index][field]=input.value;
          if(field==="work_order_job_type"){
            rows[index].work_order_memo=memoForJobType(input.value);
            const sourceName=rows[index].matched_from_component||rows[index].item_name;
            const resolved=resolveItemInput(sourceName,input.value);
            if(resolved?.matched_from_component){
              rows[index].item_name=resolved.item.item_name;
              rows[index].matched_from_component=resolved.matched_from_component;
            }else if(!isComponentMatchJobType(input.value)){
              rows[index].matched_from_component="";
            }
            saveDraft();
            renderEntryRows();
            return;
          }
          saveDraft();
        };
        input.addEventListener("input",update);
        input.addEventListener("change",update);
      });
    });

    $("entry-body").querySelectorAll("[data-duplicate]").forEach((button)=>{
      button.addEventListener("click",()=>{
        const index=Number(button.dataset.duplicate);
        rows.splice(index+1,0,{...rows[index]});
        renderEntryRows();
        saveDraft();
      });
    });

    $("entry-body").querySelectorAll("[data-remove]").forEach((button)=>{
      button.addEventListener("click",()=>{
        rows.splice(Number(button.dataset.remove),1);
        if(!rows.length) rows.push(emptyRow());
        renderEntryRows();
        saveDraft();
      });
    });

    $("entry-body").querySelectorAll("[data-fill-qty]").forEach((button)=>{
      button.addEventListener("click",()=>{
        const index=Number(button.dataset.fillQty);
        const value=String(rows[index]?.quantity??"").trim();
        if(!(Number(value)>0)){
          setMessage("Enter a Quantity greater than zero before filling down.","error");
          return;
        }
        let filled=0;
        for(let i=index+1;i<rows.length;i++){
          if(String(rows[i].quantity??"").trim()===""){
            rows[i].quantity=value;
            filled++;
          }
        }
        if(!filled){
          setMessage("There are no blank Quantity rows below this row.","info");
          return;
        }
        renderEntryRows();
        saveDraft();
        setMessage("Filled Quantity "+value+" into "+filled+" blank row"+(filled===1?"":"s")+".","success");
      });
    });
  }

  function resolveItem(name){
    return itemMap.get(String(name||"").trim().toLowerCase())||null;
  }

  async function stageRows(){
    const payload=[];
    for(const row of rows){
      const hasAnything=[row.item_name,row.quantity].some((v)=>String(v??"").trim()!=="");
      if(!hasAnything) continue;

      const resolved=resolveItemInput(
        row.matched_from_component||row.item_name,
        row.work_order_job_type
      );
      const item=resolved?.item||resolveItem(row.item_name);
      if(!item) throw new Error('Item "'+row.item_name+'" does not match an active Item.');
      if(!(Number(row.quantity)>0)) throw new Error(item.item_name+" needs a Quantity greater than zero.");
      if(!String(row.work_order_job_type||"").trim()) throw new Error(item.item_name+" needs a Work Order Job Type.");

      payload.push({
        item_id:item.item_id,
        quantity:Number(row.quantity),
        work_order_type:row.work_order_type,
        work_order_job_type:row.work_order_job_type,
        priority_department:row.priority_department||null,
        work_order_memo:row.work_order_memo||null
      });
    }

    if(!payload.length) throw new Error("Enter at least one Work Order row.");

    $("stage-rows").disabled=true;
    try{
      const result=await rpc("stage_inventory_work_orders",{
        p_session_token:token,
        p_rows:payload
      });
      setMessage(result.inserted_count+" Work Order row(s) staged as Pending Import.","success");
      rows=[emptyRow()];
      clearDraft();
      renderEntryRows();
      await loadQueue();
    }finally{
      $("stage-rows").disabled=false;
    }
  }

  function selectedIds(){
    return [...$("queue-body").querySelectorAll("[data-select-row]:checked")].map((x)=>x.dataset.selectRow);
  }

  function syncQueueCheckAll(){
    const master=$("check-all-queue");
    if(!master) return;
    const boxes=[...$("queue-body").querySelectorAll("[data-select-row]")];
    const checked=boxes.filter((box)=>box.checked).length;
    master.checked=boxes.length>0 && checked===boxes.length;
    master.indeterminate=checked>0 && checked<boxes.length;
    master.disabled=!boxes.length;
  }


  function queueCompositionData(rows) {
    const preferred=["Build Line","Priority Standard","Solid Keys","Aftermarket","NIB","New In Bag"];
    const groups=new Map();
    const ensure=(jobType)=>{
      const key=String(jobType||"").trim()||"Unspecified";
      if(!groups.has(key)) groups.set(key,{
        job_type:key,
        production:{count:0,units:0},
        priority:{count:0,units:0},
        total:{count:0,units:0}
      });
      return groups.get(key);
    };

    (rows||[]).forEach((row)=>{
      const group=ensure(row.work_order_job_type);
      const qty=Number(row.quantity)||0;
      const type=String(row.work_order_type||"").trim().toLowerCase();
      group.total.count+=1;
      group.total.units+=qty;
      if(type==="priority"){
        group.priority.count+=1;
        group.priority.units+=qty;
      }else{
        group.production.count+=1;
        group.production.units+=qty;
      }
    });

    const rank=(name)=>{
      const i=preferred.indexOf(name);
      return i>=0?i:preferred.length;
    };
    return [...groups.values()].sort((a,b)=>{
      const r=rank(a.job_type)-rank(b.job_type);
      return r||a.job_type.localeCompare(b.job_type,undefined,{numeric:true,sensitivity:"base"});
    });
  }

  function renderQueueComposition(rows=queue) {
    const host=$("queue-composition");
    if(!host) return;
    const groups=queueCompositionData(rows);
    const totals=groups.reduce((acc,g)=>{
      ["production","priority","total"].forEach((key)=>{
        acc[key].count+=g[key].count;
        acc[key].units+=g[key].units;
      });
      return acc;
    },{
      production:{count:0,units:0},
      priority:{count:0,units:0},
      total:{count:0,units:0}
    });

    const cell=(value,priority=false)=>{
      if(!value.count) return '<div class="queue-composition-cell '+(priority?"priority":"")+'"><strong>—</strong><span>0 units</span></div>';
      return '<div class="queue-composition-cell '+(priority?"priority":"")+'"><strong>'+num(value.count)+' WO'+(value.count===1?"":"s")+'</strong><span>'+num(value.units)+' units</span></div>';
    };

    host.innerHTML=
      '<div class="queue-composition-head"><strong>Queue Composition</strong><span>'+num(totals.total.count)+' Work Order'+(totals.total.count===1?"":"s")+' · '+num(totals.total.units)+' units pending</span></div>'+
      (groups.length
        ? '<table class="queue-composition-grid"><thead><tr><th>Job Type</th><th>Production</th><th>Priority</th><th>Total</th></tr></thead><tbody>'+
          groups.map((g)=>'<tr><td>'+esc(g.job_type)+'</td><td>'+cell(g.production,false)+'</td><td>'+cell(g.priority,true)+'</td><td>'+cell(g.total,false)+'</td></tr>').join("")+
          '<tr class="queue-composition-total"><td>Total</td><td>'+cell(totals.production,false)+'</td><td>'+cell(totals.priority,true)+'</td><td>'+cell(totals.total,false)+'</td></tr>'+
          '</tbody></table>'
        : '<div class="queue-composition-empty">No Work Orders are waiting for import.</div>');
  }

  function renderQueue(){
    const canImport=Boolean(bootstrap?.viewer?.can_import);
    $("manager-controls").hidden=!canImport;
    const selectAllWrap=$("queue-select-all-wrap");
    if(selectAllWrap) selectAllWrap.hidden=!canImport;

    const totalQty=queue.reduce((sum,row)=>sum+(Number(row.quantity)||0),0);
    $("queue-summary").textContent=queue.length+" pending row(s) · "+num(totalQty)+" units";
    renderQueueComposition(queue);

    $("queue-body").innerHTML=queue.length?queue.map((row)=>
      '<tr>'+
        '<td>'+(canImport?'<input type="checkbox" data-select-row="'+esc(row.id)+'">':'')+'</td>'+
        '<td>'+esc(row.external_id||"—")+'</td>'+
        '<td>'+dateText(row.date_created)+'</td>'+
        '<td class="source">'+esc(row.source_label||row.source||"—")+'</td>'+
        '<td>'+esc(row.work_order_type||"—")+'</td>'+
        '<td><strong>'+esc(row.item_name||"—")+'</strong></td>'+
        '<td>'+num(row.quantity)+'</td>'+
        '<td>'+esc(row.work_order_job_type||"—")+'</td>'+
        '<td>'+esc(row.priority_department||"—")+'</td>'+
        '<td>'+esc(row.created_by||"—")+'</td>'+
        '<td><span class="pill pending">Pending Import</span></td>'+
      '</tr>'
    ).join(""):'<tr><td colspan="11" class="muted" style="text-align:center">No Work Orders are waiting for import.</td></tr>';

    const master=$("check-all-queue");
    if(master){
      master.onchange=(event)=>{
        const checked=event.target.checked;
        $("queue-body").querySelectorAll("[data-select-row]").forEach((box)=>{box.checked=checked;});
        syncQueueCheckAll();
      };
    }
    $("queue-body").querySelectorAll("[data-select-row]").forEach((box)=>{
      box.addEventListener("change",syncQueueCheckAll);
    });
    syncQueueCheckAll();
  }

  async function loadQueue(){
    queue=await rpc("get_inventory_work_order_staging",{
      p_session_token:token,
      p_include_imported:false
    })||[];
    if(!Array.isArray(queue)) queue=[];
    renderQueue();
  }

  function exportSelected(){
    const ids=new Set(selectedIds());
    if(!ids.size) throw new Error("Select at least one Pending Import row.");
    if(!csv) throw new Error("CSV export is unavailable.");

    const selected=queue.filter((row)=>ids.has(String(row.id)));
    const headers=[
      "External ID","Date Created","Work Order Type","Item","Quantity",
      "Work Order Job Type","Priority Department","Work Order Memo",
      "Created By","Import Date"
    ];
    const values=selected.map((row)=>[
      row.external_id,
      dateText(row.date_created),
      row.work_order_type,
      row.item_name,
      row.quantity,
      row.work_order_job_type,
      row.priority_department,
      row.work_order_memo,
      row.created_by,
      row.import_date ? dateText(row.import_date) : ""
    ]);
    csv.download("work-orders-pending-import.csv",headers,values);
  }

  async function markImported(){
    const ids=selectedIds();
    if(!ids.length) throw new Error("Select at least one Pending Import row.");
    if(!window.confirm("Mark "+ids.length+" selected Work Order row(s) as Imported? Imported rows become read-only.")) return;

    const result=await rpc("mark_inventory_work_orders_imported",{
      p_session_token:token,
      p_staging_ids:ids,
      p_import_date:null
    });
    setMessage(result.updated_count+" Work Order row(s) marked Imported.","success");
    await loadQueue();
  }

  async function load(){
    const [b,q]=await Promise.all([
      rpc("get_inventory_staging_bootstrap",{p_session_token:token}),
      rpc("get_inventory_work_order_staging",{p_session_token:token,p_include_imported:false})
    ]);
    bootstrap=b||{};
    queue=Array.isArray(q)?q:[];
    items=Array.isArray(bootstrap.items)?bootstrap.items:[];
    itemMap=new Map(items.map((item)=>[String(item.item_name||"").trim().toLowerCase(),item]));

    $("viewer-meta").textContent=[
      bootstrap?.viewer?.employee_name,
      bootstrap?.viewer?.employee_role,
      bootstrap?.viewer?.department
    ].filter(Boolean).join(" · ");

    $("default-job-type").innerHTML=(bootstrap.job_types||[]).map((v)=>'<option value="'+esc(v)+'">'+esc(v)+'</option>').join("");
    $("item-list").innerHTML=items.map((item)=>'<option value="'+esc(item.item_name)+'"></option>').join("");

    draftKey="task-tracker:stage-work-orders:draft:"+(bootstrap?.viewer?.employee_id||"unknown");
    const restored=restoreDraft();
    if(!restored) rows=[emptyRow()];
    renderEntryRows();
    renderQueue();
    if(restored){
      setMessage("Restored "+rows.filter(rowHasUserWork).length+" unsubmitted Work Order row(s) from your saved draft.","success");
    }
  }

  async function init(){
    if(!token){
      window.location.replace("index.html?return_to="+encodeURIComponent((window.location.pathname.split("/").pop()||"")+window.location.search+window.location.hash));
      return;
    }
    try{
      $("app").hidden=false;
      await load();
    }catch(error){
      $("app").hidden=true;
      $("access-denied").hidden=false;
      $("access-denied").querySelector("p").textContent=error.message;
    }
  }

  $("add-row").addEventListener("click",()=>addRows(1));
  $("add-row-bottom").addEventListener("click",()=>addRows(1));
  $("add-five").addEventListener("click",()=>addRows(5));
  $("stage-rows").addEventListener("click",()=>stageRows().catch(showError));
  $("default-wo-type").addEventListener("change",saveDraft);
  $("default-job-type").addEventListener("change",saveDraft);
  $("export-selected").addEventListener("click",()=>{try{exportSelected();}catch(error){showError(error);}});
  $("mark-imported").addEventListener("click",()=>markImported().catch(showError));

  document.addEventListener("click",(event)=>{
    const link=event.target.closest?.("a[href]");
    if(!link||link.target==="_blank"||allowNextUnload||!hasUnsubmittedWork()) return;
    if(!confirmPageLeave()){
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    allowNextUnload=true;
  },true);

  $("sign-out")?.addEventListener("click",(event)=>{
    if(allowNextUnload||!hasUnsubmittedWork()) return;
    if(!confirmPageLeave()){
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    allowNextUnload=true;
  },true);

  window.addEventListener("beforeunload",(event)=>{
    if(allowNextUnload||!hasUnsubmittedWork()) return;
    saveDraft();
    event.preventDefault();
    event.returnValue="";
  });

  init();
})();
