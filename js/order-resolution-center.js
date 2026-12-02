"use strict";
(function app(){
  const $=id=>document.getElementById(id);
  const config=window.TaskTrackerConfig;
  if(!config||!window.supabase){$("access-message").textContent="Task Tracker configuration failed to load.";return;}
  const client=window.supabase.createClient(config.supabaseUrl,config.supabasePublishableKey,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
  const definitions={
    RETAIL_BACKORDER:{title:"Retail Back Orders",hash:"retail-back-orders",description:"Persistent Procurement escalations. Current Item Status may change without removing the record.",statuses:["Pending Procurement Review","Out of Stock","Can't Source","Purchase Price Too High","Ordered","Invalid"]},
    CS_OUT_OF_STOCK:{title:"Out of Stock - Customer Service",hash:"out-of-stock-cs",description:"Coordinate substitutes, customer responses and order updates.",statuses:["Pending Review","Awaiting Customer Response","Order Updated","Cancel","Resolved"]},
    ADDRESS:{title:"Address Issues",hash:"address-issues",description:"One issue per order. Assign responsibility and retain every comment.",statuses:["Pending Review","Awaiting Customer Response","Address Updated","Cancel","Resolved"]},
    KEY_CUT:{title:"Key Cut Issues",hash:"key-cut-issues",description:"Add an order or an affected order line, then track assignment and resolution.",statuses:["Pending Review","Awaiting Customer Response","Information Updated","Cancel","Resolved"]}
  };
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const num=v=>v==null||v===""?"—":Number(v).toLocaleString("en-US",{maximumFractionDigits:2});
  const money=v=>v==null||v===""?"—":Number(v).toLocaleString("en-US",{style:"currency",currency:"USD"});
  const date=v=>v?String(v).slice(0,10):"—";
  const time=v=>v?new Date(v).toLocaleString("en-US",{timeZone:"America/New_York"}):"—";
  const fmt=v=>v==null||v===""?"—":String(v);
  const itemKey=r=>String(r.item_name||"").trim().toLowerCase();
  const closed=r=>!!r.closed_at;
  const pageSize=75;
  let rows=[],assignees=[],type=null,view="line",groupFilter="",page=1,hasHistory=false,loadSerial=0,editing=null,substituteId=null,substituteName="",addResults=[],addSerial=0,itemSerial=0,saving=false,adding=false;
  const token=()=>sessionStorage.getItem(config.sessionStorageKey);
  async function rpc(name,args={}){const t=token();if(!t)throw Error("Sign in again to continue.");const {data,error}=await client.rpc(name,{p_session_token:t,...args});if(error)throw Error(error.message||"Request failed.");return data;}
  function message(text="",kind="info",id="message"){const e=$(id);e.textContent=text;e.dataset.kind=kind;e.hidden=!text;}
  function fail(error,id="message"){message(error?.message||String(error),"error",id);}
  function option(v,label=v){return `<option value="${esc(v)}">${esc(label)}</option>`;}
  function pill(v){const s=String(v||"");const cls=/^(Ordered|Resolved|Order Updated|Address Updated|Information Updated|Billed|Closed)$/.test(s)?"good":/Cancel|Can't Source|Too High|Invalid/.test(s)?"bad":/Pending|Awaiting|Not Listed|Out of Stock/.test(s)?"wait":"";return `<span class="pill ${cls}">${esc(fmt(v))}</span>`;}
  function cell(v,cls=""){return `<td${cls?` class="${cls}"`:""}>${esc(fmt(v))}</td>`;}
  function commentCell(v){return `<td class="comment-cell" title="${esc(v||"")}">${esc(fmt(v))}</td>`;}
  function empty(text){return `<div class="empty">${esc(text)}</div>`;}
  function table(headers,body){return `<table><thead><tr>${headers.map(h=>`<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;}
  function wantsHistory(){return !["Pending Fulfillment","OPEN","Not Listed"].includes($("order-status").value);}
  function setType(next,reset=true){
    type=definitions[next]?next:null;
    if(reset){view="line";groupFilter="";page=1;$("search").value="";$("order-status").value="Pending Fulfillment";}
    document.querySelectorAll(".tile").forEach(b=>{const active=b.dataset.type===type;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));});
    $("overview").hidden=!!type;$("dashboard").hidden=!type;
    if(!type)return;
    const def=definitions[type];$("dashboard-title").textContent=def.title;$("dashboard-description").textContent=def.description;
    $("add-issue").hidden=!["ADDRESS","KEY_CUT"].includes(type);$("proc-views").hidden=type!=="RETAIL_BACKORDER";
    if(reset)$("issue-status").innerHTML=option("","All Issue Statuses")+def.statuses.map(s=>option(s)).join("");
    render();
  }
  function navigate(next){const hash=next?definitions[next].hash:"";if(location.hash.slice(1)!==hash){location.hash=hash;}else setType(next);}
  function readHash(){const hash=location.hash.slice(1);setType(Object.keys(definitions).find(k=>definitions[k].hash===hash)||null);}
  async function load(includeHistory=wantsHistory()){
    const serial=++loadSerial;$("refresh").disabled=true;
    try{
      const payload=await rpc("get_order_resolution_center",{p_include_history:includeHistory});
      if(serial!==loadSerial)return false;
      if(payload?.viewer?.role!=="Administrator")throw Error("Administrator access is required.");
      rows=Array.isArray(payload.rows)?payload.rows:[];assignees=Array.isArray(payload.assignees)?payload.assignees:[];hasHistory=includeHistory;
      $("user-name").textContent=payload.viewer.employee_name||"Administrator";
      $("access").hidden=true;$("app").hidden=false;
      Object.keys(definitions).forEach(k=>{$("count-"+k).textContent=num(rows.filter(r=>r.issue_type===k&&!closed(r)).length);});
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
      if(groupFilter&&itemKey(r)!==groupFilter)return false;
      return !query||[r.document_number,r.item_name,r.sales_order_type,r.issue_status,r.current_item_status,r.order_status,r.assigned_label,r.substitute_item_name,r.procurement_comments,r.manufacturing_comments,r.customer_service_comments,r.po_number].some(v=>String(v??"").toLowerCase().includes(query));
    });
  }
  function summarize(list){
    const groups=new Map();
    for(const r of list){const key=itemKey(r)||"(unidentified item)";let g=groups.get(key);if(!g){g={key,name:r.item_name||"Unidentified item",lines:0,orders:new Set(),qty:0,amount:0,pricedLines:0,pricedAmount:0,pricedQty:0,totalBackorders:0,min:null,max:null};groups.set(key,g);}
      const q=Number(r.quantity),a=Number(r.amount),cost=Number(r.max_unit_cost);g.lines++;g.orders.add(r.sales_order_internal_id);if(r.quantity!=null&&Number.isFinite(q))g.qty+=q;
      if(r.amount!=null&&Number.isFinite(a)){g.amount+=a;g.pricedLines++;if(q>0){g.pricedAmount+=a;g.pricedQty+=q;}}
      g.totalBackorders=Math.max(g.totalBackorders,Number(r.total_backorders)||0);
      if(r.max_unit_cost!=null&&Number.isFinite(cost)){g.min=g.min==null?cost:Math.min(g.min,cost);g.max=g.max==null?cost:Math.max(g.max,cost);}
    }
    return [...groups.values()].map(g=>({...g,avgLine:g.pricedLines?g.amount/g.pricedLines:null,avgUnit:g.pricedQty?g.pricedAmount/g.pricedQty:null,variance:g.min!=null&&g.max!=null&&g.max>g.min&&(g.min<=0||(g.max-g.min)/g.min>=.10)})).sort((a,b)=>b.totalBackorders-a.totalBackorders||a.name.localeCompare(b.name));
  }
  function lineTable(list){
    let headers=["Date","Ship Date","Document Number","Sales Order Type"];
    if(type!=="ADDRESS")headers.push("Item","Quantity");
    if(type==="RETAIL_BACKORDER")headers.push("Amount","Don't Order If Above","Max Unit Cost","Total Back Orders","Current Item Status","Procurement Status","Procurement Comments","PO Number","Expected Receipt");
    else if(type==="CS_OUT_OF_STOCK")headers.push("Current Item Status","Substitute Item","Manufacturing Comments","Customer Service Comments","Issue Status");
    else headers.push("Assigned To","Issue Status");
    headers.push("Order Status","First Flagged","Last Flagged","Actions");
    return table(headers,list.map(r=>{
      let s=cell(date(r.order_date))+cell(date(r.ship_date))+`<td><button type="button" class="link-button" data-open="${esc(r.id)}">${esc(r.document_number)}</button></td>`+cell(r.sales_order_type);
      if(type!=="ADDRESS")s+=cell(r.item_name)+cell(num(r.quantity),"numeric");
      if(type==="RETAIL_BACKORDER")s+=cell(money(r.amount),"numeric")+cell(money(r.max_line_cost),"numeric")+cell(money(r.max_unit_cost),"numeric")+cell(num(r.total_backorders),"numeric")+`<td>${pill(r.current_item_status)}</td><td>${pill(r.issue_status)}</td>`+commentCell(r.procurement_comments)+cell(r.po_number)+cell(date(r.expected_receipt_date));
      else if(type==="CS_OUT_OF_STOCK")s+=`<td>${pill(r.current_item_status)}</td>`+cell(r.substitute_item_name||"No substitute available")+commentCell(r.manufacturing_comments)+commentCell(r.customer_service_comments)+`<td>${pill(r.issue_status)}</td>`;
      else s+=cell(r.assigned_label||"Unassigned")+`<td>${pill(r.issue_status)}</td>`;
      return `<tr>${s}<td>${pill(r.order_status)}</td>${cell(date(r.first_flagged_at))}${cell(date(r.last_flagged_at))}<td><button type="button" class="secondary" data-open="${esc(r.id)}">${closed(r)?"History":"Edit / History"}</button></td></tr>`;
    }).join(""));
  }
  function summaryTable(list){
    return table(["Item","Orders","Order Lines","Flagged Qty","Total Back Orders","Avg Line Amount","Weighted Avg Unit Price","Max Unit Cost Range","Price Variance"],list.map(g=>{
      const range=g.min==null?"—":g.min===g.max?money(g.min):money(g.min)+" – "+money(g.max);
      return `<tr><td><button class="link-button" type="button" data-group="${esc(g.key)}">${esc(g.name)}</button></td>${cell(num(g.orders.size),"numeric")}${cell(num(g.lines),"numeric")}${cell(num(g.qty),"numeric")}${cell(num(g.totalBackorders),"numeric")}${cell(money(g.avgLine),"numeric")}${cell(money(g.avgUnit),"numeric")}${cell(range,g.variance?"numeric variance":"numeric")}${cell(g.variance?"Review (≥10%)":"—",g.variance?"variance":"")}</tr>`;
    }).join(""));
  }
  function render(){
    if(!type)return;
    const list=filterRows(),summary=type==="RETAIL_BACKORDER"&&view==="summary";
    const display=summary?summarize(list):list;
    const pages=Math.max(1,Math.ceil(display.length/pageSize));page=Math.min(page,pages);
    const slice=display.slice((page-1)*pageSize,page*pageSize);
    $("line-view").classList.toggle("active",!summary);$("item-view").classList.toggle("active",summary);
    $("group-filter").hidden=!groupFilter;$("group-label").textContent=groupFilter?"Item filter: "+groupFilter:"";
    $("view-note").textContent=type==="RETAIL_BACKORDER"?(summary?"Total Back Orders is outstanding Sales Order + Transfer Order priority quantity, counted once per item. Red highlights a unit cost range ≥10% above the lowest cap. Click an item to view its order lines.":"Don't Order If Above = line Amount × 55%. Max Unit Cost divides that cap by Quantity. The Procurement status is independent of the live Item Status."):"Archived order records are read-only. Open an issue to edit its status, assignment or comments and see the permanent history.";
    $("table").innerHTML=display.length?(summary?summaryTable(slice):lineTable(slice)):empty("No records match the selected filters.");
    $("row-count").textContent=`${num(display.length)} ${summary?"items":"records"} · Page ${page} of ${pages}`;$("prev").disabled=page<=1;$("next").disabled=page>=pages;
  }
  function detail(label,v){return `<div class="detail"><small>${esc(label)}</small><strong>${esc(fmt(v))}</strong></div>`;}
  function field(id,label,content,full=false){return `<div class="field${full?" full":""}"><label for="${id}">${esc(label)}</label>${content}</div>`;}
  function input(id,v,inputType="text"){return `<input id="${id}" type="${inputType}" value="${esc(v??"")}">`;}
  function textarea(id,v){return `<textarea id="${id}" maxlength="10000">${esc(v??"")}</textarea>`;}
  function select(id,opts,current){return `<select id="${id}">${opts.map(o=>`<option value="${esc(o[0])}" ${o[0]===current?"selected":""}>${esc(o[1])}</option>`).join("")}</select>`;}
  function buildFields(r){
    let html=field("edit-status",r.issue_type==="RETAIL_BACKORDER"?"Procurement Status":"Issue Status",select("edit-status",definitions[r.issue_type].statuses.map(s=>[s,s]),r.issue_status));
    if(r.issue_type==="RETAIL_BACKORDER"){
      html+=field("edit-po","PO Number",input("edit-po",r.po_number))+field("edit-eta","Expected Receipt Date",input("edit-eta",r.expected_receipt_date,"date"))+field("edit-proc","Procurement Comments",textarea("edit-proc",r.procurement_comments),true);
      html+='<div class="full badge-note">Procurement decisions update the Sales Order item status only while the line is in a Procurement status. Existing ready-to-pick, production and other statuses are not overwritten.</div>';
    }else if(r.issue_type==="CS_OUT_OF_STOCK"){
      html+=`<div class="field full"><label for="sub-search">Substitute Item</label><div class="row"><strong id="sub-selected">${esc(substituteName||"No substitute available")}</strong><button id="sub-clear" class="secondary" type="button">No substitute available</button></div><div class="inline-search"><input id="sub-search" type="search" placeholder="Search all Task Tracker items"><button id="sub-find" type="button" class="secondary">Search</button></div><select id="sub-results" aria-label="Matching substitute items" hidden></select><div class="muted" id="sub-note">Search by item name, then select a result.</div></div>`;
      html+=field("edit-mfg","Manufacturing Comments",textarea("edit-mfg",r.manufacturing_comments),true)+field("edit-cs","Customer Service Comments",textarea("edit-cs",r.customer_service_comments),true);
    }else{
      html+=field("edit-assignee","Assigned To",select("edit-assignee",[["","Unassigned"],...assignees.filter(a=>a.issue_type===r.issue_type).map(a=>[a.code,a.label])],r.assigned_to||""));
    }
    $("edit-fields").innerHTML=html;
    if(r.issue_type==="CS_OUT_OF_STOCK"){
      $("sub-find").addEventListener("click",()=>searchSubstitutes().catch(e=>fail(e,"issue-error")));
      $("sub-search").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();$("sub-find").click();}});
      $("sub-results").addEventListener("change",()=>{const o=$("sub-results").selectedOptions[0];if(!o?.value)return;substituteId=o.value;substituteName=o.dataset.name||o.textContent;$("sub-selected").textContent=substituteName;});
      $("sub-clear").addEventListener("click",()=>{substituteId=null;substituteName="";$("sub-selected").textContent="No substitute available";$("sub-results").value="";});
    }
    $("edit-fields").querySelectorAll("input,textarea,button,select").forEach(e=>{e.disabled=closed(r);});
  }
  function changeSummary(c){
    const pairs=[["previous_status","new_status","Status"],["previous_assignee","new_assignee","Assignment"],["previous_substitute","new_substitute","Substitute"],["previous_procurement_comments","procurement_comments","Procurement comments"],["previous_manufacturing_comments","manufacturing_comments","Manufacturing comments"],["previous_customer_service_comments","customer_service_comments","Customer Service comments"],["previous_po_number","po_number","PO Number"],["previous_expected_receipt_date","expected_receipt_date","Expected Receipt"]];
    return pairs.filter(([a,b])=>Object.prototype.hasOwnProperty.call(c,a)&&c[a]!==c[b]).map(([a,b,label])=>label+": "+fmt(c[a])+" → "+fmt(c[b])).concat(c.order_status?["NetSuite order status: "+c.order_status]:[],c.sales_order_status_updated?["Sales Order item status synchronized."]:[]);
  }
  async function openIssue(id){
    const r=rows.find(x=>x.id===id);if(!r)return;
    editing=r;substituteId=r.substitute_item_id||null;substituteName=r.substitute_item_name||"";itemSerial++;
    $("issue-title").textContent=r.document_number+" · "+definitions[r.issue_type].title;
    $("issue-subtitle").textContent=[r.item_name,r.order_status,closed(r)?"Archived · read-only":null].filter(Boolean).join(" · ");
    const fields=[["Order Date",date(r.order_date)],["Ship Date",date(r.ship_date)],["Sales Order Type",r.sales_order_type],["Item",r.item_name],["Quantity",num(r.quantity)],["Order Status",r.order_status],["Current Item Status",r.current_item_status],["First Flagged",time(r.first_flagged_at)],["Last Flagged",time(r.last_flagged_at)],["Flagged By",r.flagged_by],["Last Updated By",r.updated_by],["Last Updated",time(r.updated_at)]];
    if(r.issue_type==="RETAIL_BACKORDER")fields.push(["Amount",money(r.amount)],["Don't Order If Above",money(r.max_line_cost)],["Max Unit Cost",money(r.max_unit_cost)],["Total Back Orders",num(r.total_backorders)]);
    if(closed(r))fields.push(["Archived At",time(r.closed_at)]);
    $("issue-details").innerHTML=fields.map(([l,v])=>detail(l,v)).join("");
    message("","info","issue-error");$("new-comment").value="";$("comment-wrap").hidden=closed(r);$("save-issue").hidden=closed(r);$("save-issue").disabled=false;
    buildFields(r);$("issue-history").innerHTML=empty("Loading history...");
    if(!$("issue-dialog").open)$("issue-dialog").showModal();
    try{
      const events=await rpc("get_order_resolution_history",{p_issue_id:id});
      if(editing?.id!==id||!$("issue-dialog").open)return;
      $("issue-history").innerHTML=events?.length?events.map(e=>{
        const changes=changeSummary(e.changes||{});
        return `<div class="event"><div class="row"><strong>${esc(String(e.event_type||"Update").replaceAll("_"," "))}</strong><span class="meta">${esc(time(e.occurred_at))}</span></div><div class="meta">${esc(e.actor_name||"System")}</div>${e.comment_text?`<p>${esc(e.comment_text)}</p>`:""}${changes.map(c=>`<p>${esc(c)}</p>`).join("")}</div>`;
      }).join(""):empty("No history recorded.");
    }catch(error){if(editing?.id===id)$("issue-history").innerHTML=empty(error.message);}
  }
  async function searchSubstitutes(){
    if(!editing||editing.issue_type!=="CS_OUT_OF_STOCK")return;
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
    const r=editing;if(!r||closed(r)||saving)return;
    saving=true;$("save-issue").disabled=true;$("close-issue").disabled=true;message("","info","issue-error");
    const patch={expected_updated_at:r.updated_at,issue_status:$("edit-status").value};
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
    if(!["ADDRESS","KEY_CUT"].includes(type))return;
    $("add-title").textContent="Add "+definitions[type].title;
    $("key-cut-scope").hidden=type!=="KEY_CUT";$("add-scope").value="order";$("order-query").value="";addResults=[];addSerial++;
    message("","info","add-error");$("order-results").innerHTML=empty("Enter a document number to search.");$("add-dialog").showModal();$("order-query").focus();
  }
  function renderOrderResults(){
    const whole=type==="ADDRESS"||$("add-scope").value==="order";
    const list=whole?addResults.filter((r,i,a)=>a.findIndex(x=>x.sales_order_internal_id===r.sales_order_internal_id)===i):addResults;
    $("order-results").innerHTML=list.length?table(["Document Number","Date","Ship Date","Order Type",...(whole?[]:["Item","Quantity"]),"Order Status","Action"],list.map(r=>`<tr>${cell(r.document_number)}${cell(date(r.order_date))}${cell(date(r.ship_date))}${cell(r.sales_order_type)}${whole?"":cell(r.item_name)+cell(num(r.quantity),"numeric")}<td>${pill(r.order_status)}</td><td><button type="button" class="primary" data-add="${esc(addResults.indexOf(r))}">Add ${whole?"Order":"Line"}</button></td></tr>`).join("")):empty("No matching open orders.");
  }
  async function findOrders(){
    const q=$("order-query").value.trim(),serial=++addSerial;
    if(q.length<2)throw Error("Enter at least two characters of the document number.");
    $("find-order").disabled=true;message("","info","add-error");$("order-results").innerHTML=empty("Searching...");
    try{const result=await rpc("search_order_resolution_orders",{p_search:q});if(serial!==addSerial||!$("add-dialog").open)return;addResults=Array.isArray(result)?result:[];renderOrderResults();}
    finally{if(serial===addSerial)$("find-order").disabled=false;}
  }
  async function addOrder(index){
    const r=addResults[index],currentType=type;if(!r||adding||!["ADDRESS","KEY_CUT"].includes(currentType))return;
    adding=true;$("close-add").disabled=true;$("find-order").disabled=true;$("order-results").querySelectorAll("button").forEach(b=>b.disabled=true);message("","info","add-error");
    try{
      const id=await rpc("add_order_resolution_issue",{p_type:currentType,p_order_id:r.sales_order_internal_id,p_source_key:r.line_unique_key,p_order_level:currentType==="ADDRESS"||$("add-scope").value==="order"});
      $("add-dialog").close();message("Order added or existing issue retained.","success");$("order-status").value="OPEN";$("issue-status").value="";$("search").value="";page=1;
      try{await load(hasHistory);if(id)await openIssue(id);}catch(error){fail(Error("Issue saved, but refreshing failed: "+error.message));}
    }catch(error){fail(error,"add-error");}
    finally{adding=false;$("close-add").disabled=false;$("find-order").disabled=false;$("order-results").querySelectorAll("button").forEach(b=>b.disabled=false);}
  }
  document.querySelectorAll(".tile").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.type)));
  window.addEventListener("hashchange",readHash);
  $("back-overview").addEventListener("click",()=>navigate(null));
  $("refresh").addEventListener("click",()=>load(hasHistory||wantsHistory()).then(ok=>{if(ok)message("Order Resolution Center refreshed.","success");}).catch(fail));
  $("search").addEventListener("input",()=>{page=1;render();});
  $("issue-status").addEventListener("change",()=>{page=1;render();});
  $("order-status").addEventListener("change",async()=>{page=1;if(wantsHistory()&&!hasHistory){try{await load(true);}catch(e){fail(e);}}else render();});
  $("line-view").addEventListener("click",()=>{view="line";page=1;render();});
  $("item-view").addEventListener("click",()=>{view="summary";groupFilter="";page=1;render();});
  $("clear-group").addEventListener("click",()=>{groupFilter="";page=1;render();});
  $("prev").addEventListener("click",()=>{page=Math.max(1,page-1);render();});
  $("next").addEventListener("click",()=>{page++;render();});
  $("table").addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;if(b.dataset.open)openIssue(b.dataset.open).catch(fail);else if(b.dataset.group!==undefined){groupFilter=b.dataset.group;view="line";page=1;render();}});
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
