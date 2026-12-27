import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const db=createClient('https://trxwzrdwessbcqfujswm.supabase.co','sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa');
const $=s=>document.querySelector(s), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let people=[],posts=[],adminUser=null,reports=[],reporterMap=new Map(),reportedPostMap=new Map(),reportedProfileMap=new Map(),accountStatuses=new Map();
function status(msg,bad=false){$('#status').textContent=msg;$('#status').classList.toggle('error',bad);}
async function isAdmin(user){const {data,error}=await db.from('admin_users').select('user_id').eq('user_id',user.id).maybeSingle();if(error)throw error;return !!data;}
async function login(e){e.preventDefault();const b=$('#login-button');b.disabled=true;$('#login-message').textContent='Verifying…';try{const {data,error}=await db.auth.signInWithPassword({email:$('#email').value.trim().toLowerCase(),password:$('#password').value});if(error)throw error;if(!await isAdmin(data.user)){await db.auth.signOut();throw new Error('This account is not an admin yet. Create the member account with this email first; admin access will be activated after that.');}await enter(data.user);}catch(err){$('#login-message').textContent=err.message;$('#login-message').classList.add('error');}finally{b.disabled=false;}}
async function enter(user){adminUser=user;$('#login').style.display='none';$('#shell').style.display='block';$('#admin-email').textContent=user.email||'Admin';await refresh();}
async function refresh(){const [u,p,c,s]=await Promise.all([db.from('profiles').select('id,full_name,username,created_at',{count:'exact'}).order('created_at',{ascending:false}).limit(500),db.from('posts').select('id,user_id,content,media_type,created_at',{count:'exact'}).order('created_at',{ascending:false}).limit(100),db.from('comments').select('id',{count:'exact',head:true}),db.from('stories').select('id',{count:'exact',head:true}).gt('expires_at',new Date().toISOString())]);if(u.error)throw u.error;if(p.error)throw p.error;people=u.data||[];posts=p.data||[];const sr=await db.from('account_status').select('user_id,status,reason,updated_at');if(sr.error)throw sr.error;accountStatuses=new Map((sr.data||[]).map(x=>[x.user_id,x]));$('#users-count').textContent=(u.count??people.length).toLocaleString()+(u.count>people.length?' (latest 500 loaded)':'');$('#posts-count').textContent=(p.count??posts.length).toLocaleString()+(p.count>posts.length?' (latest 100 loaded)':'');$('#comments-count').textContent=c.count??'—';$('#stories-count').textContent=s.count??'—';drawUsers();drawPosts();}
function drawUsers(){const term=($('#user-search').value||'').toLowerCase(),filtered=people.filter(x=>(x.full_name||'').toLowerCase().includes(term)||(x.username||'').toLowerCase().includes(term));$('#users-table').innerHTML=filtered.map(x=>{const s=accountStatuses.get(x.id)||{status:'active',reason:''};const suspended=s.status==='suspended';return '<tr><td>'+esc(x.full_name||'Member')+'</td><td>@'+esc(x.username||'—')+'</td><td>'+new Date(x.created_at).toLocaleDateString()+'</td><td><b class="'+(suspended?'danger':'')+'">'+(suspended?'Suspended':'Active')+'</b>'+(suspended&&s.reason?'<br><small>'+esc(s.reason)+'</small>':'')+'</td><td><small>'+esc(x.id)+'</small></td><td><button class="action '+(suspended?'':'danger')+'" data-account-toggle="'+esc(x.id)+'" data-next-status="'+(suspended?'active':'suspended')+'">'+(suspended?'Activate':'Suspend')+'</button></td></tr>';}).join('')||'<tr><td colspan="6" class="empty">No members found.</td></tr>';$('#creators-table').innerHTML=people.map(x=>'<tr><td>'+esc(x.full_name||'Member')+'</td><td>@'+esc(x.username||'—')+'</td><td>'+new Date(x.created_at).toLocaleDateString()+'</td></tr>').join('')||'<tr><td colspan="3" class="empty">No members found.</td></tr>';}
function drawPosts(){const map=new Map(people.map(x=>[x.id,x]));const rows=posts.map(p=>'<tr><td>'+esc(map.get(p.user_id)?.full_name||p.user_id)+'</td><td>'+esc((p.content||'').slice(0,90))+'</td><td>'+esc(p.media_type||'text')+'</td><td>'+new Date(p.created_at).toLocaleString()+'</td><td><button class="action danger" data-delete="'+esc(p.id)+'">Delete</button></td></tr>').join('')||'<tr><td colspan="5" class="empty">No posts yet.</td></tr>';$('#recent-posts').innerHTML=rows;$('#posts-table').innerHTML=rows;}
async function setAccountStatus(userId,nextStatus,button){
 const person=people.find(x=>x.id===userId);if(!person)return;
 const label=(person.full_name||person.username||'this member');
 let reason='';
 if(nextStatus==='suspended'){reason=prompt('Reason for suspending '+label+' (optional, max 500 characters):','');if(reason===null)return;}
 if(!confirm((nextStatus==='suspended'?'Suspend ':'Activate ')+label+'?'))return;
 button.disabled=true;
 const {data,error}=await db.rpc('set_dilora_account_status',{p_target_user_id:userId,p_status:nextStatus,p_reason:reason});
 button.disabled=false;
 if(error){status(error.message,true);return;}
 accountStatuses.set(userId,{status:nextStatus,reason:reason||''});
 drawUsers();status('Account status updated: '+nextStatus+'.');
}
async function loadAccountAudit(){
 const body=$('#account-audit-table');
 body.innerHTML='<tr><td colspan="6" class="empty">Loading account history…</td></tr>';
 const {data,error}=await db.from('account_status_audit').select('id,user_id,old_status,new_status,reason,changed_by,created_at').order('created_at',{ascending:false}).limit(100);
 if(error){body.innerHTML='<tr><td colspan="6" class="empty">'+esc(error.message)+'</td></tr>';status('Account history could not be loaded: '+error.message,true);return;}
 const ids=[...new Set((data||[]).flatMap(x=>[x.user_id,x.changed_by]))];
 const {data:profiles,error:profileError}=ids.length?await db.from('profiles').select('id,full_name,username').in('id',ids):{data:[],error:null};
 if(profileError){body.innerHTML='<tr><td colspan="6" class="empty">'+esc(profileError.message)+'</td></tr>';return;}
 const map=new Map((profiles||[]).map(p=>[p.id,p]));
 body.innerHTML=(data||[]).map(x=>{
  const member=map.get(x.user_id)||{},admin=map.get(x.changed_by)||{};
  return '<tr><td>'+esc(member.full_name||member.username||'Member')+'<br><small>@'+esc(member.username||'unknown')+'</small></td><td>'+esc(x.old_status)+'</td><td><b class="'+(x.new_status==='suspended'?'danger':'')+'">'+esc(x.new_status)+'</b></td><td>'+esc(x.reason||'—')+'</td><td>'+esc(admin.full_name||admin.username||'Admin')+'</td><td>'+new Date(x.created_at).toLocaleString()+'</td></tr>';
 }).join('')||'<tr><td colspan="6" class="empty">No account status changes recorded yet.</td></tr>';
}
async function removePost(id){if(!confirm('Permanently delete this post?'))return;const {error}=await db.from('posts').delete().eq('id',id);if(error){status(error.message,true);return;}status('Post deleted.');await refresh();}

