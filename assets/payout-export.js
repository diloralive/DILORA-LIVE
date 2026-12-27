// Native report downloads use browser-side libraries loaded on demand.
export async function exportNative(kind, rows, filename) {
 if(kind==='statement-pdf'){const loadScript=url=>new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=url;s.onload=resolve;s.onerror=reject;document.head.append(s);});if(!window.jspdf)await loadScript('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js');if(!window.jspdf.jsPDF.API.autoTable)await loadScript('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js');const d=new window.jspdf.jsPDF({format:'a4',unit:'mm'});const stamp='DL-'+filename.replace(/[^a-zA-Z0-9-]/g,'').slice(0,100);d.setFillColor(15,42,75);d.rect(0,0,210,42,'F');d.setFillColor(240,161,44);d.circle(18,16,5,'F');d.setTextColor(255,255,255);d.setFontSize(20);d.text('DILORA LIVE',28,19);d.setFontSize(11);d.text('CREATOR LEDGER FINANCIAL STATEMENT',15,34);d.setTextColor(30,40,55);d.setFontSize(9);d.text('Statement reference: '+stamp,15,50);d.text('Generated: '+new Date().toISOString(),15,56);d.text('Creator: '+String(rows[1][1]),15,62);d.text('Period: '+rows[2][1]+' to '+rows[3][1],15,68);d.text('Amounts are signed minor units. Ledger only; not bank confirmation.',15,76);d.autoTable({startY:83,head:[rows[5]],body:rows.slice(6).map(r=>r.map(v=>String(v??''))),theme:'grid',styles:{fontSize:8,cellPadding:3,overflow:'linebreak'},headStyles:{fillColor:[15,42,75]},alternateRowStyles:{fillColor:[243,247,251]},margin:{left:15,right:15},didDrawPage:()=>{d.setFontSize(8);d.text('DILORA LIVE | Internal financial statement | Page '+d.getNumberOfPages(),15,287);}});d.save(filename+'.pdf');return;}  const load=(url,global)=>new Promise((resolve,reject)=>{
  if(window[global])return resolve(window[global]);
  const s=document.createElement('script');s.src=url;s.onload=()=>window[global]?resolve(window[global]):reject(new Error('Library unavailable'));s.onerror=reject;document.head.append(s);
 });
 if(kind==='xlsx'){
  const lib=await load('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js','XLSX');
  const book=lib.utils.book_new(),sheet=lib.utils.aoa_to_sheet(rows.map(row=>row.map(v=>String(v??''))));
  lib.utils.book_append_sheet(book,sheet,'Payout report');lib.writeFile(book,filename+'.xlsx');
 }else if(kind==='pdf'){
  await load('https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js','jspdf');
  await load('https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js','jspdfAutoTable');
  const doc=new window.jspdf.jsPDF({orientation:'landscape'});
  doc.setFontSize(16);doc.text('DILORA LIVE - Verified Payout Report',14,15);
  doc.setFontSize(9);doc.text('Paid status is not independent bank confirmation. Recent requests limited to 100.',14,23);
  doc.autoTable({startY:28,head:[rows[0]],body:rows.slice(1).map(r=>r.map(v=>String(v??''))),styles:{fontSize:7,overflow:'linebreak'},headStyles:{fillColor:[40,50,75]}});
  doc.save(filename+'.pdf');
 }else throw new Error('Unknown format');
}