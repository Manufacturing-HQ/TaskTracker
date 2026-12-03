"use strict";
window.TaskTrackerOrderLinks=(function makeOrderLinks(){
  const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function urls(documentNumber,netSuiteId){
    const doc=String(documentNumber??"").trim(),ns=String(netSuiteId??"").trim();
    const match=/^(?:SO-)?([0-9]+)$/i.exec(doc);
    return {
      netsuite:/^[0-9]+$/.test(ns)?`https://4525056.app.netsuite.com/app/accounting/transactions/salesord.nl?id=${encodeURIComponent(ns)}`:null,
      internal:match?`https://internal.ikeyless.com/route.php/sales/order/edit?id=${encodeURIComponent(match[1])}`:null
    };
  }
  function render(documentNumber,netSuiteId){
    const links=urls(documentNumber,netSuiteId),doc=String(documentNumber??"").trim()||"sales order";
    const link=(label,href)=>href?`<a class="order-system-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(doc)} in ${label} (new tab)" title="Open ${esc(doc)} in ${label} (new tab)">${label} <span aria-hidden="true">↗</span></a>`:`<span class="order-system-link unavailable" title="${label} order identifier unavailable">${label}</span>`;
    return `<div class="order-system-links">${link("NetSuite",links.netsuite)}${link("Internal",links.internal)}</div>`;
  }
  return Object.freeze({urls,render});
})();
