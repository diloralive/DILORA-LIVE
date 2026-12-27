// Native report downloads use browser-side libraries loaded on demand.
export async function exportNative(kind, rows, filename) {
 const load=(url,global)=>new Promise((resolve,reject)=>{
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