async function loadReports(){
 const body=$('#reports-table');body.innerHTML='<tr><td colspan="5" class="empty">Loading reports…</td></tr>';
 const {data,error}=await db.from('content_reports').select('id,reporter_id,target_type,target_id,reason,details,status,admin_note,created_at').order('created_at',{ascending:false}).limit(300);
 if(error){body.innerHTML='<tr><td colspan="5" class="empty">'+esc(error.message)+'</td></tr>';return;}
 reports=data||[];
 const userIds=[...new Set(reports.flatMap(r=>[r.reporter_id,r.target_type==='profile'?r.target_id:null].filter(Boolean)))];
 const postIds=[...new Set(reports.filter(r=>r.target_type==='post').map(r=>r.target_id))];
 const [{data:profileRows},{data:postRows}]=await Promise.all([
  userIds.length?db.from('profiles').select('id,full_name,username').in('id',userIds):Promise.resolve({data:[]}),
  postIds.length?db.from('posts').select('id,content,media_type').in('id',postIds):Promise.resolve({data:[]})
 ]);
 reporterMap=new Map((profileRows||[]).map(p=>[p.id,p]));
 reportedProfileMap=new Map((profileRows||[]).map(p=>[p.id,p]));
 reportedPostMap=new Map((postRows||[]).map(p=>[p.id,p]));
 drawReports();
}
function drawReports(){
 const body=$('#reports-table'),filter=$('#reports-filter')?.value||'all';
 const visible=reports.filter(r=>filter==='all'||r.status===filter);
 body.innerHTML=visible.map(r=>{
  const reporter=reporterMap.get(r.reporter_id)||{};
  const target=r.target_type==='post'?reportedPostMap.get(r.target_id):reportedProfileMap.get(r.target_id);
  const targetLabel=r.target_type==='post'?(target?.content||target?.media_type||'Post unavailable'):(target?.full_name||target?.username||'Profile');
  return '<tr data-report-row="'+esc(r.id)+'"><td><b>'+esc(r.target_type.toUpperCase())+'</b><br>'+esc(targetLabel.slice(0,90))+'<br><small>'+esc(r.target_id)+'</small></td><td>'+esc(r.reason)+'<br><small>'+esc(r.details||'No extra details')+'</small></td><td>'+esc(reporter.full_name||'Member')+'<br><small>@'+esc(reporter.username||'unknown')+'</small></td><td>'+new Date(r.created_at).toLocaleString()+'</td><td><select data-report-status class="search"><option value="pending" '+(r.status==='pending'?'selected':'')+'>Pending</option><option value="reviewed" '+(r.status==='reviewed'?'selected':'')+'>Reviewed</option><option value="resolved" '+(r.status==='resolved'?'selected':'')+'>Resolved</option><option value="dismissed" '+(r.status==='dismissed'?'selected':'')+'>Dismissed</option></select><textarea data-report-note class="search" rows="2" maxlength="1000" placeholder="Admin note">'+esc(r.admin_note||'')+'</textarea><button class="action" data-save-report="'+esc(r.id)+'">Save</button>'+(r.target_type==='post'&&target?'<button class="action danger" data-report-delete="'+esc(r.id)+'">Delete post</button>':'')+'</td></tr>';
 }).join('')||'<tr><td colspan="5" class="empty">'+(reports.length?'No reports match this filter.':'No reports submitted yet.')+'</td></tr>';
}
async function deleteReportedPost(id,button){
 const report=reports.find(r=>r.id===id);if(!report||report.target_type!=='post')return;
 if(!confirm('Permanently delete the reported post?'))return;
 button.disabled=true;
 const {error:deleteError}=await db.from('posts').delete().eq('id',report.target_id);
 if(deleteError){button.disabled=false;status(deleteError.message,true);return;}
 const {error:updateError}=await db.from('content_reports').update({status:'resolved',admin_note:report.admin_note||'Reported post removed by admin.',reviewed_by:adminUser.id,reviewed_at:new Date().toISOString()}).eq('id',id);
 if(updateError){button.disabled=false;status('Post deleted, but report status could not be updated: '+updateError.message,true);await loadReports();await refresh();return;}
 status('Reported post deleted and report marked resolved.');await loadReports();await refresh();
}
async function saveReport(id,button){
 const row=button.closest('[data-report-row]');const statusValue=row.querySelector('[data-report-status]').value;const note=row.querySelector('[data-report-note]').value.trim();
 button.disabled=true;
 const {error}=await db.from('content_reports').update({status:statusValue,admin_note:note,reviewed_by:adminUser.id,reviewed_at:new Date().toISOString()}).eq('id',id);
 button.disabled=false;
 if(error){status(error.message,true);return;}
 status('Report updated.');const item=reports.find(x=>x.id===id);if(item){item.status=statusValue;item.admin_note=note;}
}

