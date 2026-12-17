"use strict";
(function app(){
  const $=id=>document.getElementById(id);
  const config=window.TaskTrackerConfig;
  if(!config||!window.supabase){$("access-message").textContent="Task Tracker configuration failed to load.";return;}
  const client=window.supabase.createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
  const definitions={
    RETAIL_BACKORDER:{title:"Retail Back Orders",hash:"retail-back-orders",description:"Persistent Procurement escalations. Current Item Status may change without removing the record.",statuses:["Pending Procurement Review","Review","Out of Stock","Can't Source","Purchase Price Too High","Ordered","Invalid","Covered in House","Solid Keys","Web Order"]},
    CS_OUT_OF_STOCK:{title:"Out of Stock - Customer Service",hash:"out-of-stock-cs",description:"Coordinate substitutes, customer responses and order updates.",statuses:["Pending Review","Awaiting Customer Response","Order Updated","Cancel","Resolved"]},
    ADDRESS:{title:"Address Issues",hash:"address-issues",description:"One issue per order. Assign responsibility and retain every comment.",statuses:["Pending Review","Awaiting Customer Response","Address Updated","Cancel","Resolved"]},
    KEY_CUT:{title:"Key Cut Issues",hash:"key-cut-issues",description:"Add an order or an affected order line, then track assignment and resolution.",statuses:["Pending Review","Awaiting Customer Response","Information Updated","Cancel","Resolved"]}
  };
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const num=v=>v==null||v===""?"—":Number(v).toLocaleString("en-US",{maximumFractionDigits:2});
  const money=v=>v==null||v===""?"—":Number(v).toLocaleString("en-US",{style:"currency",currency:"USD"});

  const unitPrice=v=>v==null||v===""?"—":Number(v).toLocaleString("en-US",{style:"currency",currency:"USD",minimumFractionDigits:2,maximumFractionDigits:4});
  function validPrice(value){return /^[0-9]{1,10}(\.[0-9]{1,4})?$/.test(String(value??"").trim());}
  function supplierUrl(value){
    const url=String(value??"").trim();
    if(!url||url.length>2048||url.includes("\\")||!/^https?:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?([/?#][^\s\u0000-\u001f\u007f]*)?$/i.test(url))return "";
    try{const parsed=new URL(url);return ["https:","http:"].includes(parsed.protocol)&&!parsed.username&&!parsed.password?parsed.href:"";}catch{return "";}
  }
  function supplierLink(value){
    const url=supplierUrl(value);
    return url?`<a class="supplier-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="Open Transponder Island product page in a new tab">Open link ↗</a>`:"—";
  }
  function itemSupplierButton(r){
    return `<button type="button" class="link-button" data-supplier-issue="${esc(r.id)}" title="View item sourcing details">${esc(fmt(r.item_name))}</button>`;
  }
  const date=v=>v?String(v).slice(0,10):"—";
  const time=v=>v?new Date(v).toLocaleString("en-US",{timeZone:"America/New_York"}):"—";
  const fmt=v=>v==null||v===""?"—":String(v);
  const itemKey=r=>String(r.item_name||"").trim().toLowerCase();
  const closed=r=>!!r.closed_at;
  const pageSize=75;
  let rows=[],assignees=[],type=null,view="line",groupFilter="",page=1,hasHistory=false,loadSerial=0,editing=null,substituteId=null,substituteName="",addResults=[],addSerial=0,itemSerial=0,saving=false,adding=false;
  const sortStates=new Map(),selected=new Set(),bulkChosen=new Set();
  const cancelStatuses=["Out of Stock","Can't Source","Purchase Price Too High"];
  let bulkCandidates=[],procBusy=false,writeStale=false;
  const bulkPrices=new Map();let supplierEditing=null,supplierSaving=false;
  let viewer={},ticketScope="OPEN",ticketBusy=false;
  const ticketDrafts=new Map(),expandedTickets=new Set();
  const token=()=>sessionStorage.getItem(config.sessionStorageKey);
  async function rpc(name,args={}){const t=token();if(!t)throw Error("Sign in again to continue.");const {data,error}=await client.rpc(name,{p_session_token:t,...args});if(error)throw Error(error.message||"Request failed.");return data;}

  // Retry at most once for read-only RPCs canceled by PostgreSQL.
  // Never retry writes automatically: a timed-out write needs outcome verification.
  const isTransientReadTimeout = error => /canceling statement due to statement timeout|statement timeout|57014/i.test(String(error?.message || error || ""));
  async function retryRead(name,args={}){
    try { return await rpc(name,args); }
    catch(error) {
      if(!isTransientReadTimeout(error)) throw error;
      await new Promise(resolve=>setTimeout(resolve,550));
      return rpc(name,args);
    }
  }

  function message(text="",kind="info",id="message"){const e=$(id);e.textContent=text;e.dataset.kind=kind;e.hidden=!text;}
  function fail(error,id="message"){message(error?.message||String(error),"error",id);}
  // Keep the persisted status key for existing records and RPC compatibility.
  function statusDisplay(value){return value==="Can\'t Source"?"No Longer Available":value;}
  function tiBadge(value){
    const label=String(value??"").trim()||"No Data";
    const neutral=label.toLowerCase()==="no data";
    const negative=/unavailable|can't source|not available|discontinued|obsolete|failed|unsuccessful|no longer available/i.test(label);
    const positive=/available|success|orderable|can order/i.test(label);
    const css=neutral?"":negative?"bad":positive?"good":"wait";
    return '<span class="pill '+css+'" title="Historical TI sourcing outcome — informational only">'+esc(label)+'</span>';
  }
  function calculatedStatus(r){
    return window.TaskTrackerRetailHistory?.calculatedStatusMarkup(r)||'<span class="muted">Status unavailable</span>';
  }
  const retailHistory=window.TaskTrackerRetailHistory?.create({rpc});
  function option(v,label=v){return `<option value="${esc(v)}">${esc(statusDisplay(label))}</option>`;}
  function pill(v){const s=String(v||"");const cls=/^(Ordered|Covered in House|Solid Keys|Web Order|Resolved|Order Updated|Address Updated|Information Updated|Billed|Closed)$/.test(s)?"good":/Cancel|Can't Source|Too High|Invalid/.test(s)?"bad":/Pending|Awaiting|Not Listed|Out of Stock/.test(s)?"wait":"";return `<span class="pill ${cls}">${esc(fmt(statusDisplay(v)))}</span>`;}
  function cell(v,cls=""){return `<td${cls?` class="${cls}"`:""}>${esc(fmt(v))}</td>`;}
  function commentCell(v){return `<td class="comment-cell" title="${esc(v||"")}">${esc(fmt(v))}</td>`;}
  function empty(text){return `<div class="empty">${esc(text)}</div>`;}
  function table(headers,body,sortable=false){
    const state=sortStates.get(sortKey());
    return `<table><thead><tr>${headers.map(h=>{
      if(h==="__select"){const label=view==="summary"?"Select all matching open lines for items on this page":"Select all open lines on this page";return `<th class="select-col"><input type="checkbox" id="select-page" aria-label="${label}" title="${label}" ${procBusy||writeStale?"disabled":""}></th>`;}
      const spec=sortable?sortSpec(h):null;if(!spec)return `<th>${esc(h)}</th>`;
      const active=state?.header===h;
      return `<th aria-sort="${active?(state.direction===1?"ascending":"descending"):"none"}"><button class="sort-head" type="button" data-sort="${esc(h)}" aria-pressed="${active}" title="Sort by ${esc(h)}">${esc(h)} <span class="sort-arrow">${active?(state.direction===1?"▲":"▼"):"↕"}</span></button></th>`;
    }).join("")}</tr></thead><tbody>${body}</tbody></table>`;
  }
  function sortKey(){return type+":"+(type==="RETAIL_BACKORDER"&&view==="summary"?"summary":"line");}
  function sortSpec(h){
    const summary=type==="RETAIL_BACKORDER"&&view==="summary";
    const line={"Date":["order_date","date"],"Ship Date":["ship_date","date"],"Document Number":["document_number","text"],"Sales Order Type":["sales_order_type","text"],"Item":["item_name","text"],"Purchase Unit Price (USD)":["purchase_unit_price","number"],"Quantity":["quantity","number"],"Amount":["amount","number"],"Don't Order If Above":["max_line_cost","number"],"Max Unit Cost":["max_unit_cost","number"],"Total Back Orders":["total_backorders","number"],"Current Item Status":["current_item_status","text"],"TI Status":["ti_status","text"],"Calculated Procurement Status":["calculated_procurement_status","text"],"Procurement Status":["issue_status","text"],"Procurement Comments":["procurement_comments","text"],"PO Number":["po_number","text"],"Expected Receipt":["expected_receipt_date","date"],"Substitute Item":["substitute_item_name","text"],"Manufacturing Comments":["manufacturing_comments","text"],"Customer Service Comments":["customer_service_comments","text"],"Issue Status":["issue_status","text"],"Assigned To":["assigned_label","text"],"Order Status":["order_status","text"],"First Flagged":["first_flagged_at","date"],"Last Flagged":["last_flagged_at","date"]};
    const group={"Item":["name","text"],"Transponder Island Part Number":["partNumber","text"],"TI Status":["ti_status","text"],"Last Purchase Unit Price (USD)":["lastPurchasePrice","number"],"Orders":["orderCount","number"],"Order Lines":["lines","number"],"Flagged Qty":["qty","number"],"Total Back Orders":["totalBackorders","number"],"Pending Qty":["pendingQty","number"],"Ordered Qty":["orderedQty","number"],"Cancel Qty":["cancelQty","number"],"Procurement Status":["statusLabel","text"],"Calculated Procurement Status":["calculated_procurement_status","text"],"Avg Line Amount":["avgLine","number"],"Weighted Avg Unit Price":["avgUnit","number"],"Max Unit Cost Range":["min","number"],"Price Variance":["varianceRatio","number"]};
    return (summary?group:line)[h]||null;
  }
  function sortValue(r,spec){
    const [key,kind]=spec,v=r[key];if(v==null||v==="")return null;
    if(kind==="number"){const n=Number(v);return Number.isNaN(n)?null:n;}
    if(kind==="date"){const n=Date.parse(v);return Number.isNaN(n)?null:n;}
    return String(["issue_status","statusLabel","calculated_procurement_status"].includes(key)?statusDisplay(v):v);
  }
  function compareValues(a,b,kind,direction){
    if(a==null&&b==null)return 0;if(a==null)return 1;if(b==null)return -1;
    if(kind==="text")return a.localeCompare(b,undefined,{numeric:true,sensitivity:"base"})*direction;
    return a===b?0:(a<b?-1:1)*direction;
  }
  function sortedRows(list){
    const state=sortStates.get(sortKey());if(!state)return list;
    const spec=sortSpec(state.header);if(!spec)return list;
    return [...list].sort((a,b)=>compareValues(sortValue(a,spec),sortValue(b,spec),spec[1],state.direction));
  }
  function changeSort(header){
    if(!sortSpec(header))return;
    const key=sortKey(),prev=sortStates.get(key);sortStates.set(key,{header,direction:prev?.header===header?-prev.direction:1});page=1;render();
  }
  function wantsHistory(){
    const status=$("order-status").value;
    if(isTicket())return ["RESOLVED","ALL"].includes(ticketScope)||!["ALL","OPEN","Pending Fulfillment","Not Listed"].includes(status);
    return !["Pending Fulfillment","OPEN","Not Listed"].includes(status);
  }
  function setType(next,reset=true){
    type=definitions[next]?next:null;
    if(reset){view="line";groupFilter="";page=1;selected.clear();$("bulk-quick-status").value="";$("search").value="";$("proc-filter").value="";$("order-status").value=type==="RETAIL_BACKORDER"?"OPEN":"ALL";ticketScope="OPEN";$("ticket-assignee-filter").value="";$("ticket-sort").value="SHIP";}
    document.querySelectorAll(".tile").forEach(b=>{const active=b.dataset.type===type;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));});
    $("overview").hidden=!!type;$("dashboard").hidden=!type;$("app").classList.toggle("ticket-mode",isTicket());
    if(!type){retailHistory?.close();return;}
    const def=definitions[type];$("dashboard-title").textContent=def.title;$("dashboard-description").textContent=def.description;
    $("add-issue").hidden=!canManageIssues()||!["ADDRESS","KEY_CUT"].includes(type);$("proc-views").hidden=type!=="RETAIL_BACKORDER";$("proc-filter-wrap").hidden=type!=="RETAIL_BACKORDER";$("ticket-toolbar").hidden=!isTicket();$("ticket-assignee-wrap").hidden=!isTicket();$("ticket-sort-wrap").hidden=!isTicket();
    if(reset)$("issue-status").innerHTML=option("","All Issue Statuses")+def.statuses.map(s=>option(s)).join("");
    render();
  }
  function navigate(next){const hash=next?definitions[next].hash:"";if(location.hash.slice(1)!==hash){location.hash=hash;}else setType(next);}
  function readHash(){const hash=location.hash.slice(1);setType(Object.keys(definitions).find(k=>definitions[k].hash===hash)||null);}
  async function load(includeHistory=wantsHistory()){
    const serial=++loadSerial;$("refresh").disabled=true;
    try{
      const payload=await retryRead("get_order_resolution_center",{p_include_history:includeHistory});
      if(serial!==loadSerial)return false;
      if(payload?.viewer?.can_view!==true)throw Error("Order Resolution Center view access is required.");
      rows=Array.isArray(payload.rows)?payload.rows:[];assignees=Array.isArray(payload.assignees)?payload.assignees:[];viewer=payload.viewer;hasHistory=includeHistory;writeStale=false;retailHistory?.invalidate();
      $("user-name").textContent=payload.viewer.employee_name||"Employee";
      $("user-role").textContent=[payload.viewer.role||"Employee",payload.viewer.department].filter(Boolean).join(" · ");
      $("legacy-shipping-link").hidden=String(payload.viewer.department||"").trim().toLowerCase()==="procurement";
      $("access-mode").textContent=(canManageProcurement()&&canManageIssues()?"Full access":canManageProcurement()?"Retail Back Orders editing · Other issues read-only":canManageIssues()?"Issue editing · Retail Back Orders read-only":"Read-only access")+" · External email notifications are disabled.";
      $("access").hidden=true;$("app").hidden=false;
      Object.keys(definitions).forEach(k=>{$("count-"+k).textContent=num(rows.filter(r=>r.issue_type===k&&!closed(r)&&(k==="RETAIL_BACKORDER"||!resolvedTicket(r))).length);});
      render();return true;
    }finally{if(serial===loadSerial)$("refresh").disabled=false;}
  }
  function filterRows(){
    const status=$("order-status").value,issueStatus=$("issue-status").value,query=$("search").value.trim().toLowerCase();
    return rows.filter(r=>{
      if(r.issue_type!==type)return false;
      if(status==="OPEN"&&closed(r))return false;
      if(status==="HISTORY"&&!closed(r))return false;
      if(status==="CANCELLED"&&!/^(cancelled|canceled)$/i.test(r.order_status||""))return false;
      if(!["OPEN","HISTORY","ALL","CANCELLED"].includes(status)&&r.order_status!==status)return false;
      if(issueStatus&&r.issue_status!==issueStatus)return false;
      if(isTicket()){
        if(ticketScope==="OPEN"&&!openTicket(r))return false;
        if(ticketScope==="MY"&&(!openTicket(r)||!mineTicket(r)))return false;
        if(ticketScope==="RESOLVED"&&!resolvedTicket(r))return false;
        const owner=$("ticket-assignee-filter").value;
        if(owner==="__unassigned"&&r.assigned_to)return false;
        if(owner&&owner!=="__unassigned"&&r.assigned_to!==owner)return false;
      }
      if(groupFilter&&(itemKey(r)||"(unidentified item)")!==groupFilter)return false;
      if(type==="RETAIL_BACKORDER"){
        const need=$("proc-filter").value,current=r.current_item_status;
        if(need==="NEEDS"&&current!=="Out of Stock - Procurement")return false;
        if(need==="ACKNOWLEDGEMENT"&&r.issue_status!=="Pending Procurement Review")return false;
        if(need==="OTHER"&&["Out of Stock - Procurement","Out of Stock - Procurement (Ordered)","Out of Stock - Procurement (Cancel)"].includes(current))return false;
        if(need==="ORDERED"&&r.issue_status!=="Ordered")return false;
        if(need==="CANCEL"&&!cancelStatuses.includes(r.issue_status))return false;
      }
      return !query||[r.document_number,r.item_name,r.sales_order_type,r.issue_status,statusDisplay(r.issue_status),r.calculated_procurement_status,statusDisplay(r.calculated_procurement_status),r.current_item_status,r.order_status,r.assigned_label,r.substitute_item_name,r.procurement_comments,r.manufacturing_comments,r.customer_service_comments,r.po_number,r.transponder_island_part_number,r.transponder_island_link,r.ti_status,r.purchase_unit_price,...(isTicket()?ticketActivities(r).flatMap(e=>[e.body,e.author,e.department]):[])].some(v=>String(v??"").toLowerCase().includes(query));
    });
  }
  function summarize(list){
    const groups=new Map();
    for(const r of list){
      const key=itemKey(r)||"(unidentified item)";let g=groups.get(key);
      if(!g){g={key,name:r.item_name||"Unidentified item",lines:0,orders:new Set(),qty:0,amount:0,pricedLines:0,pricedAmount:0,pricedQty:0,totalBackorders:0,min:null,max:null,statusQty:{},statusLines:{},records:[],partNumber:r.transponder_island_part_number,partLink:r.transponder_island_link,ti_status:r.ti_status||"No Data",lastPurchasePrice:r.last_purchase_unit_price,lastPurchaseAt:r.last_purchase_price_at,supplierRecord:r};groups.set(key,g);}
      const q=r.quantity!=null&&Number.isFinite(Number(r.quantity))?Number(r.quantity):0,a=Number(r.amount),cost=Number(r.max_unit_cost),s=r.issue_status||"Unknown";
      g.lines++;g.orders.add(r.sales_order_internal_id);g.records.push(r);
      if(!g.supplierRecord.master_item_id&&r.master_item_id){g.supplierRecord=r;g.partNumber=r.transponder_island_part_number;g.partLink=r.transponder_island_link;g.ti_status=r.ti_status||"No Data";}
      if(r.last_purchase_unit_price!=null&&(g.lastPurchasePrice==null||String(r.last_purchase_price_at||"")>String(g.lastPurchaseAt||""))){g.lastPurchasePrice=r.last_purchase_unit_price;g.lastPurchaseAt=r.last_purchase_price_at;}g.qty+=q;g.statusQty[s]=(g.statusQty[s]||0)+q;g.statusLines[s]=(g.statusLines[s]||0)+1;
      if(r.amount!=null&&Number.isFinite(a)){g.amount+=a;g.pricedLines++;if(q>0){g.pricedAmount+=a;g.pricedQty+=q;}}
      g.totalBackorders=Math.max(g.totalBackorders,Number(r.total_backorders)||0);
      if(r.max_unit_cost!=null&&Number.isFinite(cost)){g.min=g.min==null?cost:Math.min(g.min,cost);g.max=g.max==null?cost:Math.max(g.max,cost);}
    }
    return [...groups.values()].map(g=>{
      const keys=Object.keys(g.statusLines),ratio=g.min==null||g.max==null?null:g.min<=0?(g.max>g.min?Infinity:0):(g.max-g.min)/g.min;
      return {...g,calculated_procurement_status:g.supplierRecord.calculated_procurement_status,orderCount:g.orders.size,avgLine:g.pricedLines?g.amount/g.pricedLines:null,avgUnit:g.pricedQty?g.pricedAmount/g.pricedQty:null,varianceRatio:ratio,variance:ratio!=null&&ratio>=.10,pendingQty:g.statusQty["Pending Procurement Review"]||0,orderedQty:g.statusQty.Ordered||0,cancelQty:cancelStatuses.reduce((n,s)=>n+(g.statusQty[s]||0),0),statusLabel:keys.length===1?keys[0]:"Mixed",statusDetail:keys.map(s=>statusDisplay(s)+": "+num(g.statusQty[s])+" qty / "+g.statusLines[s]+" lines").join("\n")};
    }).sort((a,b)=>b.totalBackorders-a.totalBackorders||a.name.localeCompare(b.name));
  }
  function canManageProcurement(){return viewer?.can_manage_procurement===true;}
  function canManageIssues(){return viewer?.can_manage_issues===true;}
  function canEdit(r){return !!r&&!closed(r)&&(r.issue_type==="RETAIL_BACKORDER"?canManageProcurement():canManageIssues());}
  function eligible(r){return r.issue_type==="RETAIL_BACKORDER"&&canEdit(r);}
  function quickStatus(r){
    if(!canEdit(r))return pill(r.issue_status);
    const statuses=definitions.RETAIL_BACKORDER.statuses,tone=["Ordered","Covered in House","Solid Keys","Web Order"].includes(r.issue_status)?"good":cancelStatuses.includes(r.issue_status)||r.issue_status==="Invalid"?"bad":"wait";
    return `<select class="quick-status" data-quick-status="${esc(r.id)}" data-tone="${tone}" aria-label="Procurement status for ${esc(r.document_number)}" ${procBusy||writeStale?"disabled":""}>${statuses.map(s=>`<option value="${esc(s)}" ${s===r.issue_status?"selected":""}>${esc(statusDisplay(s))}</option>`).join("")}</select>`;
  }
  function orderSystemLinks(r){return window.TaskTrackerOrderLinks.render(r.document_number,r.sales_order_internal_id);}
  function orderDocumentCell(r,editable=false){
    const label=esc(fmt(r.document_number));
    return `<td>${editable?`<button type="button" class="link-button order-doc-number" data-open="${esc(r.id)}" title="Open issue details / history">${label}</button>`:`<strong class="order-doc-number">${label}</strong>`}${orderSystemLinks(r)}</td>`;
  }
  function lineTable(list){
    const proc=type==="RETAIL_BACKORDER";
    let headers=[...(proc&&canManageProcurement()?["__select"]:[]),"Date","Ship Date","Document Number","Sales Order Type"];
    if(type!=="ADDRESS")headers.push("Item","Quantity");
    if(proc)headers.push("Amount","Don't Order If Above","Max Unit Cost","Total Back Orders","Current Item Status","TI Status","Calculated Procurement Status","Procurement Status","Purchase Unit Price (USD)","Procurement Comments","PO Number","Expected Receipt");
    else if(type==="CS_OUT_OF_STOCK")headers.push("Current Item Status","Substitute Item","Manufacturing Comments","Customer Service Comments","Issue Status");
    else headers.push("Assigned To","Issue Status");
    headers.push("Order Status","First Flagged","Last Flagged","Actions");
    return table(headers,list.map(r=>{
      let s=proc&&canManageProcurement()?`<td class="select-col">${closed(r)?"—":`<input type="checkbox" data-select-line="${esc(r.id)}" aria-label="Select ${esc(r.document_number)} ${esc(r.item_name)}" ${selected.has(r.id)?"checked":""} ${procBusy||writeStale?"disabled":""}>`}</td>`:"";
      s+=cell(date(r.order_date))+cell(date(r.ship_date))+orderDocumentCell(r,true)+cell(r.sales_order_type);
      if(type!=="ADDRESS")s+=(proc?`<td>${itemSupplierButton(r)}</td>`:cell(r.item_name))+cell(num(r.quantity),"numeric");
      if(proc)s+=cell(money(r.amount),"numeric")+cell(money(r.max_line_cost),"numeric")+cell(money(r.max_unit_cost),"numeric")+cell(num(r.total_backorders),"numeric")+`<td>${pill(r.current_item_status)}</td><td>${tiBadge(r.ti_status)}</td><td>${calculatedStatus(r)}</td><td>${quickStatus(r)}</td>`+`<td class="numeric">${r.issue_status==="Ordered"&&canEdit(r)?`<button class="link-button" type="button" data-open="${esc(r.id)}" title="View or enter purchase price">${r.purchase_unit_price==null?"Enter price":esc(unitPrice(r.purchase_unit_price))}</button>`:esc(unitPrice(r.purchase_unit_price))}</td>`+commentCell(r.procurement_comments)+cell(r.po_number)+cell(date(r.expected_receipt_date));
      else if(type==="CS_OUT_OF_STOCK")s+=`<td>${pill(r.current_item_status)}</td>`+cell(r.substitute_item_name||"No substitute available")+commentCell(r.manufacturing_comments)+commentCell(r.customer_service_comments)+`<td>${pill(r.issue_status)}</td>`;
      else s+=cell(r.assigned_label||"Unassigned")+`<td>${pill(r.issue_status)}</td>`;
      return `<tr>${s}<td>${pill(r.order_status)}</td>${cell(date(r.first_flagged_at))}${cell(date(r.last_flagged_at))}<td><button type="button" class="secondary" data-open="${esc(r.id)}">${canEdit(r)?"Edit / History":"History"}</button></td></tr>`;
    }).join(""),true);
  }
  function summaryTable(list){
    return table([...(canManageProcurement()?["__select"]:[]),"Item","Transponder Island Part Number","Transponder Island Link","TI Status","Last Purchase Unit Price (USD)","Orders","Order Lines","Flagged Qty","Total Back Orders","Pending Qty","Ordered Qty","Cancel Qty","Procurement Status","Calculated Procurement Status","Avg Line Amount","Weighted Avg Unit Price","Max Unit Cost Range","Price Variance",...(canManageProcurement()?["Actions"]:[])],list.map(g=>{
      const range=g.min==null?"—":g.min===g.max?money(g.min):money(g.min)+" – "+money(g.max),canUpdate=g.records.some(eligible)&&!procBusy&&!writeStale;
      return `<tr>${canManageProcurement()?`<td class="select-col">${g.records.some(eligible)?`<input type="checkbox" data-select-group="${esc(g.key)}" aria-label="Select matching open order lines for ${esc(g.name)}" title="Select matching open order lines for ${esc(g.name)}" ${g.records.filter(eligible).every(r=>selected.has(r.id))?"checked":""} ${procBusy||writeStale?"disabled":""}>`:"—"}</td>`:""}<td>${itemSupplierButton(g.supplierRecord)}<div class="item-drilldown"><button class="link-button" type="button" data-group="${esc(g.key)}">View order lines</button></div></td>${cell(g.partNumber)}<td>${supplierLink(g.partLink)}</td><td>${tiBadge(g.ti_status)}</td><td class="numeric" title="${esc(g.lastPurchaseAt?time(g.lastPurchaseAt):"No recorded purchase price")}">${esc(unitPrice(g.lastPurchasePrice))}</td>${cell(num(g.orderCount),"numeric")}${cell(num(g.lines),"numeric")}${cell(num(g.qty),"numeric")}${cell(num(g.totalBackorders),"numeric")}${cell(num(g.pendingQty),"numeric")}${cell(num(g.orderedQty),"numeric")}${cell(num(g.cancelQty),"numeric")}<td title="${esc(g.statusDetail)}">${pill(g.statusLabel)}</td><td>${calculatedStatus(g.supplierRecord)}</td>${cell(money(g.avgLine),"numeric")}${cell(money(g.avgUnit),"numeric")}${cell(range,g.variance?"numeric variance":"numeric")}${cell(g.variance?"Review (≥10%)":"—",g.variance?"variance":"")}${canManageProcurement()?`<td><button class="primary" type="button" data-group-update="${esc(g.key)}" ${canUpdate?"":"disabled"}>Update Status</button></td>`:""}</tr>`;
    }).join(""),true);
  }
  function render(){
    if(!type)return;
    const historyView=type==="RETAIL_BACKORDER"&&view==="history";
    $("workflow-filters").hidden=historyView;$("workflow-pager").hidden=historyView;$("view-note").hidden=historyView;
    $("retail-history-panel").hidden=!historyView;$("table").hidden=isTicket()||historyView;$("ticket-list").hidden=!isTicket();
    [["line-view","line"],["item-view","summary"],["history-report-view","history"]].forEach(([id,key])=>{$(id).classList.toggle("active",view===key);$(id).setAttribute("aria-pressed",String(view===key));});
    if(historyView){
      $("group-filter").hidden=true;$("bulk-bar").hidden=true;
      if(retailHistory)retailHistory.open();else $("retail-history-table").innerHTML=empty("History Report failed to load. Refresh the page to try again.");
      return;
    }
    retailHistory?.close();
    if(isTicket()){renderTickets();return;}
    $("add-issue").hidden=true;
    const list=filterRows(),summary=type==="RETAIL_BACKORDER"&&view==="summary";
    const allowed=new Set(list.filter(eligible).map(r=>r.id));for(const id of selected)if(!allowed.has(id))selected.delete(id);
    const display=sortedRows(summary?summarize(list):list),pages=Math.max(1,Math.ceil(display.length/pageSize));page=Math.min(page,pages);
    const slice=display.slice((page-1)*pageSize,page*pageSize);
    $("line-view").classList.toggle("active",!summary);$("item-view").classList.toggle("active",summary);
    $("group-filter").hidden=!groupFilter;$("group-label").textContent=groupFilter?"Item filter: "+groupFilter:"";
    $("view-note").textContent=type==="RETAIL_BACKORDER"?(summary?"Total Back Orders counts outstanding Sales Order + Transfer Order priority quantity once per item. Pending Qty = awaiting manual Procurement acknowledgement; Cancel Qty = Out of Stock, No Longer Available or Purchase Price Too High. Covered in House, Solid Keys and Web Order are manual acknowledgements. Red highlights a unit cost range ≥10%. Check items to update all matching open lines, or use Update Status for a specific item and choose its individual lines.":"Change Procurement Status directly in the table, or select lines for a bulk update. Currently Requires Procurement means Current Item Status = Out of Stock - Procurement. Awaiting Procurement Acknowledgement means Procurement Status = Pending Procurement Review, regardless of Current Item Status. Don't Order If Above = Amount × 55%; Max Unit Cost divides by quantity."):"Archived order records are read-only. Click a column header to sort; open an issue to edit or see its permanent history.";
    if(!canManageProcurement())$("view-note").textContent="Read-only access. Filter and sort orders, review issue history, and open NetSuite or Internal links. Procurement updates require editing permission.";
    $("view-note").textContent+=" Calculated Procurement Status shows the latest explicit Procurement decision across all recorded requests for the item; new requests awaiting review are shown separately. Click an item to view supplier details. Last Purchase Unit Price is the most recently recorded USD unit price across the item's back-order history.";
    $("table").innerHTML=display.length?(summary?summaryTable(slice):lineTable(slice)):empty("No records match the selected filters.");
    $("row-count").textContent=`${num(display.length)} ${summary?"items":"records"} · Page ${page} of ${pages}`;$("prev").disabled=page<=1;$("next").disabled=page>=pages;updateSelectionBar(list,slice);
  }
  function isTicket(){return !!type&&type!=="RETAIL_BACKORDER";}
  function resolvedTicket(r){return ["Resolved","Order Updated","Address Updated","Information Updated","Cancel"].includes(r.issue_status);}
  function openTicket(r){return !closed(r)&&!resolvedTicket(r);}
  function mineTicket(r){
    const norm=s=>String(s||"").trim().toLowerCase(),label=norm(r.assigned_label);
    return !!label&&(label===norm(viewer.employee_name)||label===norm(viewer.department));
  }
  function ticketDraft(id){
    if(!ticketDrafts.has(id))ticketDrafts.set(id,{comment:"",query:"",results:[],searching:false,searched:false,error:""});
    return ticketDrafts.get(id);
  }
  function ticketActivities(r){
    const result=[],events=Array.isArray(r.ticket_events)?r.ticket_events:[];
    for(const e of events){
      const c=e.changes||{},actor=e.actor_name||null,department=e.actor_department||null,at=e.occurred_at||null;
      const base={author:actor,department,at};
      const add=(kind,body,source="")=>{if(String(body||"").trim())result.push({...base,kind,body:String(body),source});};
      if(e.event_type==="SALES_ORDER_ITEM_STATUS"){
        const prefix=c.show_item?(c.item_name||("Line "+(c.line_unique_key||"")))+": ":"";
        if(c.new_status&&c.previous_status!==c.new_status)add("item-status",prefix+"Item status: "+(c.previous_status?c.previous_status+" → ":"")+c.new_status);
        continue;
      }
      if(e.comment_text)add("comment",e.comment_text,e.event_type==="SALES_ORDER_FLAG_COMMENT"?"Original Sales Order flag":e.event_type==="LEGACY_COMMENT"?(c.legacy_field||"Previous comment field"):"");
      for(const [key,label] of [["manufacturing_comments","Manufacturing"],["customer_service_comments","Customer Service"]]){
        if(Object.prototype.hasOwnProperty.call(c,key)&&c[key]!==c["previous_"+key]&&String(c[key]||"").trim()&&c[key]!==e.comment_text)add("comment",c[key],label+" (previous comment field)");
      }
      const changes=[];
      const label=v=>assignees.find(a=>a.issue_type===r.issue_type&&a.code===v)?.label||(v||"Unassigned");
      if(e.event_type==="CREATED")changes.push("Issue created");
      if(e.event_type==="REFLAGGED")changes.push("Order flagged again");
      if(e.event_type==="NETSUITE_ORDER_STATUS"&&c.order_status)changes.push("NetSuite order status: "+c.order_status);
      if(Object.prototype.hasOwnProperty.call(c,"previous_status")&&c.previous_status!==c.new_status)changes.push("Issue status: "+fmt(c.previous_status)+" → "+fmt(c.new_status));
      if(Object.prototype.hasOwnProperty.call(c,"previous_assignee")&&c.previous_assignee!==c.new_assignee)changes.push("Assigned: "+label(c.previous_assignee)+" → "+label(c.new_assignee));
      if(Object.prototype.hasOwnProperty.call(c,"previous_substitute")&&c.previous_substitute!==c.new_substitute)changes.push(c.new_substitute?(c.new_substitute===r.substitute_item_id&&r.substitute_item_name?"Substitute selected: "+r.substitute_item_name:"Substitute changed"):"Substitute cleared");
      if(changes.length)add("system",changes.join(" · "));
    }
    return result;
  }
  function activityTime(r){
    return Math.max(Date.parse(r.updated_at)||0,Date.parse(r.last_flagged_at)||0,...(Array.isArray(r.ticket_events)?r.ticket_events.map(e=>Date.parse(e.occurred_at)||0):[]));
  }
  function lastResponse(r){return [...ticketActivities(r)].reverse().find(e=>e.kind==="comment")||null;}
  function daysOutstanding(r){
    const start=Date.parse(r.first_flagged_at);if(!Number.isFinite(start))return null;
    let end=Date.now();
    if(closed(r))end=Date.parse(r.closed_at)||end;
    else if(resolvedTicket(r)){const e=[...(r.ticket_events||[])].reverse().find(e=>e.event_type==="UPDATED"&&e.changes?.new_status===r.issue_status&&e.changes?.previous_status!==e.changes?.new_status);end=Date.parse(e?.occurred_at||r.updated_at)||end;}
    return Math.max(0,Math.floor((end-start)/86400000));
  }
  function ticketSort(list){
    const order=$("ticket-sort").value||"SHIP",cmp=(a,b)=>String(a||"").localeCompare(String(b||""),undefined,{numeric:true,sensitivity:"base"});
    return [...list].sort((a,b)=>{
      let c=0;
      if(order==="ACTIVITY")c=activityTime(b)-activityTime(a);
      else if(order==="AGE")c=(daysOutstanding(b)??-1)-(daysOutstanding(a)??-1);
      else if(order==="ASSIGNEE")c=cmp(a.assigned_label||"~Unassigned",b.assigned_label||"~Unassigned");
      else if(order==="ORDER")c=cmp(a.document_number,b.document_number);
      else c=cmp(a.ship_date||"9999",b.ship_date||"9999");
      return c||cmp(a.document_number,b.document_number);
    });
  }
  function ticketSelect(id,field,values,current,disabled,label){
    return `<select id="${field}-${esc(id)}" aria-label="${esc(label)}" data-ticket-field="${field}" data-ticket-id="${esc(id)}" ${disabled?"disabled":""}>${values.map(([v,name])=>`<option value="${esc(v)}" ${v===(current||"")?"selected":""}>${esc(name)}</option>`).join("")}</select>`;
  }
  function commentStamp(value){
    if(!value)return "Date not recorded";
    const d=new Date(value);if(!Number.isFinite(d.getTime()))return "Date not recorded";
    return new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",month:"short",day:"numeric",year:"2-digit",hour:"numeric",minute:"2-digit"}).format(d);
  }
  function activityMarkup(e){
    const author=e.author||(e.kind==="comment"?"Author not recorded":"System"),stamp=commentStamp(e.at);
    const timestamp=e.at?`<time datetime="${esc(e.at)}" title="${esc(time(e.at))} Eastern">${esc(stamp)}</time>`:`<span class="comment-stamp">${esc(stamp)}</span>`;
    if(e.kind!=="comment")return `<div class="ticket-system ${e.kind==="item-status"?"ticket-item-status":""}"><div class="comment-stamp">${timestamp}${e.author?" · "+esc(e.author):""}</div><div class="ticket-status-text">${esc(e.body)}</div></div>`;
    const context=[e.department,e.source].filter(Boolean).join(" · ");
    return `<div class="ticket-comment"><div class="ticket-comment-meta"><strong>${esc(author)}</strong>${timestamp}</div>${context?`<div class="ticket-comment-context">${esc(context)}</div>`:""}<div class="ticket-comment-text">${esc(e.body)}</div></div>`;
  }
  function issueRow(r){
    const id=r.id,d=ticketDraft(id),archived=closed(r),editable=canEdit(r),disabled=!editable||ticketBusy||writeStale;
    const activities=ticketActivities(r),comments=activities.filter(e=>e.kind==="comment"),expanded=expandedTickets.has(id);
    const recent=new Set([...comments.slice(-3),...activities.filter(e=>e.kind==="item-status").slice(-2)]);
    const visible=[...(expanded?activities:activities.filter(e=>recent.has(e)))].reverse();
    const orderLink=`<strong class="order-doc-number">${esc(fmt(r.document_number))}</strong>${orderSystemLinks(r)}`;
    const ownerValues=[["","Unassigned"],...assignees.filter(a=>a.issue_type===r.issue_type).map(a=>[a.code,a.label])];
    const statusValues=definitions[r.issue_type].statuses.map(s=>[s,s]);
    const last=activityTime(r);
    let sub="";
    if(r.issue_type==="CS_OUT_OF_STOCK"){
      sub=`<div class="ticket-substitute"><span class="issue-subline">Substitute</span><strong>${esc(r.substitute_item_name||"No substitute available")}</strong>${!editable?"":`<div class="field" style="margin-top:4px"><div class="inline-search"><input id="ticket-search-${esc(id)}" aria-label="Find substitute for ${esc(r.document_number)}" type="search" data-ticket-query="${esc(id)}" value="${esc(d.query)}" placeholder="Find item" ${disabled?"disabled":""}><button type="button" class="secondary" data-ticket-find="${esc(id)}" ${disabled||d.searching?"disabled":""}>${d.searching?"…":"Find"}</button></div>${d.results.length?`<select aria-label="Select substitute for ${esc(r.document_number)}" data-ticket-field="substitute_item_id" data-ticket-id="${esc(id)}" ${disabled?"disabled":""}><option value="">Select item...</option>${d.results.map(i=>`<option value="${esc(i.id)}">${esc(i.item_name+(i.is_active?"":" (inactive)"))}</option>`).join("")}</select>`:d.searched&&!d.searching?'<span class="muted">No matching items.</span>':""}${r.substitute_item_id?`<button type="button" class="link-button" data-ticket-clear-sub="${esc(id)}" ${disabled?"disabled":""}>Clear substitute</button>`:""}</div>`}</div>`;
    }
    const item=r.issue_type!=="ADDRESS"?`<td><strong>${esc(r.item_name||"Entire order")}</strong>${r.quantity==null?"":`<span class="issue-subline">Qty: ${esc(num(r.quantity))}</span>`}${r.current_item_status?`<span class="issue-subline">${esc(r.current_item_status)}</span>`:""}${sub}</td>`:"";
    return `<tr class="issue-row" id="ticket-${esc(id)}" data-issue-type="${esc(r.issue_type)}" data-assignee="${esc(r.assigned_to||"")}" data-archived="${archived}">
      <td>${orderLink}<span class="issue-subline">${esc(fmt(r.sales_order_type))}</span>${pill(r.order_status)}${archived?'<span class="issue-subline">Closed · read-only</span>':""}</td>
      <td><strong>${esc(date(r.ship_date))}</strong><span class="issue-subline">Ordered: ${esc(date(r.order_date))}</span><span class="issue-subline">Age: ${esc(num(daysOutstanding(r)))} days</span>${last?`<div class="issue-last-activity">Last activity:<br>${esc(commentStamp(new Date(last).toISOString()))}</div>`:""}</td>
      ${item}
      <td>${editable?ticketSelect(id,"assigned_to",ownerValues,r.assigned_to,disabled,"Assigned to "+r.document_number):esc(r.assigned_label||"Unassigned")}</td>
      <td>${editable?ticketSelect(id,"issue_status",statusValues,r.issue_status,disabled,"Issue status for "+r.document_number):pill(r.issue_status)}${resolvedTicket(r)?'<span class="issue-subline">Resolved</span>':""}</td>
      <td class="issue-comments-cell"><div class="ticket-activity" tabindex="0" role="region" aria-label="Comments and status history for ${esc(r.document_number)}, newest first" data-expanded="${expanded}">${visible.length?visible.map(activityMarkup).join(""):empty("No comments or status updates yet.")}</div><div class="issue-history-footer"><span class="issue-comment-count">${num(comments.length)} ${comments.length===1?"comment":"comments"}${comments.length>3&&!expanded?" · latest 3":""}</span>${activities.length?`<button type="button" class="link-button issue-history-link" data-ticket-expand="${esc(id)}" aria-expanded="${expanded}">${expanded?"Show recent comments":"View history"}</button>`:""}</div></td>
      <td>${!editable?`<span class="issue-readonly">${archived?"Order closed. History retained.":"Read-only access."}</span>`:`<div class="field"><textarea id="ticket-comment-${esc(id)}" aria-label="Comment for ${esc(r.document_number)}" data-ticket-comment="${esc(id)}" maxlength="10000" rows="2" placeholder="Add a comment..." ${disabled?"disabled":""}>${esc(d.comment)}</textarea></div><button class="primary issue-post" type="button" data-ticket-post="${esc(id)}" ${disabled||!d.comment.trim()?"disabled":""}>Post Comment</button>`}${d.error?`<div class="message" data-kind="error" role="alert">${esc(d.error)}</div>`:""}</td></tr>`;
  }
  function issueRegister(list){
    const withItem=type!=="ADDRESS";
    const cols=["order","dates",...(withItem?["item"]:[]),"owner","status","comments","compose"];
    const heads=["Order / NetSuite Status","Ship Date / Age",...(withItem?[type==="CS_OUT_OF_STOCK"?"Item / Substitute":"Item / Qty"]:[]),"Assigned To","Issue Status","Recent Comments / Status","Add Comment"];
    return `<table class="issue-register ${withItem?"has-item":""}" aria-label="${esc(definitions[type].title)} issues"><colgroup>${cols.map(c=>`<col class="col-${c}">`).join("")}</colgroup><thead><tr>${heads.map(h=>`<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${list.map(issueRow).join("")}</tbody></table>`;
  }
  function renderTickets(){
    $("bulk-bar").hidden=true;$("group-filter").hidden=true;$("add-issue").hidden=!canManageIssues()||!["ADDRESS","KEY_CUT"].includes(type);
    const all=rows.filter(r=>r.issue_type===type),open=all.filter(openTicket);
    $("ticket-open-count").textContent=`(${num(open.length)})`;$("ticket-my-count").textContent=`(${num(open.filter(mineTicket).length)})`;
    $("ticket-resolved-count").textContent=hasHistory?`(${num(all.filter(resolvedTicket).length)})`:"";$("ticket-all-count").textContent=hasHistory?`(${num(all.length)})`:"";
    document.querySelectorAll("[data-ticket-scope]").forEach(b=>{const active=b.dataset.ticketScope===ticketScope;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));});
    const oldOwner=$("ticket-assignee-filter").value;
    $("ticket-assignee-filter").innerHTML=option("","All Assignees")+option("__unassigned","Unassigned")+assignees.filter(a=>a.issue_type===type).map(a=>option(a.code,a.label)).join("");
    $("ticket-assignee-filter").value=oldOwner;
    const list=ticketSort(filterRows()),size=15,pages=Math.max(1,Math.ceil(list.length/size));page=Math.min(page,pages);
    $("view-note").textContent=canManageIssues()?"Assignment and status save immediately. Latest comments and item status changes appear first; View history shows all activity. Resolved issues leave the open list. Cancel does not cancel the NetSuite order.":"Read-only access. View comments, item status changes, and issue history. Editing requires issue management permission.";
    $("ticket-list").innerHTML=list.length?issueRegister(list.slice((page-1)*size,page*size)):empty("No issues match the selected filters.");
    $("row-count").textContent=`${num(list.length)} issues · Page ${page} of ${pages}`;$("prev").disabled=page<=1;$("next").disabled=page>=pages;
  }
  async function updateTicket(id,patch={},comment=null){
    if(!canManageIssues()||ticketBusy||writeStale)return;
    const r=rows.find(x=>x.id===id);if(!r||r.issue_type==="RETAIL_BACKORDER"||!canEdit(r))return;
    const d=ticketDraft(id);if(comment!==null&&!comment.trim())return;
    d.error="";ticketBusy=true;render();
    try{
      const result=await rpc("update_order_resolution_issue",{p_issue_id:id,p_patch:{...patch,expected_updated_at:r.updated_at},p_comment:comment});
      if(!result?.success)throw Error("Ticket update was not confirmed.");
      if(comment!==null)d.comment="";
      if(Object.prototype.hasOwnProperty.call(patch,"substitute_item_id")){d.results=[];d.query="";d.searched=false;}
      message(comment!==null?"Comment posted.":"Ticket updated.","success");
      try{await load(hasHistory||wantsHistory());}catch(error){writeStale=true;fail(Error("Update saved, but refreshing failed. Click Refresh before editing again: "+error.message));}
    }catch(error){d.error=error.message||String(error);fail(error);}
    finally{ticketBusy=false;render();}
  }
  async function findTicketSubstitutes(id){
    const r=rows.find(x=>x.id===id),d=ticketDraft(id);if(!r||r.issue_type!=="CS_OUT_OF_STOCK"||!canEdit(r)||ticketBusy||writeStale||d.searching)return;
    const query=d.query.trim();if(!query){d.error="Enter part of an item name.";render();return;}
    d.searching=true;d.searched=false;d.error="";d.results=[];render();
    try{const result=await rpc("search_order_resolution_items",{p_search:query});if(d.query.trim()===query){d.results=Array.isArray(result)?result:[];d.searched=true;}}
    catch(error){d.error=error.message||String(error);}
    finally{d.searching=false;render();}
  }
  function selectionStats(list){
    return {items:new Set(list.map(r=>itemKey(r)||"(unidentified item)")).size,lines:list.length,units:list.reduce((n,r)=>n+(r.quantity!=null&&Number.isFinite(Number(r.quantity))?Number(r.quantity):0),0),mixed:new Set(list.map(r=>r.issue_status||"Unknown")).size>1};
  }
  function selectionText(list){const s=selectionStats(list);return `${num(s.items)} item(s) · ${num(s.lines)} line(s) · ${num(s.units)} unit(s)`;}
  function pageEligible(list,slice=null){
    const summary=view==="summary";
    const current=slice||sortedRows(summary?summarize(list):list).slice((page-1)*pageSize,page*pageSize);
    return (summary?current.flatMap(g=>g.records):current).filter(eligible);
  }
  function updateSelectionBar(list=filterRows(),slice=null){
    const isProc=type==="RETAIL_BACKORDER"&&view!=="history"&&canManageProcurement();
    $("bulk-bar").hidden=!isProc;if(!isProc)return;
    const available=list.filter(eligible),chosen=available.filter(r=>selected.has(r.id)),stats=selectionStats(chosen);
    $("bulk-count").textContent=selectionText(chosen)+" selected";
    $("bulk-mixed").hidden=!stats.mixed;
    $("bulk-open").disabled=!chosen.length||procBusy||writeStale;
    $("clear-selected").disabled=!chosen.length||procBusy;
    $("select-matching").disabled=!available.length||chosen.length===available.length||procBusy||writeStale;
    $("bulk-quick-status").disabled=procBusy||writeStale;
    const head=$("select-page");
    if(head){
      const current=pageEligible(list,slice),checked=current.filter(r=>selected.has(r.id)).length;
      head.checked=current.length>0&&checked===current.length;
      head.indeterminate=checked>0&&checked<current.length;
      head.disabled=!current.length||procBusy||writeStale;
    }
    if(view==="summary"){
      const groups=new Map(summarize(list).map(g=>[g.key,g.records.filter(eligible)]));
      $("table").querySelectorAll("[data-select-group]").forEach(box=>{
        const group=groups.get(box.dataset.selectGroup)||[],checked=group.filter(r=>selected.has(r.id)).length;
        box.checked=group.length>0&&checked===group.length;
        box.indeterminate=checked>0&&checked<group.length;
        box.disabled=!group.length||procBusy||writeStale;
      });
    }
  }
  function selectedMatching(){return filterRows().filter(r=>eligible(r)&&selected.has(r.id));}

  function openSupplier(id){
    if(type!=="RETAIL_BACKORDER"||procBusy||supplierSaving||writeStale)return;
    const r=rows.find(x=>x.id===id&&x.issue_type==="RETAIL_BACKORDER");if(!r)return;
    supplierEditing=r;
    const editable=canManageProcurement()&&!!r.master_item_id;
    $("supplier-title").textContent=r.item_name||"Item sourcing details";
    $("supplier-part").value=r.transponder_island_part_number||"";
    $("supplier-url").value=r.transponder_island_link||"";
    $("supplier-part").disabled=!editable;$("supplier-url").disabled=!editable;$("supplier-save").hidden=!editable;
    $("supplier-save").disabled=!editable;
    $("supplier-current-link").innerHTML=supplierLink(r.transponder_island_link);
    $("supplier-last-price").textContent=unitPrice(r.last_purchase_unit_price)+(r.last_purchase_price_at?" · "+time(r.last_purchase_price_at):"");
    $("supplier-ti-status").innerHTML=tiBadge(r.ti_status);
    $("supplier-procurement-status").innerHTML=calculatedStatus(r);
    $("supplier-note").textContent=!r.master_item_id?"This record is not linked to a master item. Supplier details cannot be saved until it is linked.":editable?"These fields are saved on the master item and shared with every back order for this SKU.":"Read-only access.";
    message("","info","supplier-error");$("supplier-dialog").showModal();
  }
  async function saveSupplier(){
    const r=supplierEditing;if(!r?.master_item_id||!canManageProcurement()||supplierSaving||writeStale)return;
    const part=$("supplier-part").value.trim(),url=$("supplier-url").value.trim();
    if(part.length>250){fail(Error("Part number must be 250 characters or fewer."),"supplier-error");return;}
    if(url&&!supplierUrl(url)){fail(Error("Enter a valid HTTP or HTTPS product link."),"supplier-error");return;}
    supplierSaving=true;$("supplier-save").disabled=true;$("supplier-close").disabled=true;message("","info","supplier-error");
    try{
      const result=await rpc("update_order_resolution_item_supplier",{p_issue_id:r.id,p_part_number:part||null,p_link:url||null,p_expected_part_number:r.transponder_island_part_number??null,p_expected_link:r.transponder_island_link??null});
      if(!result?.success)throw Error("Supplier update was not confirmed.");
      $("supplier-dialog").close();
      message("Item sourcing details saved.","success");
      try{await load(hasHistory||wantsHistory());}catch(error){writeStale=true;fail(Error("Details saved, but refreshing failed. Refresh before editing again: "+error.message));}
    }catch(error){fail(error,"supplier-error");}
    finally{supplierSaving=false;$("supplier-save").disabled=false;$("supplier-close").disabled=false;}
  }
  function bulkPrice(r){return String(bulkPrices.get(r.id)??"").trim();}
  function bulkPricesValid(list){
    return $("bulk-status").value!=="Ordered"||list.every(r=>!bulkPrice(r)||validPrice(bulkPrice(r)));
  }
  function bulkPriceCell(r){
    const editable=!procBusy&&!writeStale&&bulkChosen.has(r.id)&&$("bulk-status").value==="Ordered";
    const recorded=r.purchase_unit_price!=null?unitPrice(r.purchase_unit_price):"";
    const title=recorded?"Previously recorded on this line: "+recorded+". Leave blank to keep it.":"Optional USD price per unit. Select this line and choose Ordered to enter a price.";
    return `<td class="bulk-price-cell"><input type="text" inputmode="decimal" data-bulk-price="${esc(r.id)}" aria-label="Optional purchase unit price in USD for ${esc(r.document_number)} ${esc(r.item_name)}" title="${esc(title)}" placeholder="${esc(recorded||"Optional")}" value="${esc(bulkPrices.get(r.id)??"")}" ${editable?"":"disabled"}></td>`;
  }
  function updateBulkApply(){
    const chosen=bulkCandidates.filter(r=>bulkChosen.has(r.id)&&eligible(r));
    $("bulk-apply").disabled=procBusy||writeStale||chosen.length<1||chosen.length>500||!$("bulk-status").value||!bulkPricesValid(chosen);
  }
  function openBulk(candidates,title,preselect=false,presetStatus=""){
    if(!canManageProcurement()||procBusy||writeStale||$("bulk-dialog").open)return;
    bulkCandidates=candidates.filter(eligible);if(!bulkCandidates.length)return;
    bulkChosen.clear();bulkPrices.clear();if(preselect)bulkCandidates.forEach(r=>bulkChosen.add(r.id));
    $("bulk-title").textContent=title;$("bulk-scope").textContent=selectionText(bulkCandidates)+" matching open records. Only checked lines are affected.";
    $("bulk-status").innerHTML=option("","Choose Procurement Status...")+definitions.RETAIL_BACKORDER.statuses.map(s=>option(s)).join("");$("bulk-status").value=definitions.RETAIL_BACKORDER.statuses.includes(presetStatus)?presetStatus:"";
    $("bulk-po").value="";$("bulk-comment").value="";message("","info","bulk-error");renderBulk();$("bulk-dialog").showModal();
  }
  function renderBulk(){
    $("bulk-lines").innerHTML=bulkCandidates.length?table(["Select","Document Number","Item","Quantity","Max Unit Cost","Purchase Unit Price (USD)","Current Item Status","Procurement Status","Order Status"],bulkCandidates.map(r=>`<tr><td class="select-col"><input type="checkbox" data-bulk-line="${esc(r.id)}" aria-label="Select ${esc(r.document_number)} ${esc(r.item_name)}" ${bulkChosen.has(r.id)?"checked":""} ${procBusy?"disabled":""}></td>${orderDocumentCell(r)}${cell(r.item_name)}${cell(num(r.quantity),"numeric")}${cell(money(r.max_unit_cost),"numeric")}${bulkPriceCell(r)}<td>${pill(r.current_item_status)}</td><td>${pill(r.issue_status)}</td><td>${pill(r.order_status)}</td></tr>`).join("")):empty("No open lines to update.");
    const chosen=bulkCandidates.filter(r=>bulkChosen.has(r.id)),stats=selectionStats(chosen);
    $("bulk-dialog-count").textContent=selectionText(chosen)+` selected out of ${num(bulkCandidates.length)} matching lines${chosen.length>500?" (maximum 500 per batch)":""}`;
    $("bulk-dialog-mixed").hidden=!stats.mixed;
    updateBulkApply();
    $("bulk-select-all").disabled=procBusy||bulkChosen.size===bulkCandidates.length;$("bulk-select-none").disabled=procBusy||bulkChosen.size===0;
    $("bulk-status").disabled=procBusy;$("bulk-po").disabled=procBusy;$("bulk-comment").disabled=procBusy;$("bulk-close").disabled=procBusy;
  }
  async function applyBulk(){
    if(!canManageProcurement()||procBusy||writeStale||!$("bulk-status").value)return;
    const list=bulkCandidates.filter(r=>bulkChosen.has(r.id)&&eligible(r));if(!list.length||list.length>500)return;
    const status=$("bulk-status").value,po=$("bulk-po").value.trim()||null,comment=$("bulk-comment").value.trim()||null;
    if(!bulkPricesValid(list)){fail(Error("Enter a valid USD purchase unit price or leave it blank."),"bulk-error");return;}
    if(!window.confirm(`Apply "${statusDisplay(status)}" to ${selectionText(list)}?${selectionStats(list).mixed?"\nSelected lines currently have mixed Procurement statuses.":""}`))return;
    procBusy=true;renderBulk();render();message("","info","bulk-error");
    try{
      const result=await rpc("bulk_update_order_resolution_procurement",{p_lines:list.map(r=>({id:r.id,updated_at:r.updated_at,...(status==="Ordered"&&bulkPrice(r)?{purchase_unit_price:bulkPrice(r)}:{})})),p_status:status,p_po_number:po,p_comment:comment});
      $("bulk-dialog").close();list.forEach(r=>selected.delete(r.id));bulkChosen.clear();
      message(`${num(result.updated_count)} Procurement line(s) updated. ${num(result.sales_order_status_updated_count)} Sales Order item status(es) synchronized.`,"success");
      try{await load(hasHistory||wantsHistory());}catch(error){writeStale=true;fail(Error("Updates saved, but refreshing failed. Click Refresh before making further changes: "+error.message));}
    }catch(error){fail(error,"bulk-error");}
    finally{procBusy=false;render();if($("bulk-dialog").open)renderBulk();}
  }
  async function quickUpdate(id,status){
    const r=rows.find(x=>x.id===id);if(!r||!eligible(r)||procBusy||writeStale||r.issue_status===status||!definitions.RETAIL_BACKORDER.statuses.includes(status))return;
    if(status==="Ordered"){render();openBulk([r],"Mark Ordered · "+r.item_name,true,"Ordered");return;}
    procBusy=true;render();message("Saving Procurement status...");
    try{
      const result=await rpc("update_order_resolution_issue",{p_issue_id:id,p_patch:{issue_status:status,expected_updated_at:r.updated_at},p_comment:null});
      message(result?.sales_order_status_updated?"Procurement status saved. Sales Order item status updated.":"Procurement status saved.","success");
      try{await load(hasHistory||wantsHistory());}catch(error){writeStale=true;fail(Error("Status saved, but refreshing failed. Click Refresh before making further changes: "+error.message));}
    }catch(error){fail(error);}
    finally{procBusy=false;render();}
  }
  function detail(label,v){return `<div class="detail"><small>${esc(label)}</small><strong>${esc(fmt(v))}</strong></div>`;}
  function field(id,label,content,full=false){return `<div class="field${full?" full":""}"><label for="${id}">${esc(label)}</label>${content}</div>`;}
  function input(id,v,inputType="text"){return `<input id="${id}" type="${inputType}" value="${esc(v??"")}">`;}
  function textarea(id,v){return `<textarea id="${id}" maxlength="10000">${esc(v??"")}</textarea>`;}
  function select(id,opts,current){return `<select id="${id}">${opts.map(o=>`<option value="${esc(o[0])}" ${o[0]===current?"selected":""}>${esc(o[1])}</option>`).join("")}</select>`;}
  function buildFields(r){
    let html=field("edit-status",r.issue_type==="RETAIL_BACKORDER"?"Procurement Status":"Issue Status",select("edit-status",definitions[r.issue_type].statuses.map(s=>[s,statusDisplay(s)]),r.issue_status));
    if(r.issue_type==="RETAIL_BACKORDER"){
      html+=`<div class="field" id="edit-price-wrap" ${r.issue_status==="Ordered"?"":"hidden"}><label for="edit-price">Purchase Unit Price (USD, optional)</label><input id="edit-price" type="text" inputmode="decimal" value="${esc(r.issue_status==="Ordered"?r.purchase_unit_price??"":"")}" placeholder="Enter price per unit"><span class="muted">Optional. Leave blank to preserve any previously recorded price. You can enter the price later.</span></div>`+field("edit-po","PO Number",input("edit-po",r.po_number))+field("edit-eta","Expected Receipt Date",input("edit-eta",r.expected_receipt_date,"date"))+field("edit-proc","Procurement Comments",textarea("edit-proc",r.procurement_comments),true);
      html+='<div class="full badge-note">Procurement decisions update the Sales Order item status only while the line is in a Procurement status. Existing ready-to-pick, production and other statuses are not overwritten.</div>';
    }else if(r.issue_type==="CS_OUT_OF_STOCK"){
      html+=`<div class="field full"><label for="sub-search">Substitute Item</label><div class="row"><strong id="sub-selected">${esc(substituteName||"No substitute available")}</strong><button id="sub-clear" class="secondary" type="button">No substitute available</button></div><div class="inline-search"><input id="sub-search" type="search" placeholder="Search all Task Tracker items"><button id="sub-find" type="button" class="secondary">Search</button></div><select id="sub-results" aria-label="Matching substitute items" hidden></select><div class="muted" id="sub-note">Search by item name, then select a result.</div></div>`;
      html+=field("edit-mfg","Manufacturing Comments",textarea("edit-mfg",r.manufacturing_comments),true)+field("edit-cs","Customer Service Comments",textarea("edit-cs",r.customer_service_comments),true);
    }else{
      html+=field("edit-assignee","Assigned To",select("edit-assignee",[["","Unassigned"],...assignees.filter(a=>a.issue_type===r.issue_type).map(a=>[a.code,a.label])],r.assigned_to||""));
    }
    $("edit-fields").innerHTML=html;
    if(r.issue_type==="RETAIL_BACKORDER")$("edit-status").addEventListener("change",()=>{$("edit-price-wrap").hidden=$("edit-status").value!=="Ordered";});
    if(r.issue_type==="CS_OUT_OF_STOCK"){
      $("sub-find").addEventListener("click",()=>searchSubstitutes().catch(e=>fail(e,"issue-error")));
      $("sub-search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("sub-find").click();}});
      $("sub-results").addEventListener("change",()=>{const o=$("sub-results").selectedOptions[0];if(!o?.value)return;substituteId=o.value;substituteName=o.dataset.name||o.textContent;$("sub-selected").textContent=substituteName;});
      $("sub-clear").addEventListener("click",()=>{substituteId=null;substituteName="";$("sub-selected").textContent="No substitute available";$("sub-results").value="";});
    }
    $("edit-fields").querySelectorAll("input,textarea,button,select").forEach(e=>{e.disabled=!canEdit(r);});
  }
  function changeSummary(c){
    const pairs=[["previous_status","new_status","Status"],["previous_assignee","new_assignee","Assignment"],["previous_substitute","new_substitute","Substitute"],["previous_procurement_comments","procurement_comments","Procurement comments"],["previous_manufacturing_comments","manufacturing_comments","Manufacturing comments"],["previous_customer_service_comments","customer_service_comments","Customer Service comments"],["previous_po_number","po_number","PO Number"],["previous_expected_receipt_date","expected_receipt_date","Expected Receipt"],["previous_purchase_unit_price","purchase_unit_price","Purchase unit price (USD)"],["previous_transponder_island_part_number","transponder_island_part_number","Transponder Island part number"],["previous_transponder_island_link","transponder_island_link","Transponder Island link"]];
    return pairs.filter(([a,b])=>Object.prototype.hasOwnProperty.call(c,a)&&c[a]!==c[b]).map(([a,b,label])=>label+": "+fmt(a==="previous_status"?statusDisplay(c[a]):c[a])+" → "+fmt(b==="new_status"?statusDisplay(c[b]):c[b])).concat(c.order_status?["NetSuite order status: "+c.order_status]:[],c.sales_order_status_updated?["Sales Order item status synchronized."]:[]);
  }
  async function openIssue(id){
    const r=rows.find(x=>x.id===id);if(!r)return;
    if(procBusy||writeStale){message("Finish the current update or refresh before opening an issue.","error");return;}
    editing=r;substituteId=r.substitute_item_id||null;substituteName=r.substitute_item_name||"";itemSerial++;
    $("issue-title").textContent=r.document_number+" · "+definitions[r.issue_type].title;
    $("issue-order-links").innerHTML=orderSystemLinks(r);
    $("issue-subtitle").textContent=[r.item_name,r.order_status,closed(r)?"Archived · read-only":!canEdit(r)?"Read-only access":null].filter(Boolean).join(" · ");
    const fields=[["Order Date",date(r.order_date)],["Ship Date",date(r.ship_date)],["Sales Order Type",r.sales_order_type],["Item",r.item_name],["Quantity",num(r.quantity)],["Order Status",r.order_status],["Current Item Status",r.current_item_status],["First Flagged",time(r.first_flagged_at)],["Last Flagged",time(r.last_flagged_at)],["Flagged By",r.flagged_by],["Last Updated By",r.updated_by],["Last Updated",time(r.updated_at)]];
    if(r.issue_type==="RETAIL_BACKORDER")fields.push(["Amount",money(r.amount)],["Don't Order If Above",money(r.max_line_cost)],["Max Unit Cost",money(r.max_unit_cost)],["Total Back Orders",num(r.total_backorders)]);
    if(closed(r))fields.push(["Archived At",time(r.closed_at)]);
    $("issue-details").innerHTML=fields.map(([l,v])=>detail(l,v)).join("");
    message("","info","issue-error");$("new-comment").value="";$("comment-wrap").hidden=!canEdit(r);$("save-issue").hidden=!canEdit(r);$("save-issue").disabled=!canEdit(r);
    buildFields(r);$("issue-history").innerHTML=empty("Loading history...");
    if(!$("issue-dialog").open)$("issue-dialog").showModal();
    try{
      const events=await retryRead("get_order_resolution_history",{p_issue_id:id});
      if(editing?.id!==id||!$("issue-dialog").open)return;
      $("issue-history").innerHTML=events?.length?events.map(e=>{
        const changes=changeSummary(e.changes||{});
        if(e.event_type==="PURCHASE_PRICE_RECORDED"){const c=e.changes||{};changes.unshift("Recorded "+unitPrice(c.purchase_unit_price)+" per unit"+(c.quantity!=null?" · "+num(c.quantity)+" order units":"")+(c.po_number?" · PO "+c.po_number:""));}
        return `<div class="event"><div class="row"><strong>${esc(String(e.event_type||"Update").replaceAll("_"," "))}</strong><span class="meta">${esc(time(e.occurred_at))}</span></div><div class="meta">${esc(e.actor_name||"System")}</div>${e.comment_text?`<p>${esc(e.comment_text)}</p>`:""}${changes.map(c=>`<p>${esc(c)}</p>`).join("")}</div>`;
      }).join(""):empty("No history recorded.");
    }catch(error){if(editing?.id===id)$("issue-history").innerHTML=empty(error.message);}
  }
  async function searchSubstitutes(){
    if(!editing||editing.issue_type!=="CS_OUT_OF_STOCK"||!canEdit(editing))return;
    const q=$("sub-search").value.trim(),serial=++itemSerial,id=editing.id;
    if(!q)throw Error("Enter part of an item name.");
    $("sub-find").disabled=true;$("sub-note").textContent="Searching...";
    try{
      const result=await rpc("search_order_resolution_items",{p_search:q});
      if(serial!==itemSerial||editing?.id!==id||!$("issue-dialog").open)return;
      $("sub-results").innerHTML=option("","Select an item")+result.map(i=>`<option value="${esc(i.id)}" data-name="${esc(i.item_name)}">${esc(i.item_name+(i.is_active?"":" (inactive)"))}</option>`).join("");
      $("sub-results").hidden=!result.length;$("sub-note").textContent=result.length?`${result.length} result(s). Refine the search if necessary.`:"No matching items.";
    }finally{if(serial===itemSerial&&$("sub-find"))$("sub-find").disabled=false;}
  }
  async function saveIssue(){
    const r=editing;if(!canEdit(r)||saving||procBusy||writeStale)return;
    const patch={expected_updated_at:r.updated_at,issue_status:$("edit-status").value};
    if(r.issue_type==="RETAIL_BACKORDER"&&patch.issue_status==="Ordered"){
      const price=$("edit-price").value.trim();
      if(price&&!validPrice(price)){fail(Error("Enter a valid USD purchase unit price."),"issue-error");return;}
      if(price)patch.purchase_unit_price=price;
    }
    saving=true;$("save-issue").disabled=true;$("close-issue").disabled=true;message("","info","issue-error");
    if(r.issue_type==="RETAIL_BACKORDER"){patch.procurement_comments=$("edit-proc").value;patch.po_number=$("edit-po").value;patch.expected_receipt_date=$("edit-eta").value||null;}
    else if(r.issue_type==="CS_OUT_OF_STOCK"){patch.substitute_item_id=substituteId;patch.manufacturing_comments=$("edit-mfg").value;patch.customer_service_comments=$("edit-cs").value;}
    else patch.assigned_to=$("edit-assignee").value||null;
    try{
      const result=await rpc("update_order_resolution_issue",{p_issue_id:r.id,p_patch:patch,p_comment:$("new-comment").value.trim()||null});
      $("issue-dialog").close();editing=null;
      message(result?.sales_order_status_updated?"Issue saved. Sales Order item status updated.":"Issue saved.","success");
      try{await load(hasHistory||wantsHistory());}catch(error){fail(Error("Issue saved, but refreshing failed: "+error.message));}
    }catch(error){fail(error,"issue-error");}
    finally{saving=false;$("save-issue").disabled=false;$("close-issue").disabled=false;}
  }
  function showAdd(){
    if(!canManageIssues()||!["ADDRESS","KEY_CUT"].includes(type))return;
    $("add-title").textContent="Add "+definitions[type].title;
    $("key-cut-scope").hidden=type!=="KEY_CUT";$("add-scope").value="order";$("order-query").value="";addResults=[];addSerial++;
    message("","info","add-error");$("order-results").innerHTML=empty("Enter a document number to search.");$("add-dialog").showModal();$("order-query").focus();
  }
  function renderOrderResults(){
    const whole=type==="ADDRESS"||$("add-scope").value==="order";
    const list=whole?addResults.filter((r,i,a)=>a.findIndex(x=>x.sales_order_internal_id===r.sales_order_internal_id)===i):addResults;
    $("order-results").innerHTML=list.length?table(["Document Number","Date","Ship Date","Order Type",...(whole?[]:["Item","Quantity"]),"Order Status","Action"],list.map(r=>`<tr>${orderDocumentCell(r)}${cell(date(r.order_date))}${cell(date(r.ship_date))}${cell(r.sales_order_type)}${whole?"":cell(r.item_name)+cell(num(r.quantity),"numeric")}<td>${pill(r.order_status)}</td><td><button type="button" class="primary" data-add="${esc(addResults.indexOf(r))}">Add ${whole?"Order":"Line"}</button></td></tr>`).join("")):empty("No matching open orders.");
  }
  async function findOrders(){
    if(!canManageIssues())return;
    const q=$("order-query").value.trim(),serial=++addSerial;
    if(q.length<2)throw Error("Enter at least two characters of the document number.");
    $("find-order").disabled=true;message("","info","add-error");$("order-results").innerHTML=empty("Searching...");
    try{const result=await rpc("search_order_resolution_orders",{p_search:q});if(serial!==addSerial||!$("add-dialog").open)return;addResults=Array.isArray(result)?result:[];renderOrderResults();}
    finally{if(serial===addSerial)$("find-order").disabled=false;}
  }
  async function addOrder(index){
    const r=addResults[index],currentType=type;if(!canManageIssues()||!r||adding||!["ADDRESS","KEY_CUT"].includes(currentType))return;
    adding=true;$("close-add").disabled=true;$("find-order").disabled=true;$("order-results").querySelectorAll("button").forEach(b=>b.disabled=true);message("","info","add-error");
    try{
      const id=await rpc("add_order_resolution_issue",{p_type:currentType,p_order_id:r.sales_order_internal_id,p_source_key:r.line_unique_key,p_order_level:currentType==="ADDRESS"||$("add-scope").value==="order"});
      $("add-dialog").close();message("Order added or existing issue retained.","success");$("order-status").value="OPEN";$("issue-status").value="";$("search").value="";page=1;
      try{
        if(isTicket()){$("order-status").value="ALL";ticketScope="OPEN";}
        await load(hasHistory);
        const added=rows.find(r=>r.id===id);
        if(isTicket()&&added){if(resolvedTicket(added)){ticketScope="RESOLVED";if(!hasHistory)await load(true);else render();}document.getElementById("ticket-"+id)?.scrollIntoView?.({block:"nearest"});}
        else if(id&&!isTicket())await openIssue(id);
      }catch(error){fail(Error("Issue saved, but refreshing failed: "+error.message));}
    }catch(error){fail(error,"add-error");}
    finally{adding=false;$("close-add").disabled=false;$("find-order").disabled=false;$("order-results").querySelectorAll("button").forEach(b=>b.disabled=false);}
  }
  document.querySelectorAll(".tile").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.type)));
  window.addEventListener("hashchange",readHash);
  $("back-overview").addEventListener("click",()=>navigate(null));
  $("refresh").addEventListener("click",()=>load(hasHistory||wantsHistory()).then(ok=>{if(ok)message("Order Resolution Center refreshed.","success");}).catch(fail));
  $("search").addEventListener("input",()=>{page=1;render();});
  $("proc-filter").addEventListener("change",()=>{page=1;render();});
  $("ticket-assignee-filter").addEventListener("change",()=>{page=1;render();});
  $("ticket-sort").addEventListener("change",()=>{page=1;render();});
  document.querySelectorAll("[data-ticket-scope]").forEach(b=>b.addEventListener("click",async()=>{
    if(ticketBusy)return;ticketScope=b.dataset.ticketScope;page=1;$("order-status").value="ALL";$("issue-status").value="";
    if(wantsHistory()&&!hasHistory){try{await load(true);}catch(e){fail(e);}}else render();
  }));
  $("ticket-list").addEventListener("input",e=>{
    const t=e.target;
    if(canManageIssues()&&t.dataset.ticketComment!==undefined){const d=ticketDraft(t.dataset.ticketComment);d.comment=t.value;const post=t.closest(".issue-row")?.querySelector("[data-ticket-post]");if(post)post.disabled=ticketBusy||writeStale||!d.comment.trim();}
    if(canManageIssues()&&t.dataset.ticketQuery!==undefined)ticketDraft(t.dataset.ticketQuery).query=t.value;
  });
  $("ticket-list").addEventListener("change",e=>{
    const t=e.target,id=t.dataset.ticketId,field=t.dataset.ticketField;if(!canManageIssues()||!id||!["assigned_to","issue_status","substitute_item_id"].includes(field)||ticketBusy||writeStale)return;
    const r=rows.find(x=>x.id===id);if(!r||closed(r)||r.issue_type==="RETAIL_BACKORDER"||(field==="substitute_item_id"&&!t.value))return;
    const v=t.value||null;if((r[field]||null)===v)return;updateTicket(id,{[field]:v}).catch(fail);
  });
  $("ticket-list").addEventListener("click",e=>{
    const b=e.target.closest("button");if(!b)return;const d=b.dataset;
    if(d.ticketExpand!==undefined){if(expandedTickets.has(d.ticketExpand))expandedTickets.delete(d.ticketExpand);else expandedTickets.add(d.ticketExpand);render();return;}
    if(!canManageIssues()||ticketBusy||writeStale)return;
    if(d.ticketPost!==undefined){const comment=ticketDraft(d.ticketPost).comment.trim();if(comment)updateTicket(d.ticketPost,{},comment).catch(fail);return;}
    if(d.ticketFind!==undefined){findTicketSubstitutes(d.ticketFind).catch(fail);return;}
    if(d.ticketClearSub!==undefined){updateTicket(d.ticketClearSub,{substitute_item_id:null}).catch(fail);}
  });
  $("ticket-list").addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.dataset.ticketQuery!==undefined){e.preventDefault();findTicketSubstitutes(e.target.dataset.ticketQuery).catch(fail);}});
  $("issue-status").addEventListener("change",()=>{page=1;render();});
  $("order-status").addEventListener("change",async()=>{page=1;if(wantsHistory()&&!hasHistory){try{await load(true);}catch(e){fail(e);}}else render();});
  $("line-view").addEventListener("click",()=>{view="line";page=1;render();});
  $("item-view").addEventListener("click",()=>{view="summary";groupFilter="";page=1;render();});
  $("history-report-view").addEventListener("click",()=>{view="history";page=1;render();});
  $("clear-group").addEventListener("click",()=>{groupFilter="";page=1;render();});
  $("prev").addEventListener("click",()=>{page=Math.max(1,page-1);render();});
  $("next").addEventListener("click",()=>{page++;render();});
  $("table").addEventListener("click",e=>{
    const b=e.target.closest("button");if(!b)return;
    if(b.dataset.sort!==undefined){changeSort(b.dataset.sort);return;}
    if(b.dataset.supplierIssue!==undefined){openSupplier(b.dataset.supplierIssue);return;}
    if(b.dataset.open){openIssue(b.dataset.open).catch(fail);return;}
    if(b.dataset.groupUpdate!==undefined){const g=summarize(filterRows()).find(x=>x.key===b.dataset.groupUpdate);if(g)openBulk(g.records,"Update Procurement Status · "+g.name);return;}
    if(b.dataset.group!==undefined){groupFilter=b.dataset.group;view="line";page=1;render();}
  });
  $("table").addEventListener("change",e=>{
    const t=e.target;if(!canManageProcurement()||procBusy||writeStale)return;
    if(t.dataset.quickStatus!==undefined){quickUpdate(t.dataset.quickStatus,t.value).catch(fail);return;}
    if(t.dataset.selectLine!==undefined){
      if(filterRows().some(r=>eligible(r)&&r.id===t.dataset.selectLine)){if(t.checked)selected.add(t.dataset.selectLine);else selected.delete(t.dataset.selectLine);}updateSelectionBar();return;
    }
    if(t.dataset.selectGroup!==undefined){
      if(type!=="RETAIL_BACKORDER"||view!=="summary")return;
      const group=summarize(filterRows()).find(g=>g.key===t.dataset.selectGroup);
      (group?.records||[]).filter(eligible).forEach(r=>{if(t.checked)selected.add(r.id);else selected.delete(r.id);});updateSelectionBar();return;
    }
    if(t.id==="select-page"){pageEligible(filterRows()).forEach(r=>{if(t.checked)selected.add(r.id);else selected.delete(r.id);});render();}
  });
  $("select-matching").addEventListener("click",()=>{if(!canManageProcurement()||procBusy||writeStale)return;filterRows().filter(eligible).forEach(r=>selected.add(r.id));render();});
  $("clear-selected").addEventListener("click",()=>{selected.clear();render();});
  $("bulk-quick-status").innerHTML=option("","Choose Procurement Status...")+definitions.RETAIL_BACKORDER.statuses.map(s=>option(s)).join("");
  $("bulk-open").addEventListener("click",()=>openBulk(selectedMatching(),"Update Selected Procurement Lines",true,$("bulk-quick-status").value));
  $("bulk-close").addEventListener("click",()=>{if(!procBusy)$("bulk-dialog").close();});
  $("bulk-dialog").addEventListener("cancel",e=>{if(procBusy)e.preventDefault();});
  $("bulk-dialog").addEventListener("close",()=>{if(!procBusy){bulkCandidates=[];bulkChosen.clear();bulkPrices.clear();}});
  $("bulk-select-all").addEventListener("click",()=>{if(!procBusy){bulkCandidates.forEach(r=>bulkChosen.add(r.id));renderBulk();}});
  $("bulk-select-none").addEventListener("click",()=>{if(!procBusy){bulkChosen.clear();renderBulk();}});
  $("bulk-lines").addEventListener("change",e=>{if(procBusy||e.target.dataset.bulkLine===undefined)return;const id=e.target.dataset.bulkLine;if(e.target.checked)bulkChosen.add(id);else bulkChosen.delete(id);renderBulk();});
  $("bulk-lines").addEventListener("input",e=>{const id=e.target.dataset.bulkPrice;if(procBusy||writeStale||id===undefined||!bulkChosen.has(id)||$("bulk-status").value!=="Ordered"||!bulkCandidates.some(r=>r.id===id&&eligible(r)))return;bulkPrices.set(id,e.target.value);updateBulkApply();});
  $("bulk-status").addEventListener("change",renderBulk);
  $("supplier-close").addEventListener("click",()=>{if(!supplierSaving)$("supplier-dialog").close();});
  $("supplier-dialog").addEventListener("cancel",e=>{if(supplierSaving)e.preventDefault();});
  $("supplier-dialog").addEventListener("close",()=>{supplierEditing=null;});
  $("supplier-save").addEventListener("click",()=>saveSupplier().catch(e=>fail(e,"supplier-error")));
  $("bulk-apply").addEventListener("click",()=>applyBulk().catch(e=>fail(e,"bulk-error")));
  $("close-issue").addEventListener("click",()=>{if(!saving)$("issue-dialog").close();});
  $("issue-dialog").addEventListener("cancel",e=>{if(saving)e.preventDefault();});
  $("issue-dialog").addEventListener("close",()=>{editing=null;itemSerial++;});
  $("save-issue").addEventListener("click",()=>saveIssue().catch(e=>fail(e,"issue-error")));
  $("add-issue").addEventListener("click",showAdd);
  $("close-add").addEventListener("click",()=>{if(!adding)$("add-dialog").close();});
  $("add-dialog").addEventListener("cancel",e=>{if(adding)e.preventDefault();});
  $("add-dialog").addEventListener("close",()=>{addSerial++;$("find-order").disabled=false;});
  $("find-order").addEventListener("click",()=>findOrders().catch(e=>fail(e,"add-error")));
  $("order-query").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("find-order").click();}});
  $("add-scope").addEventListener("change",renderOrderResults);
  $("order-results").addEventListener("click",e=>{const b=e.target.closest("[data-add]");if(b)addOrder(Number(b.dataset.add)).catch(e=>fail(e,"add-error"));});
  if(!token()){location.replace("index.html?return_to="+encodeURIComponent("order-resolution-center.html"+location.hash));return;}
  readHash();load(false).catch(error=>{$("access-message").textContent=error.message;$("access").hidden=false;$("app").hidden=true;});
})();

