"use strict";
(function () {
  var cfg = window.TaskTrackerConfig;
  if (!cfg || !window.supabase) return;
  var client = window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{
    auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}
  });
  var token = function () {return sessionStorage.getItem(cfg.sessionStorageKey);};
  var state = {boot:null,catalog:null,offset:0,limit:40,selected:new Map(),templateId:null,questions:[],activeTab:"catalog",currentAssignment:null};
  var $ = function (id) {return document.getElementById(id);};
  var esc = function (v) {return String(v===null||v===undefined?"":v).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});};
  var num = function(v){return new Intl.NumberFormat().format(Number(v)||0);};
  var date = function(v){if(!v)return "—";var d=new Date(v);return Number.isNaN(d.valueOf())?"—":d.toLocaleDateString();};
  var shorten=function(v,n){var s=String(v||"");return s.length>n?s.slice(0,n-1)+"…":s;};
  var badge=function(s){return '<span class="pill '+esc(s)+'">'+esc(String(s||"").replaceAll("_"," "))+'</span>';};
  var message=function(text,type){var el=$("message");el.textContent=text||"";el.className="message "+(type||"");el.hidden=!text;};
  var fail=function(e){message(e&&e.message?e.message:String(e),"error");window.scrollTo({top:0,behavior:"smooth"});};
  async function rpc(name,args){if(!token())throw new Error("Please sign in again.");var data=await client.rpc(name,Object.assign({p_session_token:token()},args||{}));if(data.error)throw new Error(data.error.message||"Request failed.");return data.data;}
  function changeTab(name){
    state.activeTab=name;
    document.querySelectorAll("#tabs [data-tab]").forEach(function(b){b.classList.toggle("active",b.dataset.tab===name);});
    ["catalog","templates","campaigns","mine"].forEach(function(x){$("tab-"+x).hidden=x!==name;});
  }
  function showModal(title,subtitle,body){$("modal-title").textContent=title;$("modal-subtitle").textContent=subtitle||"";$("modal-body").innerHTML=body;$("modal-overlay").hidden=false;}
  function closeModal(){$("modal-overlay").hidden=true;state.currentAssignment=null;}
  function renderMetrics(){
    var c=state.boot.counts||{};
    var metrics=[["Assigned",c.total],["Pending",c.pending],["In Progress",c.in_progress],["Submitted",c.submitted],["Verified",c.verified]];
    $("metrics").innerHTML=metrics.map(function(x){return '<div class="metric"><strong>'+num(x[1])+'</strong><span>'+esc(x[0])+'</span></div>';}).join("");
  }
  function fillSelect(id,values,prefix){
    var el=$(id),old=el.value;
    el.innerHTML='<option value="">'+esc(prefix)+'</option>'+(values||[]).map(function(v){return '<option value="'+esc(v)+'">'+esc(v)+'</option>';}).join("");
    el.value=old;if(el.selectedIndex<0)el.value="";
  }
  async function loadCatalog(){
    $("catalog-body").innerHTML='<tr><td colspan="9" class="empty">Loading items…</td></tr>';
    var res=await rpc("item_process_pilot_search_items",{
      p_search:$("find-text").value.trim()||null,
      p_sku_group:$("find-group").value||null,
      p_item_type:$("find-type").value||null,
      p_build_type:$("find-build").value||null,
      p_include_inactive:$("find-inactive").checked,
      p_limit:state.limit,p_offset:state.offset
    });
    state.catalog=res;
    fillSelect("find-group",res.filters.sku_groups,"All SKU Groups");
    fillSelect("find-type",res.filters.item_types,"All Item Types");
    fillSelect("find-build",res.filters.build_types,"All Build Types");
    renderCatalog();
  }
  function renderCatalog(){
    var data=state.catalog||{rows:[],total:0},rows=data.rows||[];
    $("catalog-total").textContent=num(data.total)+" matching items";
    $("catalog-body").innerHTML=rows.length?rows.map(function(r){
      return '<tr><td><input type="checkbox" class="item-check" data-id="'+esc(r.id)+'" '+(state.selected.has(r.id)?"checked":"")+'></td>'
      +'<td><strong>'+esc(r.item_name)+'</strong><small>'+esc(r.internal_id||"")+(r.is_active?"":" · Inactive")+'</small></td>'
      +'<td>'+esc(r.sku_group||"—")+'</td><td>'+esc(r.item_type||"—")+'</td><td>'+esc(r.build_type||"Not classified")+'</td><td>'+esc(r.work_order_department||"—")+'</td>'
      +'<td>'+num(r.bom_count)+'</td><td>'+esc(shorten(r.build_notes,90)||"—")+'</td>'
      +'<td><button class="link" data-item="'+esc(r.id)+'">View BOM / Notes</button></td></tr>';
    }).join(""):'<tr><td colspan="9" class="empty">No matching items found.</td></tr>';
    $("catalog-page-label").textContent=data.total?("Showing "+num(state.offset+1)+"–"+num(Math.min(data.total,state.offset+state.limit))+" of "+num(data.total)):"No results";
    $("catalog-prev").disabled=state.offset<=0;
    $("catalog-next").disabled=state.offset+state.limit>=data.total;
    $("select-all-page").checked=rows.length>0&&rows.every(function(r){return state.selected.has(r.id);});
    refreshSelected();
  }
  function refreshSelected(){
    $("catalog-selected").textContent=num(state.selected.size)+" selected / 125 max";
    $("assignment-selection").textContent=state.selected.size?num(state.selected.size)+" selected items ready for a survey request.":"No items selected. Choose items on the Item Catalog tab.";
  }
  function selectVisible(checked){
    (state.catalog&&state.catalog.rows||[]).forEach(function(r){if(checked){if(state.selected.size<125)state.selected.set(r.id,r.item_name);}else state.selected.delete(r.id);});
    renderCatalog();
    if(checked&&state.selected.size===125)message("Pilot selection limit is 125 items per campaign.");
  }
  function formatItemDetail(d){
    var i=d.item||{},bs=d.boms||[];
    var header='<div class="grid-note"><div class="panel"><h3>Item Master</h3><div><strong>SKU Group:</strong> '+esc(i.sku_group||"—")+'</div><div><strong>Item Type:</strong> '+esc(i.item_type||"—")+'</div><div><strong>Build Type:</strong> '+esc(i.build_type||"Not classified")+'</div><div><strong>Department:</strong> '+esc(i.work_order_department||"—")+'</div></div>'
    +'<div class="panel"><h3>Current Build Notes</h3><div class="pre">'+esc(i.build_notes||"No build notes currently listed.")+'</div></div></div>';
    var boms=bs.map(function(b){return '<div class="panel"><h3>'+esc(b.bill_name||"BOM")+' <span class="help">'+esc(b.revision||"")+'</span></h3>'
      +'<table style="min-width:100%"><thead><tr><th>Component</th><th>Quantity</th></tr></thead><tbody>'
      +(b.components||[]).map(function(c){return '<tr><td>'+esc(c.component_name)+'</td><td>'+esc(c.component_quantity)+'</td></tr>';}).join("")
      +'</tbody></table></div>';}).join("");
    return header+'<h3>Current BOMs ('+bs.length+')</h3>'+(boms||'<p class="notice">No linked BOM is available for this item. A BOM may be missing or unlinked; this is not an approval.</p>');
  }
  async function itemDetails(id){
    showModal("Item Reference","Loading linked BOM and build notes…",'<p>Loading…</p>');
    try{var data=await rpc("item_process_pilot_item_detail",{p_item_id:id});
      showModal(data.item.item_name,data.item.internal_id||"",formatItemDetail(data));
    }catch(e){showModal("Item Reference","Error",'<p class="message error">'+esc(e.message)+'</p>');}
  }
  function renderTemplateList(){
    var list=state.boot.templates||[];
    $("template-list").innerHTML=list.map(function(t){return '<div class="card-row"><strong>'+esc(t.name)+'</strong><div class="help">'+esc(shorten(t.description,160))+'</div>'
      +'<div class="actions" style="margin-top:6px"><span class="pill">'+(t.questions||[]).length+' questions</span><button class="btn small" data-edit-template="'+esc(t.id)+'">Edit</button></div></div>';}).join("")||'<div class="empty">No templates yet.</div>';
    $("campaign-template").innerHTML='<option value="">Select questionnaire</option>'+list.map(function(t){return '<option value="'+esc(t.id)+'">'+esc(t.name)+'</option>';}).join("");
  }
  function newQuestion(){return {id:"q"+Date.now().toString(36)+Math.random().toString(36).slice(2,7),label:"New question",type:"text",required:false,options:["Option 1","Option 2"]};}
  function openTemplate(id){
    var t=(state.boot.templates||[]).find(function(x){return x.id===id;});
    state.templateId=t?t.id:null;
    state.questions=t?JSON.parse(JSON.stringify(t.questions)):[newQuestion()];
    $("template-name").value=t?t.name:"";
    $("template-description").value=t?t.description||"":"";
    $("template-editor-heading").textContent=t?"Edit Questionnaire":"New Questionnaire";
    renderQuestions();
  }
  function renderQuestions(){
    $("questions").innerHTML=state.questions.map(function(q,index){
      var typeOpts=[["text","Short text"],["textarea","Long text"],["yes_no","Yes / No / Not Sure"],["single_choice","Single choice"],["multi_choice","Multiple choice"],["number","Number"]];
      return '<div class="question-card" data-qid="'+esc(q.id)+'"><div class="question-header"><strong>Question '+(index+1)+'</strong><div class="actions">'
        +'<button class="btn small" data-qmove="'+index+':-1" aria-label="Move up">↑</button><button class="btn small" data-qmove="'+index+':1" aria-label="Move down">↓</button>'
        +'<button class="btn small danger" data-qremove="'+index+'">Remove</button></div></div>'
        +'<div class="question-inputs"><div class="field"><label>Question wording</label><input class="q-label" maxlength="300" value="'+esc(q.label)+'"></div>'
        +'<div class="field"><label>Response type</label><select class="q-type">'+typeOpts.map(function(pair){return '<option value="'+pair[0]+'" '+(pair[0]===q.type?"selected":"")+'>'+pair[1]+'</option>';}).join("")+'</select></div></div>'
        +'<label class="check"><input type="checkbox" class="q-required" '+(q.required?"checked":"")+'> Required response</label>'
        +'<div class="field" style="margin-top:8px"><label>Choice options (one per line; for choice questions only)</label><textarea class="q-options" rows="3" placeholder="Option 1, one per line">'+esc((q.options||[]).join("\n"))+'</textarea></div></div>';
    }).join("");
  }
  function readQuestions(){
    return Array.from(document.querySelectorAll("#questions .question-card")).map(function(el){
      return {id:el.dataset.qid,label:el.querySelector(".q-label").value.trim(),type:el.querySelector(".q-type").value,
       required:el.querySelector(".q-required").checked,options:el.querySelector(".q-options").value.split("\n").map(function(v){return v.trim();}).filter(Boolean)};
    });
  }
  async function saveTemplate(){
    var questions=readQuestions();
    if(!questions.length)throw new Error("Add at least one question.");
    var name=$("template-name").value.trim();
    var res=await rpc("item_process_pilot_save_template",{p_template_id:state.templateId,p_name:name,
      p_description:$("template-description").value.trim()||null,p_questions:questions});
    await loadBootstrap();
    openTemplate(res.id);
    message("Questionnaire saved. Existing assignments retain their original question versions.","success");
  }
  function renderCampaigns(){
    $("campaign-list").innerHTML=(state.boot.campaigns||[]).map(function(c){
      return '<div class="card-row"><strong>'+esc(c.name)+'</strong><div class="help">'+esc(c.template_name)+' • '+num(c.assignment_count)+' assigned • Due: '+date(c.due_date)+'</div></div>';
    }).join("")||'<div class="empty">No requests created yet. Start with a small SKU Group pilot.</div>';
    var admins=state.boot.admin_employees||[];
    $("admin-assign-list").innerHTML=admins.map(function(e){return '<label class="check"><input type="checkbox" name="pilot-admin" value="'+esc(e.id)+'" '+(e.id===state.boot.viewer.employee_id?"checked":"")+'> '+esc(e.name)+'</label>';}).join("");
    refreshSelected();
    renderReports();
    renderMine();
  }
  function selectedReportRows(){
    var status=$("report-status").value;
    return (state.boot.assignments||[]).filter(function(r){return !status||r.status===status;});
  }
  function renderReports(){
    var rows=selectedReportRows();
    $("report-body").innerHTML=rows.map(function(a){
      return '<tr><td><strong>'+esc(a.item_name)+'</strong></td><td>'+esc(a.sku_group||"—")+'</td><td>'+esc(a.campaign_name)+'</td><td>'+esc(a.employee_name)+'</td><td>'+badge(a.status)+'</td><td>'+date(a.due_date)+'</td><td>'+date(a.submitted_at)+'</td>'
      +'<td><button class="link" data-assignment="'+esc(a.id)+'">'+(a.status==="PENDING"?"Start":"View / Respond")+'</button></td></tr>';
    }).join("")||'<tr><td colspan="8" class="empty">No assignments found for this status.</td></tr>';
  }
  function renderMine(){
    var me=state.boot.viewer.employee_id;
    var rows=(state.boot.assignments||[]).filter(function(a){return a.employee_id===me;});
    $("mine-list").innerHTML=rows.map(function(a){return '<div class="card-row"><div class="actions" style="justify-content:space-between">'
      +'<div><strong>'+esc(a.item_name)+'</strong><div class="help">'+esc(a.campaign_name)+' • '+esc(a.sku_group||"No SKU Group")+' • Due: '+date(a.due_date)+'</div></div>'
      +'<div class="actions">'+badge(a.status)+' <button class="btn primary small" data-assignment="'+esc(a.id)+'">'+(a.status==="PENDING"||a.status==="IN_PROGRESS"||a.status==="NEEDS_CORRECTION"?"Complete":"View")+'</button></div>'
      +'</div></div>';}).join("")||'<div class="empty">No surveys have been assigned to you.</div>';
  }
  async function createCampaign(){
    var ids=Array.from(state.selected.keys()),employees=Array.from(document.querySelectorAll('input[name="pilot-admin"]:checked')).map(function(x){return x.value;});
    if(!ids.length)throw new Error("Select at least one item in Item Catalog.");
    if(!employees.length)throw new Error("Select at least one administrator.");
    var template=$("campaign-template").value,name=$("campaign-name").value.trim();
    if(!template)throw new Error("Choose a questionnaire.");
    if(!name)throw new Error("Enter the survey request name.");
    if(ids.length*employees.length>250)throw new Error("The pilot supports at most 250 assignments per request.");
    if(!window.confirm("Create "+(ids.length*employees.length)+" survey assignments for "+ids.length+" items and "+employees.length+" administrator(s)?"))return;
    var res=await rpc("item_process_pilot_create_campaign",{p_name:name,p_template_id:template,p_item_ids:ids,p_employee_ids:employees,p_due_date:$("campaign-date").value||null});
    state.selected.clear();$("campaign-name").value="";$("campaign-date").value="";
    await loadBootstrap();renderCatalog();
    message(num(res.assignments_created)+" survey requests created. No employee notifications were sent.","success");
  }
  function questionInput(q,answer,editable){
    var id=esc(q.id),val=answer===null||answer===undefined?"":answer;
    if(q.type==="yes_no"||q.type==="single_choice"){
      var options=q.type==="yes_no"?["Yes","No","Not Sure"]:(q.options||[]);
      return '<div>'+options.map(function(opt){
       return '<label class="check"><input type="radio" class="survey-answer" name="answer-'+id+'" data-qid="'+id+'" value="'+esc(opt)+'" '+(val===opt?"checked":"")+' '+(editable?"":"disabled")+'> '+esc(opt)+'</label>';
      }).join("")+'</div>';
    }
    if(q.type==="multi_choice")return '<div>'+(q.options||[]).map(function(opt){
      return '<label class="check"><input class="survey-answer" type="checkbox" data-qid="'+id+'" value="'+esc(opt)+'" '+(Array.isArray(val)&&val.includes(opt)?"checked":"")+' '+(editable?"":"disabled")+'> '+esc(opt)+'</label>';
    }).join("")+'</div>';
    if(q.type==="textarea")return '<textarea class="survey-answer" data-qid="'+id+'" '+(editable?"":"readonly")+'>'+esc(val)+'</textarea>';
    return '<input class="survey-answer" type="'+(q.type==="number"?"number":"text")+'" data-qid="'+id+'" value="'+esc(val)+'" '+(editable?"":"readonly")+'>';
  }
  function getSurveyAnswers(questions){
    var out={};
    questions.forEach(function(q){
      var nodes=Array.from(document.querySelectorAll('#survey-form [data-qid="'+q.id+'"]'));
      if(q.type==="single_choice"||q.type==="yes_no"){out[q.id]=(nodes.find(function(n){return n.checked;})||{}).value||"";}
      else if(q.type==="multi_choice"){out[q.id]=nodes.filter(function(n){return n.checked;}).map(function(n){return n.value;});}
      else if(nodes.length){out[q.id]=q.type==="number"&&nodes[0].value!==""?Number(nodes[0].value):nodes[0].value;}
    });
    return out;
  }
  async function assignmentDetails(id){
    showModal("Survey Request","Loading questionnaire…",'<p>Loading…</p>');
    var d=await rpc("item_process_pilot_assignment_detail",{p_assignment_id:id}),a=d.assignment;
    state.currentAssignment=d;
    var editable=a.employee_id===state.boot.viewer.employee_id&&["PENDING","IN_PROGRESS","NEEDS_CORRECTION"].includes(a.status);
    var reviewable=a.status==="SUBMITTED";
    var html='<div class="notice"><strong>'+esc(a.campaign_name)+'</strong> • '+badge(a.status)+' • Due: '+date(a.due_date)
      +(a.review_notes?'<div class="pre" style="margin-top:8px"><strong>Reviewer feedback:</strong> '+esc(a.review_notes)+'</div>':"")+'</div>'
      +formatItemDetail(d.item_detail)
      +'<h3>Questionnaire Responses</h3><div id="survey-form">'+(a.questions||[]).map(function(q,index){
        return '<div class="survey-q"><label>'+(index+1)+'. '+esc(q.label)+(q.required?" *":"")+'</label>'
          +'<div class="field">'+questionInput(q,(a.answers||{})[q.id],editable)+'</div></div>';
      }).join("")+'</div>'
      +(editable?'<div class="actions" style="margin-top:13px"><button class="btn" id="answer-save">Save Draft</button><button class="btn primary" id="answer-submit">Submit Questionnaire</button></div>':'<p class="help">Responses are read-only in the current status.</p>')
      +(reviewable?'<div class="panel" style="margin-top:17px"><h3>Admin Review</h3><div class="field"><label>Review Notes</label><textarea id="review-notes" placeholder="Explain any required corrections."></textarea></div><div class="actions" style="margin-top:10px"><button class="btn primary" id="review-verify">Mark Verified</button><button class="btn" id="review-correct">Needs Correction</button></div></div>':"");
    showModal(d.item_detail.item.item_name,d.item_detail.item.internal_id||"",html);
  }
  async function saveAnswers(submit){
    var d=state.currentAssignment;if(!d)return;
    var answers=getSurveyAnswers(d.assignment.questions);
    var res=await rpc("item_process_pilot_save_answers",{p_assignment_id:d.assignment.id,p_answers:answers,p_submit:submit});
    closeModal();await loadBootstrap();
    message(submit?"Questionnaire submitted for management verification.":"Draft saved.","success");
  }
  async function review(decision){
    var d=state.currentAssignment;if(!d)return;
    var notes=$("review-notes").value.trim();
    if(decision==="NEEDS_CORRECTION"&&!notes)throw new Error("Enter correction instructions before returning the survey.");
    await rpc("item_process_pilot_review",{p_assignment_id:d.assignment.id,p_decision:decision,p_review_notes:notes||null});
    closeModal();await loadBootstrap();
    message(decision==="VERIFIED"?"Survey verified. This did not change Item Master or BOMs.":"Survey returned for correction.","success");
  }
  function exportReport(){
    var rows=selectedReportRows();
    var header=["Item","SKU Group","Build Type","Item Type","Campaign","Assigned To","Status","Due Date","Submitted Date","Review Notes"];
    var get=function(r){return [r.item_name,r.sku_group,r.build_type,r.item_type,r.campaign_name,r.employee_name,r.status,r.due_date,r.submitted_at,r.review_notes];};
    var csv=[header].concat(rows.map(get)).map(function(row){return row.map(function(x){var s=String(x===null||x===undefined?"":x);return '"'+s.replace(/"/g,'""')+'"';}).join(",");}).join("\r\n");
    var link=document.createElement("a"),url=URL.createObjectURL(new Blob(["\ufeff",csv],{type:"text/csv;charset=utf-8"}));
    link.href=url;link.download="item-process-survey-pilot-report.csv";document.body.appendChild(link);link.click();link.remove();
    setTimeout(function(){URL.revokeObjectURL(url);},1000);
  }
  async function loadBootstrap(){
    state.boot=await rpc("item_process_pilot_bootstrap");
    $("side-name").textContent=state.boot.viewer.employee_name;
    renderMetrics();renderTemplateList();renderCampaigns();
    if(state.templateId&&!(state.boot.templates||[]).some(function(t){return t.id===state.templateId;}))state.templateId=null;
  }
  async function init(){
    if(!token()){$("access-text").textContent="Please sign in first. This pilot is only available to administrators.";$("access").hidden=false;return;}
    try{
      await loadBootstrap();
      $("app").hidden=false;
      openTemplate(state.boot.templates&&state.boot.templates[0]&&state.boot.templates[0].id);
      await loadCatalog();
    }catch(e){
      $("app").hidden=true;$("access").hidden=false;$("access-text").textContent=e.message||"Administrator access required.";
    }
  }
  document.addEventListener("click",async function(event){
    var b=event.target.closest("button");if(!b)return;
    var busy=false;
    try{
      if(b.dataset.tab){changeTab(b.dataset.tab);return;}
      if(b.id==="modal-close"){closeModal();return;}
      if(b.id==="refresh-all"){busy=true;b.disabled=true;await loadBootstrap();await loadCatalog();message("Pilot data refreshed.","success");}
      else if(b.id==="find-apply"){state.offset=0;busy=true;b.disabled=true;await loadCatalog();}
      else if(b.id==="catalog-prev"){state.offset=Math.max(0,state.offset-state.limit);busy=true;b.disabled=true;await loadCatalog();}
      else if(b.id==="catalog-next"){state.offset+=state.limit;busy=true;b.disabled=true;await loadCatalog();}
      else if(b.id==="select-page"){selectVisible(true);}
      else if(b.id==="clear-selected"){state.selected.clear();renderCatalog();}
      else if(b.id==="assign-selected"){changeTab("campaigns");refreshSelected();}
      else if(b.dataset.item){busy=true;b.disabled=true;await itemDetails(b.dataset.item);}
      else if(b.id==="template-new"){openTemplate(null);}
      else if(b.dataset.editTemplate){openTemplate(b.dataset.editTemplate);}
      else if(b.id==="question-add"){state.questions=readQuestions();if(state.questions.length>=30)throw new Error("Maximum 30 questions.");state.questions.push(newQuestion());renderQuestions();}
      else if(b.dataset.qremove!==undefined){state.questions=readQuestions();state.questions.splice(Number(b.dataset.qremove),1);renderQuestions();}
      else if(b.dataset.qmove){var x=b.dataset.qmove.split(":").map(Number);state.questions=readQuestions();var target=x[0]+x[1];if(target>=0&&target<state.questions.length){var tmp=state.questions[x[0]];state.questions[x[0]]=state.questions[target];state.questions[target]=tmp;renderQuestions();}}
      else if(b.id==="template-save"){busy=true;b.disabled=true;await saveTemplate();}
      else if(b.id==="campaign-create"){busy=true;b.disabled=true;await createCampaign();}
      else if(b.dataset.assignment){busy=true;b.disabled=true;await assignmentDetails(b.dataset.assignment);}
      else if(b.id==="answer-save"){busy=true;b.disabled=true;await saveAnswers(false);}
      else if(b.id==="answer-submit"){if(!window.confirm("Submit this questionnaire for review?"))return;busy=true;b.disabled=true;await saveAnswers(true);}
      else if(b.id==="review-verify"){busy=true;b.disabled=true;await review("VERIFIED");}
      else if(b.id==="review-correct"){busy=true;b.disabled=true;await review("NEEDS_CORRECTION");}
      else if(b.id==="report-export"){exportReport();}
      else if(b.id==="sign-out"){try{await rpc("logout_employee_session");}catch(e){}sessionStorage.removeItem(cfg.sessionStorageKey);location.href="index.html";}
    }catch(e){fail(e);}
    finally{if(busy)b.disabled=false;}
  });
  document.addEventListener("change",function(event){
    var t=event.target;
    if(t.classList.contains("item-check")){
      var id=t.dataset.id,r=(state.catalog&&state.catalog.rows||[]).find(function(x){return x.id===id;});
      if(t.checked&&r){if(state.selected.size>=125){t.checked=false;message("Maximum 125 selected items per campaign.","error");}else state.selected.set(id,r.item_name);}
      else state.selected.delete(id);
      refreshSelected();$("select-all-page").checked=(state.catalog.rows||[]).every(function(x){return state.selected.has(x.id);});
    }
    else if(t.id==="select-all-page"){selectVisible(t.checked);}
    else if(t.id==="report-status"){renderReports();}
    else if(["find-group","find-type","find-build","find-inactive"].includes(t.id)){state.offset=0;loadCatalog().catch(fail);}
  });
  $("find-text").addEventListener("keydown",function(e){if(e.key==="Enter"){e.preventDefault();state.offset=0;loadCatalog().catch(fail);}});
  $("modal-overlay").addEventListener("click",function(e){if(e.target===$("modal-overlay"))closeModal();});
  document.addEventListener("keydown",function(e){if(e.key==="Escape"&&!$("modal-overlay").hidden)closeModal();});
  init();
})();