async function loadMonetization(){
 const ids=['#mon-watch-sessions','#mon-candidate-views','#mon-watch-seconds','#mon-verified-views','#mon-verified-receipts','#mon-verified-revenue','#mon-ledger-net'];
 ids.forEach(id=>$(id).textContent='Loading…');
 const {data,error}=await db.rpc('get_admin_watchtime_monetization_overview');
 if(error){
  ids.forEach(id=>$(id).textContent='—');
  $('#mon-policy-note').textContent='Could not load watchtime monetization data: '+error.message;
  status('Watchtime monetization data could not be loaded: '+error.message,true);
  return;
 }
 const d=data||{},money=v=>'₹'+(Number(v||0)/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
 $('#mon-watch-sessions').textContent=Number(d.raw_completed_watch_sessions||0).toLocaleString('en-IN');
 $('#mon-candidate-views').textContent=Number(d.candidate_watch_views_5s||0).toLocaleString('en-IN');
 const seconds=Number(d.candidate_watch_seconds||0);
 $('#mon-watch-seconds').textContent=Math.floor(seconds/3600)+'h '+Math.floor((seconds%3600)/60)+'m';
 $('#mon-verified-views').textContent=Number(d.verified_monetization_views||0).toLocaleString('en-IN');
 $('#mon-verified-receipts').textContent=Number(d.verified_ad_receipts||0).toLocaleString('en-IN');
 $('#mon-verified-revenue').textContent=money(d.verified_creator_revenue_paise);
 $('#mon-ledger-net').textContent=money(d.ledger_net_paise);
 $('#mon-payout-ready').textContent=d.watchtime_payout_ready?'Enabled':'Not enabled';
 $('#mon-policy-note').textContent=d.note||'Observed watchtime is not automatically payable.';
 status('Watchtime and ad monetization status updated. Raw activity is not treated as earnings.');
}

async function loadMarketplaceAdmin(){
 const businessBody=$('#market-business-table'),listingBody=$('#market-listing-table');businessBody.innerHTML='<tr><td colspan="6" class="empty">Loading…</td></tr>';listingBody.innerHTML='<tr><td colspan="6" class="empty">Loading…</td></tr>';
 const [businesses,listings]=await Promise.all([db.from('business_profiles').select('id,owner_id,business_name,category,location,status,review_note,created_at').in('status',['pending','rejected']).order('created_at',{ascending:false}).limit(200),db.from('marketplace_listings').select('id,business_id,owner_id,title,listing_type,category,price_label,status,review_note,created_at').in('status',['pending','rejected']).order('created_at',{ascending:false}).limit(300)]);
 if(businesses.error||listings.error){status((businesses.error||listings.error).message,true);return;}
 const rowsB=businesses.data||[],rowsL=listings.data||[],ids=[...new Set([...rowsB.map(x=>x.owner_id),...rowsL.map(x=>x.owner_id)])],bids=[...new Set(rowsL.map(x=>x.business_id))];
 const [owners,bizRows]=await Promise.all([ids.length?db.from('profiles').select('id,full_name,username').in('id',ids):{data:[],error:null},bids.length?db.from('business_profiles').select('id,business_name,status').in('id',bids):{data:[],error:null}]);
 if(owners.error||bizRows.error){status((owners.error||bizRows.error).message,true);return;}
 const peopleMap=new Map((owners.data||[]).map(x=>[x.id,x])),bizMap=new Map((bizRows.data||[]).map(x=>[x.id,x]));
 businessBody.innerHTML=rowsB.map(x=>{const p=peopleMap.get(x.owner_id)||{};return '<tr><td><b>'+esc(x.business_name)+'</b><br><small>'+esc(x.review_note||'')+'</small></td><td>'+esc(x.category)+'</td><td>'+esc(p.full_name||'Member')+'<br><small>@'+esc(p.username||'—')+'</small></td><td>'+esc(x.location||'—')+'</td><td>'+new Date(x.created_at).toLocaleString()+'</td><td><button class="action" data-market-review="approve" data-market-kind="business" data-market-id="'+esc(x.id)+'">Approve</button> <button class="action danger" data-market-review="reject" data-market-kind="business" data-market-id="'+esc(x.id)+'">Reject</button></td></tr>';}).join('')||'<tr><td colspan="6" class="empty">No business applications awaiting review.</td></tr>';
 listingBody.innerHTML=rowsL.map(x=>{const p=peopleMap.get(x.owner_id)||{},b=bizMap.get(x.business_id)||{};const disabled=b.status!=='approved';return '<tr><td><b>'+esc(x.title)+'</b><br><small>'+esc(x.review_note||'')+'</small></td><td>'+esc(x.listing_type)+' / '+esc(x.category)+'</td><td>'+esc(b.business_name||'Business')+'<br><small>'+esc(b.status||'unknown')+'</small></td><td>'+esc(x.price_label)+'</td><td>'+new Date(x.created_at).toLocaleString()+'</td><td><button class="action" data-market-review="approve" data-market-kind="listing" data-market-id="'+esc(x.id)+'" '+(disabled?'disabled title="Approve the business profile first"':'')+'>Publish</button> <button class="action danger" data-market-review="reject" data-market-kind="listing" data-market-id="'+esc(x.id)+'">Reject</button></td></tr>';}).join('')||'<tr><td colspan="6" class="empty">No listing submissions awaiting review.</td></tr>';
 status('Marketplace review queue updated.');
}
async function reviewMarketplace(kind,id,nextStatus,button){
 const reason=nextStatus==='rejected'?prompt('Reason for rejection (optional):',''):'';if(reason===null)return;
 if(!confirm((nextStatus==='approved'?(kind==='business'?'Approve business profile':'Publish listing'):'Reject '+kind+'?')))return;
 button.disabled=true;const table=kind==='business'?'business_profiles':'marketplace_listings';
 const reviewStatus=kind==='listing'?(nextStatus==='approved'?'published':'rejected'):nextStatus;const {error}=await db.from(table).update({status:reviewStatus,review_note:reason||'',reviewed_by:adminUser.id,reviewed_at:new Date().toISOString()}).eq('id',id);
 button.disabled=false;if(error){status(error.message,true);return;}status(kind+' '+nextStatus+'.');await loadMarketplaceAdmin();
}


async function loadBrandAdminQueues(){
 const pBody=$('#brand-profile-review-table'),cBody=$('#brand-campaign-review-table'),sBody=$('#creator-support-review-table');
 [pBody,cBody,sBody].forEach(x=>x.innerHTML='<tr><td colspan="'+(x===sBody?6:6)+'" class="empty">Loading…</td></tr>');
 const [profiles,campaigns,tickets]=await Promise.all([
  db.from('brand_profiles').select('id,owner_id,brand_name,category,location,status,review_note,created_at').in('status',['pending','rejected']).order('created_at',{ascending:false}).limit(200),
  db.from('brand_campaigns').select('id,owner_id,brand_id,title,category,budget_label,application_deadline,status,review_note,created_at').in('status',['pending','rejected']).order('created_at',{ascending:false}).limit(300),
  db.from('creator_support_tickets').select('id,user_id,topic,subject,message,status,priority,admin_reply,created_at').in('status',['open','in_progress']).order('priority',{ascending:true}).order('created_at',{ascending:false}).limit(200)
 ]);
 for(const r of [profiles,campaigns,tickets])if(r.error){status(r.error.message,true);return;}
 const ids=[...new Set([...(profiles.data||[]).map(x=>x.owner_id),...(campaigns.data||[]).map(x=>x.owner_id),...(tickets.data||[]).map(x=>x.user_id)])];
 const bids=[...new Set((campaigns.data||[]).map(x=>x.brand_id))];
 const [owners,brands]=await Promise.all([ids.length?db.from('profiles').select('id,full_name,username').in('id',ids):{data:[],error:null},bids.length?db.from('brand_profiles').select('id,brand_name').in('id',bids):{data:[],error:null}]);
 if(owners.error||brands.error){status((owners.error||brands.error).message,true);return;}
 const peopleMap=new Map((owners.data||[]).map(x=>[x.id,x])),brandMap=new Map((brands.data||[]).map(x=>[x.id,x]));
 pBody.innerHTML=(profiles.data||[]).map(x=>{const p=peopleMap.get(x.owner_id)||{};return '<tr><td><b>'+esc(x.brand_name)+'</b><br><small>'+esc(x.review_note||'')+'</small></td><td>'+esc(x.category)+'</td><td>'+esc(p.full_name||'Member')+'<br><small>@'+esc(p.username||'—')+'</small></td><td>'+esc(x.location||'—')+'</td><td>'+new Date(x.created_at).toLocaleString()+'</td><td><button class="action" data-brand-queue="profile" data-id="'+esc(x.id)+'" data-next="approved">Approve</button> <button class="action danger" data-brand-queue="profile" data-id="'+esc(x.id)+'" data-next="rejected">Reject</button></td></tr>';}).join('')||'<tr><td colspan="6" class="empty">No brand profiles awaiting review.</td></tr>';
 cBody.innerHTML=(campaigns.data||[]).map(x=>'<tr><td><b>'+esc(x.title)+'</b><br><small>'+esc(x.category)+'</small></td><td>'+esc(brandMap.get(x.brand_id)?.brand_name||'Brand')+'</td><td>'+esc(x.budget_label)+'</td><td>'+esc(x.application_deadline||'—')+'</td><td>'+new Date(x.created_at).toLocaleString()+'</td><td><button class="action" data-brand-queue="campaign" data-id="'+esc(x.id)+'" data-next="approved">Approve</button> <button class="action danger" data-brand-queue="campaign" data-id="'+esc(x.id)+'" data-next="rejected">Reject</button></td></tr>').join('')||'<tr><td colspan="6" class="empty">No campaigns awaiting review.</td></tr>';
 sBody.innerHTML=(tickets.data||[]).map(x=>{const p=peopleMap.get(x.user_id)||{};return '<tr><td><b>'+(x.priority==='priority'?'⭐ PRIORITY':'Standard')+'</b></td><td><b>'+esc(x.topic)+'</b><br>'+esc(x.subject)+'</td><td>'+esc(p.full_name||'Member')+'<br><small>@'+esc(p.username||'—')+'</small></td><td>'+esc(x.message)+(x.admin_reply?'<br><small>Previous reply: '+esc(x.admin_reply)+'</small>':'')+'</td><td>'+esc(x.status)+'</td><td><button class="action" data-support-reply="'+esc(x.id)+'">Reply</button> <button class="action" data-support-resolve="'+esc(x.id)+'">Resolve</button></td></tr>';}).join('')||'<tr><td colspan="6" class="empty">No open support requests.</td></tr>';
 status('Brand collaboration and creator support queues updated.');
}
async function reviewBrandQueue(kind,id,next,button){
 let note='';
 if(next==='rejected'){note=prompt('Reason for rejection (optional):','');if(note===null)return;if(!confirm('Reject this '+kind+'?'))return;}
 button.disabled=true;const table=kind==='profile'?'brand_profiles':'brand_campaigns';
 const {error}=await db.from(table).update({status:next,review_note:note,reviewed_by:adminUser.id,reviewed_at:new Date().toISOString()}).eq('id',id);
 button.disabled=false;if(error){status(error.message,true);return;}status(kind+' '+next+'.');await loadBrandAdminQueues();
}
async function replyCreatorSupport(id,resolve=false){
 const reply=prompt(resolve?'Optional final reply to the creator:':'Write a reply to the creator:','');
 if(reply===null)return;if(!resolve&&!reply.trim())return;
 const update={admin_reply:reply.trim(),status:resolve?'resolved':'in_progress',assigned_to:adminUser.id,updated_at:new Date().toISOString()};
 const {error}=await db.from('creator_support_tickets').update(update).eq('id',id);
 if(error){status(error.message,true);return;}status(resolve?'Support request resolved.':'Support reply sent.');await loadBrandAdminQueues();
}


async function loadCreatorPayouts(){
 const body=$('#creator-payout-table');if(!body)return;
 body.innerHTML='<tr><td colspan="6" class="empty">Loading payout requests…</td></tr>';
 const {data,error}=await db.rpc('get_admin_creator_payout_requests');
 if(error){body.innerHTML='<tr><td colspan="6" class="empty">'+esc(error.message)+'</td></tr>';status('Payout queue could not be loaded: '+error.message,true);return;}
 const rows=Array.isArray(data)?data:[];
 body.innerHTML=rows.map(x=>{
  const amount=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(x.amount_paise)/100);
  let actions='';
  if(x.status==='pending')actions='<button class="action" data-payout-action="approve" data-payout-id="'+esc(x.id)+'">Approve</button> <button class="action danger" data-payout-action="reject" data-payout-id="'+esc(x.id)+'">Reject</button>';
  else if(x.status==='approved')actions='<button class="action" data-payout-action="paid" data-payout-id="'+esc(x.id)+'">Mark paid</button> <button class="action danger" data-payout-action="reject" data-payout-id="'+esc(x.id)+'">Reject</button>';
  return '<tr><td><b>'+esc(x.creator_name)+'</b><br><small>@'+esc(x.username||'—')+'</small><br><small>'+esc(x.creator_id)+'</small></td><td><b>'+esc(amount)+'</b></td><td>'+esc(x.status)+'</td><td>'+new Date(x.requested_at).toLocaleString()+'</td><td>'+esc(x.payout_reference||x.rejection_reason||'—')+'</td><td>'+actions+'</td></tr>';
 }).join('')||'<tr><td colspan="6" class="empty">No creator payout requests yet.</td></tr>';
 status('Creator payout queue updated. Remember: marking paid records an external transfer; it does not send money.');
}
async function updateCreatorPayout(id,action,button){
 let reference=null,reason=null;
 if(action==='paid'){reference=prompt('Enter the actual bank / UPI transfer reference (UTR / transaction ID):','');if(reference===null)return;if(!reference.trim()){status('Payment reference is required.',true);return;}if(!confirm('Confirm that this payout was already transferred outside DILORA LIVE?'))return;}
 if(action==='reject'){reason=prompt('Reason for rejecting this payout (optional):','');if(reason===null)return;if(!confirm('Reject this payout request?'))return;}
 if(action==='approve'&&!confirm('Approve this payout request and reserve its amount?'))return;
 button.disabled=true;
 const {data,error}=await db.rpc('admin_update_creator_payout',{p_request_id:id,p_new_status:action==='paid'?'paid':action==='reject'?'rejected':'approved',p_reference:reference,p_reason:reason});
 button.disabled=false;
 if(error){status(error.message,true);return;}
 status(data?'Payout request updated.':'Payout request was not found.',!data);
 await loadCreatorPayouts();
}

