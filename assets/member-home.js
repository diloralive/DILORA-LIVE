import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const supabase = createClient('https://trxwzrdwessbcqfujswm.supabase.co','sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa');
const $ = (selector, root=document) => root.querySelector(selector);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const status = $('#member-status');
let currentUser = null;
let currentProfile = null;
let postsCache = [];
let followingIds = new Set();
let selectedFile = null;

const initials = name => (name || 'D').trim().split(/\s+/).slice(0,2).map(part=>part[0] || '').join('').toUpperCase() || 'D';
const message = (node, text, error=false) => { if(node){node.textContent=text;node.classList.toggle('error',error);} };

async function loadProfile(){
  const {data,error}=await supabase.from('profiles').select('id,full_name,username').eq('id',currentUser.id).single();
  if(error) throw error;
  currentProfile=data;
  const name=data.full_name || currentUser.user_metadata?.full_name || 'Member';
  const handle='@'+data.username;
  $('#member-display-name').textContent=name;
  $('#member-email').textContent=currentUser.email || '';
  $('#member-username').textContent=handle;
  $('#header-username').textContent=handle;
  $('#sidebar-name').textContent=name;
  $('#sidebar-handle').textContent=handle;
  $('#sidebar-avatar').textContent=initials(name);
  $('#composer-avatar').textContent=initials(name);
  $('#profile-avatar').textContent=initials(name);
  $('#profile-full-name').value=name;
  $('#profile-handle').textContent=handle;
}
async function loadFollowing(){
  const {data,error}=await supabase.from('follows').select('following_id').eq('follower_id',currentUser.id);
  if(error) throw error;
  followingIds=new Set((data||[]).map(row=>row.following_id));
}
async function loadFeed(target='#feed-list', ownOnly=false){
  const container=$(target);
  container.innerHTML='<div class="empty-state">Loading posts…</div>';
  let query=supabase.from('posts').select('id,user_id,content,media_url,media_type,created_at').order('created_at',{ascending:false}).limit(50);
  if(ownOnly) query=query.eq('user_id',currentUser.id);
  const {data:posts,error}=await query;
  if(error){container.innerHTML='<div class="empty-state">Feed load nahi hua: '+escapeHTML(error.message)+'</div>';return;}
  postsCache=posts||[];
  if(!postsCache.length){container.innerHTML='<div class="empty-state"><b>Abhi feed khaali hai.</b><br>Apni pehli post share karke DILORA LIVE ki shuruaat karein!</div>';return;}
  const userIds=[...new Set(postsCache.map(post=>post.user_id))];
  const [{data:profiles},{data:likes},{data:comments}] = await Promise.all([
    supabase.from('profiles').select('id,full_name,username').in('id',userIds),
    supabase.from('post_likes').select('post_id,user_id').in('post_id',postsCache.map(p=>p.id)),
    supabase.from('comments').select('id,post_id,user_id,content,created_at').in('post_id',postsCache.map(p=>p.id)).order('created_at',{ascending:true})
  ]);
  const profileMap=new Map((profiles||[]).map(p=>[p.id,p]));
  const likeRows=likes||[], commentRows=comments||[];
  container.innerHTML=postsCache.map(post=>{
    const author=profileMap.get(post.user_id)||{full_name:'DILORA Member',username:'member'};
    const postLikes=likeRows.filter(row=>row.post_id===post.id);
    const postComments=commentRows.filter(row=>row.post_id===post.id);
    const liked=postLikes.some(row=>row.user_id===currentUser.id);
    const media=post.media_url?(post.media_type==='video'?'<video class="post-media" controls playsinline preload="metadata" src="'+escapeHTML(post.media_url)+'"></video>':'<img class="post-media" loading="lazy" src="'+escapeHTML(post.media_url)+'" alt="Post image">'):'';
    const commentsMarkup=postComments.slice(-3).map(comment=>{
      const person=profileMap.get(comment.user_id)||{};
      return '<div class="comment-line"><b>'+escapeHTML(person.username?'@'+person.username:'Member')+'</b> '+escapeHTML(comment.content)+'</div>';
    }).join('');
    return '<article class="feed-post" data-post="'+post.id+'"><div class="post-author"><div class="profile-avatar small">'+escapeHTML(initials(author.full_name))+'</div><div class="post-author-info"><b>'+escapeHTML(author.full_name||'DILORA Member')+'</b><small>@'+escapeHTML(author.username||'member')+' · '+new Date(post.created_at).toLocaleString()+'</small></div>'+(post.user_id!==currentUser.id?'<button class="follow-button '+(followingIds.has(post.user_id)?'following':'')+'" data-follow="'+post.user_id+'">'+(followingIds.has(post.user_id)?'Following':'Follow')+'</button>':'')+'</div>'+(post.content?'<p class="post-copy">'+escapeHTML(post.content).replace(/\n/g,'<br>')+'</p>':'')+media+'<div class="post-actions"><button class="post-action '+(liked?'is-liked':'')+'" data-like="'+post.id+'">'+(liked?'♥':'♡')+' <span>'+postLikes.length+'</span> Like</button><span class="post-action-static">▢ '+postComments.length+' Comments</span><button class="post-action" data-share="'+post.id+'">↗ Share</button></div><div class="post-comments">'+commentsMarkup+'</div><form class="comment-form" data-comment="'+post.id+'"><input name="comment" maxlength="1000" placeholder="Write a comment…" required><button type="submit">Send</button></form></article>';
  }).join('');
}
async function publishPost(event){
  event.preventDefault();
  const text=$('#post-content').value.trim();
  const file=selectedFile;
  if(!text&&!file){message($('#post-status'),'Please write something or choose a photo/video.',true);return;}
  const button=$('#publish-post');button.disabled=true;message($('#post-status'),'Sharing your post…');
  try{
    let mediaUrl=null,mediaType=null;
    if(file){
      const allowed=['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'];
      if(!allowed.includes(file.type)) throw new Error('This photo/video format is not supported.');
      if(file.size>50*1024*1024) throw new Error('File size must be 50 MB or less.');
      const extension=(file.name.split('.').pop()||'file').toLowerCase().replace(/[^a-z0-9]/g,'');
      const path=currentUser.id+'/'+crypto.randomUUID()+'.'+extension;
      const {error:uploadError}=await supabase.storage.from('post-media').upload(path,file,{contentType:file.type,upsert:false});
      if(uploadError) throw uploadError;
      const {data}=supabase.storage.from('post-media').getPublicUrl(path);
      mediaUrl=data.publicUrl;mediaType=file.type.startsWith('video/')?'video':'image';
    }
    const {error}=await supabase.from('posts').insert({user_id:currentUser.id,content:text,media_url:mediaUrl,media_type:mediaType});
    if(error) throw error;
    $('#post-content').value='';$('#post-media').value='';selectedFile=null;$('#media-preview').hidden=true;$('#media-preview').innerHTML='';
    message($('#post-status'),'Your post is live on DILORA LIVE!');
    await loadFeed();await loadFeed('#my-posts',true);
  }catch(error){message($('#post-status'),error.message||'Post share nahi hui.',true);}
  finally{button.disabled=false;}
}
async function handleFeedClick(event){
  const likeButton=event.target.closest('[data-like]');
  const followButton=event.target.closest('[data-follow]');
  const shareButton=event.target.closest('[data-share]');
  if(likeButton){
    const postId=likeButton.dataset.like;
    const existing=likeButton.classList.contains('is-liked');
    likeButton.disabled=true;
    const result=existing?await supabase.from('post_likes').delete().eq('post_id',postId).eq('user_id',currentUser.id):await supabase.from('post_likes').insert({post_id:postId,user_id:currentUser.id});
    if(result.error) message(status,result.error.message,true); else await loadFeed(likeButton.closest('#my-posts')?'#my-posts':'#feed-list',likeButton.closest('#my-posts')!==null);
  }
  if(followButton){
    const id=followButton.dataset.follow;followButton.disabled=true;
    const result=followingIds.has(id)?await supabase.from('follows').delete().eq('follower_id',currentUser.id).eq('following_id',id):await supabase.from('follows').insert({follower_id:currentUser.id,following_id:id});
    if(result.error) message(status,result.error.message,true);else{await loadFollowing();await loadFeed();if(!$('#view-discover').hidden) runCreatorSearch($('#discover-search-input').value);}
  }
  if(shareButton){
    const post=postsCache.find(item=>item.id===shareButton.dataset.share);
    if(post){const url=location.origin+location.pathname+'#post-'+post.id;if(navigator.share){navigator.share({title:'DILORA LIVE',text:post.content||'See this post on DILORA LIVE',url}).catch(()=>{});}else if(navigator.clipboard){navigator.clipboard.writeText(url).then(()=>message(status,'Post link copied.'));}}
  }
}
async function handleComment(event){
  const form=event.target.closest('[data-comment]');if(!form)return;
  event.preventDefault();
  const input=form.elements.comment;const content=input.value.trim();if(!content)return;
  const {error}=await supabase.from('comments').insert({post_id:form.dataset.comment,user_id:currentUser.id,content});
  if(error) message(status,error.message,true);else{input.value='';await loadFeed(form.closest('#my-posts')?'#my-posts':'#feed-list',form.closest('#my-posts')!==null);}
}
async function runCreatorSearch(term){
  const container=$('#creator-results');const value=(term||'').trim().replace(/^@/,'');
  if(!value){container.innerHTML='<div class="empty-state">Type a name or username to search creators.</div>';return;}
  const {data,error}=await supabase.from('profiles').select('id,full_name,username').or('username.ilike.%'+value+'%,full_name.ilike.%'+value+'%').limit(25);
  if(error){container.innerHTML='<div class="empty-state">'+escapeHTML(error.message)+'</div>';return;}
  const people=(data||[]).filter(person=>person.id!==currentUser.id);
  if(!people.length){container.innerHTML='<div class="empty-state">No creators found. Try another name.</div>';return;}
  container.innerHTML=people.map(person=>'<div class="creator-result"><div class="profile-avatar">'+escapeHTML(initials(person.full_name))+'</div><div class="creator-result-info"><b>'+escapeHTML(person.full_name||'DILORA Member')+'</b><small>@'+escapeHTML(person.username)+'</small></div><button class="follow-button '+(followingIds.has(person.id)?'following':'')+'" data-follow="'+person.id+'">'+(followingIds.has(person.id)?'Following':'Follow')+'</button></div>').join('');
}
function showView(name){
  document.querySelectorAll('.social-view').forEach(view=>view.hidden=view.id!=='view-'+name);
  document.querySelectorAll('.social-nav-item').forEach(button=>button.classList.toggle('active',button.dataset.view===name));
  if(name==='profile'){loadFeed('#my-posts',true);loadProfileStats();}
  if(name==='discover') $('#discover-search-input').focus();
}
async function loadProfileStats(){
  const [{count:followers},{count:following},{count:postCount}]=await Promise.all([
    supabase.from('follows').select('*',{count:'exact',head:true}).eq('following_id',currentUser.id),
    supabase.from('follows').select('*',{count:'exact',head:true}).eq('follower_id',currentUser.id),
    supabase.from('posts').select('*',{count:'exact',head:true}).eq('user_id',currentUser.id)
  ]);
  $('#profile-stats').innerHTML='<div><b>'+(postCount||0)+'</b><small>Posts</small></div><div><b>'+(followers||0)+'</b><small>Followers</small></div><div><b>'+(following||0)+'</b><small>Following</small></div>';
}
async function init(){
  const {data:{session}}=await supabase.auth.getSession();
  if(!session){location.replace('member.html');return;}
  currentUser=session.user;
  try{await loadProfile();await loadFollowing();await loadFeed();}catch(error){message(status,error.message,true);}
  document.querySelectorAll('.social-nav-item').forEach(button=>button.addEventListener('click',()=>showView(button.dataset.view)));
  $('#post-form').addEventListener('submit',publishPost);
  $('#post-media').addEventListener('change',event=>{
    selectedFile=event.target.files?.[0]||null;const preview=$('#media-preview');preview.innerHTML='';preview.hidden=!selectedFile;
    if(selectedFile){const url=URL.createObjectURL(selectedFile);const element=document.createElement(selectedFile.type.startsWith('video/')?'video':'img');element.src=url;if(element.tagName==='VIDEO')element.controls=true;preview.append(element);}
  });
  $('#feed-list').addEventListener('click',handleFeedClick);$('#my-posts').addEventListener('click',handleFeedClick);$('#creator-results').addEventListener('click',handleFeedClick);
  $('#feed-list').addEventListener('submit',handleComment);$('#my-posts').addEventListener('submit',handleComment);
  $('#creator-search').addEventListener('keydown',event=>{if(event.key==='Enter'){showView('discover');$('#discover-search-input').value=event.target.value;runCreatorSearch(event.target.value);}});
  $('#discover-search-button').addEventListener('click',()=>runCreatorSearch($('#discover-search-input').value));
  $('#discover-search-input').addEventListener('keydown',event=>{if(event.key==='Enter')runCreatorSearch(event.target.value);});
  $('#profile-form').addEventListener('submit',async event=>{
    event.preventDefault();const full_name=$('#profile-full-name').value.trim();const button=event.submitter;button.disabled=true;
    const {error}=await supabase.from('profiles').update({full_name,updated_at:new Date().toISOString()}).eq('id',currentUser.id);
    if(error)message($('#profile-status'),error.message,true);else{message($('#profile-status'),'Profile updated.');await loadProfile();}
    button.disabled=false;
  });
  $('#member-logout').addEventListener('click',async()=>{const button=$('#member-logout');button.disabled=true;const {error}=await supabase.auth.signOut();if(error){message(status,error.message,true);button.disabled=false;}else location.replace('member.html');});
}
init();
