"use strict";
(function app(){
 const config=window.TaskTrackerConfig,lib=window.supabase,$=id=>document.getElementById(id);
 if(!config||!lib){$("access").textContent="Task Tracker configuration could not load.";return;}
 const client=lib.createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
 const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
 const n=v=>Number(v||0),fmt=v=>v==null?"—":Number(v).toLocaleString("en-US",{maximumFractionDigits:8});
 const dt=v=>v?new Date(v).toLocaleString("en-US",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"numeric",minute:"2-digit"}):"—";
 const date=v=>v?new Date(v).toLocaleDateString("en-US",{timeZone:"America/New_York"}):"—";
 const statuses={PENDING_PICK:"Pending Pick",PICKING:"Picking in Progress",PICKED:"Picked",QA:"QA",READY_TO_SHIP:"Ready to Ship",AT_VIVID:"At Vivid",COMPLETED:"Completed",CANCELLED:"Cancelled"};
 const eventLabels={CREATED:"Request created",COMMENT:"Comment",SET_PO:"PO reference updated",SET_PRIORITY:"Priority quantity updated",COMPONENT_SOURCES_SET:"Component sources confirmed",ASSEMBLIES_UPDATED:"Packing request updated",START_PICK:"Picking started",SAVE_PICK:"Picking progress saved",MARK_PICKED:"Marked picked",START_QA:"QA started",APPROVE_QA:"QA approved",RETURN_PICK:"Returned to picking",SHIP:"Sent to Vivid",RECEIVE:"Receipt recorded",CLOSE_SHORT:"Closed with discrepancy",CANCEL:"Cancelled",REPORT_DISCREPANCY:"Component inventory discrepancy reported",RESOLVE_DISCREPANCY:"Component inventory discrepancy resolved"};
 let workspace=null,tab="demand",busy=false,stale=false,loadSerial=0,detail=null,detailSerial=0,itemEditing=null,queueView="request",selected=new Set(),drafts=new Map();
 let demandSort={key:"remaining_need",dir:-1},queueSort={key:"created_at",dir:-1};
 const can=k=>workspace?.permissions?.[k]===true;
 const open=r=>!["COMPLETED","CANCELLED"].includes(r.status);
 const outstanding=l=>Math.max(0,n(l.quantity)-n(l.received_quantity)-n(l.short_quantity));
 const requestNo=r=>"EM-"+String(r.request_number).padStart(5,"0");
 function normalizePoUrl(value){
  const raw=String(value??"");
  const invalid=()=>{throw Error("Enter a valid full HTTPS PO link, or leave PO Link blank.");};
  if(/[\u0000-\u001f\u007f-\u009f]/.test(raw))invalid();
  const url=raw.replace(/^ +| +$/g,"");
  if(!url)return "";
  if(Array.from(url).length>2048)throw Error("PO Link must be 2,048 characters or fewer.");
  if(/[\s\\]/.test(url)||/%(?![0-9a-f]{2})/i.test(url))invalid();
  const match=/^https:\/\/([^/?#]+)(?:[/?#].*)?$/i.exec(url);
  if(!match||match[1].includes("@"))invalid();
  const authority=match[1];let port;
  if(authority.startsWith("[")){
   const ipv6=/^\[([^\]]+)\](?::([0-9]{1,5}))?$/.exec(authority);
   if(!ipv6||!ipv6[1].includes(":")||ipv6[1].includes("%"))invalid();
   port=ipv6[2];
   try{const parsed=new URL(url);if(parsed.protocol!=="https:"||!parsed.hostname.startsWith("[")||parsed.username||parsed.password)invalid();}catch{invalid();}
  }else{
   const hostPort=/^([^:]+)(?::([0-9]{1,5}))?$/.exec(authority);
   if(!hostPort)invalid();port=hostPort[2];
   const rawHost=hostPort[1],trailingDot=rawHost.endsWith("."),host=trailingDot?rawHost.slice(0,-1):rawHost;
   if(!host||host.length>253)invalid();
   const labels=host.split(".");
   if(labels.some(part=>!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part)))invalid();
   if(labels.length===4&&labels.every(part=>/^\d+$/.test(part))){
    if(trailingDot||labels.some(part=>!/^(0|[1-9][0-9]{0,2})$/.test(part)||Number(part)>255))invalid();
   }else if(/^(?:\d+|0x[0-9a-f]*)$/i.test(labels[labels.length-1]))invalid();
  }
  if(port!==undefined&&(Number(port)<1||Number(port)>65535))invalid();
  return url;
 }
 function poReference(r,emptyValue="—",linkLabel=null){
  const number=String(r?.po_number??"").trim();let url="";
  try{url=normalizePoUrl(r?.po_url);}catch{}
  if(!url)return esc(number||emptyValue);
  return `<a class="po-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc("Open purchase order in a new tab: "+url)}">${esc(linkLabel||number||"Open PO")} <span class="external-arrow" aria-hidden="true">↗</span></a>`;
 }
 function poHistoryMarkup(event){
  const data=event.details||{},previous=data.previous&&typeof data.previous==="object"?data.previous:{},has=(object,key)=>Object.prototype.hasOwnProperty.call(object,key),parts=[];
  const hadNumber=has(data,"previous_po_number")||has(previous,"po_number"),hadUrl=has(data,"previous_po_url")||has(previous,"po_url");
  const oldNumber=has(data,"previous_po_number")?data.previous_po_number:previous.po_number,oldUrl=has(data,"previous_po_url")?data.previous_po_url:previous.po_url;
  if(has(data,"po_number")&&String(oldNumber||"")!==String(data.po_number||""))parts.push(`<div>PO number: ${hadNumber?esc(oldNumber||"None")+" → ":""}${esc(data.po_number||"None")}</div>`);
  if(has(data,"po_url")&&String(oldUrl||"")!==String(data.po_url||"")){
   if(data.po_url&&!oldUrl)parts.push(`<div>PO link added: ${poReference({po_url:data.po_url},"Unavailable link")}</div>`);
   else if(!data.po_url&&hadUrl&&oldUrl)parts.push(`<div>PO link removed: ${poReference({po_url:oldUrl},"Unavailable link","Previous link")}</div>`);
   else if(data.po_url&&oldUrl)parts.push(`<div>PO link changed: ${poReference({po_url:oldUrl},"Unavailable link","Previous link")} → ${poReference({po_url:data.po_url},"Unavailable link","Updated link")}</div>`);
  }
  return parts.length?`<div class="po-audit">${parts.join("")}</div>`:"";
 }
 const whole=v=>/^\d{1,7}$/.test(String(v).trim())&&n(v)>=1&&n(v)<=1000000;
 const pickNumber=v=>/^\d{1,14}(\.\d{1,12})?$/.test(String(v).trim());
 const qtyInput=(v,attrs="",disabled=false)=>`<input type="text" inputmode="decimal" class="qty" value="${esc(v??"")}" ${attrs} ${disabled?"disabled":""}>`;
 const text=(v)=>esc(v??"—");
 const cell=(v,cl="")=>`<td${cl?` class="${cl}"`:""}>${text(v)}</td>`;
 const numCell=v=>cell(fmt(v),"numeric");
 const empty=message=>`<div class="empty">${esc(message)}</div>`;
 const badge=r=>`<span class="pill ${esc(r.status.toLowerCase())}">${esc(r.status==="AT_VIVID"&&r.lines?.some(l=>n(l.received_quantity)>0)?"Partially Received · At Vivid":statuses[r.status]||r.status)}</span>`;
 const openDiscrepancies=d=>(d?.discrepancies||[]).filter(x=>!x.resolved_at);
 const discrepancyCount=r=>n(r?.open_discrepancy_count);
 const needsInventoryReview=d=>discrepancyCount(d?.request)>0||openDiscrepancies(d).length>0;
 const discrepancyBadge=r=>discrepancyCount(r)>0?`<span class="pill inventory-flag">${fmt(discrepancyCount(r))} inventory ${discrepancyCount(r)===1?"discrepancy":"discrepancies"}</span>`:"";
 let discrepancyContext=null;
 function say(message="",kind="info",id="message"){$(id).hidden=!message;$(id).textContent=message;$(id).dataset.kind=kind;}
 function error(e,id="message"){say(e?.message||String(e),"error",id);}
 async function rpc(name,args={}){
  const token=sessionStorage.getItem(config.sessionStorageKey);if(!token)throw Error("Please sign in again.");
  const {data,error}=await client.rpc(name,{p_session_token:token,...args});if(error)throw Error(error.message||"Request failed.");return data;
 }
 const total=(r,key)=>r.lines.reduce((sum,l)=>sum+n(l[key]),0);
 const stageQty=(r,stage)=>r.status===stage?stage==="AT_VIVID"?r.lines.reduce((a,l)=>a+outstanding(l),0):total(r,"quantity"):0;
 function sorted(rows,sort){return [...rows].sort((a,b)=>{const x=a[sort.key],y=b[sort.key];if(x==null&&y==null)return 0;if(x==null)return 1;if(y==null)return -1;const c=typeof x==="number"||typeof y==="number"?n(x)-n(y):String(x).localeCompare(String(y),undefined,{numeric:true,sensitivity:"base"});return c*sort.dir;});}
 function table(headers,body,kind){
  const sort=kind==="demand"?demandSort:queueSort;
  return `<table><thead><tr>${headers.map(h=>typeof h==="string"?`<th>${h}</th>`:`<th aria-sort="${sort.key===h.key?(sort.dir===1?"ascending":"descending"):"none"}"><button class="sort" type="button" data-sort="${esc(h.key)}" data-sort-kind="${kind}">${esc(h.label)}${sort.key===h.key?(sort.dir===1?" ↑":" ↓"):""}</button></th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
 }
 const h=(key,label)=>({key,label});
 const demandColumns=[h("item_name","Item"),h("preferred_stock_level","Preferred Stock"),h("on_hand","On Hand"),h("available","Available"),h("pending_pick","Pending Pick"),h("picked","Picked"),h("qa","QA"),h("ready","Ready to Ship"),h("at_vivid","At Vivid"),h("receipt_buffer","Recent Receipts*"),h("remaining_need","Remaining Need"),h("max_build","Max Build"),h("priority_backorders","Priority Back Orders"),h("case_quantity","Case Qty")];
 function demandRows(){
  const q=$("demand-search").value.trim().toLowerCase(),filter=$("demand-filter").value;
  return (workspace?.items||[]).filter(r=>{
   if(filter==="excluded")return !r.eligible&&(!q||r.item_name.toLowerCase().includes(q));
   if(!r.eligible)return false;
   if(filter==="need"&&n(r.remaining_need)<=0)return false;
   if(filter==="exceptions"&&r.bom_valid&&!r.on_hold&&!r.regular_planner&&r.preferred_stock_level!=null)return false;
   return !q||r.item_name.toLowerCase().includes(q)||r.bom.some(b=>b.component_name.toLowerCase().includes(q));
  }).map(r=>({...r,preferred_stock_level:r.preferred_stock_level==null?null:n(r.preferred_stock_level),on_hand:n(r.on_hand),available:n(r.available),pending_pick:n(r.pending_pick),picked:n(r.picked),qa:n(r.qa),ready:n(r.ready),at_vivid:n(r.at_vivid),receipt_buffer:n(r.receipt_buffer),remaining_need:r.remaining_need==null?null:n(r.remaining_need),max_build:r.max_build==null?null:n(r.max_build),priority_backorders:n(r.priority_backorders),case_quantity:r.case_quantity==null?null:n(r.case_quantity)}));
 }
 function eligible(r){return r.eligible&&r.bom_valid&&!r.on_hold;}
 function demandFlags(r){return [!r.eligible?"Excluded":"",!r.bom_valid?"BOM needs correction":"",r.on_hold?"Confirmed hold":"",r.regular_planner?"Also in regular planner":"",r.preferred_stock_level==null?"No preferred stock":""].filter(Boolean).join(" · ");}

 function csvCell(value){
  let v=value==null?"":String(value);
  // Treat potentially executable spreadsheet formulas in text fields as text.
  if(typeof value==="string"&&(/^[\t\r\n]/.test(v)||/^[\s\uFEFF]*[=+\-@]/.test(v)))v="'"+v;
  return '"'+v.replace(/"/g,'""')+'"';
 }
 function demandCsv(rows){
  const headings=[...demandColumns.map(c=>c.label.replace(/\*$/,"")),"Notes"];
  const data=rows.map(r=>[...demandColumns.map(c=>r[c.key]),demandFlags(r)]);
  return [headings,...data].map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n";
 }
 function exportDemandCsv(){
  if(!workspace||!can("view")||busy||stale)return;
  const rows=sorted(demandRows(),demandSort);
  if(!rows.length)return;
  let url,link;
  try{
   const blob=new Blob(["\uFEFF",demandCsv(rows)],{type:"text/csv;charset=utf-8"});
   url=URL.createObjectURL(blob);
   link=document.createElement("a");
   link.href=url;link.download="external-manufacturing-demand-"+new Date().toISOString().slice(0,10)+".csv";
   link.hidden=true;document.body.appendChild(link);link.click();
   say(`${fmt(rows.length)} dashboard rows exported.`,"success");
  }catch(e){error(e);}
  finally{link?.remove();if(url)setTimeout(()=>URL.revokeObjectURL(url),1000);}
 }

 function renderDemand(){
  const rows=sorted(demandRows(),demandSort),shown=rows.filter(eligible);
  const all=workspace.items.filter(r=>eligible(r)&&selected.has(r.item_id));
  $("generate").disabled=busy||stale||!can("create");
  $("generate").hidden=!can("create");$("select-all").hidden=!can("create");$("clear-selection").hidden=!can("create");
  $("export-demand-csv").disabled=busy||stale||!can("view")||!rows.length;
  $("select-all").disabled=busy||stale||!shown.length;$("clear-selection").disabled=!all.length;
  $("selection-count").textContent=`${fmt(rows.length)} items shown · ${fmt(all.length)} selected`;
  const hdr=[...(can("create")?["Select"]:[]),...demandColumns,"Notes"];
  $("demand-table").innerHTML=rows.length?table(hdr,rows.map(r=>`<tr>${can("create")?`<td class="center"><input type="checkbox" data-select-item="${esc(r.item_id)}" aria-label="Select ${esc(r.item_name)}" ${selected.has(r.item_id)?"checked":""} ${!eligible(r)||busy||stale?"disabled":""}></td>`:""}<td><button type="button" class="link" data-item="${esc(r.item_id)}">${esc(r.item_name)}</button></td>${numCell(r.preferred_stock_level)}${numCell(r.on_hand)}${numCell(r.available)}${numCell(r.pending_pick)}${numCell(r.picked)}${numCell(r.qa)}${numCell(r.ready)}${numCell(r.at_vivid)}${numCell(r.receipt_buffer)}<td class="numeric ${n(r.remaining_need)>0?"need":""}">${fmt(r.remaining_need)}</td>${numCell(r.max_build)}${numCell(r.priority_backorders)}${numCell(r.case_quantity)}<td class="notes">${esc(demandFlags(r)||"—")}</td></tr>`).join(""),"demand"):empty("No matching items.");
  $("demand-note").textContent="On Hand totals are from HQ - Production. Remaining Need = preferred stock minus on hand, all open packaging stages and recent receipts (minimum zero). Available and Max Build are advisory; component Max Build excludes priority bins and unpicked reservations. *Recent receipts not already included in the imported inventory snapshot are counted until the next refresh.";
 }
 function queueRows(){
  const status=$("queue-filter").value,q=$("queue-search").value.trim().toLowerCase();
  return (workspace?.requests||[]).filter(r=>{
   if(status==="open"&&!open(r))return false;if(status==="history"&&open(r))return false;
   if(status==="PENDING_PICK"&&!["PENDING_PICK","PICKING"].includes(r.status))return false;
   if(status==="DISCREPANCIES"&&(!open(r)||discrepancyCount(r)===0))return false;
   if(!["open","history","all","PENDING_PICK","DISCREPANCIES"].includes(status)&&r.status!==status)return false;
   return !q||[requestNo(r),r.created_by_name,r.vendor,r.po_number,r.po_url,r.adjustment_refs,r.notes,...r.lines.map(l=>l.item_name)].some(v=>String(v??"").toLowerCase().includes(q));
  });
 }
 function summaryQueue(list){
  const map=new Map();
  for(const r of list)for(const l of r.lines){
   let x=map.get(l.item_id);if(!x){x={item_name:l.item_name,quantity:0,pending_pick:0,picked:0,qa:0,ready:0,at_vivid:0,received:0,short:0,requests:[]};map.set(l.item_id,x);}
   x.quantity+=n(l.quantity);x.received+=n(l.received_quantity);x.short+=n(l.short_quantity);x.priority=n(x.priority)+n(l.priority_quantity);
   if(["PENDING_PICK","PICKING"].includes(r.status))x.pending_pick+=n(l.quantity);
   if(r.status==="PICKED")x.picked+=n(l.quantity);if(r.status==="QA")x.qa+=n(l.quantity);if(r.status==="READY_TO_SHIP")x.ready+=n(l.quantity);if(r.status==="AT_VIVID")x.at_vivid+=outstanding(l);
   x.requests.push(r);
  }return [...map.values()];
 }
 function renderQueue(){
  const rows=queueRows(),active=workspace.requests.filter(open);
  $("queue-cards").innerHTML=[["PENDING_PICK","Pending Pick",active.filter(r=>["PENDING_PICK","PICKING"].includes(r.status)).length],["PICKED","Picked",active.filter(r=>r.status==="PICKED").length],["QA","QA",active.filter(r=>r.status==="QA").length],["READY_TO_SHIP","Ready to Ship",active.filter(r=>r.status==="READY_TO_SHIP").length],["AT_VIVID","At Vivid",active.filter(r=>r.status==="AT_VIVID").length],["DISCREPANCIES","Inventory Discrepancies",active.filter(r=>discrepancyCount(r)>0).length]].map(([key,label,count])=>`<button class="queue-card ${key==="DISCREPANCIES"&&count?"inventory-review-card":""} ${$("queue-filter").value===key?"active":""}" type="button" data-queue-stage="${key}"><span>${label}</span><strong>${fmt(count)}</strong><small>requests</small></button>`).join("");
  $("queue-count").textContent=`${fmt(rows.length)} matching requests${["history","all"].includes($("queue-filter").value)?" · History includes the latest 300 closed requests.":""}`;
  $("queue-request-view").classList.toggle("active",queueView==="request");$("queue-item-view").classList.toggle("active",queueView==="item");
  const common=[h("quantity","Requested"),h("pending_pick","Pending Pick"),h("picked","Picked"),h("qa","QA"),h("ready","Ready to Ship"),h("at_vivid","At Vivid"),h("priority","Priority Units"),h("received","Received"),h("short","Short")];
  if(queueView==="item"){
   const list=sorted(summaryQueue(rows),queueSort);
   $("queue-table").innerHTML=list.length?table([h("item_name","Item"),...common,"Requests"],list.map(x=>`<tr>${cell(x.item_name)}${["quantity","pending_pick","picked","qa","ready","at_vivid","priority","received","short"].map(k=>numCell(x[k])).join("")}<td class="wrap">${x.requests.map(r=>`<div class="request-summary-link"><button class="link request-link" type="button" data-request="${esc(r.id)}">${requestNo(r)}</button>${r.po_number||r.po_url?`<div class="request-po">PO: ${poReference(r)}</div>`:""}${discrepancyBadge(r)}</div>`).join(" ")}</td></tr>`).join(""),"queue"):empty("No matching assembly lines.");
  }else{
   const list=sorted(rows.map(r=>({...r,quantity:total(r,"quantity"),pending_pick:stageQty(r,"PENDING_PICK")+stageQty(r,"PICKING"),picked:stageQty(r,"PICKED"),qa:stageQty(r,"QA"),ready:stageQty(r,"READY_TO_SHIP"),at_vivid:stageQty(r,"AT_VIVID"),priority:total(r,"priority_quantity"),received:total(r,"received_quantity"),short:total(r,"short_quantity"),days:r.shipped_at?Math.max(0,Math.floor((new Date(r.closed_at||Date.now())-new Date(r.shipped_at))/86400000)):null,item_count:r.lines.length})),queueSort);
   $("queue-table").innerHTML=list.length?table([h("request_number","Request #"),h("po_number","PO"),h("created_at","Created"),h("item_count","SKUs"),...common,h("status","Status"),h("days","Days at Vivid"),"Action"],list.map(r=>`<tr><td><button class="link" type="button" data-request="${esc(r.id)}">${requestNo(r)}</button><div class="sub">${esc(r.created_by_name)}</div></td><td class="po-cell">${poReference(r)}</td>${cell(date(r.created_at))}${numCell(r.item_count)}${["quantity","pending_pick","picked","qa","ready","at_vivid","priority","received","short"].map(k=>numCell(r[k])).join("")}<td><div class="request-status">${badge(r)}${discrepancyBadge(r)}</div></td>${numCell(r.days)}<td><button type="button" class="secondary small" data-request="${esc(r.id)}">${["PENDING_PICK","PICKING"].includes(r.status)&&can("pick")?"Pick":r.status==="PICKED"||r.status==="QA"?"QA Review":r.status==="READY_TO_SHIP"?"Packing Slip":r.status==="AT_VIVID"&&can("receive")?"Receive":"Details"}</button></td></tr>`).join(""),"queue"):empty("No matching requests.");
  }
 }
 function render(){if(!workspace)return;$("demand-panel").hidden=tab!=="demand";$("queue-panel").hidden=tab!=="queue";document.querySelectorAll("[data-tab]").forEach(b=>{b.classList.toggle("active",b.dataset.tab===tab);b.setAttribute("aria-selected",String(b.dataset.tab===tab));});renderDemand();renderQueue();}
 async function load(){
  const serial=++loadSerial;
  const next=await rpc("get_external_manufacturing",{p_include_history:["history","all"].includes($("queue-filter").value)});
  if(serial!==loadSerial)return;
  if(!next?.permissions?.view)throw Error("External Manufacturing access is required.");
  workspace=next;stale=false;selected=new Set([...selected].filter(id=>workspace.items.some(r=>r.item_id===id&&eligible(r))));
  $("access").hidden=true;$("app").hidden=false;
  $("viewer-name").textContent=workspace.viewer.employee_name;$("viewer-role").textContent=[workspace.viewer.role,workspace.viewer.department].filter(Boolean).join(" · ");
  $("snapshot").textContent=workspace.inventory_snapshot?"On-hand snapshot: "+dt(workspace.inventory_snapshot)+" ET":"No on-hand import available";
  render();
 }
 function openItem(id){
  const r=workspace.items.find(x=>x.item_id===id);if(!r)return;itemEditing=r;
  $("item-title").textContent=r.item_name;$("item-eligible").checked=r.eligible;$("item-case").value=r.case_quantity??"";$("item-instructions").value=r.instructions||"";
  const edit=can("create")&&!stale&&!busy;$("item-eligible").disabled=!edit;$("item-case").disabled=!edit;$("item-instructions").disabled=!edit;$("item-save").hidden=!edit;
  $("item-bom").innerHTML=r.bom.length?`<table><thead><tr><th>Component</th><th>Qty / Assembly</th><th>Available after reservations</th><th>BOM Revision</th></tr></thead><tbody>${r.bom.map(b=>`<tr>${cell(b.component_name)}${numCell(b.qty)}${numCell(b.available)}${cell(b.bom_revision)}</tr>`).join("")}</tbody></table>`:empty("No BOM is linked to this item.");
  $("item-note").textContent=demandFlags(r)||"Item defaults are used for new external packaging requests; the regular Demand Planner setting is not changed.";
  say("","info","item-error");$("item-dialog").showModal();
 }
 async function saveItem(){
  if(!itemEditing||!can("create")||busy||stale)return;
  const c=$("item-case").value.trim();if(c&&!whole(c)){error(Error("Enter a whole positive case quantity or leave blank."),"item-error");return;}
  busy=true;$("item-save").disabled=true;
  try{await rpc("save_external_packaging_item",{p_item_id:itemEditing.item_id,p_eligible:$("item-eligible").checked,p_case_quantity:c?Number(c):null,p_instructions:$("item-instructions").value,p_expected_updated_at:itemEditing.updated_at});$("item-dialog").close();say("Item packaging defaults saved.","success");await refreshAfterWrite();}
  catch(e){error(e,"item-error");}finally{busy=false;$("item-save").disabled=false;render();}
 }

 const editableRequest=r=>r&&["PENDING_PICK","PICKING","PICKED","QA","READY_TO_SHIP"].includes(r.status);
 let editingRequest=null,sourceDraft=new Map(),pickSnapshot=new Map(),originalQuantities=new Map(),entryId=null,entryRow=null,editorLoading=false,editorDirty=false,editorSerial=0,editorInitialIds=[];
 let entryComponents=[],entryMode="total",entryDirty=false,componentSearchSerial=0,componentResults=[],excludedComponents=new Set();
 const dec=v=>Number(Number(v||0).toFixed(12));
 const decText=v=>dec(v).toFixed(12).replace(/\.?0+$/,"")||"0";
 const physicalRequired=p=>Math.max(0,dec(n(p.required_quantity)-n(p.at_vivid_quantity)));
 const editorNumber=v=>String(v??"").trim()===""?"0":String(v).trim();
 const requestOptions=()=>`<option value="">New packing request</option>${workspace.requests.filter(editableRequest).map(r=>`<option value="${esc(r.id)}">${requestNo(r)} · ${esc(statuses[r.status])} · ${fmt(r.lines.length)} items</option>`).join("")}`;
 const defaultDraft=r=>({row:r,quantity:"",case_quantity:"",cases:"",caseManual:false,instructions:r.instructions||""});
 function existingDraft(l){
  const live=workspace.items.find(r=>r.item_id===l.item_id);
  return {row:{item_id:l.item_id,item_name:l.item_name,remaining_need:live?.remaining_need??null,case_quantity:l.case_quantity,bom_fingerprint:null,bom:l.components.map(c=>{
   const liveComponent=live?.bom?.find(b=>b.component_id===c.component_item_id);
   return {component_id:c.component_item_id,component_name:c.component_name,description:c.description,component_type:c.component_type??liveComponent?.component_type,qty:c.qty_per_assembly,bom_revision:l.bom_revision,stock_available:liveComponent?.stock_available,reserved:liveComponent?.reserved,available:liveComponent?.available??null,required_quantity_override:c.required_quantity_override==null?null:String(c.required_quantity_override),is_custom_component:!!c.is_custom_component};
  })},quantity:String(l.quantity),case_quantity:String(l.case_quantity),cases:String(Math.floor(n(l.quantity)/n(l.case_quantity))),caseManual:true,instructions:l.instructions||""};
 }

 const componentTotal=(b,q)=>b.required_quantity_override==null?dec(n(b.qty)*q):n(b.required_quantity_override);
 const validComponent=b=>b.required_quantity_override==null?!b.is_custom_component:pickNumber(String(b.required_quantity_override).trim())&&n(b.required_quantity_override)>0;
 function eligibleChoices(){
  const q=$("entry-search").value.trim().toLowerCase();
  return workspace.items.filter(r=>eligible(r)&&!drafts.has(r.item_id)&&(!q||r.item_name.toLowerCase().includes(q))).sort((a,b)=>Number(editorInitialIds.includes(b.item_id))-Number(editorInitialIds.includes(a.item_id))||a.item_name.localeCompare(b.item_name));
 }
 function refreshEntryOptions(){
  const choices=eligibleChoices();
  $("entry-form").hidden=!entryRow;
  $("advanced-editor").hidden=!entryRow;
  $("batch-add-item").innerHTML='<option value="">Select another assembly...</option>'+choices.map(r=>`<option value="${esc(r.item_id)}">${esc(r.item_name)}</option>`).join("");
  $("batch-add-item").value="";
 }
 function chooseEntry(id){
  componentSearchSerial++;componentResults=[];entryDirty=false;entryMode="total";entryId=id||null;
  const existing=id?drafts.get(id):null,r=existing?.row||workspace.items.find(x=>x.item_id===id&&eligible(x));
  entryRow=r||null;const d=existing||(r?defaultDraft(r):null);
  entryComponents=r?r.bom.map(b=>({...b,required_quantity_override:b.required_quantity_override??null,is_custom_component:!!b.is_custom_component})):[];
  $("entry-qty").value=d?.quantity||"";$("entry-case").value=d?.case_quantity||"";$("entry-instructions").value=d?.instructions||"";
  $("component-search").value="";$("component-results").innerHTML="";$("component-results").hidden=true;
  $("component-find").disabled=false;
  syncCaseCount();refreshEntryOptions();renderEntryPreview();updateDraftChecks();
 }
 function syncCaseCount(){
  const q=whole($("entry-qty").value)?n($("entry-qty").value):null,c=whole($("entry-case").value)?n($("entry-case").value):null;
  $("entry-cases").value=q!=null&&c!=null?String(Math.floor(q/c)):"";
 }
 function entryQtyChanged(field){
  if(!entryRow||busy||editorLoading)return;
  entryDirty=true;
  if(field==="entry-cases")entryMode="cases";
  if(field==="entry-qty")entryMode="total";
  if(entryMode==="cases"){
   const c=$("entry-case").value.trim(),k=$("entry-cases").value.trim();
   $("entry-qty").value=whole(c)&&whole(k)&&n(c)*n(k)<=1000000?String(n(c)*n(k)):"";
  }else syncCaseCount();
  renderEntryPreview();
 }
 function entryValid(){
  return !!entryRow&&whole($("entry-qty").value)&&whole($("entry-case").value)&&entryComponents.length>0&&entryComponents.length<=200&&entryComponents.every(validComponent);
 }
 function updateEntryChecks(){
  const ok=entryValid(),q=whole($("entry-qty").value)?n($("entry-qty").value):0;
  $("entry-add").textContent=entryId&&drafts.has(entryId)?"Apply Assembly Changes":"Add Assembly to Request";
  $("entry-add").disabled=!ok||busy||editorLoading||stale;
  $("entry-component-note").textContent=entryComponents.length===0&&entryRow?"At least one component is required. Use Already at Vivid for vendor-supplied components.":entryComponents.some(b=>!validComponent(b))?"Enter a positive total for each component, or remove it.":entryComponents.some(b=>b.required_quantity_override!=null)?"Edited totals stay fixed if the assembly quantity changes. Reset returns a BOM component to the automatic calculation.":"Component totals calculate automatically. Edit a total, remove a component, or add another item if needed.";
  $("entry-component-note").classList.toggle("need",!!entryRow&&(!entryComponents.length||entryComponents.some(b=>!validComponent(b))));
  $("entry-add-hint").textContent=!entryRow?"Choose an item to begin.":ok?(drafts.has(entryId)?"Apply changes to the assembly in this request.":"Add this assembly and its edited components to the request list."):"Enter valid case, assembly and component quantities.";
  for(const el of $("entry-preview").querySelectorAll("[data-component-mode]")){
   const b=entryComponents.find(x=>x.component_id===el.dataset.componentMode);
   if(b)el.textContent=b.is_custom_component?"Added component":b.required_quantity_override!=null?"Custom total":"Calculated from BOM";
  }
  for(const el of $("entry-preview").querySelectorAll("[data-reset-component]")){
   const b=entryComponents.find(x=>x.component_id===el.dataset.resetComponent);
   if(b)el.disabled=b.required_quantity_override==null;
  }
 }
 function renderEntryPreview(){
  const r=entryRow,q=whole($("entry-qty").value)?n($("entry-qty").value):0,c=whole($("entry-case").value)?n($("entry-case").value):0;
  $("entry-name").textContent=r?.item_name||"";
  $("entry-mode").textContent=r?(drafts.has(entryId)?"Editing an assembly already in this request":"New assembly · Not added yet"):"";
  $("entry-context").textContent=r?`BOM ${r.bom[0]?.bom_revision||"—"} · Remaining need ${fmt(r.remaining_need)}${r.max_build!=null?" · Max Build "+fmt(r.max_build):""}`:"";
  $("case-summary").textContent=c&&q?`${fmt(Math.floor(q/c))} full cases · ${fmt(q%c)} partial units · ${fmt(q)} total units`:"Enter units per case and number of cases, or type the total directly.";
  $("entry-preview").innerHTML=!r?"":entryComponents.length?`<table><thead><tr><th>Component</th><th>BOM Qty / Unit</th><th>Total Needed (editable)</th><th>Action</th></tr></thead><tbody>${entryComponents.map(b=>`<tr><td><strong>${esc(b.component_name)}</strong><span class="sub" data-component-mode="${esc(b.component_id)}">${b.is_custom_component?"Added component":b.required_quantity_override!=null?"Custom total":"Calculated from BOM"}</span></td>${numCell(b.is_custom_component?null:b.qty)}<td><input type="text" class="qty" inputmode="decimal" data-component-total="${esc(b.component_id)}" aria-label="Total needed for ${esc(b.component_name)}" value="${esc(b.required_quantity_override==null?decText(componentTotal(b,q)):b.required_quantity_override)}"></td><td class="component-actions">${b.is_custom_component?"":`<button type="button" class="secondary small" data-reset-component="${esc(b.component_id)}" ${b.required_quantity_override==null?"disabled":""}>Reset</button>`}<button type="button" class="danger small" data-remove-component="${esc(b.component_id)}">Remove</button></td></tr>`).join("")}</tbody></table>`:empty("No components. Add a component below.");
  updateEntryChecks();
 }
 function setEntry(id){
  $("entry-search").value="";chooseEntry(id);
 }
 function switchEntry(id){
  if(busy||editorLoading||stale)return;
  if(entryDirty&&!window.confirm("Discard unsaved changes to the assembly you are editing?"))return;
  setEntry(id);
 }
 function addEntry(){
  if(!entryValid()||busy||editorLoading||stale)return;
  if(!drafts.has(entryId)&&drafts.size>=100){error(Error("A request may contain at most 100 assemblies."),"create-error");return;}
  const name=entryRow.item_name;
  drafts.set(entryId,{row:{...entryRow,bom:entryComponents.map(b=>({...b,required_quantity_override:b.required_quantity_override==null?null:String(b.required_quantity_override).trim()}))},quantity:$("entry-qty").value.trim(),case_quantity:$("entry-case").value.trim(),cases:String(Math.floor(n($("entry-qty").value)/n($("entry-case").value))),caseManual:true,instructions:$("entry-instructions").value});
  editorDirty=true;setEntry("");renderDraft();say(name+" updated. Save the request when finished.","success","create-error");
 }
 function editComponent(e){
  const id=e.target.dataset.componentTotal;if(id===undefined||busy||editorLoading||stale)return;
  const b=entryComponents.find(x=>x.component_id===id);if(!b)return;
  b.required_quantity_override=e.target.value;entryDirty=true;updateEntryChecks();
 }
 function componentAction(e){
  const button=e.target.closest("[data-remove-component],[data-reset-component]");if(!button||busy||editorLoading||stale)return;
  const id=button.dataset.removeComponent??button.dataset.resetComponent;
  if(button.dataset.removeComponent!==undefined)entryComponents=entryComponents.filter(b=>b.component_id!==id);
  else{const b=entryComponents.find(x=>x.component_id===id);if(b&&!b.is_custom_component)b.required_quantity_override=null;}
  entryDirty=true;renderEntryPreview();
 }
 async function findComponents(){
  if(!entryRow||busy||editorLoading||stale)return;
  const term=$("component-search").value.trim(),serial=++componentSearchSerial,assembly=entryId;
  $("component-results").hidden=false;componentResults=[];
  if(term.length<2){$("component-results").innerHTML=empty("Enter at least 2 characters.");return;}
  $("component-find").disabled=true;$("component-results").innerHTML=empty("Searching master items...");
  try{
   const data=await rpc("search_external_manufacturing_components",{p_search:term});
   if(serial!==componentSearchSerial||entryId!==assembly)return;
   componentResults=(Array.isArray(data)?data:[]).filter(b=>b.component_id!==entryId&&!entryComponents.some(c=>c.component_id===b.component_id));
   $("component-results").innerHTML=componentResults.length?componentResults.map(b=>`<button class="assembly-choice" type="button" data-add-component="${esc(b.component_id)}">${esc(b.component_name)}<span class="sub">${esc(b.description||"Component")}</span></button>`).join(""):empty("No additional matching items.");
  }catch(e){if(serial===componentSearchSerial)$("component-results").innerHTML=empty(e.message);}
  finally{if(serial===componentSearchSerial)$("component-find").disabled=false;}
 }
 function addComponent(id){
  if(!entryRow||busy||editorLoading||stale||entryComponents.length>=200||entryComponents.some(b=>b.component_id===id))return;
  const b=componentResults.find(x=>x.component_id===id);if(!b)return;
  entryComponents.push({...b,qty:1,is_custom_component:true,required_quantity_override:"",bom_revision:entryRow.bom[0]?.bom_revision??null});
  entryDirty=true;componentSearchSerial++;componentResults=[];$("component-results").innerHTML="";$("component-results").hidden=true;$("component-search").value="";$("component-find").disabled=false;
  renderEntryPreview();
  [...$("entry-preview").querySelectorAll("[data-component-total]")].find(e=>e.dataset.componentTotal===id)?.focus();
 }


 const demandFor=d=>d.row.remaining_need==null?null:Math.max(0,n(d.row.remaining_need)+n(originalQuantities.get(d.row.item_id)));
 function recalcDraft(d,field,value){
  d[field]=String(value).trim();
  if(field==="case_quantity"){d.caseManual=false;d.cases=whole(d.case_quantity)&&demandFor(d)!=null?String(Math.ceil(demandFor(d)/n(d.case_quantity))):"";}
  if(field==="cases")d.caseManual=true;
  d.quantity=whole(d.case_quantity)&&whole(d.cases)&&n(d.case_quantity)*n(d.cases)<=1000000?String(n(d.case_quantity)*n(d.cases)):"";
 }
 function buildSources(){
  const components=new Map(),warnings=[],errors=[],lineIssues=new Map();let valid=drafts.size>0;
  if(!drafts.size)errors.push("Add at least one assembly. Cancel the request instead of removing its final item.");
  for(const d of drafts.values()){
   const r=d.row,q=n(d.quantity),c=n(d.case_quantity),issues=[];lineIssues.set(r.item_id,issues);
   if(!whole(d.quantity)||!whole(d.case_quantity)){valid=false;issues.push("Enter units per case and cases requested.");continue;}
   if(q%c)warnings.push(`${r.item_name}: ${fmt(q%c)} partial units from a manually edited or existing request.`);
   if(!r.bom.length||r.bom.length>200){valid=false;issues.push("Invalid BOM.");continue;}
   for(const b of r.bom){
    if(!b.component_id||!validComponent(b)){valid=false;issues.push(`Invalid component: ${b.component_name}`);continue;}
    let x=components.get(b.component_id);
    if(!x){
     const old=pickSnapshot.get(b.component_id);
     const own=editingRequest&&["PENDING_PICK","PICKING"].includes(editingRequest.status)&&old?Math.max(0,physicalRequired(old)-n(old.picked_quantity)):0;
     const avail=old?.stock_available!=null?Math.max(0,n(old.stock_available)-n(old.other_reserved)):b.stock_available!=null?Math.max(0,n(b.stock_available)-Math.max(0,n(b.reserved)-own)):b.available==null?null:n(b.available);
     x={id:b.component_id,name:b.component_name,type:b.component_type??old?.component_type,required:0,available:avail,picked:n(old?.picked_quantity),assemblies:new Set()};
     components.set(b.component_id,x);
    }
    x.assemblies.add(r.item_id);x.required=dec(x.required+componentTotal(b,q));
   }
  }
  for(const x of components.values()){
   const excluded=excludedComponents.has(x.id),legacy=sourceDraft.has(x.id)?n(sourceDraft.get(x.id)):0;
   x.excluded=excluded;x.vivid=excluded?x.required:legacy;
   x.toPick=Math.max(0,dec(x.required-x.vivid));x.remaining=Math.max(0,dec(x.toPick-x.picked));
   let issue="";
   if(x.vivid+x.picked>x.required){issue=`${x.name}: reconcile recorded picks/exclusions`;errors.push(issue);}
   else if(x.remaining>0&&(x.available==null||x.remaining>x.available)){issue=`${x.name} (${x.available==null?"availability unknown":fmt(dec(x.remaining-x.available))+" short"})`;errors.push(issue);}
   x.issue=issue;
   if(issue){valid=false;for(const id of x.assemblies)lineIssues.get(id).push(issue);}
  }
  for(const old of pickSnapshot.values())if(!components.has(old.component_item_id)&&n(old.picked_quantity)>0){valid=false;errors.push(`${old.component_name}: reconcile ${fmt(old.picked_quantity)} recorded picks before removing this component.`);}
  return {valid,components:[...components.values()].sort((a,b)=>a.name.localeCompare(b.name)),warnings,errors,lineIssues};
 }
 function renderDraft(){
  $("create-items").innerHTML=drafts.size?`<table><thead><tr><th>Assembly</th><th>Units / Case</th><th>Current Demand</th><th>Cases Requested</th><th>Total Requested</th><th>Component Availability</th><th>Action</th></tr></thead><tbody>${[...drafts.values()].map(d=>`<tr><td><strong>${esc(d.row.item_name)}</strong></td><td>${qtyInput(d.case_quantity,`data-batch-id="${esc(d.row.item_id)}" data-batch-field="case_quantity" aria-label="Units per case for ${esc(d.row.item_name)}"`)}</td>${numCell(demandFor(d))}<td>${qtyInput(d.cases,`data-batch-id="${esc(d.row.item_id)}" data-batch-field="cases" aria-label="Cases requested for ${esc(d.row.item_name)}"`)}</td><td class="numeric" data-batch-total="${esc(d.row.item_id)}">${whole(d.quantity)?fmt(d.quantity):"—"}</td><td class="batch-status" data-batch-status="${esc(d.row.item_id)}"></td><td><button type="button" class="secondary small" data-edit-item="${esc(d.row.item_id)}">Edit BOM</button> <button type="button" class="danger small" data-remove-item="${esc(d.row.item_id)}">Remove</button></td></tr>`).join("")}</tbody></table>`:empty("Select assemblies from the dashboard or add an assembly below.");
  refreshEntryOptions();renderEntryPreview();updateDraftChecks();
 }
 function updateDraftChecks(){
  const f=buildSources();
  for(const el of $("create-items").querySelectorAll("[data-batch-total]")){const d=drafts.get(el.dataset.batchTotal);el.textContent=d&&whole(d.quantity)?fmt(d.quantity):"—";}
  for(const el of $("create-items").querySelectorAll("[data-batch-status]")){
   const d=drafts.get(el.dataset.batchStatus),issues=f.lineIssues.get(el.dataset.batchStatus)||[];
   el.innerHTML=!d||!whole(d.quantity)||!whole(d.case_quantity)?'<span class="muted">Enter case quantities</span>':issues.length?`<span class="batch-no" aria-label="Insufficient components">✕ ${issues.map(esc).join("<br>")}</span>`:'<span class="batch-yes" aria-label="All included components available">✓ Available</span>';
  }
  $("create-consolidated").innerHTML=f.components.length?`<table><thead><tr><th>Include in Pick</th><th>Component</th><th>Component Type</th><th>Total BOM Qty</th><th>Request Qty</th><th>Available*</th><th>Picked</th><th>Availability</th></tr></thead><tbody>${f.components.map(b=>`<tr class="${b.excluded?"excluded-component":""}"><td class="center"><input type="checkbox" data-include-component="${esc(b.id)}" aria-label="Include ${esc(b.name)} in physical pick" ${b.excluded?"":"checked"} ${b.picked>0&&!b.excluded?"disabled":""}></td>${cell(b.name)}${cell(b.type||"Unclassified")}${numCell(b.required)}${numCell(b.toPick)}${numCell(b.available)}${numCell(b.picked)}<td>${b.issue?`<span class="batch-no">✕ ${esc(b.issue)}</span>`:b.excluded?'<span class="muted">Excluded from shipment</span>':`<span class="batch-yes">✓ Available</span>${b.vivid>0?`<div class="sub">${fmt(b.vivid)} previously excluded</div>`:""}`}${b.vivid>0&&!b.excluded?` <button class="secondary small" type="button" data-restore-component="${esc(b.id)}">Include all</button>`:""}</td></tr>`).join("")}</tbody></table>`:empty("Enter case quantities to calculate the combined component list.");
  $("draft-count").textContent=`${fmt(drafts.size)} assemblies · ${fmt([...drafts.values()].reduce((a,d)=>a+(whole(d.quantity)?n(d.quantity):0),0))} units`;
  $("create-warnings").hidden=!f.warnings.length;$("create-warnings").innerHTML=f.warnings.map(w=>`<div>${esc(w)}</div>`).join("");
  $("create-validation").hidden=!f.errors.length;$("create-validation").innerHTML=f.errors.map(w=>`<div>${esc(w)}</div>`).join("");
  $("create-submit").disabled=!f.valid||!!entryId||busy||editorLoading||stale;
  $("request-save-hint").textContent=entryId?"Apply or cancel the advanced BOM edit before saving.":f.valid?"All included components are available.":drafts.size?"Complete case quantities and resolve shortages before saving.":"Add assemblies to begin.";
  $("create-submit").textContent=editingRequest?"Save Request Changes":"Submit Packing Request";
 }

 async function loadEditorTarget(id,initialIds=[]){
  const serial=++editorSerial,previous=editingRequest?.id||"";editorLoading=true;
  $("create-submit").disabled=true;$("entry-add").disabled=true;$("request-target").disabled=true;
  try{
   let d=null;
   if(id){
    d=await rpc("get_external_manufacturing_request",{p_request_id:id});
    if(!editableRequest(d.request))throw Error("This request has already shipped or closed. Start a new request.");
   }
   if(serial!==editorSerial)return;
   editingRequest=d?.request||null;sourceDraft=new Map();pickSnapshot=new Map();originalQuantities=new Map();drafts=new Map();excludedComponents=new Set();
   if(d){
    for(const l of d.lines){drafts.set(l.item_id,existingDraft(l));originalQuantities.set(l.item_id,n(l.quantity));}
    for(const p of d.picks){pickSnapshot.set(p.component_item_id,p);if(n(p.at_vivid_quantity)===n(p.required_quantity))excludedComponents.add(p.component_item_id);else sourceDraft.set(p.component_item_id,String(p.at_vivid_quantity??0));}
   }
   $("create-po").value=editingRequest?.po_number||"";$("create-po-url").value=editingRequest?.po_url||"";$("create-notes").value=editingRequest?.notes||"";
   $("request-target").innerHTML=requestOptions();$("request-target").value=id||"";
   $("create-title").textContent=editingRequest?`Edit Packing Request · ${requestNo(editingRequest)}`:"New Packing Request";
   $("edit-stage-note").hidden=!editingRequest;$("edit-stage-note").textContent=editingRequest?`Current status: ${statuses[editingRequest.status]}. Saving changes returns previously picked or approved requests to Picking for reconfirmation. Already recorded physical picks and adjustment references are retained.`:"";
   $("editor-discrepancies").innerHTML=d?discrepancyPanel(d,true):"";
   const rows=initialIds.map(id=>workspace.items.find(x=>x.item_id===id&&eligible(x))).filter(Boolean);
   for(const r of rows)if(!drafts.has(r.item_id))drafts.set(r.item_id,defaultDraft(r));
   editorDirty=false;editorLoading=false;
   setEntry("");renderDraft();say("","info","create-error");
  }catch(e){if(serial===editorSerial){$("request-target").value=previous;error(e,"create-error");}}
  finally{if(serial===editorSerial){editorLoading=false;$("request-target").disabled=false;updateDraftChecks();renderEntryPreview();}}
 }
 async function openEditor(id=null){
  if(!can("create")||busy||stale||editorLoading)return;
  if($("detail-dialog").open&&unsavedPickProgress()){error(Error("Save Pick Progress before editing the assembly request so your entered quantities and notes are retained."),"detail-error");return;}
  const ids=id?[]:[...selected];editorInitialIds=ids;
  if(ids.length>100){error(Error("Select at most 100 assemblies per request."));return;}
  if($("detail-dialog").open)$("detail-dialog").close();
  $("request-target").innerHTML=requestOptions();$("create-title").textContent="Packing Request";
  say("","info","create-error");$("create-dialog").showModal();
  await loadEditorTarget(id,ids);
 }
 function createDraft(){return openEditor();}
 async function changeTarget(){
  if(busy||editorLoading)return;
  const value=$("request-target").value,old=editingRequest?.id||"";
  if(value===old)return;
  if((editorDirty||entryId)&&!window.confirm("Switch requests and discard unsaved changes?")){$("request-target").value=old;return;}
  await loadEditorTarget(value,editorInitialIds);
 }
 function removeDraft(id){
  if(busy||editorLoading)return;
  drafts.delete(id);if(entryId===id)setEntry("");editorDirty=true;renderDraft();
 }
 async function createRequest(){
  if(!can("create")||busy||stale||editorLoading)return;
  if(entryId){error(Error("Click Add to Request or Update Item to include the assembly you are editing, or clear the assembly selection."),"create-error");return;}
  const f=buildSources();if(!f.valid)return;
  let poUrl;try{poUrl=normalizePoUrl($("create-po-url").value);}catch(e){error(e,"create-error");return;}
  const edit=editingRequest;
  if(!window.confirm(`${edit?"Save changes to "+requestNo(edit):"Submit "+drafts.size+" assembly(s) for external packaging"}?${edit&&["PICKED","QA","READY_TO_SHIP"].includes(edit.status)?"\n\nThis returns the request to Picking and clears its previous approval.":""}${f.warnings.length?`\n\nReview ${f.warnings.length} warnings. Continue only if intentional.`:""}`))return;
  busy=true;$("create-submit").disabled=true;$("create-close").disabled=true;$("request-target").disabled=true;
  try{
   const r=await rpc("save_external_manufacturing_assemblies",{p_request_id:edit?.id??null,p_expected_revision:edit?.revision??null,p_lines:[...drafts.values()].map(d=>({item_id:d.row.item_id,quantity:Number(d.quantity),case_quantity:Number(d.case_quantity),instructions:d.instructions,expected_bom:d.row.bom_fingerprint,components:d.row.bom.map(b=>({component_item_id:b.component_id,required_quantity_override:b.required_quantity_override==null?null:String(b.required_quantity_override).trim()}))})),p_component_sources:Object.fromEntries(f.components.map(b=>[b.id,decText(b.vivid)])),p_po_number:$("create-po").value,p_notes:$("create-notes").value,p_po_url:poUrl});
   if(!r?.success)throw Error("Request save not confirmed.");
   editorDirty=false;$("create-dialog").close();selected.clear();tab="queue";$("queue-filter").value="open";say(edit?"Packing request updated.":"Packing request submitted.","success");await refreshAfterWrite();
   if(r.request_id&&!stale)await openRequest(r.request_id);
  }catch(e){error(e,"create-error");}
  finally{busy=false;$("create-close").disabled=false;$("request-target").disabled=false;updateDraftChecks();render();}
 }

 function lineTable(lines){return `<div class="table-wrap compact"><table><thead><tr><th>Master Assembly</th><th>Total Qty</th><th>Units / Case</th><th>Full Cases</th><th>Partial Units</th><th>Received</th><th>Short</th><th>Outstanding</th></tr></thead><tbody>${lines.map(l=>`<tr><td><strong>${esc(l.item_name)}</strong><div class="sub">BOM ${esc(l.bom_revision||"—")}</div></td>${numCell(l.quantity)}${numCell(l.case_quantity)}${numCell(Math.floor(n(l.quantity)/n(l.case_quantity)))}${numCell(n(l.quantity)%n(l.case_quantity))}${numCell(l.received_quantity)}${numCell(l.short_quantity)}${numCell(outstanding(l))}</tr>`).join("")}</tbody></table></div>`;}
 function assemblyDetails(lines){return lines.map(l=>`<details><summary>${esc(l.item_name)} · ${fmt(l.quantity)} units · ${fmt(l.case_quantity)} per case</summary>${l.instructions?`<p class="pre">${esc(l.instructions)}</p>`:""}<div class="table-wrap compact"><table><thead><tr><th>BOM Component</th><th>Qty / Assembly</th><th>Required Qty</th></tr></thead><tbody>${l.components.map(c=>`<tr><td>${esc(c.component_name)}${c.is_custom_component?'<div class="sub">Added component</div>':c.required_quantity_override!=null?'<div class="sub">Custom total</div>':""}</td>${numCell(c.is_custom_component?null:c.qty_per_assembly)}${numCell(c.required_quantity)}</tr>`).join("")}</tbody></table></div></details>`).join("");}
 function discrepancyFacts(x,includeFound=true){
  return `<div class="discrepancy-values"><span>Required for shipment: <strong>${fmt(physicalRequired(x))}</strong></span><span>Picked: <strong>${fmt(x.picked_quantity)}</strong></span><span>Imported available: <strong>${fmt(x.stock_available)}</strong></span>${includeFound?`<span>Quantity found: <strong>${x.found_quantity==null?"Not entered":fmt(x.found_quantity)}</strong></span>`:""}</div>`;
 }
 function discrepancyPanel(d,editor=false){
  const pending=openDiscrepancies(d),resolved=(d.discrepancies||[]).filter(x=>x.resolved_at);
  if(!pending.length&&(editor||!resolved.length))return "";
  const resolve=!editor&&can("create")&&editableRequest(d.request)&&!stale;
  const card=x=>`<article class="discrepancy-report ${x.resolved_at?"resolved":""}" id="${editor?"editor-":"inventory-"}discrepancy-${esc(x.id)}" tabindex="-1"><div class="row"><strong>${esc(x.component_name)}</strong><span class="pill ${x.resolved_at?"completed":"inventory-flag"}">${x.resolved_at?"Resolved":"Needs review"}</span></div><p class="pre">${esc(x.reason)}</p>${discrepancyFacts(x)}<div class="muted small-text">Reported ${dt(x.reported_at)} ET by ${esc(x.reported_by_name||"—")} · Quantities shown are from the report.</div>${x.resolved_at?`<div class="resolution-note"><strong>Resolution</strong><p class="pre">${esc(x.resolution_note)}</p><div class="muted small-text">Resolved ${dt(x.resolved_at)} ET by ${esc(x.resolved_by_name||"—")}</div></div>`:resolve?`<div class="actions"><button type="button" class="secondary small" data-resolve-discrepancy="${esc(x.id)}">Mark Resolved</button></div>`:""}</article>`;
  return `<section class="inventory-discrepancies" ${editor?"":"id=\"detail-discrepancies\""}>${pending.length?`<div class="inventory-alert" role="status"><strong>${fmt(pending.length)} component inventory ${pending.length===1?"discrepancy needs":"discrepancies need"} review.</strong><p>${editor?"Use the reports below to revise the assembly request. Saving changes keeps each flag open; return to the request and mark it resolved after review.":"Other components can still be picked. Resolve these reports before marking the request picked or sending it to the next stage."}</p>${!editor&&resolve?detailButton("edit-request","Edit Assembly Request"):""}</div>${pending.map(card).join("")}`:""}${!editor&&resolved.length?`<details><summary>Resolved inventory discrepancies (${fmt(resolved.length)})</summary>${resolved.map(card).join("")}</details>`:""}</section>`;
 }
 function pickTable(d,edit,verify){
  const picks=d.picks.filter(p=>physicalRequired(p)>0),excluded=d.picks.filter(p=>n(p.at_vivid_quantity)>0),reports=new Map(openDiscrepancies(d).map(x=>[x.component_item_id,x]));
  return `<div class="table-wrap compact"><table><thead><tr>${verify?"<th>Verified</th>":""}<th>Component</th><th>Component Type</th><th>Qty to Pick</th><th>Available*</th><th>Bin Suggestions*</th><th>Picked Qty</th>${edit?"<th>Pick Actions</th>":""}</tr></thead><tbody>${picks.map(p=>{
   const report=reports.get(p.component_item_id);
   return `<tr data-pick-row="${esc(p.id)}" ${report?'class="inventory-discrepancy-row"':""}>${verify?`<td class="center"><input type="checkbox" data-verify="${esc(p.id)}" aria-label="Verify ${esc(p.component_name)}"></td>`:""}<td>${esc(p.component_name)}${report?'<div class="sub need">Inventory discrepancy</div>':""}</td>${cell(p.component_type||"Unclassified")}${numCell(physicalRequired(p))}${numCell(p.available)}<td class="wrap bins">${p.bins.slice(0,5).map(b=>`${esc(b.bin||"No bin")} (${fmt(b.available)})`).join("<br>")||"—"}</td><td>${edit?qtyInput(p.picked_quantity,`data-picked="${esc(p.id)}" aria-label="Picked quantity for ${esc(p.component_name)}"`):fmt(p.picked_quantity)}</td>${edit?`<td class="pick-actions"><button type="button" class="secondary small" data-confirm-pick="${esc(p.id)}">Confirm Full Pick</button>${report?`<button type="button" class="secondary small discrepancy-button" data-view-discrepancy="${esc(report.id)}">View Discrepancy</button>`:`<button type="button" class="secondary small discrepancy-button" data-report-discrepancy="${esc(p.id)}">Report Discrepancy</button>`}</td>`:""}</tr>`;
  }).join("")||`<tr><td colspan="${6+Number(verify)+Number(edit)}">No physical components included in this pick.</td></tr>`}</tbody></table></div>${excluded.length?`<details><summary>Excluded from physical pick (${excluded.length} components)</summary>${excluded.map(p=>`<div>${esc(p.component_name)} — ${fmt(p.at_vivid_quantity)}</div>`).join("")}</details>`:""}<p class="muted small-text">*Latest imported inventory. Use Report Discrepancy when the physical inventory does not match. Component exclusions are set by the request creator.</p>`;
 }
 function confirmPick(button){const p=detail?.picks.find(x=>x.id===button.dataset.confirmPick),row=button.closest("[data-pick-row]"),picked=row?.querySelector("[data-picked]");if(!p||!picked||busy||stale)return;picked.value=decText(physicalRequired(p));say("","info","detail-error");}
 function detailButton(action,label,kind="secondary",disabled=false){return `<button type="button" class="${kind}" data-action="${esc(action)}" ${disabled?"disabled":""}>${esc(label)}</button>`;}
 function priorityTable(d){
 const edit=can("create")&&!stale;
 return `<div class="table-wrap compact"><table><thead><tr><th>Assembly</th><th>Outstanding Units</th><th>Units / Case</th><th>Priority Back Orders*</th><th>Priority Units Outstanding</th><th>Last Requested</th>${edit?"<th>Priority Cases</th><th>Action</th>":""}</tr></thead><tbody>${d.lines.filter(l=>outstanding(l)>0).map(l=>`<tr>${cell(l.item_name)}${numCell(outstanding(l))}${numCell(l.case_quantity)}${numCell(workspace.items.find(i=>i.item_id===l.item_id)?.priority_backorders??null)}${numCell(l.priority_quantity??0)}${cell(dt(l.priority_requested_at))}${edit?`<td>${qtyInput(String(Math.floor(n(l.priority_quantity)/n(l.case_quantity))),`data-priority-cases="${esc(l.id)}" aria-label="Priority cases for ${esc(l.item_name)}"`)}</td><td><button class="secondary small" type="button" data-set-priority="${esc(l.id)}">Save Priority</button></td>`:""}</tr>`).join("")}</tbody></table></div><p class="muted small-text">*Current imported priority back-order quantities. Priority quantities are part of existing requests; receipts reduce outstanding priority units first.</p>`;
}
 function renderDetail(){
  if(!detail)return;const d=detail,r=d.request,st=r.status,editPick=can("pick")&&["PENDING_PICK","PICKING"].includes(st)&&!stale,verify=can("qa")&&st==="QA"&&!stale,receive=can("receive")&&st==="AT_VIVID"&&!stale,manage=can("manage")&&!stale,inventoryHold=needsInventoryReview(d);
  $("detail-title").textContent=requestNo(r)+" · "+statuses[st];$("detail-subtitle").textContent=`Created ${dt(r.created_at)} ET by ${r.created_by_name} · ${r.vendor}`;
  let controls="";
  if(editableRequest(r)&&can("create")&&!stale)controls+=detailButton("edit-request","Edit Assembly Request");
  if(editPick)controls+=`${st==="PENDING_PICK"?detailButton("start_pick","Start Picking"):""}${detailButton("save_pick","Save Pick Progress")}${detailButton("mark_picked","Mark Picked","primary",inventoryHold)}`;
  if(st==="PICKED"&&can("qa")&&!stale)controls+=detailButton("start_qa","Start QA","primary",inventoryHold);
  if(verify)controls+=detailButton("approve_qa","Approve QA","primary",inventoryHold);
  if(["PICKED","QA","READY_TO_SHIP"].includes(st)&&can("qa")&&!stale)controls+=detailButton("return_pick","Return to Picking");
  if(r.qa_at&&["READY_TO_SHIP","AT_VIVID","COMPLETED"].includes(st))controls+=detailButton("print-slip","Packing Slip / Instructions");
  if(st==="READY_TO_SHIP"&&can("ship")&&!stale)controls+=detailButton("ship","Confirm Sent to Vivid","primary",inventoryHold);
  if(receive)controls+=detailButton("receive","Record Receipts","primary");
  if(manage&&["PENDING_PICK","PICKING"].includes(st)&&!r.adjustment_refs&&!d.picks.some(p=>n(p.picked_quantity)>0))controls+=detailButton("cancel","Cancel Request","danger");
  $("detail-body").innerHTML=`${discrepancyPanel(d)}<div class="detail-grid"><div><span>Created By</span><strong>${esc(r.created_by_name)}</strong></div><div><span>Picked By</span><strong>${esc(r.picked_by_name||"—")}</strong><small>${dt(r.picked_at)}</small></div><div><span>QA Approved By</span><strong>${esc(r.qa_by_name||"—")}</strong><small>${dt(r.qa_at)}</small></div><div><span>Sent to Vivid</span><strong>${esc(r.shipped_by_name||"—")}</strong><small>${dt(r.shipped_at)}</small></div></div><div class="muted">PO: ${poReference(r,"N/A")} · Inventory adjustment references: ${esc(r.adjustment_refs||"—")}</div>${open(r)&&can("po")&&!stale?`<div class="inline-po"><label>Packaging PO Reference<input id="detail-po" maxlength="200" value="${esc(r.po_number||"")}"></label><label class="po-url-field">PO Link (optional)<input id="detail-po-url" type="url" inputmode="url" maxlength="2048" value="${esc(r.po_url||"")}" placeholder="https://..." aria-describedby="detail-po-url-note"><span id="detail-po-url-note" class="muted small-text">Paste the full HTTPS link. Clear this field and save to remove the link.</span></label>${detailButton("set_po","Save PO")}</div>`:""}${r.notes?`<p class="pre">${esc(r.notes)}</p>`:""}<div class="row"><h3>Assembly Quantities</h3>${editableRequest(r)&&can("create")&&!stale?detailButton("edit-request","Edit Assembly Request"):""}</div>${lineTable(d.lines)}<h3>Assembly BOM & Case Instructions</h3>${assemblyDetails(d.lines)}<div class="row"><h3>Consolidated Component Pick List</h3><button class="secondary small" type="button" data-action="print-pick">Print Pick List</button></div>${pickTable(d,editPick,verify)}${editPick?`<div class="form-grid"><label class="full">Inventory Adjustment Transaction Number(s)<textarea id="detail-adjustment" rows="2" maxlength="2000" placeholder="Enter manual NetSuite transaction references">${esc(r.adjustment_refs||"")}</textarea></label><label class="full">Picker Comments<textarea id="detail-picker-note" rows="2" maxlength="4000">${esc(r.picker_notes||"")}</textarea></label></div><div class="muted">Report a discrepancy on the affected component when inventory does not match. Mark Picked requires all included components to be physically picked and all discrepancy reports to be resolved.</div>`:r.picker_notes?`<p class="pre">Picker notes: ${esc(r.picker_notes)}</p>`:""}${verify?`<label class="check-label"><input type="checkbox" id="qa-cases"> I verified the assembly and case quantities, component exclusions and instructions.</label>`:""}${st==="AT_VIVID"?`<h3>Priority Packaging Requests</h3>${priorityTable(d)}<h3>Receive Finished Assemblies</h3><div class="table-wrap compact"><table><thead><tr><th>Assembly</th><th>Sent</th><th>Received</th><th>Outstanding</th>${receive?"<th>Receive Qty</th>":""}${manage?"<th>Discrepancy</th>":""}</tr></thead><tbody>${d.lines.map(l=>`<tr>${cell(l.item_name)}${numCell(l.quantity)}${numCell(l.received_quantity)}${numCell(outstanding(l))}${receive?`<td>${outstanding(l)>0?qtyInput("",`data-receive="${esc(l.id)}" aria-label="Receive quantity for ${esc(l.item_name)}" placeholder="0"`):"—"}</td>`:""}${manage?`<td>${outstanding(l)>0?`<button type="button" class="secondary small" data-close-short="${esc(l.id)}">Close short</button>`:"—"}</td>`:""}</tr>`).join("")}</tbody></table></div>${receive?`<label>NetSuite Transaction Reference (optional)<input id="receipt-reference" maxlength="500" placeholder="Manual receipt/adjustment number"></label><label class="check-label"><input id="receipt-in-snapshot" type="checkbox"> This receipt is already included in the current on-hand snapshot.</label><p class="muted small-text">If unchecked, this receipt temporarily contributes to estimated supply until the next inventory import. Make sure the manual NetSuite inventory transaction is reflected in that import.</p>`:""}`:""}${open(r)&&(verify||receive||manage||can("qa")||can("ship"))?`<label>Action Comments / Discrepancy Reason<textarea id="detail-comment" rows="2" maxlength="4000" placeholder="Optional except when returning, cancelling or closing a shortage"></textarea></label>`:""}<h3>Request Comments</h3><div class="comment-box">${d.events.filter(e=>e.event_type==="COMMENT").map(e=>`<div class="history-row"><strong>${esc(e.actor_name)}</strong><span>${dt(e.occurred_at)} ET</span><div class="pre">${esc(e.comment)}</div></div>`).join("")||empty("No comments yet.")}<label>Add Comment<textarea id="request-comment" rows="2" maxlength="4000"></textarea></label><div class="actions">${detailButton("comment","Post Comment")}</div></div><h3>Receipts</h3>${d.lines.flatMap(l=>l.receipts.map(z=>`<div class="history-row"><strong>${esc(l.item_name)} · ${fmt(z.quantity)} units</strong><span>${dt(z.received_at)} ET · ${esc(z.received_by_name)} · ${esc(z.transaction_reference||"No transaction reference")}</span>${z.comment?`<div class="pre">${esc(z.comment)}</div>`:""}</div>`)).join("")||empty("No receipts recorded.")}<h3>Activity History</h3>${d.events.filter(e=>e.event_type!=="COMMENT").map(e=>`<div class="history-row"><strong>${esc(eventLabels[e.event_type]||e.event_type)}</strong><span>${dt(e.occurred_at)} ET · ${esc(e.actor_name)}${e.details?.new_status?" · "+esc(statuses[e.details.new_status]||e.details.new_status):""}</span>${e.details?.component_name?`<div>Component: ${esc(e.details.component_name)}</div>`:""}${poHistoryMarkup(e)}${e.comment?`<div class="pre">${esc(e.comment)}</div>`:""}${e.details?.adjustment_refs?`<div>Adjustment: ${esc(e.details.adjustment_refs)}</div>`:""}${e.details?.transaction_reference?`<div>Transaction: ${esc(e.details.transaction_reference)}</div>`:""}</div>`).join("")||empty("No activity.")}`;
  $("detail-actions").innerHTML=controls||'<span class="muted">No editing actions for this status and permission.</span>';
 }
 async function openRequest(id){
  const serial=++detailSerial;
  try{const d=await rpc("get_external_manufacturing_request",{p_request_id:id});if(serial!==detailSerial)return;detail=d;say("","info","detail-error");renderDetail();if(!$("detail-dialog").open)$("detail-dialog").showModal();}catch(e){if($("detail-dialog").open)error(e,"detail-error");else error(e);}
 }
 async function refreshAfterWrite(){
  try{await load();}catch(e){stale=true;error(Error("Saved, but refresh failed. Click Refresh before editing again: "+e.message));render();}
 }
 function detailPayload(action,lineId){
  const d=detail,r=d.request,comment=$("detail-comment")?.value.trim()||"",data={comment};
  if(["mark_picked","start_qa","approve_qa","ship"].includes(action)&&needsInventoryReview(d))throw Error("Resolve the component inventory discrepancies before continuing this request.");
  if(["save_pick","mark_picked"].includes(action)){
   const entered=new Map([...$("detail-body").querySelectorAll("[data-picked]")].map(el=>[el.dataset.picked,editorNumber(el.value)]));
   const picks=d.picks.map(row=>({id:row.id,quantity:physicalRequired(row)>0?entered.get(row.id)??"": "0"}));
   for(const p of picks){const row=d.picks.find(x=>x.id===p.id);if(!pickNumber(p.quantity)||!row||n(p.quantity)>physicalRequired(row))throw Error("Picked quantity must not exceed the physical requirement.");if(action==="mark_picked"&&n(p.quantity)!==physicalRequired(row))throw Error("Confirm all included components before marking picked.");}
   data.picks=picks;data.adjustment_refs=$("detail-adjustment").value;data.comment=$("detail-picker-note").value;
  }
  if(action==="approve_qa"){
   data.verified_ids=[...$("detail-body").querySelectorAll("[data-verify]:checked")].map(el=>el.dataset.verify).concat(d.picks.filter(p=>physicalRequired(p)===0).map(p=>p.id));
   if(data.verified_ids.length!==d.picks.length||!$("qa-cases")?.checked)throw Error("Verify every component and assembly/case quantity before approving.");
   data.case_quantities_verified=true;
  }
  if(action==="receive"){
   const receipts=[...$("detail-body").querySelectorAll("[data-receive]")].filter(el=>el.value.trim()!==""&&el.value.trim()!=="0").map(el=>({line_id:el.dataset.receive,quantity:el.value.trim()}));
   if(!receipts.length)throw Error("Enter at least one received quantity.");
   for(const z of receipts){const l=d.lines.find(x=>x.id===z.line_id);if(!whole(z.quantity)||!l||n(z.quantity)>outstanding(l))throw Error("Receipt must be a positive whole quantity no greater than outstanding.");}
   data.receipts=receipts;data.transaction_reference=$("receipt-reference").value;data.already_in_snapshot=$("receipt-in-snapshot").checked;
  }
  if(action==="comment"){data.comment=$("request-comment").value.trim();if(!data.comment)throw Error("Enter a comment.");}
  if(action==="set_po"){data.po_number=$("detail-po").value.trim();data.po_url=normalizePoUrl($("detail-po-url").value);}
  if(action==="set_priority"){const l=d.lines.find(x=>x.id===lineId),value=[...$("detail-body").querySelectorAll("[data-priority-cases]")].find(e=>e.dataset.priorityCases===lineId)?.value.trim();if(!l||!/^\d{1,7}$/.test(value??"")||n(value)*n(l.case_quantity)>outstanding(l))throw Error("Enter a whole number of priority cases within the outstanding quantity.");data.line_id=l.id;data.quantity=n(value)*n(l.case_quantity);}
  if(["return_pick","cancel","close_short"].includes(action)&&!comment)throw Error("Enter an explanation in Action Comments.");
  if(action==="close_short")data.line_ids=[lineId];
  return data;
 }
 function showDiscrepancy(id){
  const el=$("inventory-discrepancy-"+id);if(!el)return;
  el.scrollIntoView({block:"nearest",behavior:"smooth"});el.focus({preventScroll:true});
 }
 function unsavedPickProgress(){
  if(!detail||!$("detail-adjustment"))return false;
  return [...$("detail-body").querySelectorAll("[data-picked]")].some(el=>n(el.value)!==n(detail.picks.find(p=>p.id===el.dataset.picked)?.picked_quantity))||$("detail-adjustment").value!==(detail.request.adjustment_refs||"")||$("detail-picker-note").value!==(detail.request.picker_notes||"");
 }
 function openDiscrepancy(mode,id){
  if(!detail||busy||stale)return;
  const r=detail.request,reporting=mode==="report";
  if(reporting?(!can("pick")||!["PENDING_PICK","PICKING"].includes(r.status)):(!can("create")||!editableRequest(r)))return;
  const item=reporting?detail.picks.find(p=>p.id===id&&physicalRequired(p)>0):openDiscrepancies(detail).find(x=>x.id===id);
  if(!item)return;
  if(reporting){
   const existing=openDiscrepancies(detail).find(x=>x.component_item_id===item.component_item_id);
   if(existing){showDiscrepancy(existing.id);return;}
  }else if(unsavedPickProgress()){error(Error("Save Pick Progress before resolving a discrepancy so your entered quantities and notes are retained."),"detail-error");return;}
  let snapshot=item;
  if(reporting){
   try{const progress=detailPayload("save_pick");snapshot={...item,picked_quantity:progress.picks.find(p=>p.id===item.id).quantity};}
   catch(e){error(e,"detail-error");return;}
  }
  discrepancyContext={mode,id,requestId:r.id,revision:r.revision};
  $("discrepancy-title").textContent=reporting?"Report Inventory Discrepancy":"Resolve Inventory Discrepancy";
  $("discrepancy-component").textContent=item.component_name;
  $("discrepancy-snapshot").innerHTML=discrepancyFacts(snapshot,!reporting)+(reporting?"":`<p class="pre">${esc(item.reason)}</p><div class="muted small-text">Reported by ${esc(item.reported_by_name||"—")} · ${dt(item.reported_at)} ET</div>`);
  $("discrepancy-found-label").hidden=!reporting;$("discrepancy-found").value="";$("discrepancy-reason").value="";
  $("discrepancy-reason-label").textContent=reporting?"What did you find? (required)":"How was this resolved? (required)";
  $("discrepancy-reason").placeholder=reporting?"Describe the discrepancy and which bin(s) you checked.":"Describe the correction, revised request, or inventory verification.";
  $("discrepancy-help").textContent=reporting?"Reporting also saves your current pick quantities, adjustment references and picker comments. Other components can still be picked while the request waits for review.":"Revise the assembly request first if needed. Resolving this report records your explanation; all open reports must be resolved before the request can move forward.";
  $("discrepancy-submit").textContent=reporting?"Report Discrepancy & Save Progress":"Mark Resolved";
  say("","info","discrepancy-error");$("discrepancy-dialog").showModal();$("discrepancy-reason").focus();
 }
 async function saveDiscrepancy(){
  const context=discrepancyContext;
  if(!context||!detail||busy||stale)return;
  const reporting=context.mode==="report",reason=$("discrepancy-reason").value.trim(),found=$("discrepancy-found").value.trim();
  let data;
  try{
   if(detail.request.id!==context.requestId||detail.request.revision!==context.revision)throw Error("This request changed. Reload it before submitting the discrepancy.");
   if(!reason||reason.length>4000)throw Error(reporting?"Enter a discrepancy description (up to 4,000 characters).":"Enter a resolution note (up to 4,000 characters).");
   if(reporting){
    if(found&&!pickNumber(found))throw Error("Quantity found must be zero or a positive number, or leave it blank.");
    data={...detailPayload("save_pick"),pick_id:context.id,reason,found_quantity:found||null};
   }else data={discrepancy_id:context.id,comment:reason};
  }catch(e){error(e,"discrepancy-error");return;}
  busy=true;
  const disabled=[...$("discrepancy-dialog").querySelectorAll("button,input,textarea")].map(e=>[e,e.disabled]);disabled.forEach(([e])=>e.disabled=true);
  try{
   await rpc("update_external_manufacturing_request",{p_request_id:context.requestId,p_expected_revision:context.revision,p_action:reporting?"report_discrepancy":"resolve_discrepancy",p_data:data});
   $("discrepancy-dialog").close();say(reporting?"Inventory discrepancy reported and pick progress saved.":"Inventory discrepancy resolved.","success");
   await refreshAfterWrite();
   try{detail=await rpc("get_external_manufacturing_request",{p_request_id:context.requestId});renderDetail();}
   catch(e){stale=true;renderDetail();error(Error("Saved. Reload the request before continuing: "+e.message),"detail-error");}
  }catch(e){error(e,"discrepancy-error");}
  finally{busy=false;disabled.forEach(([e,v])=>e.disabled=v);render();}
 }
 async function runAction(action,lineId){
  if(!detail||busy||stale)return;
  let data;try{data=detailPayload(action,lineId);}catch(e){error(e,"detail-error");return;}
  const confirmText={mark_picked:"Confirm all included components have been picked and manual adjustments are documented as applicable?",approve_qa:"Approve the verified component and case quantities?",ship:"Confirm this request has physically left for Vivid? This does not perform a NetSuite transaction.",receive:"Record these finished assembly receipts? This does not perform a NetSuite transaction.",return_pick:"Return this request to picking for correction?",close_short:"Close the remaining units on this assembly as a shortage (not received)?",cancel:"Cancel this unpicked request?"};
  if(confirmText[action]&&!window.confirm(confirmText[action]))return;
  const r=detail.request;
  busy=true;say("","info","detail-error");const disabled=[...$("detail-dialog").querySelectorAll("button,input,textarea")].map(e=>[e,e.disabled]);disabled.forEach(([e])=>e.disabled=true);
  try{
   await rpc("update_external_manufacturing_request",{p_request_id:r.id,p_expected_revision:r.revision,p_action:action,p_data:data});
   say("Request updated.","success");await refreshAfterWrite();
   try{detail=await rpc("get_external_manufacturing_request",{p_request_id:r.id});renderDetail();}
   catch(e){stale=true;error(Error("Update saved. Reopen the request after refreshing: "+e.message),"detail-error");}
  }catch(e){error(e,"detail-error");}
  finally{busy=false;disabled.forEach(([e,v])=>e.disabled=v);if(stale){$("detail-actions").querySelectorAll("button").forEach(b=>b.disabled=true);}render();}
 }
 function printMarkup(d,kind){
  const r=d.request,slip=kind==="slip",id=requestNo(r),when=r.shipped_at||r.qa_at||r.created_at;
  const printablePicks=d.picks.filter(p=>physicalRequired(p)>0);
  const components=`<table class="print-table"><thead><tr><th>ITEM #</th><th>DESCRIPTION</th>${slip?"<th>ORDER QTY</th><th>SHIP QTY</th>":"<th>TO PICK</th><th>PICKED QTY</th><th>BIN SUGGESTIONS</th>"}</tr></thead><tbody>${printablePicks.map(p=>`<tr><td>${esc(p.component_name)}</td><td>${esc(p.component_type||p.description)}</td>${slip?`<td>${fmt(physicalRequired(p))}</td><td>${fmt(p.picked_quantity)}</td>`:`<td>${fmt(physicalRequired(p))}</td><td>${fmt(p.picked_quantity)}</td><td>${p.bins.slice(0,5).map(b=>esc(b.bin||"No bin")).join(", ")}</td>`}</tr>`).join("")||`<tr><td colspan="${slip?4:5}">No physical components included in this shipment.</td></tr>`}</tbody></table>`;
  // Both printed documents include only physical shipment components.
  // Legacy partial exclusions are consolidated at request level, so their
  // physical quantity appears only in the main component table.
  const printableByComponent=new Map(printablePicks.map(p=>[p.component_item_id,p]));
  const instructionComponents=l=>l.components.filter(c=>{
   const p=printableByComponent.get(c.component_item_id);
   return p&&n(p.at_vivid_quantity)===0;
  });
  const instructions=`<section class="${slip?"print-next":""}"><div class="print-heading"><div><strong>Car Keys Express</strong><div>${id} · Vivid Impact</div></div><h1>ASSEMBLY INSTRUCTIONS</h1></div>${d.lines.map(l=>`<div class="print-assembly"><h2>${esc(l.item_name)}</h2><p>${fmt(l.quantity)} units · ${fmt(l.case_quantity)} units/case · ${fmt(Math.floor(n(l.quantity)/n(l.case_quantity)))} full cases${n(l.quantity)%n(l.case_quantity)?` · ${fmt(n(l.quantity)%n(l.case_quantity))} partial units`:""} · BOM ${esc(l.bom_revision||"—")}</p>${l.instructions?`<p class="pre">${esc(l.instructions)}</p>`:""}<table class="print-table"><thead><tr><th>INCLUDED COMPONENT</th><th>QTY / ASSEMBLY</th><th>REQUIRED QTY</th></tr></thead><tbody>${instructionComponents(l).map(c=>`<tr><td>${esc(c.component_name)}${c.is_custom_component?" (added component)":c.required_quantity_override!=null?" (custom total)":""}</td><td>${c.is_custom_component?"—":fmt(c.qty_per_assembly)}</td><td>${fmt(c.required_quantity)}</td></tr>`).join("")||`<tr><td colspan="3">See consolidated ${slip?"Components Delivered":"Components to Pick"} table.</td></tr>`}</tbody></table></div>`).join("")}</section>`;
  const initials=name=>String(name||"").trim().split(/\s+/).filter(Boolean).map(s=>s[0].toUpperCase()).join("")||"—";
  const assemblies=`<h2>Assembly Packaging Request</h2><table class="print-table"><thead><tr><th>ASSEMBLY</th><th>UNITS / CASE</th><th>FULL CASES</th><th>TOTAL QTY</th></tr></thead><tbody>${d.lines.map(l=>`<tr><td>${esc(l.item_name)}</td><td>${fmt(l.case_quantity)}</td><td>${fmt(Math.floor(n(l.quantity)/n(l.case_quantity)))}</td><td>${fmt(l.quantity)}</td></tr>`).join("")}</tbody></table>`;
  return `<section><div class="print-heading"><div><strong>Car Keys Express</strong><div>12101 Sycamore Station Place<br>Suite 140<br>Louisville, KY 40299<br>Phone: 502-689-0329</div></div><div class="print-right"><h1>${slip?"PACKING SLIP":"INTERNAL PICK LIST"}</h1><div>DATE: ${date(when)}<br>CUSTOMER ID: VI</div></div></div><div class="print-address"><div><h3>BILL TO:</h3>Car Keys Express<br>12101 Sycamore Station Place<br>Suite 140<br>Louisville, KY 40299<br>502-689-0329</div><div><h3>SHIP TO:</h3>Vivid Impact<br>Plantside Dr<br>Louisville, KY 40299</div></div><table class="print-table"><thead><tr><th>ORDER DATE</th><th>ORDER #</th><th>PURCHASE ORDER #</th><th>CUSTOMER CONTACT</th></tr></thead><tbody><tr><td>${date(r.created_at)}</td><td>${id}</td><td>${esc(r.po_number||"N/A")}</td><td>Vivid</td></tr></tbody></table>${assemblies}<h2>${slip?"Components Delivered":"Components to Pick"}</h2>${components}${slip?`<p>Picked By: ${esc(initials(r.picked_by_name))} · QA Approved By: ${esc(initials(r.qa_by_name))} · ${dt(r.qa_at)} ET${r.shipped_at?` · Shipped ${date(r.shipped_at)}`:" · Ready to ship"}</p>`:`<p>Inventory adjustment reference(s): ${esc(r.adjustment_refs||"____________________________")}</p><p>Picked by: _________________________ &nbsp; Date: ______________</p>`}</section>${instructions}`;
 }
 async function printDoc(kind){
  if(!detail||busy)return;
  const original=detail.request;
  if(kind==="slip"){
   if(!original.qa_at||!["READY_TO_SHIP","AT_VIVID","COMPLETED"].includes(original.status)||needsInventoryReview(detail)){error(Error("Packing slip requires QA approval and resolved inventory discrepancies."),"detail-error");return;}
   try{
    const fresh=await rpc("get_external_manufacturing_request",{p_request_id:original.id});
    if(!detail||detail.request.id!==original.id)return;
    if(fresh.request.revision!==original.revision||!fresh.request.qa_at||!["READY_TO_SHIP","AT_VIVID","COMPLETED"].includes(fresh.request.status)||needsInventoryReview(fresh)){
     detail=fresh;renderDetail();error(Error("Request changed. Review the current quantities and approval before printing."),"detail-error");return;
    }
    detail=fresh;
   }catch(e){error(e,"detail-error");return;}
  }
  $("print-area").innerHTML=printMarkup(detail,kind);window.print();
 }
 function printPriority(){
 const rows=workspace.requests.filter(r=>r.status==="AT_VIVID").flatMap(r=>r.lines.filter(l=>n(l.priority_quantity)>0).map(l=>`<tr><td>${requestNo(r)}</td><td>${esc(l.item_name)}</td><td>${fmt(l.case_quantity)}</td><td>${fmt(n(l.priority_quantity)/n(l.case_quantity))}</td><td>${fmt(l.priority_quantity)}</td><td>${date(l.priority_requested_at)}</td></tr>`));
 $("print-area").innerHTML=`<section><div class="print-heading"><strong>Car Keys Express · Vivid Impact</strong><h1>PACKAGING PRIORITY LIST</h1></div><p>Outstanding priorities as of ${date(Date.now())}. These are part of existing packaging requests.</p><table class="print-table"><thead><tr><th>REQUEST</th><th>ASSEMBLY</th><th>UNITS / CASE</th><th>CASE EQUIVALENT</th><th>PRIORITY UNITS</th><th>REQUESTED</th></tr></thead><tbody>${rows.join("")||'<tr><td colspan="6">No outstanding priorities.</td></tr>'}</tbody></table></section>`;window.print();
}
 function setTab(v){tab=v;render();}
 function changeSort(kind,key){const s=kind==="demand"?demandSort:queueSort;s.dir=s.key===key?-s.dir:(["item_name","status"].includes(key)?1:-1);s.key=key;render();}
 function actionClick(e){
  const b=e.target.closest("[data-action],[data-close-short],[data-confirm-pick],[data-set-priority],[data-report-discrepancy],[data-resolve-discrepancy],[data-view-discrepancy]");if(!b||busy)return;
  if(b.dataset.reportDiscrepancy!==undefined){openDiscrepancy("report",b.dataset.reportDiscrepancy);return;}
  if(b.dataset.resolveDiscrepancy!==undefined){openDiscrepancy("resolve",b.dataset.resolveDiscrepancy);return;}
  if(b.dataset.viewDiscrepancy!==undefined){showDiscrepancy(b.dataset.viewDiscrepancy);return;}
  if(b.dataset.setPriority!==undefined){runAction("set_priority",b.dataset.setPriority);return;}
  if(b.dataset.confirmPick!==undefined){confirmPick(b);return;}
  if(b.dataset.closeShort!==undefined){runAction("close_short",b.dataset.closeShort);return;}
  const a=b.dataset.action;if(a==="print-pick")printDoc("pick");else if(a==="print-slip")printDoc("slip");else if(a==="edit-request"&&detail)openEditor(detail.request.id);else runAction(a);
 }
 $("refresh").addEventListener("click",async()=>{if(busy)return;try{say("Refreshing...");await load();say("Updated.","success");}catch(e){error(e);}});
 document.querySelectorAll("[data-tab]").forEach(b=>b.addEventListener("click",()=>setTab(b.dataset.tab)));
 ["demand-search","demand-filter"].forEach(id=>$(id).addEventListener(id==="demand-search"?"input":"change",()=>{selected.clear();renderDemand();}));
 $("demand-table").addEventListener("change",e=>{const id=e.target.dataset.selectItem;if(id===undefined||busy||stale)return;const r=workspace.items.find(x=>x.item_id===id);if(!r||!eligible(r))return;if(e.target.checked)selected.add(id);else selected.delete(id);renderDemand();});
 $("demand-table").addEventListener("click",e=>{const b=e.target.closest("[data-sort],[data-item]");if(!b)return;if(b.dataset.sort!==undefined)changeSort("demand",b.dataset.sort);else openItem(b.dataset.item);});
 $("select-all").addEventListener("click",()=>{if(!can("create")||busy||stale)return;demandRows().filter(eligible).forEach(r=>selected.add(r.item_id));renderDemand();});
 $("export-demand-csv").addEventListener("click",exportDemandCsv);
 $("clear-selection").addEventListener("click",()=>{selected.clear();renderDemand();});$("generate").addEventListener("click",createDraft);
 $("queue-search").addEventListener("input",renderQueue);
 $("print-priority").addEventListener("click",printPriority);
 $("queue-filter").addEventListener("change",async()=>{if(busy)return;try{await load();}catch(e){error(e);}});
 $("queue-cards").addEventListener("click",e=>{const b=e.target.closest("[data-queue-stage]");if(!b||busy)return;$("queue-filter").value=b.dataset.queueStage;renderQueue();});
 $("queue-request-view").addEventListener("click",()=>{queueView="request";queueSort={key:"created_at",dir:-1};renderQueue();});
 $("queue-item-view").addEventListener("click",()=>{queueView="item";queueSort={key:"at_vivid",dir:-1};renderQueue();});
 $("queue-table").addEventListener("click",e=>{const b=e.target.closest("[data-sort],[data-request]");if(!b)return;if(b.dataset.sort!==undefined)changeSort("queue",b.dataset.sort);else openRequest(b.dataset.request);});
 $("item-save").addEventListener("click",saveItem);
 $("request-target").addEventListener("change",changeTarget);
 $("entry-search").addEventListener("input",refreshEntryOptions);
 $("batch-add-item").addEventListener("change",e=>{const r=workspace.items.find(x=>x.item_id===e.target.value&&eligible(x));if(!r||busy||editorLoading||drafts.has(r.item_id))return;if(drafts.size>=100){error(Error("Maximum 100 assemblies."),"create-error");return;}drafts.set(r.item_id,defaultDraft(r));editorDirty=true;renderDraft();});
 ["entry-qty","entry-case","entry-cases"].forEach(id=>$(id).addEventListener("input",()=>entryQtyChanged(id)));
 $("entry-instructions").addEventListener("input",()=>{entryDirty=true;});
 $("entry-preview").addEventListener("input",editComponent);$("entry-preview").addEventListener("click",componentAction);
 $("component-find").addEventListener("click",findComponents);
 $("component-search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();findComponents();}});
 $("component-results").addEventListener("click",e=>{const b=e.target.closest("[data-add-component]");if(b)addComponent(b.dataset.addComponent);});
 $("entry-add").addEventListener("click",addEntry);
 $("entry-clear").addEventListener("click",()=>switchEntry(""));
 ["create-po","create-po-url","create-notes"].forEach(id=>$(id).addEventListener("input",()=>{editorDirty=true;}));
 $("create-items").addEventListener("click",e=>{const b=e.target.closest("[data-remove-item],[data-edit-item]");if(!b||busy||editorLoading)return;if(b.dataset.removeItem!==undefined){if(entryId&&entryId!==b.dataset.removeItem)return;removeDraft(b.dataset.removeItem);}else{switchEntry(b.dataset.editItem);$("advanced-editor").scrollIntoView?.({block:"nearest"});}});
 $("create-items").addEventListener("input",e=>{const d=drafts.get(e.target.dataset.batchId),field=e.target.dataset.batchField;if(!d||busy||editorLoading||entryId||!["cases","case_quantity"].includes(field))return;recalcDraft(d,field,e.target.value);editorDirty=true;for(const el of $("create-items").querySelectorAll("[data-batch-id]"))if(el!==e.target&&el.dataset.batchId===d.row.item_id&&el.dataset.batchField==="cases")el.value=d.cases;updateDraftChecks();});
 $("create-consolidated").addEventListener("change",e=>{const id=e.target.dataset.includeComponent;if(id===undefined||busy||editorLoading)return;sourceDraft.delete(id);if(e.target.checked)excludedComponents.delete(id);else excludedComponents.add(id);editorDirty=true;updateDraftChecks();});
 $("create-consolidated").addEventListener("click",e=>{const b=e.target.closest("[data-restore-component]");if(!b||busy||editorLoading)return;sourceDraft.delete(b.dataset.restoreComponent);excludedComponents.delete(b.dataset.restoreComponent);editorDirty=true;updateDraftChecks();});
 $("create-submit").addEventListener("click",createRequest);
 $("detail-actions").addEventListener("click",actionClick);$("detail-body").addEventListener("click",actionClick);
 $("discrepancy-submit").addEventListener("click",saveDiscrepancy);
 $("discrepancy-close").addEventListener("click",()=>{if(!busy)$("discrepancy-dialog").close();});
 $("discrepancy-dialog").addEventListener("cancel",e=>{if(busy)e.preventDefault();});
 $("discrepancy-dialog").addEventListener("close",()=>{discrepancyContext=null;});
 $("detail-reload").addEventListener("click",()=>{if(!busy&&detail){const id=detail.request.id;(async()=>{try{await load();await openRequest(id);}catch(e){error(e,"detail-error");}})();}});
 ["item","create","detail"].forEach(k=>{$(k+"-close").addEventListener("click",()=>{if(busy||k==="create"&&editorLoading)return;if(k==="create"&&(editorDirty||entryId)&&!window.confirm("Close and discard unsaved packing request changes?"))return;$(k+"-dialog").close();});$(k+"-dialog").addEventListener("cancel",e=>{if(busy||k==="create"&&(editorLoading||(editorDirty||entryId)&&!window.confirm("Discard unsaved packing request changes?")))e.preventDefault();});});
 $("create-dialog").addEventListener("close",()=>{editorSerial++;componentSearchSerial++;editorDirty=false;entryDirty=false;entryId=null;entryRow=null;});
 $("detail-dialog").addEventListener("close",()=>{detailSerial++;detail=null;});
 if(!sessionStorage.getItem(config.sessionStorageKey)){window.location.replace("index.html");return;}
 load().catch(e=>{$("access-message").textContent=e.message;$("access").hidden=false;});
})();