async function loadLiveReplaySetup(){
 const summary=$('#replay-config-summary'),checks=$('#replay-config-checks'),hooks=$('#replay-webhook-instructions'),button=$('#replay-config-refresh');
 if(!summary||!checks||!hooks)return;
 if(button)button.disabled=true;
 summary.textContent='Checking LiveKit and Storage configuration…';
 checks.innerHTML='';hooks.innerHTML='';
 try{
  const {data,error}=await db.functions.invoke('live-replay-config-check',{body:{}});
  if(error)throw error;
  if(data?.error)throw new Error(data.error);
  const labels={
   livekit_url:'LiveKit server URL',
   livekit_api_key:'LiveKit API key',
   livekit_api_secret:'LiveKit API secret',
   replay_s3_access_key:'Supabase Storage S3 access key',
   replay_s3_endpoint:'Supabase Storage S3 endpoint',
   replay_s3_region:'Supabase Storage S3 region',
   replay_s3_secret_key:'Supabase Storage S3 secret key',
   replay_bucket:'Private live-replays bucket (2 GB)',
   replay_bucket_private:'Replay bucket privacy',
   replay_bucket_mp4_allowed:'MP4 recording allowed'
  };
  const entries=Object.entries(data.checks||{});
  checks.innerHTML='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px">'+entries.map(([key,value])=>'<div style="padding:10px;border:1px solid var(--line,#ddd);border-radius:10px"><b>'+(value?'✓ ':'✕ ')+esc(labels[key]||key)+'</b><div class="muted">'+(value?'Configured':'Missing or not ready')+'</div></div>').join('')+'</div>';
  summary.textContent=data.ready?'Recording configuration checks passed. LiveKit webhook registration and a real test recording still need verification.':'Some recording requirements are missing. Live streaming can continue, but replay recording will remain unavailable.';
  hooks.innerHTML='<h3>LiveKit webhook URLs</h3><p class="muted">Add both HTTPS URLs in LiveKit Cloud → Settings → Webhooks. The webhook configuration cannot be verified from Supabase.</p><p><b>Replay webhook</b><br><code style="overflow-wrap:anywhere">'+esc(data.webhook?.replay_url||'')+'</code><br><small>Event: egress_ended</small></p><p><b>Watchtime webhook</b><br><code style="overflow-wrap:anywhere">'+esc(data.webhook?.watchtime_url||'')+'</code><br><small>Events: participant_joined, participant_left, room_finished</small></p><p class="muted">Checked: '+esc(data.checked_at||'')+'</p>';
  status(data.ready?'Live recording configuration checks passed.':'Live recording configuration is incomplete.',!data.ready);
 }catch(error){
  summary.textContent='Setup check failed: '+(error.message||'Unknown error');
  status('Could not check LiveKit replay setup: '+(error.message||'Unknown error'),true);
 }finally{if(button)button.disabled=false;}
}

function page(name){document.querySelectorAll('.section').forEach(x=>x.classList.toggle('active',x.id==='page-'+name));document.querySelectorAll('.nav').forEach(x=>x.classList.toggle('active',x.dataset.page===name));if(name==='reports')loadReports();if(name==='users')loadAccountAudit();if(name==='monetization')loadMonetization();if(name==='payouts')loadCreatorPayouts();if(name==='marketplace'){loadMarketplaceAdmin();loadBrandAdminQueues();}if(name==='settings')loadLiveReplaySetup();$('#page-title').textContent=({overview:'Dashboard',users:'User Management',posts:'Post Management',creators:'Creators',marketplace:'Marketplace Review',reports:'Reports',monetization:'Watchtime & Ads',payouts:'Creator Payouts',settings:'Settings'})[name];$('#side').classList.remove('open');}
document.addEventListener('DOMContentLoaded',async()=>{$('#login-form').addEventListener('submit',login);document.querySelectorAll('.nav').forEach(b=>b.addEventListener('click',()=>page(b.dataset.page)));$('#user-search').addEventListener('input',drawUsers);$('#reports-filter').addEventListener('change',drawReports);$('#refresh-monetization').addEventListener('click',loadMonetization);$('#refresh-payouts')?.addEventListener('click',loadCreatorPayouts);$('#replay-config-refresh')?.addEventListener('click',loadLiveReplaySetup);$('#refresh-marketplace').addEventListener('click',loadMarketplaceAdmin);$('#refresh-account-audit').addEventListener('click',loadAccountAudit);$('#menu').addEventListener('click',()=>$('#side').classList.toggle('open'));document.addEventListener('click',e=>{const payoutAction=e.target.closest('[data-payout-action]');if(payoutAction){updateCreatorPayout(payoutAction.dataset.payoutId,payoutAction.dataset.payoutAction,payoutAction);return;}const brandReview=e.target.closest('[data-brand-queue]');if(brandReview){reviewBrandQueue(brandReview.dataset.brandQueue,brandReview.dataset.id,brandReview.dataset.next,brandReview);return;}const supportReply=e.target.closest('[data-support-reply]');if(supportReply){replyCreatorSupport(supportReply.dataset.supportReply,false);return;}const supportResolve=e.target.closest('[data-support-resolve]');if(supportResolve){replyCreatorSupport(supportResolve.dataset.supportResolve,true);return;}const review=e.target.closest('[data-market-review]');if(review){reviewMarketplace(review.dataset.marketKind,review.dataset.marketId,review.dataset.marketReview==='approve'?'approved':'rejected',review);return;}const account=e.target.closest('[data-account-toggle]');if(account){setAccountStatus(account.dataset.accountToggle,account.dataset.nextStatus,account);return;}const b=e.target.closest('[data-delete]');if(b)removePost(b.dataset.delete);const save=e.target.closest('[data-save-report]');if(save)saveReport(save.dataset.saveReport,save);const remove=e.target.closest('[data-report-delete]');if(remove)deleteReportedPost(remove.dataset.reportDelete,remove);});$('#logout').addEventListener('click',async()=>{await db.auth.signOut();location.reload();});const {data:{session}}=await db.auth.getSession();if(session){try{if(await isAdmin(session.user))await enter(session.user);else await db.auth.signOut();}catch(e){status(e.message,true);}}});
async function loadAdFoundation(){
 const statusEl=$('#ad-foundation-status'), stats=$('#ad-foundation-stats'), settings=$('#ad-foundation-settings');
 if(!statusEl)return;
 statusEl.textContent='Loading…';stats.replaceChildren();settings.textContent='Loading…';
 try{
 const {data,error}=await db.rpc('get_admin_ad_foundation_overview');if(error)throw error;
 const fields=[['Campaigns',data.campaigns],['Active campaigns',data.active_campaigns],['Verified impressions',data.verified_impressions],['Verified clicks',data.verified_clicks],['Fraud events',data.fraud_events],['Eligible creators',data.eligible_creators],['Pending withdrawals',data.pending_withdrawals]];
 for(const [label,value] of fields){const card=document.createElement('div');card.className='stat';const small=document.createElement('small');small.textContent=label;const strong=document.createElement('strong');strong.textContent=Number(value).toLocaleString('en-IN');card.append(small,strong);stats.append(card);}
 const cfg=data.settings;settings.textContent=cfg?'Enabled: '+(cfg.enabled?'Yes':'No')+' · Currency: '+cfg.currency+' · Creator share: '+(cfg.creator_share_bps==null?'Not set':cfg.creator_share_bps/100+'%')+' · Minimum withdrawal: '+(cfg.minimum_withdrawal_minor==null?'Not set':cfg.minimum_withdrawal_minor+' minor units'):'No settings';
 statusEl.textContent='Database overview loaded.';
 }catch(e){statusEl.textContent='Could not load: '+e.message;settings.textContent='Unavailable';}
}
document.addEventListener('DOMContentLoaded',()=>{document.querySelector('[data-page="ad-foundation"]')?.addEventListener('click',loadAdFoundation);document.querySelector('#ad-foundation-refresh')?.addEventListener('click',loadAdFoundation);});

let adEditing=null, adRows=[];
async function campaignRPC(action,id=null,name=null,provider=null){const {data,error}=await db.rpc('admin_ad_campaign',{p_action:action,p_id:id,p_name:name,p_provider:provider});if(error)throw error;return data;}
function resetCampaign(){adEditing=null;$('#ad-campaign-form').reset();$('#ad-cancel-edit').hidden=true;$('#ad-campaign-form button[type=submit]').textContent='Create draft campaign';}
async function loadCampaigns(){const body=$('#ad-campaign-list'), msg=$('#ad-campaign-message');try{adRows=await campaignRPC('list');body.replaceChildren();for(const x of adRows){const tr=document.createElement('tr');for(const v of [x.name,x.provider,x.status]){const td=document.createElement('td');td.textContent=v;tr.append(td);}const td=document.createElement('td');for(const action of ['edit',...(x.status==='active'?['pause']:x.status==='paused'?['resume']:[])]){const b=document.createElement('button');b.type='button';b.className='action';b.dataset.adAction=action;b.dataset.id=x.id;b.textContent=action;td.append(b);}tr.append(td);body.append(tr);}if(!adRows.length)msg.textContent='No campaigns yet.';}catch(e){msg.textContent=e.message;}}
document.addEventListener('DOMContentLoaded',()=>{const form=$('#ad-campaign-form');if(!form)return;document.querySelector('[data-page="ad-foundation"]').addEventListener('click',loadCampaigns);$('#ad-foundation-refresh').addEventListener('click',loadCampaigns);$('#ad-cancel-edit').addEventListener('click',resetCampaign);form.addEventListener('submit',async e=>{e.preventDefault();const msg=$('#ad-campaign-message');try{await campaignRPC(adEditing?'edit':'create',adEditing,$('#ad-name').value,$('#ad-provider').value);resetCampaign();await loadCampaigns();msg.textContent='Campaign saved.';}catch(err){msg.textContent=err.message;}});$('#ad-campaign-list').addEventListener('click',async e=>{const b=e.target.closest('[data-ad-action]');if(!b)return;const x=adRows.find(r=>r.id===b.dataset.id);if(!x)return;if(b.dataset.adAction==='edit'){adEditing=x.id;$('#ad-name').value=x.name;$('#ad-provider').value=x.provider;$('#ad-cancel-edit').hidden=false;form.querySelector('button[type=submit]').textContent='Save changes';return;}b.disabled=true;try{await campaignRPC(b.dataset.adAction,x.id);await loadCampaigns();$('#ad-campaign-message').textContent='Campaign updated.';}catch(err){$('#ad-campaign-message').textContent=err.message;}finally{b.disabled=false;}});});

let placementRows=[];
async function placementRPC(action,campaign,surface=null){const {data,error}=await db.rpc('admin_ad_placement',{p_action:action,p_campaign:campaign,p_surface:surface});if(error)throw error;return data;}
async function loadPlacements(){const select=$('#placement-campaign'), box=$('#placement-controls'), msg=$('#placement-message');const id=select.value;box.replaceChildren();if(!id){msg.textContent='Select a draft campaign.';return;}try{placementRows=await placementRPC('list',id);if(select.value!==id)return;for(const surface of ['feed','reels','video','live']){const item=placementRows.find(x=>x.surface===surface);const label=document.createElement('label');const input=document.createElement('input');input.type='checkbox';input.checked=!!item;input.dataset.surface=surface;input.disabled=!!item?.enabled;label.append(input,document.createTextNode(' '+surface+' — '+(item?.enabled?'enabled':'not delivering')));box.append(label,document.createElement('br'));}msg.textContent='Draft placements are disabled for delivery.';}catch(e){msg.textContent=e.message;}}
function refreshPlacementCampaigns(){const select=$('#placement-campaign'),old=select.value;select.replaceChildren(new Option('Select draft campaign',''));for(const c of adRows.filter(x=>x.status==='draft'))select.add(new Option(c.name,c.id));select.value=old;loadPlacements();}
document.addEventListener('DOMContentLoaded',()=>{const select=$('#placement-campaign');if(!select)return;document.querySelector('[data-page="ad-foundation"]').addEventListener('click',async()=>{await loadCampaigns();refreshPlacementCampaigns();});$('#ad-foundation-refresh').addEventListener('click',async()=>{await loadCampaigns();refreshPlacementCampaigns();});$('#ad-campaign-form').addEventListener('submit',async()=>{await loadCampaigns();refreshPlacementCampaigns();});select.addEventListener('change',loadPlacements);$('#placement-controls').addEventListener('change',async e=>{const input=e.target;if(!input.dataset.surface)return;input.disabled=true;try{await placementRPC(input.checked?'add':'remove',select.value,input.dataset.surface);await loadPlacements();}catch(err){$('#placement-message').textContent=err.message;input.checked=!input.checked;}finally{input.disabled=false;}});});

let walletReviewBusy=false;
async function loadVerifiedWithdrawalReview(){
 const body=$('#wallet-review-list'),msg=$('#wallet-review-status');if(!body||walletReviewBusy)return;
 walletReviewBusy=true;msg.textContent='Loading verified wallet requests…';
 try{
 const {data,error}=await db.rpc('admin_review_withdrawal',{p_action:'list'});if(error)throw error;
 const rows=Array.isArray(data)?data:[];body.replaceChildren();
 for(const x of rows){
 const tr=document.createElement('tr');
 const amount=new Intl.NumberFormat('en-IN',{style:'currency',currency:x.currency}).format(Number(x.amount_minor)/100);
 for(const value of [x.user_id,amount,x.status,new Date(x.created_at).toLocaleString()]){const td=document.createElement('td');td.textContent=value;tr.append(td);}
 const td=document.createElement('td');
 if(x.status==='pending'){for(const action of ['approve','reject']){const b=document.createElement('button');b.type='button';b.className='action'+(action==='reject'?' danger':'');b.textContent=action==='approve'?'Approve':'Reject';b.addEventListener('click',()=>reviewVerifiedWithdrawal(x.id,action,b));td.append(b);}}
 else td.textContent='Reviewed';tr.append(td);body.append(tr);
 }
 if(!rows.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=5;td.textContent='No verified wallet withdrawal requests.';tr.append(td);body.append(tr);}
 msg.textContent='Latest 100 requests. Paid processing is not enabled here.';
 }catch(e){body.replaceChildren();msg.textContent='Could not load verified withdrawals: '+e.message;}
 finally{walletReviewBusy=false;}
}
async function reviewVerifiedWithdrawal(id,action,button){
 const msg=$('#wallet-review-status');let note=null;
 if(action==='reject'){note=prompt('Enter rejection reason (required):');if(note===null)return;if(!note.trim()){msg.textContent='Rejection reason required.';return;}}
 if(!confirm(action==='approve'?'Approve and keep funds reserved? This does not send money.':'Reject and release the reservation?'))return;
 button.disabled=true;
 try{const {error}=await db.rpc('admin_review_withdrawal',{p_action:action,p_id:id,p_note:note});if(error)throw error;await loadVerifiedWithdrawalReview();msg.textContent=action==='approve'?'Approved. No payment sent.':'Rejected; wallet reservation released.';}catch(e){msg.textContent='Review failed: '+e.message;}finally{button.disabled=false;}
}
document.addEventListener('DOMContentLoaded',()=>{document.querySelector('[data-page="payouts"]')?.addEventListener('click',loadVerifiedWithdrawalReview);$('#wallet-review-refresh')?.addEventListener('click',loadVerifiedWithdrawalReview);});


const payoutReportForm=document.getElementById('verified-payout-report-form');
payoutReportForm?.addEventListener('submit',async ev=>{
 ev.preventDefault();const note=document.getElementById('verified-payout-report-status'),out=document.getElementById('verified-payout-report-output'),button=payoutReportForm.querySelector('button');
 const start=document.getElementById('payout-report-start').value,end=document.getElementById('payout-report-end').value,creator=document.getElementById('payout-report-creator').value.trim();
 if(start&&end&&start>end){note.textContent='Start date must not be after end date.';out.replaceChildren();return;}
 if(creator&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(creator)){note.textContent='Enter a valid creator UUID.';return;}
 button.disabled=true;note.textContent='Loading…';out.replaceChildren();
 const el=(tag,value)=>{const n=document.createElement(tag);n.textContent=String(value??'—');return n;};
 const money=(v,c)=>{try{return new Intl.NumberFormat('en-IN',{style:'currency',currency:c}).format(Number(v)/100);}catch{return String(v)+' '+c;}};
 const table=(title,columns,rows)=>{const section=el('section',''),heading=el('h3',title),t=el('table',''),head=el('thead',''),hr=el('tr',''),body=el('tbody','');for(const [label] of columns)hr.append(el('th',label));head.append(hr);t.append(head);for(const item of rows){const tr=el('tr','');for(const [,fn] of columns)tr.append(el('td',fn(item)));body.append(tr);}if(!rows.length){const tr=el('tr',''),td=el('td','No records in this range.');td.colSpan=columns.length;tr.append(td);body.append(tr);}t.append(body);section.append(heading,t);out.append(section);};
 try{const {data,error}=await db.rpc('admin_verified_payout_report',{p_start:start||null,p_end:end||null,p_creator:creator||null});if(error)throw error;
 const financial=await db.rpc('admin_financial_dashboard',{p_start:data.start,p_end:data.end,p_creator:creator||null});if(financial.error)throw financial.error;const f=financial.data,overview=el('section','');overview.append(el('h3','Financial dashboard — selected period'));const cards=el('div','');cards.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:12px 0';for(const c of f.currency||[]){for(const [label,value] of [['Creator earnings',money(c.earnings,c.currency)],['Pending withdrawal',money(c.pending,c.currency)],['Approved withdrawal',money(c.approved,c.currency)],['Recorded paid',money(c.paid,c.currency)],['Reconciliation issues',c.issues]]){const card=el('div','');card.style.cssText='padding:14px;border:1px solid #9ca3af;border-radius:10px';card.append(el('small',c.currency+' · '+label),el('h3',value));cards.append(card);}}if(!(f.currency||[]).length)cards.append(el('p','No financial records for this period.'));overview.append(cards);const caseBox=el('p','Current investigation cases: Open '+f.cases.open+' · Under Review '+f.cases.under_review+' · Resolved '+f.cases.resolved);overview.append(caseBox,el('h4','Daily withdrawal amounts by currency'));for(const c of f.currency||[]){const chart=el('div','');chart.append(el('strong',c.currency));const rows=(f.daily||[]).filter(x=>x.currency===c.currency);const max=Math.max(1,...rows.map(x=>Math.max(Number(x.pending),Number(x.approved),Number(x.paid))));for(const x of rows){const line=el('div',x.date);line.style.cssText='margin:8px 0';for(const [key,color] of [['pending','#d97706'],['approved','#2563eb'],['paid','#16803d']]){const wrap=el('div','');wrap.style.cssText='display:flex;align-items:center;gap:8px';const bar=el('span','');bar.style.cssText='display:inline-block;height:12px;background:'+color+';width:'+Math.max(0,Number(x[key])/max*100)+'%;max-width:60%';wrap.append(bar,el('small',key+': '+money(x[key],c.currency)));line.append(wrap);}chart.append(line);}overview.append(chart);}overview.append(el('small','Request-date totals and current statuses; paid is not bank confirmation. Investigation cases count current unresolved or resolved status for mismatches in this period.'));out.append(overview);const creatorAnalytics=await db.rpc('admin_creator_earnings_analytics',{p_start:data.start,p_end:data.end,p_search:creator||null});if(creatorAnalytics.error)throw creatorAnalytics.error;const ca=creatorAnalytics.data;out.append(el('h3','Creator Earnings Analytics'),el('p','Active earning creators (all creators in period): '+ca.active_creators));table('Creator ranking — search by UUID, max 100',[['Rank',x=>x.rank],['Creator UUID',x=>x.user_id],['Currency',x=>x.currency],['Verified earnings',x=>money(x.amount,x.currency)]],ca.ranking||[]);for(const [key,label,period] of [['daily','Daily creator earnings','date'],['monthly','Monthly creator earnings','month']])table(label,[['Period',x=>x[period]],['Currency',x=>x.currency],['Verified earnings',x=>money(x.amount,x.currency)]],ca[key]||[]);const profilePanel=el('section','');profilePanel.append(el('h3','Creator Financial Profile'),el('small','Enter a complete creator UUID. Period totals and up to 100 withdrawal requests.'));const profileInput=document.createElement('input');profileInput.placeholder='Creator UUID';profileInput.value=creator||'';const profileButton=el('button','Load creator profile');profileButton.type='button';const profileResult=el('div','');profileButton.addEventListener('click',async()=>{const id=profileInput.value.trim();if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)){profileResult.textContent='Enter a valid creator UUID.';return;}profileButton.disabled=true;profileResult.textContent='Loading…';try{const response=await db.rpc('admin_creator_financial_profile',{p_creator:id,p_start:data.start,p_end:data.end});if(response.error)throw response.error;const p=response.data;profileResult.replaceChildren(el('p','Creator: '+p.creator));const render=(title,headers,rows)=>{profileResult.append(el('h4',title));if(!rows.length){profileResult.append(el('p','No records in this period.'));return;}const t=document.createElement('table'),head=document.createElement('tr');for(const h of headers){const th=document.createElement('th');th.textContent=h;head.append(th);}t.append(head);for(const values of rows){const tr=document.createElement('tr');for(const v of values){const td=document.createElement('td');td.textContent=String(v??'');tr.append(td);}t.append(tr);}profileResult.append(t);};render('Period totals',['Currency','Verified earnings','Ledger payout debits','Pending','Approved','Recorded paid'],p.totals.map(x=>[x.currency,money(x.earnings,x.currency),money(x.debits,x.currency),money(x.pending,x.currency),money(x.approved,x.currency),money(x.paid,x.currency)]));render('Withdrawal history',['Request','Currency','Amount','Status','Requested at'],p.history.map(x=>[x.id,x.currency,money(x.amount,x.currency),x.status,x.created_at]));profileResult.append(el('small','Paid status is not independent bank confirmation. History is limited to 100 requests.'));}catch{profileResult.textContent='Profile unavailable, no financial records found, or access denied.';}finally{profileButton.disabled=false;}});const timeline=el('div',''),exports=el('div','');const exportButtons=['xlsx','pdf'].map(kind=>{const button=el('button','Download creator report '+kind.toUpperCase());button.type='button';button.disabled=true;exports.append(button);return button;});profileButton.addEventListener('click',async()=>{const id=profileInput.value.trim();if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return;timeline.textContent='Loading transaction timeline…';exportButtons.forEach(b=>b.disabled=true);try{const response=await db.rpc('admin_creator_financial_profile',{p_creator:id,p_start:data.start,p_end:data.end});if(response.error)throw response.error;const p=response.data;if(profileInput.value.trim()!==id)return;const tr=await db.rpc('admin_creator_transaction_timeline',{p_creator:id,p_start:data.start,p_end:data.end});if(tr.error)throw tr.error;if(profileInput.value.trim()!==id)return;const t=tr.data;const rows=[['Date','Record type','Currency','Amount minor units','Status','Record ID'],...t.events.map(x=>[x.date,x.kind,x.currency,x.amount,x.status||'',x.id])];timeline.replaceChildren(el('h4','Complete financial timeline — '+t.events.length+' of '+t.total+' records (maximum 100)'));for(const x of t.events)timeline.append(el('p',x.date+' | '+x.kind+' | '+x.currency+' '+x.amount+' minor units | '+(x.status||'')+' | '+x.id));if(!t.events.length)timeline.append(el('p','No financial records.'));for(const button of exportButtons){button.disabled=false;button.onclick=async()=>{button.disabled=true;try{const {exportNative}=await import('./payout-export.js?v=2');await exportNative(button.textContent.includes('XLSX')?'xlsx':'pdf',rows,'creator-'+id+'-'+data.start+'-'+data.end);}catch{timeline.append(el('p','Download failed. Check network and retry.'));}finally{button.disabled=false;}};}}catch{timeline.textContent='Timeline unavailable.';}});profileInput.addEventListener('input',()=>{exportButtons.forEach(b=>b.disabled=true);timeline.replaceChildren();});const filterBox=el('section',''),searchBox=document.createElement('input'),kindBox=document.createElement('select'),applyFilter=el('button','Search transactions'),prevPage=el('button','Previous'),nextPage=el('button','Next'),pageInfo=el('p',''),pageRows=el('div','');searchBox.placeholder='Transaction ID, currency or status';for(const k of ['','verified_revenue','adjustment','payout','withdrawal_request'])kindBox.add(new Option(k||'All transaction types',k));let pageOffset=0,activeCreator='',sequence=0;async function loadPage(reset=false){if(reset)pageOffset=0;const id=activeCreator,seq=++sequence;if(!id)return;applyFilter.disabled=prevPage.disabled=nextPage.disabled=true;pageInfo.textContent='Loading…';try{const res=await db.rpc('admin_creator_timeline_page',{p_creator:id,p_start:data.start,p_end:data.end,p_kind:kindBox.value||null,p_search:searchBox.value.trim()||null,p_offset:pageOffset});if(res.error)throw res.error;if(seq!==sequence)return;const t=res.data;pageRows.replaceChildren();for(const x of t.events)pageRows.append(el('p',x.date+' | '+x.kind+' | '+x.currency+' '+x.amount+' minor units | '+(x.status||'')+' | '+x.id));if(!t.events.length)pageRows.textContent='No matching transactions.';pageInfo.textContent=(t.total? t.offset+1:0)+'–'+(t.offset+t.events.length)+' of '+t.total;prevPage.disabled=pageOffset===0;nextPage.disabled=t.offset+t.events.length>=t.total;}catch{if(seq===sequence)pageInfo.textContent='Could not load transactions.';}finally{if(seq===sequence)applyFilter.disabled=false;}}profileButton.addEventListener('click',()=>{activeCreator=profileInput.value.trim();if(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(activeCreator))loadPage(true);});profileInput.addEventListener('input',()=>{activeCreator='';sequence++;pageRows.replaceChildren();pageInfo.textContent='';prevPage.disabled=nextPage.disabled=true;});applyFilter.addEventListener('click',()=>loadPage(true));prevPage.addEventListener('click',()=>{pageOffset=Math.max(0,pageOffset-50);loadPage();});nextPage.addEventListener('click',()=>{pageOffset+=50;loadPage();});applyFilter.type=prevPage.type=nextPage.type='button';prevPage.disabled=nextPage.disabled=true;filterBox.append(el('h4','Search and paginate complete timeline'),searchBox,kindBox,applyFilter,pageInfo,pageRows,prevPage,nextPage);const filteredExportBox=el('div',''),exportStatus=el('p','');for(const format of ['xlsx','pdf']){const btn=el('button','Download all filtered '+format.toUpperCase());btn.type='button';btn.addEventListener('click',async()=>{const id=activeCreator,kind=kindBox.value||null,search=searchBox.value.trim()||null;if(!id){exportStatus.textContent='Load a creator first.';return;}const params={p_creator:id,p_start:data.start,p_end:data.end,p_kind:kind,p_search:search};btn.disabled=true;try{let offset=0,total=null,events=[];do{const res=await db.rpc('admin_creator_timeline_page',{...params,p_offset:offset});if(res.error)throw res.error;const t=res.data;if(total===null){total=t.total;if(total>5000)throw Error('Export limit 5000. Narrow the date range or filters.');}if(t.total!==total)throw Error('Records changed during export. Retry.');if(!t.events.length&&offset<total)throw Error('Incomplete export. Retry.');events.push(...t.events);offset+=t.events.length;exportStatus.textContent='Preparing '+offset+' / '+total;}while(offset<total);if(new Set(events.map(x=>x.kind+':'+x.id)).size!==events.length)throw Error('Duplicate records detected. Retry.');const rows=[['Date','Record type','Currency','Amount minor units','Status','Record ID'],...events.map(x=>[x.date,x.kind,x.currency,x.amount,x.status||'',x.id])];const {exportNative}=await import('./payout-export.js?v=2');await exportNative(format,rows,'filtered-creator-'+id+'-'+data.start+'-'+data.end);exportStatus.textContent='Download generated: '+events.length+' records.';}catch(e){exportStatus.textContent=e.message||'Export failed.';}finally{btn.disabled=false;}});filteredExportBox.append(btn);}filteredExportBox.append(exportStatus);const statementBox=el('section','');profileButton.addEventListener('click',async()=>{const id=profileInput.value.trim();statementBox.replaceChildren(el('h4','Creator ledger financial statement'),el('p','Loading…'));if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return;try{const response=await db.rpc('admin_creator_financial_statement',{p_creator:id,p_start:data.start,p_end:data.end});if(response.error)throw response.error;if(profileInput.value.trim()!==id)return;statementBox.replaceChildren(el('h4','Creator ledger financial statement'),el('small',data.start+' to '+data.end+' · Signed ledger amounts; not bank confirmation or withdrawable balance.'));for(const x of response.data){const t=document.createElement('table');for(const [label,key] of [['Opening balance','opening'],['Verified earnings credit','earnings'],['Adjustments','adjustments'],['Payout debit (signed)','debits'],['Closing balance','closing']]){const tr=document.createElement('tr'),th=document.createElement('th'),td=document.createElement('td');th.textContent=label+' ('+x.currency+')';td.textContent=x[key]+' minor units';tr.append(th,td);t.append(tr);}statementBox.append(t);}if(!response.data.length)statementBox.append(el('p','No ledger records.'));}catch{statementBox.textContent='Financial statement unavailable.';}});profileInput.addEventListener('input',()=>statementBox.replaceChildren());const statementExport=el('div',''),statementExportStatus=el('p','');let statementRows=null,statementCreator='';profileButton.addEventListener('click',()=>{statementRows=null;statementCreator='';statementExportStatus.textContent='';for(const b of statementExport.querySelectorAll('button'))b.disabled=true;});profileButton.addEventListener('click',async()=>{const id=profileInput.value.trim();if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return;try{const r=await db.rpc('admin_creator_financial_statement',{p_creator:id,p_start:data.start,p_end:data.end});if(r.error)throw r.error;if(profileInput.value.trim()!==id)return;statementCreator=id;statementRows=[['CREATOR LEDGER FINANCIAL STATEMENT'],['Creator UUID',id],['Period start',data.start],['Period end',data.end],['Amounts in minor units; signed ledger balances, not bank confirmation or withdrawable balance'],['Currency','Opening balance','Verified earnings credit','Adjustments','Payout debit signed','Closing balance'],...r.data.map(x=>[x.currency,x.opening,x.earnings,x.adjustments,x.debits,x.closing])];for(const b of statementExport.querySelectorAll('button'))b.disabled=false;}catch{statementExportStatus.textContent='Statement export unavailable.';}});for(const fmt of ['xlsx','pdf']){const b=el('button','Financial Statement '+fmt.toUpperCase());b.type='button';b.disabled=true;b.addEventListener('click',async()=>{if(!statementRows||statementCreator!==profileInput.value.trim())return;b.disabled=true;try{const {exportNative}=await import('./payout-export.js?v=2');await exportNative(fmt==='pdf'?'statement-pdf':fmt,statementRows,'creator-financial-statement-'+statementCreator+'-'+data.start+'-'+data.end);statementExportStatus.textContent='Download generated.';}catch{statementExportStatus.textContent='Download failed. Retry.';}finally{b.disabled=false;}});statementExport.append(b);}statementExport.append(statementExportStatus);profileInput.addEventListener('input',()=>{statementRows=null;statementCreator='';for(const b of statementExport.querySelectorAll('button'))b.disabled=true;statementExportStatus.textContent='';});profilePanel.append(profileInput,profileButton,profileResult);statementBox.after(statementExport);profilePanel.append(statementBox);filterBox.append(filteredExportBox);profilePanel.append(filterBox);profilePanel.append(timeline,exports);out.append(profilePanel);table('Withdrawal totals by currency',[['Currency',x=>x.currency],['Requests',x=>x.requests],...['pending','approved','paid','rejected','cancelled'].map(k=>[k,x=>money(x[k+'_minor'],x.currency)])],data.summary||[]);
 const check=await db.rpc('admin_payout_reconciliation',{p_start:data.start,p_end:data.end,p_creator:creator||null});if(check.error)throw check.error;table('Payout reconciliation (not bank verification)',[['Currency',x=>x.currency],['Paid',x=>x.paid_count],['Matched',x=>x.matched_count],['Issues',x=>x.issue_count],['Amount',x=>money(x.paid_minor,x.currency)]],check.data||[]);const issues=await db.rpc('admin_payout_mismatch_details',{p_start:data.start,p_end:data.end,p_creator:creator||null});if(issues.error)throw issues.error;table('Mismatch details (maximum 100)',[['Request UUID',x=>x.id],['Creator UUID',x=>x.user_id],['Reason',x=>x.reason],['Requested',x=>money(x.amount_minor,x.currency)],['Ledger',x=>x.ledger_minor==null?'Missing':money(x.ledger_minor,x.ledger_currency)],['Date',x=>x.created_at]],issues.data||[]);const panel=el('section',''),heading=el('h3','Investigation notes & audit history'),select=document.createElement('select'),input=document.createElement('textarea'),save=el('button','Save note'),refresh=el('button','View history'),history=el('div','');for(const item of issues.data||[]){const o=el('option',item.id+' — '+item.reason);o.value=item.id;select.append(o);}input.placeholder='Investigation note (3–1000 characters)';input.maxLength=1000;save.type=refresh.type='button';const run=async noteValue=>{if(!select.value)return;save.disabled=refresh.disabled=true;try{const response=await db.rpc('admin_payout_investigation',{p_request:select.value,p_note:noteValue});if(response.error)throw response.error;history.replaceChildren();for(const n of response.data||[]){const entry=el('p',n.created_at+' | '+n.actor_id+' | '+n.note);history.append(entry);}if(!(response.data||[]).length)history.textContent='No notes yet.';if(noteValue)input.value='';}catch{history.textContent='Could not load or save notes.';}finally{save.disabled=refresh.disabled=false;}};save.addEventListener('click',()=>{const n=input.value.trim();if(n.length<3){history.textContent='Enter at least 3 characters.';return;}run(n);});refresh.addEventListener('click',()=>run(null));const statusBox=el('div',''),statusSelect=document.createElement('select'),statusNote=document.createElement('textarea'),statusSave=el('button','Update investigation status'),statusRefresh=el('button','Refresh status'),statusHistory=el('div','');for(const k of ['open','under_review','resolved'])statusSelect.add(new Option(k.replace('_',' '),k));statusNote.placeholder='Reason for status change (3–1000 characters)';statusNote.maxLength=1000;statusSave.type=statusRefresh.type='button';const statusRun=async change=>{if(!select.value){statusHistory.textContent='No mismatches to review.';return;}const request=select.value;statusSave.disabled=statusRefresh.disabled=true;try{const response=await db.rpc('admin_payout_investigation_status',{p_request:request,p_status:change?statusSelect.value:null,p_note:change?statusNote.value.trim():null});if(response.error)throw response.error;if(request!==select.value)return;statusSelect.value=response.data.status;statusHistory.replaceChildren(el('p','Current: '+response.data.status));for(const n of response.data.history||[])statusHistory.append(el('p',n.created_at+' | '+n.status+' | '+n.actor_id+' | '+n.note));if(change)statusNote.value='';}catch{statusHistory.textContent='Status could not be updated. Start review before resolving.';}finally{statusSave.disabled=statusRefresh.disabled=false;}};statusSave.addEventListener('click',()=>{if(statusNote.value.trim().length<3){statusHistory.textContent='Enter at least 3 characters.';return;}if(statusSelect.value==='resolved'&&!confirm('Mark investigation resolved? This does not verify or change payment.'))return;statusRun(true);});statusRefresh.addEventListener('click',()=>statusRun(false));select.addEventListener('change',()=>{history.replaceChildren();input.value='';statusNote.value='';statusHistory.replaceChildren();statusRun(false);});statusBox.append(el('h4','Investigation status (does not change wallet)'),statusSelect,statusNote,statusSave,statusRefresh,statusHistory);panel.append(heading,select,input,save,refresh,history,statusBox);out.append(panel);statusRun(false);table('Verified earnings',[['Currency',x=>x.currency],['Earnings',x=>money(x.verified_earnings_minor,x.currency)]],data.earnings||[]);
 for(const [key,title,dateKey] of [['daily','Daily withdrawals','report_date'],['monthly','Monthly withdrawals','report_month']])table(title,[['Date',x=>x[dateKey]],['Currency',x=>x.currency],['Requests',x=>x.requests],['Requested amount',x=>money(x.amount_minor,x.currency)]],data[key]||[]);
 table('Recent requests (maximum 100)',[['Creator UUID',x=>x.user_id],['Amount',x=>money(x.amount_minor,x.currency)],['Status',x=>x.display_status],['Requested',x=>x.created_at]],data.recent||[]);

 const exportRows=[['Report','Period start','Period end','Currency','Metric / Creator UUID','Amount (minor units)','Count / Status','Requested date']];
 const put=(section,items,fn)=>{for(const x of items||[])exportRows.push([section,data.start,data.end,x.currency,...fn(x)]);};

 // Explicit rows preserve exact database minor-unit integers.
 for(const x of data.summary||[]){for(const k of ['pending','approved','paid','rejected','cancelled'])exportRows.push(['Withdrawal totals',data.start,data.end,x.currency,k,x[k+'_minor'],'','']);exportRows.push(['Withdrawal totals',data.start,data.end,x.currency,'all_statuses','',x.requests,'']);}
 put('Verified earnings',data.earnings,x=>['verified_earnings',x.verified_earnings_minor,'','']);
 put('Daily withdrawals',data.daily,x=>['requested_amount',x.amount_minor,x.requests,x.report_date]);
 put('Monthly withdrawals',data.monthly,x=>['requested_amount',x.amount_minor,x.requests,x.report_month]);
 put('Recent requests (max 100)',data.recent,x=>[x.user_id,x.amount_minor,x.display_status,x.created_at]);
 const safe=v=>{const s=String(v??'');return /^[=+@\-\t\r]/.test(s)?"'"+s:s;};
 const csvCell=v=>'"'+safe(v).replace(/"/g,'""')+'"';
 const xml=v=>safe(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
 const download=(body,type,ext)=>{const url=URL.createObjectURL(new Blob([body],{type}));const link=document.createElement('a');link.href=url;link.download='dilora-payout-report-'+data.start+'-to-'+data.end+'.'+ext;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 const controls=el('div','');
 const csv=el('button','Export CSV'),excel=el('button','Export Excel-compatible (.xls)');csv.type=excel.type='button';
 csv.addEventListener('click',()=>download('\uFEFF'+exportRows.map(row=>row.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8','csv'));
 excel.addEventListener('click',()=>{const rows=exportRows.map(row=>'<Row>'+row.map(v=>'<Cell><Data ss:Type="String">'+xml(v)+'</Data></Cell>').join('')+'</Row>').join('');download('<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Payout report"><Table>'+rows+'</Table></Worksheet></Workbook>','application/vnd.ms-excel','xls');});
 controls.append(csv,document.createTextNode(' '),excel);
 for(const kind of ['xlsx','pdf']){
  const button=el('button',kind==='xlsx'?'Export XLSX':'Export PDF');button.type='button';
  button.addEventListener('click',async()=>{button.disabled=true;try{const {exportNative}=await import('./payout-export.js?v=2');await exportNative(kind,exportRows,'dilora-payout-report-'+data.start+'-to-'+data.end);note.textContent=kind.toUpperCase()+' export prepared.';}catch{note.textContent=kind.toUpperCase()+' export failed. Check internet and try again.';}finally{button.disabled=false;}});
  controls.append(document.createTextNode(' '),button);
 }
 out.prepend(controls);
 note.textContent='Report loaded. Daily/monthly rows use request dates and current status; recent export is limited to 100. Excel export is legacy .xls. Paid means recorded status, not independent bank confirmation.';
 }catch{note.textContent='Report unavailable. Check admin access and date range.';}finally{button.disabled=false;}
});