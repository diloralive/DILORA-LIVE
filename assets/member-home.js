const signedMediaCache=new Map();
let storyOffset=0;
const STORY_PAGE_SIZE=12;
let storyLoading=false;
function getStorageObjectPath(value,bucket){
 if(!value)return null;
 try{
  const parsed=new URL(value,window.location.origin);
  const marker='/storage/v1/object/';
  const index=parsed.pathname.indexOf(marker);
  if(index>=0){
   const remainder=parsed.pathname.slice(index+marker.length);
   const parts=remainder.split('/');
   if(['public','sign','authenticated'].includes(parts[0])&&parts[1]===bucket&&parts.length>2)return decodeURIComponent(parts.slice(2).join('/'));
   return null;
  }
 }catch(error){}
 return value.includes('://')?null:(value.startsWith('/')?value.slice(1):value);
}
// Opaque Cloudflare Stream references are resolved only by an authenticated server.
// Existing Supabase object paths continue to use their original signed-URL flow.
const externalVideoRef=/^cfstream:([0-9a-f]{32})$/i;
const externalVideoCache=new Map();
async function resolveExternalVideo(value){
 const match=externalVideoRef.exec(value);
 if(!match)return null;
 const key=match[1].toLowerCase();
 const cached=externalVideoCache.get(key);
 if(cached&&cached.expires>Date.now()+60000)return cached.url;
 const {data,error}=await supabase.functions.invoke('resolve-video-playback',{body:{videoId:key}});
 if(error||typeof data?.url!=='string'||!Number.isFinite(data?.expiresAt))return '';
 try{
  const url=new URL(data.url);
  if(url.protocol!=='https:'||url.username||url.password||url.port||!/^([a-z0-9-]+\.)*cloudflarestream\.com$|^([a-z0-9-]+\.)*videodelivery\.net$/i.test(url.hostname))return '';
  if(data.expiresAt<=Date.now()+60000||data.expiresAt>Date.now()+86400000)return '';
  externalVideoCache.set(key,{url:url.href,expires:data.expiresAt});
  if(externalVideoCache.size>100)externalVideoCache.delete(externalVideoCache.keys().next().value);
  return url.href;
 }catch{return '';}
}
const signingMediaRequests=new Map();
async function getPrivateMediaUrl(value,bucket){
 if(!value)return null;
 if(externalVideoRef.test(value))return resolveExternalVideo(value);
 if(value.startsWith('cfstream:'))return '';
 const path=getStorageObjectPath(value,bucket);
 if(!path){return value;}
 const key=bucket+'/'+path;
 const cached=signedMediaCache.get(key);
 if(cached&&cached.expires>Date.now()+60000)return cached.url;
 if(signingMediaRequests.has(key))return signingMediaRequests.get(key);
 const request=supabase.storage.from(bucket).createSignedUrl(path,3600).then(({data,error})=>{
  if(error){signedMediaCache.delete(key);console.warn('Private media unavailable:',error.message);return '';}
  signedMediaCache.set(key,{url:data.signedUrl,expires:Date.now()+3500000});
  return data.signedUrl;
 }).finally(()=>signingMediaRequests.delete(key));
 signingMediaRequests.set(key,request);
 return request;
}
async function signPostMedia(post){
 const mediaValue=post.media_url||'';
 const replay=mediaValue.startsWith('live-replays/');
 const [media_url,thumbnail_url]=await Promise.all([
  mediaValue?getPrivateMediaUrl(replay?mediaValue.slice('live-replays/'.length):mediaValue,replay?'live-replays':'post-media'):null,
  post.thumbnail_url?getPrivateMediaUrl(post.thumbnail_url,'post-media'):null
 ]);
 return {...post,media_url,thumbnail_url};
}
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
let liveKitModulePromise=null;
async function getLiveKit(){if(!liveKitModulePromise)liveKitModulePromise=import('https://esm.sh/livekit-client@2.15.6');return liveKitModulePromise;}

const supabase = createClient('https://trxwzrdwessbcqfujswm.supabase.co','sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa',{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storage:window.localStorage}});
const $ = (selector, root=document) => root.querySelector(selector);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const status = $('#member-status');
// Adaptive HLS: prepare the player BEFORE calling play(). A capture-phase
// play listener that pauses/removes src can cancel Android WebView playback.
const adaptivePlayers=new WeakMap();
let adaptiveLibrary;
function isAdaptiveManifest(value){
 try{const u=new URL(value,location.href);return u.protocol==='https:'&&(['cloudflarestream.com','videodelivery.net'].some(host=>u.hostname===host||u.hostname.endsWith('.'+host)))&&u.pathname.endsWith('/manifest/video.m3u8');}catch{return false;}
}
function loadAdaptiveLibrary(){
 if(!adaptiveLibrary)adaptiveLibrary=import('https://cdn.jsdelivr.net/npm/hls.js@1.5.18/+esm').then(m=>m.default||m.Hls).catch(()=>import('https://esm.sh/hls.js@1.5.18').then(m=>m.default)).catch(error=>{adaptiveLibrary=null;throw error;});
 return adaptiveLibrary;
}
function usesNativeHls(video){
 const ua=navigator.userAgent||'';
 const appleMobile=/iPad|iPhone|iPod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 return appleMobile&&!!video.canPlayType('application/vnd.apple.mpegurl');
}
async function prepareAdaptivePlayback(video,source){
 if(!isAdaptiveManifest(source)||usesNativeHls(video)){video.src=source;video.load();return null;}
 const existing=adaptivePlayers.get(video);
 if(existing?.source===source&&existing.ready)return existing.ready;
 if(existing?.player){existing.player.destroy();adaptivePlayers.delete(video);}
 const state={source,player:null,ready:null};adaptivePlayers.set(video,state);
 state.ready=(async()=>{
  const Hls=await loadAdaptiveLibrary();
  if(adaptivePlayers.get(video)!==state||!video.isConnected)throw new Error('Playback target is no longer available.');
  if(!Hls?.isSupported())throw new Error('This device cannot play this HLS stream.');
  const player=new Hls({enableWorker:true,lowLatencyMode:false,capLevelToPlayerSize:true,backBufferLength:30,maxBufferLength:20});
  state.player=player;
  await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(new Error('Video stream is taking too long to load.')),20000);
   const finish=(error)=>{clearTimeout(timeout);if(error)reject(error);else resolve();};
   player.on(Hls.Events.MANIFEST_PARSED,()=>finish());
   player.on(Hls.Events.ERROR,(_,data)=>{
    if(!data.fatal)return;
    if(data.type===Hls.ErrorTypes.MEDIA_ERROR&&!state.recoveredMedia){state.recoveredMedia=true;player.recoverMediaError();return;}
    if(data.type===Hls.ErrorTypes.NETWORK_ERROR&&!state.recoveredNetwork){state.recoveredNetwork=true;player.startLoad();return;}
    finish(new Error('Video stream could not be loaded.'));
   });
   player.attachMedia(video);
   player.loadSource(source);
  });
  return player;
 })();
 try{return await state.ready;}catch(error){if(adaptivePlayers.get(video)===state){state.player?.destroy();adaptivePlayers.delete(video);}throw error;}
}
function isSocialContentVideo(video){
 return video.matches('.post-media,#reels-list video,#reel-fullscreen-video,#story-viewer-content video');
}
document.addEventListener('play',event=>{
 const active=event.target;
 if(!(active instanceof HTMLVideoElement)||!isSocialContentVideo(active))return;
 document.querySelectorAll('.post-media,#reels-list video,#story-viewer-content video').forEach(video=>{
  if(video!==active)video.pause();
 });
},true);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)document.querySelectorAll('.post-media,#reels-list video,#story-viewer-content video').forEach(video=>video.pause());
});
// Local playback diagnostics only: never use these client observations for payouts.
const watchDiagnostics = new Map();
const watchActive = new Map();
function watchPostId(video){
 const reel=video.closest('[data-reel-id]');
 const post=video.closest('[data-post]');
 const id=reel?.dataset.reelId||post?.dataset.post;
 return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id||'')?id:null;
}
function watchFlush(video){
 const state=watchActive.get(video);
 if(!state)return;
 watchActive.delete(video);
 const id=watchPostId(video);
 const elapsed=Math.min(15,Math.max(0,(performance.now()-state)/1000));
 if(!id||!video.isConnected||!elapsed)return;
 const previous=watchDiagnostics.get(id)||0;
 if(!watchDiagnostics.has(id)&&watchDiagnostics.size>=100)watchDiagnostics.delete(watchDiagnostics.keys().next().value);
 watchDiagnostics.set(id,previous+elapsed);
}
function watchStart(video){
 if(!(video instanceof HTMLVideoElement)||!watchPostId(video)||document.hidden||video.paused||video.ended||video.seeking||video.readyState<3||watchActive.has(video))return;
 const rect=video.getBoundingClientRect();
 if(rect.width<=0||rect.height<=0||rect.bottom<=0||rect.top>=innerHeight||rect.right<=0||rect.left>=innerWidth)return;
 watchActive.set(video,performance.now());
}
function watchTick(){
 for(const video of [...watchActive.keys()]){watchFlush(video);watchStart(video);}
 document.querySelectorAll('.post-media,#reels-list video,#reel-fullscreen-video').forEach(watchStart);
}
['playing','seeked'].forEach(type=>document.addEventListener(type,e=>watchStart(e.target),true));
['pause','ended','seeking','waiting','stalled','emptied'].forEach(type=>document.addEventListener(type,e=>watchFlush(e.target),true));
document.addEventListener('visibilitychange',()=>{for(const video of [...watchActive.keys()])watchFlush(video);if(!document.hidden)watchTick();});
window.addEventListener('pagehide',()=>{for(const video of [...watchActive.keys()])watchFlush(video);});
// Watch diagnostics are flushed on playback/visibility/page lifecycle events; avoid polling the entire DOM.
window.diloraWatchDiagnostics=()=>{watchTick();return Array.from(watchDiagnostics,([contentId,seconds])=>({contentId,seconds:Math.round(seconds)}));};
let currentUser = null;
let currentProfile = null;
let postsCache = [];
let followingIds = new Set();
let followRequestPendingIds = new Set();
let followRequestsIncoming = [];
let bookmarkedPostIds = new Set();
let blockedUserIds = new Set();
let ownBlockedUserIds = new Set();
let mutedUserIds = new Set();
let friendRequests = [];
let friendRequestMap = new Map();
let friendIds = new Set();
let postDraftPreviewUrl=null;
let selectedFile = null;
let editorSourceFile = null;
let editorPreviewUrl = null;
let editorThumbnailUrl = null;
let editorThumbnailBlob = null;
let autoSubtitleRecognition = null;
let editorDuration = 0;
let editorSubtitleCues = [];
let editorAudioFile = null;
let editorAudioUrl = null;
let editorVoiceRecorder = null;
let editorVoiceStream = null;
let editorVoiceChunks = [];
let editorVoiceBlob = null;
let chatPeer = null;
let chatLoadRequest = 0;
let studioAnalyticsRequest = 0;
let chatPoll = null;
let messageRealtimeChannel = null;
let notificationRealtimeChannel = null;
let discoverSort = "recommended";
let discoverRequestId = 0;
let reportTarget = null;
let liveRoom = null;
let liveLocalTracks = [];
let liveMicMuted = false;
let liveCameraOff = false;
let liveIsHost = false;
let liveHostId = null;
let liveRoomName = null;
let liveRoomRole = null;
let liveStartedAt = 0;
let liveFeatureChannel = null;
let plannerEditingId = null;
let reelCameraStream=null,reelCameraRecorder=null,reelCameraChunks=[],reelCameraFacing='user',reelCameraFilter='none',reelCameraTimer=3,reelCameraSpeed=1,reelCameraMusic=null,reelCameraCanvasFrame=0,reelCameraCanvas=null,reelCameraAudioContext=null,reelCameraMusicElement=null,reelCameraMaxTimer=null;
let reelGallerySourceFile=null,reelGalleryVideo=null,reelGalleryObjectUrl='',reelGalleryDuration=0,reelGalleryStart=0,reelGalleryEnd=60;


const initials = name => (name || 'D').trim().split(/\s+/).slice(0,2).map(part=>part[0] || '').join('').toUpperCase() || 'D';
const message = (node, text, error=false) => { if(node){node.textContent=text;node.classList.toggle('error',error);} };

const avatarBucket=supabase.storage.from('creator-avatars');
const avatarCache=new Map();
async function avatarSigned(path){
 if(!path||!currentUser)return null;
 const cached=avatarCache.get(path);if(cached&&cached.until>Date.now())return cached.url;
 const {data,error}=await avatarBucket.createSignedUrl(path,3600);if(error)return null;
 avatarCache.set(path,{url:data.signedUrl,until:Date.now()+3000000});return data.signedUrl;
}
async function showCreatorPhoto(path){
 const url=await avatarSigned(path);if(!url)return;
 ['#profile-avatar','#sidebar-avatar','#composer-avatar'].forEach(sel=>{const el=$(sel);if(!el)return;const img=document.createElement('img');img.src=url;img.alt='Profile photo';img.style.cssText='width:100%;height:100%;object-fit:cover;border-radius:50%';el.replaceChildren(img);});
}
document.addEventListener('change',async event=>{
 if(event.target.id!=='creator-photo-file')return;
 const input=event.target,file=input.files?.[0],status=$('#profile-status');if(!file)return;
 const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'}[file.type];
 if(!ext||file.size>5*1024*1024){message(status,'Choose JPG, PNG or WebP up to 5 MB.',true);input.value='';return;}
 let path;
 try{
  message(status,'Uploading profile photo…');
  await createImageBitmap(file).then(img=>img.close());
  path=currentUser.id+'/avatar-'+crypto.randomUUID()+'.'+ext;
  const {error}=await avatarBucket.upload(path,file,{contentType:file.type,upsert:false});if(error)throw error;
  const {data,error:profileError}=await supabase.from('profiles').update({avatar_url:path}).eq('id',currentUser.id).select('avatar_url').single();if(profileError)throw profileError;
  currentProfile.avatar_url=data.avatar_url;await showCreatorPhoto(data.avatar_url);message(status,'Profile photo updated.');
 }catch(error){if(path&&currentProfile?.avatar_url!==path)await avatarBucket.remove([path]);message(status,error.message||'Photo upload failed.',true);}
 finally{input.value='';}
});
let avatarLoading=false;
async function loadCreatorAvatars(){
 if(avatarLoading||!currentUser)return;
 const els=[...document.querySelectorAll('[data-post]')].filter(el=>!el.querySelector('[data-creator-avatar]'));
 if(!els.length)return;avatarLoading=true;
 try{
 const ids=[...new Set(els.map(el=>el.querySelector('[data-safety-user]')?.dataset.safetyUser).filter(Boolean))];if(!ids.length)return;
 const {data,error}=await supabase.from('profiles').select('id,avatar_url').in('id',ids);if(error)throw error;
 const map=new Map((data||[]).map(p=>[p.id,p.avatar_url]));
 await Promise.all(els.map(async el=>{const id=el.querySelector('[data-safety-user]')?.dataset.safetyUser,path=map.get(id);if(!path)return;const target=el.querySelector('.post-author .profile-avatar');if(!target||target.querySelector('[data-creator-avatar]'))return;const url=await avatarSigned(path);if(!url||!target.isConnected)return;const img=document.createElement('img');img.dataset.creatorAvatar='';img.src=url;img.alt='Creator photo';img.style.cssText='width:100%;height:100%;border-radius:50%;object-fit:cover';target.replaceChildren(img);}));
 }catch(error){console.warn('Creator avatars unavailable:',error);}finally{avatarLoading=false;}
}
const avatarObserver=new MutationObserver(()=>{clearTimeout(window.__avatarTimer);window.__avatarTimer=setTimeout(loadCreatorAvatars,400);});
document.addEventListener('DOMContentLoaded',()=>avatarObserver.observe(document.body,{childList:true,subtree:true}));
async function loadProfile(){
  const {data,error}=await supabase.from('profiles').select('id,full_name,username,bio,website,location,is_discoverable,is_private,avatar_url').eq('id',currentUser.id).single();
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
  showCreatorPhoto(data.avatar_url);
  $('#profile-full-name').value=name;
  $('#profile-bio').value=data.bio || '';
  $('#profile-location').value=data.location || '';
  $('#profile-website').value=data.website || '';
  $('#profile-discoverable').checked=data.is_discoverable !== false;
  $('#profile-private').checked=data.is_private === true;
  $('#profile-handle').textContent=handle;
}
async function loadFollowing(){
  const {data,error}=await supabase.from('follows').select('following_id').eq('follower_id',currentUser.id);
  if(error) throw error;
  followingIds=new Set((data||[]).map(row=>row.following_id));
}
async function loadFollowers(){
 const box=$('#followers-list');if(!box)return;
 const {data,error}=await supabase.from('follows').select('follower_id,created_at').eq('following_id',currentUser.id).order('created_at',{ascending:false}).limit(500);
 if(error){box.innerHTML='<div class="empty-state">'+escapeHTML(error.message)+'</div>';return;}
 const ids=[...new Set((data||[]).map(row=>row.follower_id))];
 if(!ids.length){box.innerHTML='<div class="empty-state">No followers yet.</div>';return;}
 const {data:profiles,error:profileError}=await supabase.from('profiles').select('id,full_name,username').in('id',ids);
 if(profileError){box.innerHTML='<div class="empty-state">'+escapeHTML(profileError.message)+'</div>';return;}
 const map=new Map((profiles||[]).map(p=>[p.id,p]));
 box.innerHTML=ids.map(id=>{const p=map.get(id)||{full_name:'DILORA Member',username:'member'};const following=followingIds.has(id);return '<div class="friend-row"><div class="profile-avatar small">'+escapeHTML(initials(p.full_name))+'</div><div class="friend-person"><b>'+escapeHTML(p.full_name)+'</b><small>@'+escapeHTML(p.username)+'</small><small class="follower-user-id">User ID: '+escapeHTML(id)+'</small></div><div class="friend-actions">'+(following?'<span class="follow-back-done">Following</span>':'<button class="button button-small" data-follow-back="'+escapeHTML(id)+'">Follow back</button>')+'</div></div>';}).join('');
}
async function handleFollowBackClick(event){
 const button=event.target.closest('[data-follow-back]');if(!button)return;
 const id=button.dataset.followBack;if(!id||id===currentUser.id)return;
 button.disabled=true;
 const {data,error}=await supabase.rpc('request_to_follow',{p_recipient:id});
 if(error){message($('#friends-status'),error.message,true);button.disabled=false;return;}
 await loadFollowing();await loadFollowRequests();await loadFollowers();message($('#friends-status'),data==='requested'?'Follow-back request sent.':'You followed this creator back.');
}
async function loadSafetyLists(){
  const [outgoing,incoming,mutes]=await Promise.all([
    supabase.from('user_blocks').select('blocked_id').eq('blocker_id',currentUser.id),
    supabase.from('user_blocks').select('blocker_id').eq('blocked_id',currentUser.id),
    supabase.from('user_mutes').select('muted_id').eq('muter_id',currentUser.id)
  ]);
  const failure=outgoing.error||incoming.error||mutes.error;
  if(failure) throw failure;
  ownBlockedUserIds=new Set((outgoing.data||[]).map(row=>row.blocked_id));
  blockedUserIds=new Set([...ownBlockedUserIds,...(incoming.data||[]).map(row=>row.blocker_id)]);
  mutedUserIds=new Set((mutes.data||[]).map(row=>row.muted_id));
}
async function loadSafetySettings(){
  const blocked=[...ownBlockedUserIds], muted=[...mutedUserIds];
  const all=[...new Set([...blocked,...muted])];
  if(!all.length){
    $('#blocked-members-list').innerHTML='<div class="empty-state">You have not blocked anyone.</div>';
    $('#muted-members-list').innerHTML='<div class="empty-state">You have not muted anyone.</div>';
    return;
  }
  const {data:profiles,error}=await supabase.from('profiles').select('id,full_name,username').in('id',all);
  if(error){message($('#safety-status'),error.message,true);return;}
  const map=new Map((profiles||[]).map(p=>[p.id,p]));
  const row=(id,action,label)=>{const p=map.get(id)||{full_name:'DILORA Member',username:'member'};return '<div class="safety-member"><div class="profile-avatar small">'+escapeHTML(initials(p.full_name))+'</div><div><b>'+escapeHTML(p.full_name)+'</b><small>@'+escapeHTML(p.username)+'</small></div><button class="button button-small safety-remove" type="button" data-safety-action="'+action+'" data-safety-user="'+id+'">'+label+'</button></div>';};
  $('#blocked-members-list').innerHTML=blocked.length?blocked.map(id=>row(id,'unblock','Unblock')).join(''):'<div class="empty-state">You have not blocked anyone.</div>';
  $('#muted-members-list').innerHTML=muted.length?muted.map(id=>row(id,'unmute','Unmute')).join(''):'<div class="empty-state">You have not muted anyone.</div>';
}
async function applySafetyAction(userId,action){
  if(!userId||userId===currentUser.id)return;
  const node=$('#safety-status');
  if(action==='block'){
    if(blockedUserIds.has(userId)){message(node,'This account is already blocked.');return;}
    const {error}=await supabase.from('user_blocks').insert({blocker_id:currentUser.id,blocked_id:userId});
    if(error){message(node,error.message,true);return;}
    message(node,'Account blocked. Both accounts have been unfollowed.');
  }else if(action==='unblock'){
    const {error}=await supabase.from('user_blocks').delete().eq('blocker_id',currentUser.id).eq('blocked_id',userId);
    if(error){message(node,error.message,true);return;}
    message(node,'Account unblocked. You can follow each other again.');
  }else if(action==='mute'){
    if(mutedUserIds.has(userId)){message(node,'This account is already muted.');return;}
    const {error}=await supabase.from('user_mutes').insert({muter_id:currentUser.id,muted_id:userId});
    if(error){message(node,error.message,true);return;}
    message(node,'Account muted. Its posts will be hidden from your feed.');
  }else if(action==='unmute'){
    const {error}=await supabase.from('user_mutes').delete().eq('muter_id',currentUser.id).eq('muted_id',userId);
    if(error){message(node,error.message,true);return;}
    message(node,'Account unmuted.');
  }
  await loadSafetyLists();
  if(action==='block'&&chatPeer?.id===userId){chatPeer=null;if(chatPoll){clearInterval(chatPoll);chatPoll=null;}$('#chat-peer').textContent='This conversation is unavailable.';$('#chat-list').innerHTML='';}
  if(!$('#view-feed').hidden)await loadFeed();
  if(!$('#view-discover').hidden)await runCreatorSearch($('#discover-search-input').value);
  if(!$('#view-saved').hidden)await loadFeed('#saved-posts',false,true);
  await loadFollowing();
  if(!$('#view-safety').hidden)await loadSafetySettings();
}
const FEED_PAGE_SIZE=4; // Smaller initial and incremental batches for low-memory mobile devices.
const feedPageState=new Map();

const feedPostCache=new Map();
let creatorVideoAutoplay=false;
let feedVideoObserver=null;
function creatorMediaPreferenceKey(){return 'dilora_creator_video_autoplay_v2_'+(currentUser?.id||'guest');}
function setupCreatorMediaPreferences(){
  creatorVideoAutoplay=localStorage.getItem(creatorMediaPreferenceKey())!=='false';
  const toggle=$('#creator-video-autoplay');
  if(toggle){toggle.checked=creatorVideoAutoplay;toggle.addEventListener('change',()=>{
    creatorVideoAutoplay=toggle.checked;
    localStorage.setItem(creatorMediaPreferenceKey(),String(creatorVideoAutoplay));
    const note=$('#creator-media-settings-status');
    if(note)note.textContent=creatorVideoAutoplay?'Automatic video playback is ON. Videos play muted when visible.':'Automatic video playback is OFF. Videos stay paused until Play is pressed.';
    refreshFeedVideoPlayback();
  });}
  if('IntersectionObserver' in window){
    feedVideoObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{
      const video=entry.target;
      if(!creatorVideoAutoplay||document.hidden||!entry.isIntersecting||entry.intersectionRatio<0.25){video.pause();return;}
      video.muted=true;video.defaultMuted=true;video.setAttribute('muted','');video.playsInline=true;video.setAttribute('playsinline','');
      const attempt=video.play();if(attempt&&attempt.catch)attempt.catch(()=>{});
    }),{threshold:[0,0.25,0.6,1]});
  }
  observeFeedVideos();
}
function setFeedVideoOrientation(video){
  if(!video||video.tagName!=='VIDEO'||!video.videoWidth||!video.videoHeight)return;
  const portrait=video.videoHeight>video.videoWidth;
  video.classList.toggle('is-portrait',portrait);
  video.classList.toggle('is-landscape',!portrait);
  video.dataset.videoOrientation=portrait?'vertical':'horizontal';
}
function observeFeedVideos(){
  document.querySelectorAll('#feed-list .post-media, #my-posts .post-media, #saved-posts .post-media').forEach(media=>{
    if(media.tagName!=='VIDEO')return;
    if(!media.dataset.orientationReady){
      media.dataset.orientationReady='1';
      media.addEventListener('loadedmetadata',()=>setFeedVideoOrientation(media),{once:true});
    }
    if(media.readyState>=1)setFeedVideoOrientation(media);
    if(feedVideoObserver){feedVideoObserver.observe(media);}
    else if(creatorVideoAutoplay&&!document.hidden){media.muted=true;const p=media.play();if(p?.catch)p.catch(()=>{});}
    else if(!creatorVideoAutoplay)media.pause();
  });
}
function refreshFeedVideoPlayback(){
  document.querySelectorAll('#feed-list .post-media, #my-posts .post-media, #saved-posts .post-media').forEach(video=>{
    if(video.tagName!=='VIDEO')return;
    if(!creatorVideoAutoplay){video.pause();if(feedVideoObserver)feedVideoObserver.unobserve(video);}
    else if(feedVideoObserver)feedVideoObserver.observe(video);
    else {video.muted=true;const p=video.play();if(p?.catch)p.catch(()=>{});}
  });
}
function openFeedImageViewer(src,alt='Post photo'){
  let modal=document.getElementById('dilora-image-viewer');
  if(!modal){
    modal=document.createElement('div');modal.id='dilora-image-viewer';modal.className='dilora-image-viewer';modal.hidden=true;
    modal.innerHTML='<button type="button" class="dilora-image-viewer-close" aria-label="Close photo">×</button><img alt="">';
    document.body.appendChild(modal);
    modal.addEventListener('click',event=>{if(event.target===modal||event.target.closest('.dilora-image-viewer-close'))modal.hidden=true;});
  }
  const img=modal.querySelector('img');img.src=src;img.alt=alt;modal.hidden=false;
  document.body.classList.add('dilora-image-viewer-open');
}
function closeFeedImageViewer(){
  const modal=document.getElementById('dilora-image-viewer');if(modal)modal.hidden=true;
  document.body.classList.remove('dilora-image-viewer-open');
}

async function loadFeed(target='#feed-list', ownOnly=false, savedOnly=false, append=false){
  const container=$(target);
  let moreButton=document.querySelector('[data-feed-load-more="'+container.id+'"]');
  if(!moreButton){
    moreButton=document.createElement('button');
    moreButton.type='button';
    moreButton.className='button button-small feed-load-more';
    moreButton.dataset.feedLoadMore=container.id;
    moreButton.textContent='Load more posts';
    moreButton.hidden=true;
    container.insertAdjacentElement('afterend',moreButton);
  }
  const previous=feedPageState.get(container.id);
  if(append&&(!previous||moreButton.disabled))return;
  const state=append?{...previous}:{offset:0,generation:(previous?.generation||0)+1};
  if(!append){feedPageState.set(container.id,state);container.innerHTML='<div class="empty-state">Loading posts…</div>';moreButton.hidden=true;}
  moreButton.disabled=true;
  moreButton.textContent='Loading…';
  const linkedPostId=target==='#feed-list'&&!ownOnly&&!savedOnly&&!append?location.hash.match(/^#post-([0-9a-f-]{36})$/i)?.[1]:null;
  let query=supabase.from('posts').select('id,user_id,content,media_url,media_type,thumbnail_url,remix_of,created_at').order('created_at',{ascending:false}).order('id',{ascending:false}).range(state.offset,state.offset+FEED_PAGE_SIZE-1);
  if(linkedPostId)query=query.eq('id',linkedPostId);
  if(ownOnly)query=query.eq('user_id',currentUser.id);
  if(savedOnly){
    const {data:saved,error:savedError}=await supabase.from('post_bookmarks').select('post_id').eq('user_id',currentUser.id).order('created_at',{ascending:false});
    if(savedError){if(!append)container.innerHTML='<div class="empty-state">Saved posts could not be loaded: '+escapeHTML(savedError.message)+'</div>';moreButton.hidden=false;moreButton.disabled=false;moreButton.textContent='Retry loading';return;}
    const ids=(saved||[]).map(row=>row.post_id);
    if(!ids.length){if(!append)container.innerHTML='<div class="empty-state">No saved posts yet. Use the Save button on a post to keep it here.</div>';moreButton.hidden=true;moreButton.disabled=false;return;}
    query=query.in('id',ids);
  }
  const {data:posts,error}=await query;
  if(feedPageState.get(container.id)?.generation!==state.generation)return;
  if(error){if(!append)container.innerHTML='<div class="empty-state">Feed load nahi hua: '+escapeHTML(error.message)+'</div>';moreButton.hidden=false;moreButton.disabled=false;moreButton.textContent='Retry loading';return;}
  const pagePosts=(posts||[]).filter(post=>!mutedUserIds.has(post.user_id));
  const userIds=[...new Set(pagePosts.map(post=>post.user_id))];
  const postIds=pagePosts.map(post=>post.id);
  // Render post text and creator names first. Private media signing runs in
  // the background so one slow storage request cannot hold the entire feed.
  const profilesPromise=userIds.length?supabase.from('profiles').select('id,full_name,username,is_private').in('id',userIds):Promise.resolve({data:[]});
  const socialMetaPromise=Promise.all([
    postIds.length?supabase.from('post_likes').select('post_id,user_id').in('post_id',postIds):Promise.resolve({data:[]}),
    postIds.length?supabase.from('comments').select('id,post_id,user_id,content,created_at').in('post_id',postIds).order('created_at',{ascending:true}).limit(60):Promise.resolve({data:[]}),
    postIds.length?supabase.from('post_bookmarks').select('post_id').eq('user_id',currentUser.id).in('post_id',postIds):Promise.resolve({data:[]})
  ]);
  const profileResult=await profilesPromise;
  if(feedPageState.get(container.id)?.generation!==state.generation)return;
  postsCache=(append?(feedPostCache.get(container.id)||[]):[]).concat(pagePosts);
  feedPostCache.set(container.id,postsCache);
  state.offset+=(posts||[]).length;
  feedPageState.set(container.id,state);
  const profileMap=new Map((profileResult.data||[]).map(p=>[p.id,p]));
  const markup=pagePosts.map(post=>{
    const author=profileMap.get(post.user_id)||{full_name:'DILORA Member',username:'member'};
    const postLikes=[];
    const postComments=[];
    const liked=false;
    const saved=false;
    const postUrl='https://diloralive.github.io/DILORA-LIVE/member-home.html#post-'+encodeURIComponent(post.id);
    const shareText=(post.content||'See this post on DILORA LIVE').slice(0,500);
    const media=post.media_url?'<div class="post-media-loading" data-post-media="'+escapeHTML(post.id)+'" aria-label="Loading post media">Loading media…</div>':'';
    const commentsMarkup=postComments.slice(-3).map(comment=>{
      const person=profileMap.get(comment.user_id)||{};
      return '<div class="comment-line"><b>'+escapeHTML(person.username?'@'+person.username:'Member')+'</b> '+escapeHTML(comment.content)+'</div>';
    }).join('');
    return '<article class="feed-post" data-post="'+post.id+'"><div class="post-author"><div class="profile-avatar small">'+escapeHTML(initials(author.full_name))+'</div><div class="post-author-info"><b>'+escapeHTML(author.full_name||'DILORA Member')+'</b><small>@'+escapeHTML(author.username||'member')+' · '+new Date(post.created_at).toLocaleString()+'</small></div>'+(post.user_id!==currentUser.id?'<button class="follow-button '+(followingIds.has(post.user_id)?'following':'')+'" data-follow="'+post.user_id+'">'+(followingIds.has(post.user_id)?'Following':followRequestPendingIds.has(post.user_id)?'Cancel Request':profileMap.get(post.user_id)?.is_private?'Request to Follow':'Follow')+'</button><button class="post-action" type="button" data-safety-action="mute" data-safety-user="'+post.user_id+'">Mute</button><button class="post-action" type="button" data-safety-action="block" data-safety-user="'+post.user_id+'">Block</button>':'')+'</div>'+(post.content?'<p class="post-copy">'+escapeHTML(post.content).replace(/\\n/g,'<br>')+'</p>':'')+media+'<div class="post-actions"><button class="post-action '+(liked?'is-liked':'')+'" data-like="'+post.id+'">'+(liked?'♥':'♡')+' <span>'+postLikes.length+'</span> Like</button><button class="post-action" type="button" data-open-comments="'+post.id+'">▢ Comment</button><button class="post-action" type="button" data-share="'+post.id+'" data-share-text="'+escapeHTML(shareText)+'" data-share-url="'+escapeHTML(postUrl)+'">↗ Share</button><button class="post-action" type="button" data-bookmark="'+post.id+'">⇩ Save</button><details class="feed-extra"><summary>•••</summary><button class="post-action" type="button" data-remix="'+post.id+'">↻ Remix / Duet</button><button class="post-action" type="button" data-report-post="'+post.id+'">⚑ Report</button></details></div><div class="post-comments">'+commentsMarkup+'</div><form class="comment-form" data-comment="'+post.id+'"><input name="comment" maxlength="1000" placeholder="Write a comment…" required><button type="submit">Send</button></form></article>';
  }).join('');
  if(append){if(markup)container.insertAdjacentHTML('beforeend',markup);}
  else container.innerHTML=markup||'<div class="empty-state">No posts to show right now. Muted and blocked accounts are hidden from your feed.</div>';
  observeFeedVideos();
  // Resolve each post's signed media independently after its card is visible.
  Promise.all(pagePosts.map(async rawPost=>{
    try{
      const signed=await signPostMedia(rawPost);
      if(feedPageState.get(container.id)?.generation!==state.generation)return;
      const article=container.querySelector('[data-post="'+rawPost.id+'"]');
      const slot=article?.querySelector('[data-post-media]');
      if(!slot||!signed.media_url){if(slot)slot.remove();return;}
      let media;
      if(signed.media_type==='video'){
        media=document.createElement('video');
        media.className='post-media';media.muted=true;media.defaultMuted=true;media.autoplay=true;media.controls=true;media.playsInline=true;media.preload='metadata';
        media.setAttribute('muted','');media.setAttribute('autoplay','');media.setAttribute('playsinline','');
        if(signed.thumbnail_url)media.poster=signed.thumbnail_url;
        media.src=signed.media_url;
      }else{
        media=document.createElement('img');media.className='post-media';media.alt='Post image';media.loading='lazy';media.src=signed.media_url;
      }
      slot.replaceWith(media);
      const cached=feedPostCache.get(container.id)||[];
      const index=cached.findIndex(item=>item.id===signed.id);
      if(index>=0){cached[index]=signed;feedPostCache.set(container.id,cached);}
      const globalIndex=postsCache.findIndex(item=>item.id===signed.id);
      if(globalIndex>=0)postsCache[globalIndex]=signed;
      observeFeedVideos();
    }catch(error){console.warn('Post media could not be loaded:',error);}
  })).catch(error=>console.warn('Feed media loading incomplete:',error));
  socialMetaPromise.then(([likesResult,commentsResult,bookmarksResult])=>{
    if(feedPageState.get(container.id)?.generation!==state.generation)return;
    const likes=likesResult.data||[],comments=commentsResult.data||[],bookmarks=bookmarksResult.data||[];
    if(!append)bookmarkedPostIds=new Set();
    bookmarks.forEach(row=>bookmarkedPostIds.add(row.post_id));
    pagePosts.forEach(post=>{
      const article=container.querySelector('[data-post="'+post.id+'"]');if(!article)return;
      const postLikes=likes.filter(row=>row.post_id===post.id),postComments=comments.filter(row=>row.post_id===post.id);
      const likeButton=article.querySelector('[data-like]');
      if(likeButton){
        const liked=postLikes.some(row=>row.user_id===currentUser.id);
        likeButton.classList.toggle('is-liked',liked);
        likeButton.firstChild.textContent=liked?'♥ ':'♡ ';
        const count=likeButton.querySelector('span');if(count)count.textContent=postLikes.length;
      }
      const commentCount=article.querySelector('.post-action-static');if(commentCount)commentCount.textContent='▢ '+postComments.length+' Comments';
      const commentsBox=article.querySelector('.post-comments');
      if(commentsBox)commentsBox.innerHTML=postComments.slice(-3).map(comment=>'<div class="comment-line"><b>Member</b> '+escapeHTML(comment.content)+'</div>').join('');
    });
  }).catch(error=>console.warn('Feed engagement details unavailable:',error));
  const hasMore=!linkedPostId&&(posts||[]).length===FEED_PAGE_SIZE;
  moreButton.hidden=!hasMore;
  moreButton.disabled=false;
  moreButton.textContent='Load more posts';
}
function setVideoEditorStatus(text,error=false){message($('#video-editor-status'),text,error);}

function makeCaptionIdeas(){const raw=$('#post-content').value.trim();if(!raw){$('#caption-suggestions').innerHTML='<span class="editor-help">Pehle apne post ke baare mein kuch likhein.</span>';return;}const tone=$('#caption-tone').value,clean=raw.replace(/\\s+/g,' ').slice(0,220),stop=new Set(['this','that','with','from','your','have','will','just','about','into','mera','meri','mere','hai','hain','aur','the','and','for','you','are','our','new','post']),keywords=[...new Set((raw.toLowerCase().match(/[a-z0-9]{3,}/g)||[]).filter(word=>!stop.has(word)))].slice(0,4),hashtags=[...new Set(['#DiloraLive','#CreateConnectGrowEarn',...keywords.map(word=>'#'+word)])].slice(0,6);const ideas={engaging:['Aapka kya kehna hai? 💬 '+clean,'Is moment ko miss mat kariye! ✨ '+clean,'Aapki rai zaroor batayein 👇 '+clean],inspiring:['Har din ek nayi shuruaat hai. 🌱 '+clean,'Sapne dekho, create karo aur aage badho. 🚀 '+clean,'Aapki kahani kisi ko inspire kar sakti hai. 💜 '+clean],fun:['Mood: Create karo aur enjoy karo! 😄 '+clean,'Thoda fun, thoda creativity! 🎉 '+clean,'Ye wala moment alag hi hai! 😂 '+clean],professional:['A new update from DILORA LIVE: '+clean,'Sharing an update with the community: '+clean,'Here is something worth sharing: '+clean],short:[clean.slice(0,100)+' ✨',clean.slice(0,90)+' 💜','New on DILORA LIVE 🚀 '+clean.slice(0,80)]};$('#caption-suggestions').innerHTML=ideas[tone].map((idea,i)=>'<button type="button" class="caption-suggestion" data-caption-choice="'+i+'"><span>'+escapeHTML(idea)+'</span><small>Use caption</small></button>').join('')+'<span class="editor-help">Suggested hashtags: '+hashtags.join(' ')+'</span>';}async function captureVideoThumbnail(){const video=$('#video-editor-preview'),button=$('#thumbnail-capture');if(!editorSourceFile||!video.videoWidth){message($('#thumbnail-status'),'Choose a video and wait until its preview is ready.',true);return;}const time=Math.max(0,Math.min(editorDuration,Number($('#thumbnail-time').value)||0)),old=video.currentTime;button.disabled=true;try{if(Math.abs(old-time)>.05)await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Could not seek to the selected frame.')),5000);video.addEventListener('seeked',()=>{clearTimeout(timer);resolve();},{once:true});video.currentTime=time;});const canvas=document.createElement('canvas'),scale=Math.min(1,1280/video.videoWidth,1280/video.videoHeight);canvas.width=Math.round(video.videoWidth*scale);canvas.height=Math.round(video.videoHeight*scale);const ctx=canvas.getContext('2d');ctx.filter=$('#video-editor-filter').value||'none';ctx.drawImage(video,0,0,canvas.width,canvas.height);const title=$('#thumbnail-title').value.trim();if(title){const font=Math.max(20,Math.round(canvas.width*.055)),pad=18;ctx.font='800 '+font+'px system-ui';const max=canvas.width-pad*2,lines=[];let line='';for(const word of title.split(/\\s+/)){const test=line?line+' '+word:word;if(ctx.measureText(test).width>max&&line){lines.push(line);line=word;}else line=test;}if(line)lines.push(line);const rows=lines.slice(0,2),height=rows.length*(font+7)+pad*2;ctx.fillStyle='rgba(0,0,0,.68)';ctx.fillRect(0,canvas.height-height,canvas.width,height);ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';rows.forEach((row,i)=>ctx.fillText(row,canvas.width/2,canvas.height-height/2+i*(font+7),max));}const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.88));if(!blob)throw new Error('Could not create thumbnail image.');editorThumbnailBlob=blob;const wrap=$('#thumbnail-preview-wrap');if(editorThumbnailUrl)URL.revokeObjectURL(editorThumbnailUrl);editorThumbnailUrl=URL.createObjectURL(blob);$('#thumbnail-preview').src=editorThumbnailUrl;wrap.hidden=false;message($('#thumbnail-status'),'Thumbnail ready. It will be saved with your video post.');}catch(error){message($('#thumbnail-status'),error.message||'Thumbnail creation failed.',true);}finally{if(Math.abs(video.currentTime-old)>.05)video.currentTime=old;button.disabled=false;}}async function uploadVideoThumbnail(){if(!editorThumbnailBlob)return null;const path=currentUser.id+'/thumb-'+crypto.randomUUID()+'.jpg';const {error}=await supabase.storage.from('post-media').upload(path,editorThumbnailBlob,{contentType:'image/jpeg',upsert:false});if(error)throw error;return {path,url:supabase.storage.from('post-media').getPublicUrl(path).data.publicUrl};}
function startAutoSubtitles(){const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;if(!Recognition){message($('#auto-subtitle-status'),'Speech recognition is not supported in this browser. Import SRT/VTT or type subtitles instead.',true);return;}if(autoSubtitleRecognition){try{autoSubtitleRecognition.stop();}catch{}autoSubtitleRecognition=null;}const recognition=new Recognition();recognition.lang=$('#auto-subtitle-language').value;recognition.continuous=true;recognition.interimResults=false;recognition.maxAlternatives=1;recognition.onresult=event=>{for(let i=event.resultIndex;i<event.results.length;i++){const result=event.results[i];if(!result.isFinal)continue;const text=result[0]?.transcript?.trim();if(!text)continue;const start=Math.max(0,$('#video-editor-preview').currentTime||0),duration=Math.max(1.6,Math.min(5,text.split(/\s+/).length*.32));editorSubtitleCues.push({start,end:Math.min(editorDuration||start+duration,start+duration),text:text.slice(0,300)});editorSubtitleCues.sort((a,b)=>a.start-b.start);$('#video-editor-subtitles').value=formatSubtitleCues(editorSubtitleCues);updateSubtitlePreview();}};recognition.onerror=event=>message($('#auto-subtitle-status'),'Speech recognition: '+(event.error||'unavailable')+'. You can still import or type subtitles.',true);recognition.onend=()=>{$('#auto-subtitle-start').disabled=false;$('#auto-subtitle-stop').disabled=true;if(autoSubtitleRecognition===recognition)autoSubtitleRecognition=null;};try{recognition.start();autoSubtitleRecognition=recognition;$('#auto-subtitle-start').disabled=true;$('#auto-subtitle-stop').disabled=false;message($('#auto-subtitle-status'),'Listening… play the clip aloud or speak along near your microphone.');}catch(error){message($('#auto-subtitle-status'),error.message||'Could not start speech recognition.',true);}}
function stopAutoSubtitles(){if(autoSubtitleRecognition){try{autoSubtitleRecognition.stop();}catch{}autoSubtitleRecognition=null;}$('#auto-subtitle-start').disabled=false;$('#auto-subtitle-stop').disabled=true;message($('#auto-subtitle-status'),'Stopped. '+editorSubtitleCues.length+' subtitle cues captured.');}

function parseSubtitleTime(value){const m=value.trim().replace(',','.').match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\.(\d{1,3})$/);if(!m)return NaN;return Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3])+Number((m[4]+'00').slice(0,3))/1000;}
function parseSubtitleText(raw){const text=raw.replace(/\r/g,'').trim();if(!text)return[];const blocks=text.replace(/^WEBVTT[^\n]*\n/,'').split(/\n\s*\n/),cues=[];for(const block of blocks){const lines=block.split('\n').filter(Boolean),index=lines.findIndex(line=>line.includes('-->'));if(index<0)continue;const times=lines[index].split('-->').map(x=>x.trim().split(/\s+/)[0]),a=parseSubtitleTime(times[0]),b=parseSubtitleTime(times[1]),caption=lines.slice(index+1).join(' ').replace(/<[^>]*>/g,'').trim();if(Number.isFinite(a)&&Number.isFinite(b)&&b>a&&caption)cues.push({start:a,end:b,text:caption.slice(0,300)});}return cues.sort((a,b)=>a.start-b.start).slice(0,250);}
function formatSubtitleCues(cues){return cues.map(c=>{const stamp=s=>{const ms=Math.round(s*1000),h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),sec=Math.floor(ms%60000/1000),milli=ms%1000;return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(sec).padStart(2,'0')+'.'+String(milli).padStart(3,'0');};return stamp(c.start)+' --> '+stamp(c.end)+'\n'+c.text;}).join('\n\n');}
function currentSubtitleText(time){const cue=editorSubtitleCues.find(item=>time>=item.start&&time<=item.end);return cue?.text||'';}
function updateSubtitlePreview(){const video=$('#video-editor-preview'),overlay=$('#video-editor-caption-preview');if(!video||!overlay)return;const caption=currentSubtitleText(video.currentTime)||$('#video-editor-caption').value.trim();overlay.textContent=caption;overlay.hidden=!caption;}
function clearEditorAudio(){editorAudioFile=null;editorVoiceBlob=null;if(editorAudioUrl){URL.revokeObjectURL(editorAudioUrl);editorAudioUrl=null;}const preview=$('#video-editor-audio-preview');preview.pause();preview.removeAttribute('src');preview.hidden=true;$('#video-editor-audio-file').value='';}
function setEditorAudio(file){if(editorAudioUrl)URL.revokeObjectURL(editorAudioUrl);editorAudioFile=file;editorVoiceBlob=file;editorAudioUrl=file?URL.createObjectURL(file):null;const preview=$('#video-editor-audio-preview');preview.src=editorAudioUrl||'';preview.hidden=!file;if(file)preview.load();setVideoEditorStatus(file?'Audio added. It will be mixed with the original video sound when exporting.':'No extra audio selected.');}
function resetVideoEditor(){if(!editorSourceFile)return;$('#video-editor-start').value='0';$('#video-editor-end').value=editorDuration.toFixed(1);$('#video-editor-filter').value='none';$('#video-editor-caption').value='';$('#video-editor-subtitles').value='';$('#video-editor-subtitle-file').value='';editorSubtitleCues=[];clearEditorAudio();const video=$('#video-editor-preview');video.currentTime=0;applyVideoEditorPreview();setVideoEditorStatus('Edits reset. Original clip is ready.');}
function applyVideoEditorPreview(){const video=$('#video-editor-preview');if(video)video.style.filter=$('#video-editor-filter').value||'none';updateSubtitlePreview();}
function loadVideoEditor(file){const panel=$('#video-editor-panel');if(!file||!file.type.startsWith('video/')){panel.hidden=true;editorSourceFile=null;if(editorPreviewUrl){URL.revokeObjectURL(editorPreviewUrl);editorPreviewUrl=null;}return;}editorSourceFile=file;panel.hidden=false;if(editorPreviewUrl)URL.revokeObjectURL(editorPreviewUrl);editorPreviewUrl=URL.createObjectURL(file);const video=$('#video-editor-preview');video.src=editorPreviewUrl;video.style.filter='none';$('#video-editor-start').value='0';$('#video-editor-end').value='0';$('#video-editor-filter').value='none';$('#video-editor-caption').value='';$('#video-editor-caption-preview').hidden=true;clearEditorThumbnail();$('#video-editor-subtitles').value='';$('#video-editor-subtitle-file').value='';editorSubtitleCues=[];clearEditorAudio();setVideoEditorStatus('Loading video details…');video.onloadedmetadata=()=>{editorDuration=Number.isFinite(video.duration)?video.duration:0;$('#video-editor-start').max=String(editorDuration);$('#video-editor-end').max=String(editorDuration);$('#video-editor-end').value=editorDuration.toFixed(1);setVideoEditorStatus('Clip ready · '+editorDuration.toFixed(1)+' seconds.');};video.ontimeupdate=updateSubtitlePreview;video.onerror=()=>setVideoEditorStatus('This video could not be previewed in your browser.',true);}
async function startVoiceoverRecording(){if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){setVideoEditorStatus('Voice recording is not supported in this browser.',true);return;}try{editorVoiceStream=await navigator.mediaDevices.getUserMedia({audio:true});const type=['audio/webm;codecs=opus','audio/webm','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));editorVoiceRecorder=new MediaRecorder(editorVoiceStream,type?{mimeType:type}:undefined);editorVoiceChunks=[];editorVoiceRecorder.ondataavailable=e=>{if(e.data?.size)editorVoiceChunks.push(e.data);};editorVoiceRecorder.onstop=()=>{const blob=new Blob(editorVoiceChunks,{type:editorVoiceRecorder.mimeType||'audio/webm'});if(blob.size){const ext=blob.type.includes('mp4')?'m4a':'webm';setEditorAudio(new File([blob],'dilora-voiceover.'+ext,{type:blob.type}));}editorVoiceStream?.getTracks().forEach(t=>t.stop());editorVoiceStream=null;$('#video-editor-record-voice').disabled=false;$('#video-editor-stop-voice').disabled=true;};editorVoiceRecorder.start();$('#video-editor-record-voice').disabled=true;$('#video-editor-stop-voice').disabled=false;setVideoEditorStatus('Recording voiceover… tap Stop recording when finished.');}catch(error){editorVoiceStream?.getTracks().forEach(t=>t.stop());editorVoiceStream=null;setVideoEditorStatus(error.message||'Microphone permission was not granted.',true);}}
function stopVoiceoverRecording(){if(editorVoiceRecorder&&editorVoiceRecorder.state!=='inactive')editorVoiceRecorder.stop();}
async function exportEditedVideo(){
 const button=$('#video-editor-export'),source=editorSourceFile;if(!source)return;
 const start=Math.max(0,Number($('#video-editor-start').value)||0),end=Math.min(editorDuration,Number($('#video-editor-end').value)||editorDuration);
 if(end<=start||end-start<0.5){setVideoEditorStatus('End time must be at least 0.5 seconds after start time.',true);return;}
 if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream){setVideoEditorStatus('Video export is not supported by this browser. You can still publish the original clip.',true);return;}
 try{editorSubtitleCues=parseSubtitleText($('#video-editor-subtitles').value);if($('#video-editor-subtitles').value.trim()&&!editorSubtitleCues.length)throw new Error('Subtitle format is invalid. Use SRT/VTT time lines.');}catch(error){setVideoEditorStatus(error.message,true);return;}
 button.disabled=true;setVideoEditorStatus('Preparing your edited video…');
 let canvasStream=null,animation=0,recorder=null,video=null,sourceUrl=null,audioContext=null,voiceUrl=null,voiceElement=null;
 try{
  video=document.createElement('video');sourceUrl=URL.createObjectURL(source);video.src=sourceUrl;video.playsInline=true;video.preload='auto';
  await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(new Error('Could not read this video file.'));});
  if(!video.videoWidth||!video.videoHeight)throw new Error('Video dimensions are not available.');
  const scale=Math.min(1,1280/video.videoWidth,1280/video.videoHeight),canvas=document.createElement('canvas');canvas.width=Math.max(2,Math.round(video.videoWidth*scale));canvas.height=Math.max(2,Math.round(video.videoHeight*scale));
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas video rendering is unavailable.');
  canvasStream=canvas.captureStream(30);
  const AudioCtx=window.AudioContext||window.webkitAudioContext;
  if(!AudioCtx)throw new Error('Audio mixing is not supported by this browser.');audioContext=new AudioCtx();const destination=audioContext.createMediaStreamDestination(),original=audioContext.createMediaElementSource(video),originalGain=audioContext.createGain();original.connect(originalGain).connect(destination);originalGain.gain.value=Number($('#video-editor-original-volume').value)/100;if(editorAudioFile){voiceUrl=URL.createObjectURL(editorAudioFile);voiceElement=new Audio(voiceUrl);voiceElement.preload='auto';voiceElement.loop=!editorVoiceBlob;const voiceSource=audioContext.createMediaElementSource(voiceElement),voiceGain=audioContext.createGain();voiceSource.connect(voiceGain).connect(destination);voiceGain.gain.value=Number($('#video-editor-music-volume').value)/100;}destination.stream.getAudioTracks().forEach(track=>canvasStream.addTrack(track));await audioContext.resume();
  const filter=$('#video-editor-filter').value||'none',manualCaption=$('#video-editor-caption').value.trim(),candidates=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm','video/mp4'],mimeType=candidates.find(type=>MediaRecorder.isTypeSupported(type));if(!mimeType)throw new Error('This browser has no supported video export format.');
  const chunks=[];recorder=new MediaRecorder(canvasStream,{mimeType,videoBitsPerSecond:2500000,audioBitsPerSecond:128000});const stopped=new Promise((resolve,reject)=>{recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};recorder.onerror=()=>reject(new Error('Video rendering failed.'));recorder.onstop=resolve;});
  const draw=()=>{ctx.save();ctx.filter=filter;ctx.drawImage(video,0,0,canvas.width,canvas.height);ctx.restore();const caption=currentSubtitleText(video.currentTime)||manualCaption;if(caption){const fontSize=Math.max(18,Math.round(canvas.width*.035)),pad=16,maxWidth=canvas.width-pad*2;ctx.font='700 '+fontSize+'px system-ui';const words=caption.split(/\s+/),lines=[];let line='';for(const word of words){const test=line?line+' '+word:word;if(ctx.measureText(test).width>maxWidth&&line){lines.push(line);line=word;}else line=test;}if(line)lines.push(line);const shown=lines.slice(0,3),height=shown.length*(fontSize+5)+pad;ctx.fillStyle='rgba(0,0,0,.68)';ctx.fillRect(pad,canvas.height-height-pad,canvas.width-pad*2,height);ctx.fillStyle='#fff';ctx.textAlign='center';ctx.textBaseline='middle';shown.forEach((row,i)=>ctx.fillText(row,canvas.width/2,canvas.height-height-pad/2+fontSize/2+i*(fontSize+5),maxWidth));}if(video.currentTime>=end||video.ended){if(recorder.state!=='inactive')recorder.stop();return;}animation=requestAnimationFrame(draw);};
  if(start>0.05)await new Promise((resolve,reject)=>{video.onseeked=resolve;video.onerror=()=>reject(new Error('Could not seek to the selected start time.'));video.currentTime=start;});
  recorder.start(250);await video.play();if(voiceElement){voiceElement.currentTime=0;await voiceElement.play();}draw();setVideoEditorStatus('Rendering video, subtitles and audio… keep this page open until export finishes.');await stopped;
  const blob=new Blob(chunks,{type:recorder.mimeType||mimeType});if(!blob.size)throw new Error('The edited video export was empty.');
  const outputType=blob.type||mimeType,ext=outputType.includes('mp4')?'mp4':'webm',output=new File([blob],'dilora-edited-'+Date.now()+'.'+ext,{type:outputType,lastModified:Date.now()});
  selectedFile=output;editorSourceFile=output;editorDuration=end-start;if(editorPreviewUrl)URL.revokeObjectURL(editorPreviewUrl);editorPreviewUrl=URL.createObjectURL(output);
  const preview=$('#video-editor-preview');preview.src=editorPreviewUrl;$('#video-editor-start').value='0';$('#video-editor-end').value=editorDuration.toFixed(1);$('#video-editor-filter').value='none';$('#video-editor-caption').value='';$('#video-editor-subtitles').value='';$('#video-editor-subtitle-file').value='';editorSubtitleCues=[];clearEditorAudio();$('#video-editor-caption-preview').hidden=true;preview.style.filter='none';$('#media-preview').innerHTML='';$('#media-preview').hidden=true;
  setVideoEditorStatus('Edited video is ready. Subtitles, filters and selected audio have been applied. Share post to publish it.');
 }catch(error){if(recorder&&recorder.state!=='inactive')try{recorder.stop();}catch{}setVideoEditorStatus(error.message||'Could not export this video.',true);}
 finally{if(animation)cancelAnimationFrame(animation);canvasStream?.getTracks().forEach(track=>track.stop());if(voiceElement){voiceElement.pause();voiceElement.removeAttribute('src');}if(voiceUrl)URL.revokeObjectURL(voiceUrl);if(audioContext)audioContext.close().catch(()=>{});if(video){video.pause();video.removeAttribute('src');video.load();}if(sourceUrl)URL.revokeObjectURL(sourceUrl);button.disabled=false;}
}

function videoUploadMime(file){const ext=(file.name.split('.').pop()||'').toLowerCase();return file.type==='video/x-m4v'||(!file.type&&ext==='m4v')?'video/mp4':file.type||({mp4:'video/mp4',mov:'video/quicktime',webm:'video/webm'}[ext])||'';}
function uploadStage(node,stage){if(node)message(node,stage);}
async function uploadLargeVideo(file,path,contentType=videoUploadMime(file),statusNode=null){
 const {data:{session},error:sessionError}=await supabase.auth.getSession();
 if(sessionError||!session?.access_token)throw sessionError||new Error('Please sign in again before uploading.');
 uploadStage(statusNode,'Uploading video to storage… Please keep this page open.');
 const token=session.access_token;
 await new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  const url='https://trxwzrdwessbcqfujswm.supabase.co/storage/v1/object/post-media/'+path.split('/').map(encodeURIComponent).join('/');
  xhr.open('POST',url,true);
  xhr.setRequestHeader('Authorization','Bearer '+token);
  xhr.setRequestHeader('apikey','sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa');
  xhr.setRequestHeader('Content-Type',contentType);
  xhr.setRequestHeader('Cache-Control','max-age=3600');
  xhr.setRequestHeader('x-upsert','false');
  xhr.upload.onprogress=e=>{if(e.lengthComputable)uploadStage(statusNode,'Uploading video… '+Math.round(e.loaded/e.total*100)+'%');};
  xhr.onload=()=>{if(xhr.status>=200&&xhr.status<300){resolve();return;}let detail='';try{const data=JSON.parse(xhr.responseText);detail=data.message||data.error||'';}catch{}reject(new Error(detail||'Video upload failed (HTTP '+xhr.status+'). Please try again.'));};
  xhr.onerror=()=>reject(new Error('Network interrupted. Please try uploading again.'));
  xhr.onabort=()=>reject(new Error('Upload was interrupted.'));
  xhr.ontimeout=()=>reject(new Error('Upload timed out. Please try again.'));
  xhr.timeout=180000;
  xhr.send(file);
 });
 uploadStage(statusNode,'Video uploaded. Preparing to publish…');
}

function previewPostDraft(){
 const panel=$('#post-preview-panel'),content=$('#post-preview-content');
 content.replaceChildren();
 const caption=$('#post-content').value.trim();
 if(caption){const p=document.createElement('p');p.textContent=caption;content.appendChild(p);}
 if(selectedFile){
  if(postDraftPreviewUrl)URL.revokeObjectURL(postDraftPreviewUrl);
  postDraftPreviewUrl=URL.createObjectURL(selectedFile);
  const media=selectedFile.type.startsWith('video/')?document.createElement('video'):document.createElement('img');
  media.src=postDraftPreviewUrl;
  if(media instanceof HTMLVideoElement){media.controls=true;media.playsInline=true;media.muted=true;}
  else media.alt='Post image preview';
  content.appendChild(media);
 }
 if(!caption&&!selectedFile){message($('#post-status'),'Write something or select a photo/video first.',true);return;}
 panel.hidden=false;panel.scrollIntoView({behavior:'smooth',block:'nearest'});
}
function closePostPreview(){
 $('#post-preview-panel').hidden=true;
 $('#post-content').focus();
}
async function publishPost(event){
  event.preventDefault();
  const text=$('#post-content').value.trim();
  const file=selectedFile;
  if(!text&&!file){message($('#post-status'),'Please write something or choose a photo/video.',true);return;}
  const button=$('#publish-post');const uploadedPaths=[];let postSaved=false;button.disabled=true;message($('#post-status'),'Sharing your post…');
  try{
    let mediaUrl=null,mediaType=null;
    if(file){
      const mime=file.type.startsWith('image/')?file.type:videoUploadMime(file);
      const allowed=['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'];
      if(!allowed.includes(mime)) throw new Error('This photo/video format is not supported.');
      if(file.size>50*1024*1024) throw new Error('File size must be 50 MB or less.');
      const extension=(file.name.split('.').pop()||'file').toLowerCase().replace(/[^a-z0-9]/g,'');
      const path=currentUser.id+'/'+crypto.randomUUID()+'.'+extension;
      if(mime.startsWith('video/')){await uploadLargeVideo(file,path,mime,$('#post-status'));}else{const {error:uploadError}=await supabase.storage.from('post-media').upload(path,file,{contentType:mime,upsert:false});if(uploadError)throw uploadError;}
      uploadedPaths.push(path);
      const {data}=supabase.storage.from('post-media').getPublicUrl(path);
      mediaUrl=data.publicUrl;mediaType=file.type.startsWith('video/')?'video':'image';
    }
    const thumbnail=file?.type.startsWith('video/')?await uploadVideoThumbnail():null;if(thumbnail)uploadedPaths.push(thumbnail.path);const thumbnailUrl=thumbnail?.url||null;
    const {error}=await supabase.from('posts').insert({user_id:currentUser.id,content:text,media_url:mediaUrl,media_type:mediaType,thumbnail_url:thumbnailUrl});
    if(error) throw error;postSaved=true;
    $('#post-content').value='';$('#post-media').value='';selectedFile=null;editorSourceFile=null;editorThumbnailBlob=null;if(editorThumbnailUrl){URL.revokeObjectURL(editorThumbnailUrl);editorThumbnailUrl=null;}$('#thumbnail-preview-wrap').hidden=true;$('#media-preview').hidden=true;$('#media-preview').innerHTML='';$('#video-editor-panel').hidden=true;
    message($('#post-status'),'Your post is live on DILORA LIVE!');
    await loadFeed();await loadFeed('#my-posts',true);
  }catch(error){if(!postSaved&&uploadedPaths.length){try{await supabase.storage.from('post-media').remove(uploadedPaths);}catch(cleanupError){}}message($('#post-status'),error.message||'Post share nahi hui.',true);}
  finally{button.disabled=false;}
}
async function sharePost(button){
  const text=button.dataset.shareText||'See this post on DILORA LIVE';
  const url=button.dataset.shareUrl||location.href;
  const payload={title:'DILORA LIVE',text,url};
  try{
    if(typeof navigator.share==='function'){
      await navigator.share(payload);
      message(status,'Post shared successfully.');
      return;
    }
  }catch(error){
    if(error?.name==='AbortError') return;
  }
  const copyText=text+' '+url;
  try{
    if(navigator.clipboard?.writeText && window.isSecureContext){
      await navigator.clipboard.writeText(copyText);
    }else{
      const field=document.createElement('textarea');
      field.value=copyText;field.setAttribute('readonly','');
      field.style.position='fixed';field.style.opacity='0';
      document.body.appendChild(field);field.select();
      const copied=document.execCommand('copy');field.remove();
      if(!copied) throw new Error('Copy is not available in this browser.');
    }
    message(status,'Post link copied. Ab aap ise WhatsApp ya kisi bhi app mein share kar sakte hain.');
  }catch(error){
    message(status,'Share nahi ho paya. Is link ko copy karein: '+url,true);
  }
}
async function handleFeedClick(event){
  const commentButton=event.target.closest('[data-open-comments]'); if(commentButton){commentButton.closest('.feed-post')?.querySelector('.comment-form input')?.focus();return;}\n  const shareButton=event.target.closest('[data-share]');
  const bookmarkButton=event.target.closest('[data-bookmark]');
  const likeButton=event.target.closest('[data-like]');
  const followButton=event.target.closest('[data-follow]');
  const remixButton=event.target.closest('[data-remix]');
  if(shareButton){await sharePost(shareButton);return;}
  if(event.target.closest('[data-follow-request-action]')){await handleFollowRequestAction(event);return;}
  if(remixButton){const cacheId=remixButton.closest('#my-posts')?'my-posts':'feed-list';const post=(feedPostCache.get(cacheId)||postsCache).find(item=>item.id===remixButton.dataset.remix);if(!post)return;const caption=window.prompt('Add your own thoughts to this remix:');if(caption===null)return;if(!caption.trim()){message(status,'Write something to add to your remix.',true);return;}remixButton.disabled=true;try{const {error}=await supabase.from('posts').insert({user_id:currentUser.id,content:caption.trim(),media_url:null,media_type:null,remix_of:post.id});if(error)throw error;message(status,'Your remix has been shared!');await loadFeed();await loadFeed('#my-posts',true);}catch(error){message(status,error.message||'Remix could not be shared.',true);}finally{remixButton.disabled=false;}return;}
  if(bookmarkButton){const postId=bookmarkButton.dataset.bookmark;bookmarkButton.disabled=true;const isSaved=bookmarkedPostIds.has(postId);const result=isSaved?await supabase.from('post_bookmarks').delete().eq('user_id',currentUser.id).eq('post_id',postId):await supabase.from('post_bookmarks').insert({user_id:currentUser.id,post_id:postId});if(result.error){message(status,result.error.message,true);bookmarkButton.disabled=false;}else{message(status,isSaved?'Post removed from Saved Posts.':'Post saved for later.');if(!$('#view-saved').hidden)await loadFeed('#saved-posts',false,true);else await loadFeed(bookmarkButton.closest('#my-posts')?'#my-posts':'#feed-list',bookmarkButton.closest('#my-posts')!==null); }return;}
  const friendButton=event.target.closest('[data-friend-action]');
  if(friendButton){const action=friendButton.dataset.friendAction;if(action==='open'){showView('friends');return;}await handleFriendAction(action,friendButton.dataset.friendRequest||null,friendButton.dataset.friendUser);return;}
  const safetyButton=event.target.closest('[data-safety-action]');
  if(safetyButton){await applySafetyAction(safetyButton.dataset.safetyUser,safetyButton.dataset.safetyAction);return;}
  const reportPost=event.target.closest('[data-report-post]');
  const reportProfile=event.target.closest('[data-report-profile]');
  if(reportPost){openReportModal('post',reportPost.dataset.reportPost);return;}
  if(reportProfile){openReportModal('profile',reportProfile.dataset.reportProfile);return;}
  if(likeButton){
    const postId=likeButton.dataset.like;
    const existing=likeButton.classList.contains('is-liked');
    const countNode=likeButton.querySelector('span');
    const previousCount=Number(countNode?.textContent||0);
    likeButton.disabled=true;
    likeButton.classList.toggle('is-liked',!existing);
    if(likeButton.firstChild)likeButton.firstChild.textContent=!existing?'♥ ':'♡ ';
    if(countNode)countNode.textContent=String(Math.max(0,previousCount+(existing?-1:1)));
    const result=existing?await supabase.from('post_likes').delete().eq('post_id',postId).eq('user_id',currentUser.id):await supabase.from('post_likes').insert({post_id:postId,user_id:currentUser.id});
    if(result.error){
      likeButton.classList.toggle('is-liked',existing);
      if(likeButton.firstChild)likeButton.firstChild.textContent=existing?'♥ ':'♡ ';
      if(countNode)countNode.textContent=String(previousCount);
      message(status,result.error.message,true);
    }
    likeButton.disabled=false;
  }
  if(followButton){
    const id=followButton.dataset.follow;followButton.disabled=true;
    const wasFollowing=followingIds.has(id);
    if(followRequestPendingIds.has(id)){
      const cancelled=await supabase.rpc('cancel_follow_request',{p_recipient:id});
      if(cancelled.error){message(status,cancelled.error.message,true);followButton.disabled=false;return;}
      message(status,'Follow request cancelled.');await loadFollowRequests();if(!$('#view-discover').hidden)await runCreatorSearch($('#discover-search-input').value);else await loadFeed(followButton.closest('#my-posts')?'#my-posts':'#feed-list',followButton.closest('#my-posts')!==null);return;
    }
    if(!wasFollowing){
      const request=await supabase.rpc('request_to_follow',{p_recipient:id});
      if(request.error){message(status,request.error.message,true);followButton.disabled=false;return;}
      message(status,request.data==='requested'?'Follow request sent.':'Now following.');
      await loadFollowing();await loadFollowRequests();
      if(!$('#view-discover').hidden)await runCreatorSearch($('#discover-search-input').value);else await loadFeed();
      return;
    }
    const result=wasFollowing
      ?await supabase.from('follows').delete().eq('follower_id',currentUser.id).eq('following_id',id)
      :await supabase.from('follows').insert({follower_id:currentUser.id,following_id:id});
    if(result.error){message(status,result.error.message,true);followButton.disabled=false;}
    else{
      await loadFollowing();
      if(!$('#view-discover').hidden) await runCreatorSearch($('#discover-search-input').value);
      else await loadFeed();
      if(!$('#view-profile').hidden) await loadProfileStats();
    }
  }
}
async function handleComment(event){
  const form=event.target.closest('[data-comment]');if(!form)return;
  event.preventDefault();
  const input=form.elements.comment;const content=input.value.trim();if(!content)return;
  const submit=form.querySelector('button[type="submit"]');if(submit)submit.disabled=true;
  const {error}=await supabase.from('comments').insert({post_id:form.dataset.comment,user_id:currentUser.id,content});
  if(error){message(status,error.message,true);}
  else{
    input.value='';
    const article=form.closest('.feed-post');
    const commentsBox=article?.querySelector('.post-comments');
    if(commentsBox){
      const line=document.createElement('div');line.className='comment-line';
      const author=document.createElement('b');author.textContent='You';
      line.append(author,document.createTextNode(' '+content));commentsBox.appendChild(line);
      while(commentsBox.children.length>3)commentsBox.firstElementChild.remove();
    }
    const countNode=article?.querySelector('.post-action-static');
    if(countNode){const match=countNode.textContent.match(/(\d+)/);const count=Number(match?.[1]||0)+1;countNode.textContent='▢ '+count+' Comments';}
  }
  if(submit)submit.disabled=false;
}
async function loadFriendData(){
  const {data,error}=await supabase.from('friend_requests').select('id,requester_id,recipient_id,status,created_at,responded_at').or('requester_id.eq.'+currentUser.id+',recipient_id.eq.'+currentUser.id).order('created_at',{ascending:false}).limit(500);
  if(error)throw error;
  friendRequests=data||[];
  friendRequestMap=new Map();
  friendIds=new Set();
  friendRequests.forEach(row=>{
    const other=row.requester_id===currentUser.id?row.recipient_id:row.requester_id;
    const mine=row.requester_id===currentUser.id;
    if(row.status==='accepted')friendIds.add(other);
    if(row.status==='pending')friendRequestMap.set(other,{id:row.id,status:mine?'outgoing':'incoming',mine});
  });
}
async function loadFollowRequests(){
 const {data,error}=await supabase.from('follow_requests').select('id,requester_id,created_at').eq('recipient_id',currentUser.id).eq('status','pending').order('created_at',{ascending:false}).limit(100);
 if(error)throw error;
 const ids=(data||[]).map(row=>row.requester_id);let profiles=[];
 if(ids.length){const result=await supabase.from('profiles').select('id,full_name,username').in('id',ids);if(result.error)throw result.error;profiles=result.data||[];}
 const byId=new Map(profiles.map(p=>[p.id,p]));
 followRequestsIncoming=(data||[]).map(row=>({...row,...(byId.get(row.requester_id)||{})}));
 const sent=await supabase.from('follow_requests').select('recipient_id').eq('requester_id',currentUser.id).eq('status','pending');
 if(sent.error)throw sent.error;
 followRequestPendingIds=new Set((sent.data||[]).map(row=>row.recipient_id));
}
async function handleFollowRequestAction(event){
 const button=event.target.closest('[data-follow-request-action]');if(!button)return;
 button.disabled=true;
 const result=await supabase.rpc('respond_to_follow_request',{p_request:button.dataset.followRequestId,p_accept:button.dataset.followRequestAction==='accept'});
 if(result.error){message($('#friends-status'),result.error.message,true);button.disabled=false;return;}
 message($('#friends-status'),result.data==='accepted'?'Follow request approved.':'Follow request declined.');
 await loadFollowRequests();await loadFollowing();await loadFriendsCenter();
 if(!$('#view-discover').hidden)await runCreatorSearch($('#discover-search-input').value);
}
async function loadFriendsCenter(){
  await loadFollowRequests();
  await loadFollowers();
  const incoming=friendRequests.filter(r=>r.status==='pending'&&r.recipient_id===currentUser.id);
  const outgoing=friendRequests.filter(r=>r.status==='pending'&&r.requester_id===currentUser.id);
  const accepted=friendRequests.filter(r=>r.status==='accepted');
  const ids=[...new Set(friendRequests.map(r=>r.requester_id===currentUser.id?r.recipient_id:r.requester_id))];
  let profiles=[];
  if(ids.length){const {data,error}=await supabase.from('profiles').select('id,full_name,username').in('id',ids);if(error){message($('#friends-status'),error.message,true);return;}profiles=data||[];}
  const map=new Map(profiles.map(p=>[p.id,p]));
  const render=(rows,mode)=>rows.length?rows.map(r=>{
    const id=r.requester_id===currentUser.id?r.recipient_id:r.requester_id;
    const p=map.get(id)||{full_name:'DILORA Member',username:'member'};
    const actions=mode==='incoming'?'<button class="button button-small" data-friend-action="accept" data-friend-request="'+r.id+'">Accept</button><button class="post-action" data-friend-action="reject" data-friend-request="'+r.id+'">Decline</button>':mode==='outgoing'?'<button class="post-action" data-friend-action="cancel" data-friend-request="'+r.id+'">Cancel request</button>':'<button class="post-action" data-friend-action="remove" data-friend-request="'+r.id+'">Remove friend</button>';
    return '<div class="friend-row"><div class="profile-avatar small">'+escapeHTML(initials(p.full_name))+'</div><div class="friend-person"><b>'+escapeHTML(p.full_name)+'</b><small>@'+escapeHTML(p.username)+'</small></div><div class="friend-actions">'+actions+'</div></div>';
  }).join(''):'<div class="empty-state">'+(mode==='incoming'?'No new friend requests.':mode==='outgoing'?'You have no pending sent requests.':'You have not added any friends yet.')+'</div>';
  $('#friend-requests-incoming').innerHTML=render(incoming,'incoming');
  $('#friend-requests-outgoing').innerHTML=render(outgoing,'outgoing');
  $('#friends-list').innerHTML=render(accepted,'friends');
  $('#follow-requests-incoming').innerHTML=followRequestsIncoming.length?followRequestsIncoming.map(r=>'<div class="friend-row"><div class="friend-person"><b>'+escapeHTML(r.full_name||'DILORA Member')+'</b><small>@'+escapeHTML(r.username||'member')+'</small></div><div class="friend-actions"><button class="button button-small" data-follow-request-action="accept" data-follow-request-id="'+r.id+'">Approve</button><button class="post-action" data-follow-request-action="reject" data-follow-request-id="'+r.id+'">Decline</button></div></div>').join(''):'<div class="empty-state">No pending follow requests.</div>';
  $('#friends-summary').innerHTML='<div><b>'+friendIds.size+'</b><small>Friends</small></div><div><b>'+incoming.length+'</b><small>Requests received</small></div><div><b>'+outgoing.length+'</b><small>Requests sent</small></div>';
  const badge=$('#friend-request-badge');badge.textContent=String(incoming.length);badge.hidden=!incoming.length;
}
async function handleFriendAction(action,requestId,userId){
  const status=$('#friends-status');
  if(action==='send'){
    if(blockedUserIds.has(userId)){message(status,'You cannot send a request to this account because one of you has blocked the other.',true);return;}
    const {error}=await supabase.from('friend_requests').insert({requester_id:currentUser.id,recipient_id:userId,status:'pending'});
    if(error)message(status,error.code==='23505'?'A request is already pending.':error.message,true);
    else message(status,'Friend request sent.');
  }else if(action==='accept'||action==='reject'){
    const {error}=await supabase.from('friend_requests').update({status:action==='accept'?'accepted':'rejected',responded_at:new Date().toISOString()}).eq('id',requestId).eq('recipient_id',currentUser.id).eq('status','pending');
    if(error)message(status,error.message,true);else message(status,action==='accept'?'Friend request accepted.':'Friend request declined.');
  }else if(action==='cancel'){
    const {error}=await supabase.from('friend_requests').delete().eq('id',requestId).eq('requester_id',currentUser.id).eq('status','pending');
    if(error)message(status,error.message,true);else message(status,'Friend request cancelled.');
  }else if(action==='remove'){
    const {error}=await supabase.from('friend_requests').delete().eq('id',requestId).eq('status','accepted');
    if(error)message(status,error.message,true);else message(status,'Friend removed.');
  }
  await loadFriendData();
  await loadFriendsCenter();
  if(!$('#view-discover').hidden)await runCreatorSearch($('#discover-search-input').value);
}
async function runCreatorSearch(term){
  const container=$('#creator-results');
  const raw=(term||'').trim().replace(/^@/,'').slice(0,60);
  const value=raw.replace(/[%_\\\\]/g,'');
  const requestId=++discoverRequestId;
  container.innerHTML='<div class="empty-state">Finding creators…</div>';
  const {data,error}=await supabase.rpc('get_creator_discovery',{
    p_search:value||null,
    p_sort:discoverSort,
    p_limit:50
  });
  if(requestId!==discoverRequestId)return;
  if(error){container.innerHTML='<div class="empty-state">Creator search failed: '+escapeHTML(error.message)+'</div>';return;}
  const people=(data||[]).filter(person=>!blockedUserIds.has(person.creator_id)&&!mutedUserIds.has(person.creator_id));
  if(!people.length){container.innerHTML='<div class="empty-state">No creators found. Try another name or username.</div>';return;}
  container.innerHTML=people.map(person=>{
    const following=followingIds.has(person.creator_id)||person.is_following;
    const followPending=followRequestPendingIds.has(person.creator_id);
    const friendState=friendRequestMap.get(person.creator_id);
    const friendLabel=friendIds.has(person.creator_id)?'Friends':friendState?.status==='incoming'?'Respond':friendState?.status==='outgoing'?'Request sent':'Add Friend';
    const friendAction=friendState?.status==='incoming'?'open':friendState?.status==='outgoing'?'cancel':'send';
    return '<div class="creator-result"><div class="profile-avatar">'+escapeHTML(initials(person.full_name))+'</div><div class="creator-result-info"><b>'+escapeHTML(person.full_name||'DILORA Member')+'</b><small>@'+escapeHTML(person.username||'member')+'</small>'+(person.bio?'<p class="creator-bio">'+escapeHTML(person.bio)+'</p>':'')+(person.location?'<small class="creator-location">⌖ '+escapeHTML(person.location)+'</small>':'')+'<small class="creator-followers">'+Number(person.followers_count||0).toLocaleString()+' followers</small></div><button class="follow-button '+(following?'following':'')+'" data-follow="'+person.creator_id+'">'+(following?'Following':followPending?'Cancel Request':person.is_private?'Request to Follow':'Follow')+'</button><button class="friend-request-button" type="button" data-friend-action="'+friendAction+'" data-friend-user="'+person.creator_id+'" data-friend-request="'+(friendState?.id||'')+'" '+(friendIds.has(person.creator_id)?'disabled':'')+'>'+friendLabel+'</button><button class="post-action" type="button" data-safety-action="mute" data-safety-user="'+person.creator_id+'">Mute</button><button class="post-action" type="button" data-safety-action="block" data-safety-user="'+person.creator_id+'">Block</button><button class="post-action" type="button" data-report-profile="'+person.creator_id+'">⚑ Report</button></div>';
  }).join('');
}


async function loadContentPlanner(){
  const drafts=$('#planner-drafts'),scheduled=$('#planner-scheduled');
  drafts.innerHTML='<div class="empty-state">Loading drafts…</div>';scheduled.innerHTML='<div class="empty-state">Loading scheduled posts…</div>';
  const {data,error}=await supabase.from('creator_content_plans').select('id,content,status,scheduled_at,created_at').eq('user_id',currentUser.id).order('scheduled_at',{ascending:true,nullsFirst:true}).order('created_at',{ascending:false}).limit(200);
  if(error){drafts.innerHTML='<div class="empty-state">Could not load planner: '+escapeHTML(error.message)+'</div>';scheduled.innerHTML='';return;}
  const rows=data||[],render=(item)=>'<article class="planner-item"><p>'+escapeHTML(item.content)+'</p><small>'+(item.status==='scheduled'?'Scheduled: '+new Date(item.scheduled_at).toLocaleString():'Saved: '+new Date(item.created_at).toLocaleString())+'</small><div class="planner-item-actions"><button type="button" class="post-action" data-plan-action="edit" data-plan-id="'+item.id+'">Edit</button><button type="button" class="post-action" data-plan-action="publish" data-plan-id="'+item.id+'">Publish now</button><button type="button" class="post-action" data-plan-action="delete" data-plan-id="'+item.id+'">Delete</button></div></article>';
  const draftRows=rows.filter(x=>x.status==='draft'),scheduledRows=rows.filter(x=>x.status==='scheduled');
  drafts.innerHTML=draftRows.length?draftRows.map(render).join(''):'<div class="empty-state">No drafts yet. Save an idea above.</div>';
  scheduled.innerHTML=scheduledRows.length?scheduledRows.map(render).join(''):'<div class="empty-state">No scheduled posts yet.</div>';
}
function resetPlannerForm(){plannerEditingId=null;$('#planner-content').value='';$('#planner-schedule-at').value='';$('#planner-cancel-edit').hidden=true;}
async function saveContentPlan(mode){
  const content=$('#planner-content').value.trim(),dateValue=$('#planner-schedule-at').value;
  if(!content){message($('#planner-status'),'Please write your post first.',true);return;}
  let scheduledAt=null;
  if(mode==='scheduled'){
    if(!dateValue){message($('#planner-status'),'Choose a date and time to schedule this post.',true);return;}
    scheduledAt=new Date(dateValue);
    if(Number.isNaN(scheduledAt.getTime())||scheduledAt.getTime()<=Date.now()){message($('#planner-status'),'Choose a future date and time.',true);return;}
  }
  const payload={user_id:currentUser.id,content,status:mode,scheduled_at:scheduledAt?scheduledAt.toISOString():null,updated_at:new Date().toISOString()};
  const button=mode==='draft'?$('#planner-save-draft'):$('#planner-schedule');button.disabled=true;
  try{
    const result=plannerEditingId?await supabase.from('creator_content_plans').update(payload).eq('id',plannerEditingId).eq('user_id',currentUser.id):await supabase.from('creator_content_plans').insert(payload);
    if(result.error)throw result.error;
    message($('#planner-status'),mode==='draft'?'Draft saved.':'Post added to your schedule.');resetPlannerForm();await loadContentPlanner();
  }catch(error){message($('#planner-status'),error.message||'Could not save this post.',true);}
  finally{button.disabled=false;}
}
async function handlePlannerAction(event){
  const button=event.target.closest('[data-plan-action]');if(!button)return;
  const id=button.dataset.planId,action=button.dataset.planAction;button.disabled=true;
  try{
    const {data,error}=await supabase.from('creator_content_plans').select('id,content,status,scheduled_at').eq('id',id).eq('user_id',currentUser.id).single();if(error)throw error;
    if(action==='edit'){plannerEditingId=id;$('#planner-content').value=data.content;$('#planner-schedule-at').value=data.scheduled_at?new Date(new Date(data.scheduled_at).getTime()-new Date(data.scheduled_at).getTimezoneOffset()*60000).toISOString().slice(0,16):'';$('#planner-cancel-edit').hidden=false;$('#planner-content').focus();message($('#planner-status'),'Editing selected item. Save draft or schedule to update it.');return;}
    if(action==='delete'){const removed=await supabase.from('creator_content_plans').delete().eq('id',id).eq('user_id',currentUser.id);if(removed.error)throw removed.error;if(plannerEditingId===id)resetPlannerForm();}
    if(action==='publish'){
      const published=await supabase.from('posts').insert({user_id:currentUser.id,content:data.content,media_url:null,media_type:null});if(published.error)throw published.error;
      const removed=await supabase.from('creator_content_plans').delete().eq('id',id).eq('user_id',currentUser.id);if(removed.error)throw removed.error;
      message($('#planner-status'),'Post published to your feed.');await loadFeed();await loadFeed('#my-posts',true);
    }
    await loadContentPlanner();
  }catch(error){message($('#planner-status'),error.message||'Planner action failed.',true);}
  finally{button.disabled=false;}
}



async function loadAcademyHub(){
 const coursesBox=$('#academy-courses'),missionsBox=$('#creator-missions'),badgesBox=$('#creator-achievements');
 if(!coursesBox)return;
 coursesBox.innerHTML='<div class="empty-state">Loading learning paths…</div>';
 try{
  const [courseRes,lessonRes,progressRes,missionRes,missionProgressRes,achievementRes,earnedRes]=await Promise.all([
   supabase.from('creator_academy_courses').select('id,title,description,level,category,sort_order').eq('is_published',true).order('sort_order'),
   supabase.from('creator_academy_lessons').select('id,course_id,title,content,sort_order,estimated_minutes').order('sort_order'),
   supabase.from('creator_learning_progress').select('lesson_id,completed_at').eq('user_id',currentUser.id),
   supabase.from('creator_missions').select('id,mission_key,title,description,event_key,target_count,points').eq('is_active',true),
   supabase.from('creator_mission_progress').select('mission_id,progress_count,completed_at').eq('user_id',currentUser.id),
   supabase.from('creator_achievements').select('id,achievement_key,title,description,icon,points,criteria_key,threshold').eq('is_active',true),
   supabase.from('creator_user_achievements').select('achievement_id,awarded_at').eq('user_id',currentUser.id)
  ]);
  for(const x of [courseRes,lessonRes,progressRes,missionRes,missionProgressRes,achievementRes,earnedRes])if(x.error)throw x.error;
  const courses=courseRes.data||[],lessons=lessonRes.data||[],done=new Set((progressRes.data||[]).map(x=>x.lesson_id)),missionMap=new Map((missionProgressRes.data||[]).map(x=>[x.mission_id,x])),earned=new Map((earnedRes.data||[]).map(x=>[x.achievement_id,x]));
  const total=lessons.length,completed=done.size,points=[...(earnedRes.data||[])].reduce((sum,x)=>{const a=(achievementRes.data||[]).find(y=>y.id===x.achievement_id);return sum+Number(a?.points||0);},0),missionDone=(missionProgressRes.data||[]).filter(x=>x.completed_at).length;
  $('#academy-overview').innerHTML='<div class="studio-stat"><b>'+completed+'/'+total+'</b><small>Lessons completed</small></div><div class="studio-stat"><b>'+points+'</b><small>Achievement points</small></div><div class="studio-stat"><b>'+missionDone+'/'+(missionRes.data||[]).length+'</b><small>Missions completed</small></div>';
  coursesBox.innerHTML=courses.map(course=>{
   const list=lessons.filter(l=>l.course_id===course.id),finished=list.filter(l=>done.has(l.id)).length;
   return '<section class="academy-course"><div class="academy-course-head"><div><span class="academy-tag">'+escapeHTML(course.level)+' · '+escapeHTML(course.category)+'</span><h4>'+escapeHTML(course.title)+'</h4><p>'+escapeHTML(course.description)+'</p></div><strong>'+finished+'/'+list.length+'</strong></div><div class="academy-progress"><span style="width:'+(list.length?Math.round(finished/list.length*100):0)+'%"></span></div><div class="academy-lessons">'+list.map(l=>'<article class="academy-lesson"><div><b>'+escapeHTML(l.title)+'</b><small>'+Number(l.estimated_minutes)+' min</small><p>'+escapeHTML(l.content)+'</p></div><button type="button" class="button button-small" data-academy-complete="'+l.id+'" '+(done.has(l.id)?'disabled':'')+'>'+(done.has(l.id)?'Completed ✓':'Mark complete')+'</button></article>').join('')+'</div></section>';
  }).join('')||'<div class="empty-state">Academy lessons will appear here soon.</div>';
  missionsBox.innerHTML=(missionRes.data||[]).map(m=>{const p=missionMap.get(m.id),count=Math.min(Number(p?.progress_count||0),Number(m.target_count));return '<article class="growth-item"><b>'+escapeHTML(m.title)+'</b><p>'+escapeHTML(m.description)+'</p><div class="academy-progress"><span style="width:'+Math.round(count/Number(m.target_count)*100)+'%"></span></div><small>'+count+'/'+m.target_count+' · '+m.points+' recognition points</small><div class="growth-actions">'+(p?.completed_at?'<span class="growth-joined">Completed ✓</span>':'<span class="academy-tag">In progress</span>')+'</div></article>';}).join('')||'<div class="empty-state">No active missions.</div>';
  badgesBox.innerHTML=(achievementRes.data||[]).map(a=>{const has=earned.has(a.id);return '<article class="academy-badge '+(has?'earned':'locked')+'"><span>'+escapeHTML(a.icon)+'</span><div><b>'+escapeHTML(a.title)+'</b><p>'+escapeHTML(a.description)+'</p><small>'+(has?'Unlocked '+new Date(earned.get(a.id).awarded_at).toLocaleDateString():('Goal: '+a.threshold+' '+(a.criteria_key==='lessons_completed'?'lessons':'challenges')))+' · '+a.points+' points</small></div></article>';}).join('')||'<div class="empty-state">Achievements coming soon.</div>';
 }catch(error){coursesBox.innerHTML='<div class="empty-state">Could not load Academy: '+escapeHTML(error.message)+'</div>';missionsBox.textContent='Could not load missions.';badgesBox.textContent='Could not load achievements.';}
}
async function completeAcademyLesson(id,button){
 button.disabled=true;
 try{const {error}=await supabase.from('creator_learning_progress').insert({user_id:currentUser.id,lesson_id:id});if(error&&error.code!=='23505')throw error;message($('#challenge-status'),'Lesson completed. Your missions and achievements have been updated.');await loadAcademyHub();}
 catch(error){button.disabled=false;message($('#challenge-status'),error.message,true);}
}

async function loadCreatorGrowth(){
 const incoming=$('#collab-incoming'),outgoing=$('#collab-outgoing'),challenges=$('#creator-challenges');incoming.textContent='Loading…';outgoing.textContent='Loading…';challenges.textContent='Loading challenges…';
 try{
  const [{data:requests,error:rErr},{data:challengeRows,error:cErr},{data:entries,error:eErr}]=await Promise.all([supabase.from('creator_collaborations').select('id,requester_id,partner_id,message,status,created_at').or('requester_id.eq.'+currentUser.id+',partner_id.eq.'+currentUser.id).order('created_at',{ascending:false}).limit(100),supabase.from('creator_challenges').select('id,title,description,hashtag,ends_at').eq('status','active').order('starts_at',{ascending:false}),supabase.from('creator_challenge_entries').select('challenge_id,user_id').limit(1000)]);
  if(rErr)throw rErr;if(cErr)throw cErr;if(eErr)throw eErr;
  const req=requests||[],ids=[...new Set(req.flatMap(x=>[x.requester_id,x.partner_id]))].filter(x=>x!==currentUser.id);let people=[];if(ids.length){const p=await supabase.from('profiles').select('id,full_name,username').in('id',ids);if(p.error)throw p.error;people=p.data||[];}const map=new Map(people.map(p=>[p.id,p]));
  const card=x=>{const incomingReq=x.partner_id===currentUser.id,other=map.get(incomingReq?x.requester_id:x.partner_id)||{};const name=escapeHTML(other.full_name||'DILORA Creator')+(other.username?' (@'+escapeHTML(other.username)+')':'');const actions=x.status==='pending'?(incomingReq?'<button class="post-action" data-growth-action="accept" data-growth-id="'+x.id+'">Accept</button><button class="post-action" data-growth-action="decline" data-growth-id="'+x.id+'">Decline</button>':'<button class="post-action" data-growth-action="cancel" data-growth-id="'+x.id+'">Cancel</button>'):'<small>'+escapeHTML(x.status)+'</small>';return '<article class="growth-item"><b>'+name+'</b>'+(x.message?'<p>'+escapeHTML(x.message)+'</p>':'')+'<div class="growth-actions">'+actions+'</div></article>';};
  const inc=req.filter(x=>x.partner_id===currentUser.id),out=req.filter(x=>x.requester_id===currentUser.id);incoming.innerHTML=inc.length?inc.map(card).join(''):'<div class="empty-state">No received invites.</div>';outgoing.innerHTML=out.length?out.map(card).join(''):'<div class="empty-state">No sent invites.</div>';
  const joined=new Set((entries||[]).filter(x=>x.user_id===currentUser.id).map(x=>x.challenge_id));challenges.innerHTML=(challengeRows||[]).length?challengeRows.map(x=>'<article class="growth-item"><b>'+escapeHTML(x.title)+'</b><p>'+escapeHTML(x.description)+'</p><small>#'+escapeHTML(x.hashtag)+' · '+(entries||[]).filter(e=>e.challenge_id===x.id).length+' joined</small><div class="growth-actions">'+(joined.has(x.id)?'<span class="growth-joined">Joined ✓</span>':'<button class="button button-small" type="button" data-challenge-join="'+x.id+'">Join challenge</button>')+'</div></article>').join(''):'<div class="empty-state">No active challenges right now.</div>';
 }catch(error){incoming.textContent='Could not load: '+error.message;outgoing.textContent='';challenges.textContent='Could not load challenges.';}
}
async function sendCollaborationInvite(event){event.preventDefault();const username=$('#collab-username').value.trim().replace(/^@/,'').toLowerCase(),note=$('#collab-message').value.trim();if(!username){message($('#collab-status'),'Enter a creator username.',true);return;}const button=event.submitter;button.disabled=true;try{const {data:person,error}=await supabase.from('profiles').select('id,username').eq('username',username).maybeSingle();if(error)throw error;if(!person){message($('#collab-status'),'Creator not found. Check the username.',true);return;}if(person.id===currentUser.id){message($('#collab-status'),'You cannot invite yourself.',true);return;}const {error:insertError}=await supabase.from('creator_collaborations').insert({requester_id:currentUser.id,partner_id:person.id,message:note,status:'pending'});if(insertError)throw insertError;$('#collab-invite-form').reset();message($('#collab-status'),'Collaboration invitation sent.');await loadCreatorGrowth();}catch(error){message($('#collab-status'),error.message||'Invite could not be sent.',true);}finally{button.disabled=false;}}
async function handleGrowthClick(event){const action=event.target.closest('[data-growth-action]');if(action){action.disabled=true;const status=action.dataset.growthAction==='accept'?'accepted':action.dataset.growthAction==='decline'?'declined':'cancelled';try{const {error}=await supabase.from('creator_collaborations').update({status,updated_at:new Date().toISOString()}).eq('id',action.dataset.growthId);if(error)throw error;message($('#collab-status'),'Invitation updated.');await loadCreatorGrowth();}catch(error){message($('#collab-status'),error.message,true);}return;}const join=event.target.closest('[data-challenge-join]');if(join){join.disabled=true;try{const {error}=await supabase.from('creator_challenge_entries').insert({challenge_id:join.dataset.challengeJoin,user_id:currentUser.id,entry_text:'Joined challenge'});if(error)throw error;message($('#challenge-status'),'You joined the challenge! Publish a post with its hashtag to participate.');await loadCreatorGrowth();}catch(error){message($('#challenge-status'),error.message,true);} }}


let currentBusinessProfile=null;
function marketplaceMessage(node,text,bad=false){node.textContent=text;node.classList.toggle('error',bad);}
function safeMarketplaceUrl(value){try{const u=new URL(value);return ['https:','http:'].includes(u.protocol)?u.href:'';}catch{return '';}}
async function loadMarketplace(){
 const publicBox=$('#marketplace-listings'),mineBox=$('#my-marketplace-listings');
 publicBox.innerHTML='<div class="empty-state">Loading marketplace…</div>';mineBox.innerHTML='<div class="empty-state">Loading your listings…</div>';
 try{
  const [businessResult,listResult]=await Promise.all([supabase.from('business_profiles').select('*').eq('owner_id',currentUser.id).maybeSingle(),supabase.from('marketplace_listings').select('id,business_id,owner_id,title,description,listing_type,category,price_label,location,contact_method,status,created_at').order('created_at',{ascending:false}).limit(100)]);
  if(businessResult.error)throw businessResult.error;if(listResult.error)throw listResult.error;
  currentBusinessProfile=businessResult.data||null;const b=currentBusinessProfile;
  $('#business-name').value=b?.business_name||'';$('#business-category').value=b?.category||'';$('#business-description').value=b?.description||'';$('#business-location').value=b?.location||'';$('#business-website').value=b?.website||'';$('#business-email').value=b?.contact_email||'';$('#business-phone').value=b?.contact_phone||'';
  const approved=b?.status==='approved';$('#marketplace-listing-form').hidden=!approved;$('#listing-locked').hidden=approved;
  const review=$('#business-review-status');review.hidden=!b;review.textContent=b?('Business application: '+b.status+(b.review_note?' — '+b.review_note:'')):'';
  if(!b)marketplaceMessage($('#business-status'),'Submit your business details for admin review.');
  else if(approved)marketplaceMessage($('#business-status'),'Business approved. You can now submit listings.');
  else marketplaceMessage($('#business-status'),'Your business application is '+b.status+'.');
  const all=listResult.data||[],mine=all.filter(x=>x.owner_id===currentUser.id),published=all.filter(x=>x.status==='published');
  const businessIds=[...new Set(published.map(x=>x.business_id))];let businesses=[];
  if(businessIds.length){const result=await supabase.from('business_profiles').select('id,business_name,location,website,contact_email,contact_phone').in('id',businessIds);if(result.error)throw result.error;businesses=result.data||[];}
  const bm=new Map(businesses.map(x=>[x.id,x]));
  const card=(x,own)=>{const biz=bm.get(x.business_id)||(own&&b?b:{});let contact='';if(x.contact_method==='email'&&biz.contact_email)contact='<a href="mailto:'+escapeHTML(biz.contact_email)+'">Email business</a>';else if(x.contact_method==='phone'&&biz.contact_phone)contact='<a href="tel:'+escapeHTML(biz.contact_phone.replace(/[^+0-9]/g,''))+'">Call business</a>';else if(x.contact_method==='website'&&safeMarketplaceUrl(biz.website))contact='<a href="'+escapeHTML(safeMarketplaceUrl(biz.website))+'" target="_blank" rel="noopener noreferrer">Visit website</a>';else if(biz.contact_email)contact='<a href="mailto:'+escapeHTML(biz.contact_email)+'">Contact</a>';else if(biz.contact_phone)contact='<a href="tel:'+escapeHTML(biz.contact_phone.replace(/[^+0-9]/g,''))+'">Contact</a>';return '<article class="marketplace-card"><div class="marketplace-card-top"><span>'+escapeHTML(x.listing_type)+'</span><small>'+escapeHTML(x.category)+'</small></div><h4>'+escapeHTML(x.title)+'</h4><p>'+escapeHTML(x.description)+'</p><div class="marketplace-card-meta"><b>'+escapeHTML(x.price_label||'Contact for price')+'</b><span>'+escapeHTML(x.location||biz.location||'Online')+'</span></div><small>By '+escapeHTML(biz.business_name||'DILORA Business')+'</small><div class="marketplace-card-contact">'+(own?'<span class="marketplace-state">'+escapeHTML(x.status)+'</span>':contact)+'</div></article>';};
  publicBox.innerHTML=published.length?published.map(x=>card(x,false)).join(''):'<div class="empty-state">No approved listings yet. Check back soon.</div>';
  mineBox.innerHTML=mine.length?mine.map(x=>card(x,true)).join(''):'<div class="empty-state">You have not submitted any listings yet.</div>';
 }catch(error){publicBox.innerHTML='<div class="empty-state">'+escapeHTML(error.message)+'</div>';marketplaceMessage($('#business-status'),error.message,true);}
}
async function saveBusinessProfile(event){event.preventDefault();const button=$('#business-save');button.disabled=true;try{const website=$('#business-website').value.trim();if(website&&!safeMarketplaceUrl(website))throw new Error('Website must start with http:// or https://');const payload={owner_id:currentUser.id,business_name:$('#business-name').value.trim(),category:$('#business-category').value.trim(),description:$('#business-description').value.trim(),location:$('#business-location').value.trim(),website,contact_email:$('#business-email').value.trim(),contact_phone:$('#business-phone').value.trim()};if(currentBusinessProfile){const {error}=await supabase.from('business_profiles').update(payload).eq('id',currentBusinessProfile.id);if(error)throw error;}else{const {error}=await supabase.from('business_profiles').insert(payload);if(error)throw error;}marketplaceMessage($('#business-status'),'Business profile saved. It is awaiting admin review.');await loadMarketplace();}catch(error){marketplaceMessage($('#business-status'),error.message,true);}finally{button.disabled=false;}}
async function createMarketplaceListing(event){event.preventDefault();if(!currentBusinessProfile||currentBusinessProfile.status!=='approved'){marketplaceMessage($('#listing-status'),'Your business must be approved first.',true);return;}const button=event.submitter;button.disabled=true;try{const payload={business_id:currentBusinessProfile.id,owner_id:currentUser.id,title:$('#listing-title').value.trim(),description:$('#listing-description').value.trim(),listing_type:$('#listing-type').value,category:$('#listing-category').value.trim(),price_label:$('#listing-price').value.trim()||'Contact for price',location:$('#listing-location').value.trim(),contact_method:$('#listing-contact').value,status:'pending'};const {error}=await supabase.from('marketplace_listings').insert(payload);if(error)throw error;event.target.reset();marketplaceMessage($('#listing-status'),'Listing submitted. It will appear after admin approval.');await loadMarketplace();}catch(error){marketplaceMessage($('#listing-status'),error.message,true);}finally{button.disabled=false;}}


let currentBrandProfile=null;
function brandHubMsg(id,text,bad=false){const node=$('#'+id);if(node){node.textContent=text;node.classList.toggle('error',bad);}}
async function saveCreatorMatchProfile(event){
 event.preventDefault();const button=event.submitter;button.disabled=true;
 const split=v=>v.split(',').map(x=>x.trim()).filter(Boolean).slice(0,12);
 const payload={user_id:currentUser.id,categories:split($('#creator-match-categories').value),collaboration_types:split($('#creator-match-types').value).slice(0,8),preferred_location:$('#creator-match-location').value.trim()||null,audience_language:$('#creator-match-language').value.trim()||null,portfolio_url:safeMarketplaceUrl($('#creator-match-portfolio').value.trim())||null,about:$('#creator-match-about').value.trim()};
 try{const {error}=await supabase.from('creator_match_preferences').upsert(payload,{onConflict:'user_id'});if(error)throw error;brandHubMsg('creator-match-status','Your creator match profile has been saved.');await loadBrandCollaborationHub();}
 catch(error){brandHubMsg('creator-match-status',error.message,true);}finally{button.disabled=false;}
}

async function loadBrandCollaborationHub(){
 const campaignBox=$('#brand-campaign-list'),mineBox=$('#brand-my-campaigns'),appsBox=$('#brand-my-applications'),brandAppsBox=$('#brand-applicants'),supportBox=$('#creator-support-list'),matchBox=$('#brand-campaign-match-list');
 [campaignBox,mineBox,appsBox,brandAppsBox,supportBox,matchBox].forEach(n=>{if(n)n.innerHTML='<div class="empty-state">Loading…</div>';});
 try{
  const [profileRes,campaignRes,appRes,supportRes,matchRes,achievementRes]=await Promise.all([
   supabase.from('brand_profiles').select('*').eq('owner_id',currentUser.id).maybeSingle(),
   supabase.from('brand_campaigns').select('id,brand_id,owner_id,title,category,brief,deliverables,budget_label,creator_requirements,location,application_deadline,status,created_at').order('created_at',{ascending:false}).limit(100),
   supabase.from('brand_campaign_applications').select('id,campaign_id,creator_id,pitch,portfolio_url,status,brand_note,created_at').order('created_at',{ascending:false}).limit(100),
   supabase.from('creator_support_tickets').select('id,topic,subject,message,status,priority,admin_reply,created_at,updated_at').eq('user_id',currentUser.id).order('created_at',{ascending:false}).limit(30),
   supabase.from('creator_match_preferences').select('*').eq('user_id',currentUser.id).maybeSingle(),
   supabase.from('creator_user_achievements').select('achievement_id').eq('user_id',currentUser.id)
  ]);
  for(const r of [profileRes,campaignRes,appRes,supportRes,matchRes,achievementRes])if(r.error)throw r.error;
  currentBrandProfile=profileRes.data||null;const b=currentBrandProfile;
  const pref=matchRes.data||{};
  $('#creator-match-categories').value=(pref.categories||[]).join(', ');
  $('#creator-match-types').value=(pref.collaboration_types||[]).join(', ');
  $('#creator-match-location').value=pref.preferred_location||'';
  $('#creator-match-language').value=pref.audience_language||'';
  $('#creator-match-portfolio').value=pref.portfolio_url||'';
  $('#creator-match-about').value=pref.about||'';
  const achIds=(achievementRes.data||[]).map(x=>x.achievement_id);let rewardPoints=0;
  if(achIds.length){const ar=await supabase.from('creator_achievements').select('points').in('id',achIds);if(ar.error)throw ar.error;rewardPoints=(ar.data||[]).reduce((n,x)=>n+(x.points||0),0);}
  const rewardTier=rewardPoints>=50?'Priority Support':rewardPoints>=20?'Growth Creator':'Rising Creator';
  $('#creator-growth-rewards').innerHTML='<strong>'+rewardTier+' · '+rewardPoints+' recognition points</strong><span>Academy and challenge points are recognition only, not cash or withdrawal funds. '+(rewardPoints>=50?'Your new support requests receive priority routing.':'Earn '+(50-rewardPoints)+' more points to unlock priority routing (50 total).')+'</span>';
  $('#brand-name').value=b?.brand_name||'';$('#brand-category').value=b?.category||'';$('#brand-description').value=b?.description||'';$('#brand-website').value=b?.website||'';$('#brand-location').value=b?.location||'';$('#brand-contact-email').value=b?.contact_email||'';
  $('#brand-profile-state').textContent=b?('Profile status: '+b.status.toUpperCase()+(b.review_note?' — '+b.review_note:'')):'No brand profile submitted yet.';
  $('#brand-campaign-form').querySelectorAll('input,textarea,button').forEach(el=>el.disabled=!b||b.status!=='approved');
  const campaigns=campaignRes.data||[],apps=appRes.data||[];
  const publicCampaigns=campaigns.filter(c=>c.status==='approved'&&c.owner_id!==currentUser.id);
  const cats=(pref.categories||[]).map(x=>x.toLowerCase()),loc=(pref.preferred_location||'').toLowerCase();
  const matchScore=c=>{const hay=(c.category+' '+c.title+' '+c.brief+' '+c.creator_requirements).toLowerCase();let score=0;if(cats.some(x=>x&&hay.includes(x)))score+=4;if(loc&&(c.location||'').toLowerCase().includes(loc))score+=2;return score;};
  publicCampaigns.sort((a,b)=>matchScore(b)-matchScore(a)||new Date(b.created_at)-new Date(a.created_at));
  const brandIds=[...new Set(publicCampaigns.map(c=>c.brand_id))];
  let brands=[];
  if(brandIds.length){const q=await supabase.from('brand_profiles').select('id,brand_name,category,website,location').in('id',brandIds);if(q.error)throw q.error;brands=q.data||[];}
  const brandMap=new Map(brands.map(x=>[x.id,x]));
  const appCampaignIds=new Set(apps.map(a=>a.campaign_id));
  matchBox.innerHTML=publicCampaigns.length?'<h4>Recommended for your interests</h4>'+publicCampaigns.slice(0,5).map(c=>'<article class="community-card"><div class="community-card-top"><b>'+escapeHTML(c.title)+'</b><span class="community-state">Match score '+matchScore(c)+'</span></div><small>'+escapeHTML(c.category)+' · '+escapeHTML(c.location||'Remote / Open location')+'</small><p>'+escapeHTML(c.brief)+'</p></article>').join(''):'<p class="empty-state">No recommendations yet. Add your interests and check back as brands publish campaigns.</p>';
  campaignBox.innerHTML=publicCampaigns.length?publicCampaigns.map(c=>{const brand=brandMap.get(c.brand_id);const applied=appCampaignIds.has(c.id);return '<article class="community-card"><div class="community-card-top"><span>'+escapeHTML(c.category)+'</span><small>'+(c.application_deadline?'Deadline: '+escapeHTML(c.application_deadline):'Open campaign')+'</small></div><h4>'+escapeHTML(c.title)+'</h4><small>By '+escapeHTML(brand?.brand_name||'DILORA Brand')+(brand?.location?' · '+escapeHTML(brand.location):'')+'</small><p>'+escapeHTML(c.brief)+'</p><p><b>Deliverables:</b> '+escapeHTML(c.deliverables||'To be discussed')+'<br><b>Budget / reward:</b> '+escapeHTML(c.budget_label)+'</p><small>'+escapeHTML(c.creator_requirements||'Open to interested creators')+'</small><div class="community-card-actions">'+(applied?'<span class="community-role">Applied</span>':'<button class="button button-small" data-brand-apply="'+c.id+'">Apply as Creator</button>')+'</div></article>';}).join(''):'<div class="empty-state">No approved campaigns are available right now. Check back soon.</div>';
  const mine=campaigns.filter(c=>c.owner_id===currentUser.id);
  mineBox.innerHTML=mine.length?'<h4>Your Brand Campaigns</h4>'+mine.map(c=>'<article class="community-card"><div class="community-card-top"><span>'+escapeHTML(c.category)+'</span><span class="community-state">'+escapeHTML(c.status)+'</span></div><h4>'+escapeHTML(c.title)+'</h4><p>'+escapeHTML(c.brief)+'</p>'+(c.review_note?'<small>Review note: '+escapeHTML(c.review_note)+'</small>':'')+'</article>').join(''):'';
  const myApps=apps.filter(a=>!campaigns.some(c=>c.id===a.campaign_id&&c.owner_id===currentUser.id));
  appsBox.innerHTML=myApps.length?'<h4>Your Creator Applications</h4>'+myApps.map(a=>{const c=campaigns.find(x=>x.id===a.campaign_id);return '<article class="community-card"><div class="community-card-top"><b>'+escapeHTML(c?.title||'Brand campaign')+'</b><span class="community-state">'+escapeHTML(a.status)+'</span></div><p>'+escapeHTML(a.pitch)+'</p>'+(a.status==='submitted'?'<button class="button button-small" data-brand-withdraw="'+a.id+'">Withdraw application</button>':'')+(a.brand_note?'<small>Brand note: '+escapeHTML(a.brand_note)+'</small>':'')+'</article>';}).join(''):'<p class="empty-state">Your campaign applications will appear here.</p>';
  const ownedIds=mine.map(c=>c.id);let received=[];
  if(ownedIds.length){const q=await supabase.from('brand_campaign_applications').select('id,campaign_id,creator_id,pitch,portfolio_url,status,created_at').in('campaign_id',ownedIds).order('created_at',{ascending:false});if(q.error)throw q.error;received=q.data||[];}
  brandAppsBox.innerHTML=received.length?'<h4>Applications to Your Campaigns</h4>'+received.map(a=>{const c=mine.find(x=>x.id===a.campaign_id);return '<article class="community-card"><div class="community-card-top"><b>'+escapeHTML(c?.title||'Campaign')+'</b><span class="community-state">'+escapeHTML(a.status)+'</span></div><small>Creator ID: '+escapeHTML(a.creator_id.slice(0,8))+'</small><p>'+escapeHTML(a.pitch)+'</p>'+(a.portfolio_url?'<a href="'+escapeHTML(safeMarketplaceUrl(a.portfolio_url))+'" target="_blank" rel="noopener">Open portfolio ↗</a>':'')+'<div class="community-card-actions">'+['shortlisted','accepted','rejected'].map(s=>'<button class="button button-small" data-brand-review="'+a.id+'" data-status="'+s+'">'+s+'</button>').join('')+'</div></article>';}).join(''):'';
  const tickets=supportRes.data||[];
  supportBox.innerHTML=tickets.length?tickets.map(t=>'<article class="community-card"><div class="community-card-top"><b>'+escapeHTML(t.subject)+'</b><span class="community-state">'+escapeHTML(t.status)+'</span></div><small>'+escapeHTML(t.topic)+' · '+(t.priority==='priority'?'Priority Support':'Standard Support')+' · '+new Date(t.created_at).toLocaleString()+'</small><p>'+escapeHTML(t.message)+'</p>'+(t.admin_reply?'<div class="marketplace-review-note"><b>DILORA Support:</b> '+escapeHTML(t.admin_reply)+'</div>':'<small>Waiting for support response.</small>')+'</article>').join(''):'<p class="empty-state">No support requests yet.</p>';
 }catch(error){[campaignBox,mineBox,appsBox,brandAppsBox,supportBox,matchBox].forEach(n=>{if(n)n.innerHTML='<p class="empty-state">'+escapeHTML(error.message)+'</p>';});}
}
async function saveBrandProfile(event){
 event.preventDefault();const payload={owner_id:currentUser.id,brand_name:$('#brand-name').value.trim(),category:$('#brand-category').value.trim(),description:$('#brand-description').value.trim(),website:safeMarketplaceUrl($('#brand-website').value.trim())||null,location:$('#brand-location').value.trim()||null,contact_email:$('#brand-contact-email').value.trim()||null};
 const button=event.submitter;button.disabled=true;
 try{let q;if(currentBrandProfile)q=await supabase.from('brand_profiles').update(payload).eq('id',currentBrandProfile.id);else q=await supabase.from('brand_profiles').insert(payload);if(q.error)throw q.error;brandHubMsg('brand-profile-status','Brand profile submitted. DILORA admin review is pending.');await loadBrandCollaborationHub();}
 catch(error){brandHubMsg('brand-profile-status',error.message,true);}finally{button.disabled=false;}
}
async function createBrandCampaign(event){
 event.preventDefault();if(!currentBrandProfile||currentBrandProfile.status!=='approved')return;
 const button=event.submitter;button.disabled=true;
 const payload={brand_id:currentBrandProfile.id,owner_id:currentUser.id,title:$('#brand-campaign-title').value.trim(),category:$('#brand-campaign-category').value.trim(),brief:$('#brand-campaign-brief').value.trim(),deliverables:$('#brand-campaign-deliverables').value.trim(),budget_label:$('#brand-campaign-budget').value.trim()||'Discuss with brand',creator_requirements:$('#brand-campaign-requirements').value.trim(),location:$('#brand-campaign-location').value.trim()||null,application_deadline:$('#brand-campaign-deadline').value||null,status:'pending'};
 try{const {error}=await supabase.from('brand_campaigns').insert(payload);if(error)throw error;event.target.reset();brandHubMsg('brand-campaign-status','Campaign submitted for DILORA review.');await loadBrandCollaborationHub();}catch(error){brandHubMsg('brand-campaign-status',error.message,true);}finally{button.disabled=false;}
}
async function applyBrandCampaign(id){
 const pitch=prompt('Tell the brand why you are a good fit (at least 20 characters):');if(!pitch||pitch.trim().length<20)return;
 const portfolio=prompt('Portfolio link (optional):')||null;
 const {error}=await supabase.from('brand_campaign_applications').insert({campaign_id:id,creator_id:currentUser.id,pitch:pitch.trim(),portfolio_url:safeMarketplaceUrl(portfolio||'')||null});
 if(error)brandHubMsg('brand-campaign-status',error.message,true);else{brandHubMsg('brand-campaign-status','Application sent to the brand.');await loadBrandCollaborationHub();}
}
async function reviewBrandApplication(id,nextStatus){
 const {error}=await supabase.from('brand_campaign_applications').update({status:nextStatus}).eq('id',id);
 if(error)brandHubMsg('brand-campaign-status',error.message,true);else await loadBrandCollaborationHub();
}
async function withdrawBrandApplication(id){
 const {error}=await supabase.from('brand_campaign_applications').update({status:'withdrawn'}).eq('id',id);
 if(error)brandHubMsg('brand-campaign-status',error.message,true);else await loadBrandCollaborationHub();
}
async function submitCreatorSupportTicket(event){
 event.preventDefault();const button=event.submitter;button.disabled=true;
 try{const {error}=await supabase.from('creator_support_tickets').insert({user_id:currentUser.id,topic:$('#creator-support-topic').value,subject:$('#creator-support-subject').value.trim(),message:$('#creator-support-message').value.trim()});if(error)throw error;event.target.reset();brandHubMsg('creator-support-status','Your private support request has been sent.');await loadBrandCollaborationHub();}
 catch(error){brandHubMsg('creator-support-status',error.message,true);}finally{button.disabled=false;}
}

let walletLoadVersion=0;
let walletPendingRequest=null;
async function loadMemberWallet(){
 const version=++walletLoadVersion; const walletUser=currentUser?.id;
 if(walletPendingRequest?.user!==walletUser)walletPendingRequest=null;
 const current=()=>version===walletLoadVersion&&currentUser?.id===walletUser;
 const stats=$('#wallet-balance-stats'),history=$('#wallet-transaction-history'),note=$('#wallet-status'),refresh=$('#wallet-refresh');
 if(!currentUser||!stats||!history)return;
 const money=(v,c)=>{try{return new Intl.NumberFormat('en-IN',{style:'currency',currency:c}).format(Number(v||0)/100);}catch{return String(v||0)+' '+c;}};
 const cell=(row,value)=>{const td=document.createElement('td');td.textContent=value;row.append(td);};
 refresh.disabled=true;stats.textContent='Loading wallet…';history.replaceChildren();note.textContent='';
 try{
  const [{data:w,error},{data:cancelled,error:cancelError}]=await Promise.all([supabase.rpc('get_my_creator_wallet'),supabase.rpc('get_my_cancelled_withdrawal_ids')]);
  if(!current())return;
  if(cancelError)throw cancelError;const cancelledIds=new Set(cancelled||[]);
  if(error||!w)throw error||new Error('Wallet unavailable');
  const currency=String(w.currency||'INR');
  stats.replaceChildren();
  for(const [value,label] of [[w.total_earnings_minor,'Total verified earnings'],[w.pending_minor,'Pending / holding'],[w.available_minor,'Available balance'],[w.reserved_minor,'Withdrawal reserved']]){
   const card=document.createElement('div'),amount=document.createElement('b'),small=document.createElement('small');
   card.className='studio-stat';amount.textContent=money(value,currency);small.textContent=label;card.append(amount,small);stats.append(card);
  }
  const form=document.createElement('form'),input=document.createElement('input'),button=document.createElement('button');
  input.type='text';input.inputMode='decimal';input.required=true;input.placeholder='Withdrawal amount (₹)';input.value=walletPendingRequest?.value||'';input.setAttribute('aria-label','Withdrawal amount');
  button.type='submit';button.textContent='Request withdrawal';form.append(input,button);stats.append(form);
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(!current())return;
   const value=input.value.trim();const match=/^(\d+)(?:\.(\d{1,2}))?$/.exec(value);
   if(!match){note.textContent='Enter a valid rupee amount with up to 2 decimal places.';return;}
   const minor=BigInt(match[1])*100n+BigInt((match[2]||'').padEnd(2,'0'));
   if(minor<100n||minor>BigInt(Number.MAX_SAFE_INTEGER)){note.textContent='Enter at least ₹1 within the supported amount range.';return;}
   const amount=Number(minor);
   if(walletPendingRequest&&walletPendingRequest.amount!==amount){note.textContent='Resolve the previous unconfirmed request before entering a different amount.';return;}
   if(!walletPendingRequest&&amount>Number(w.available_minor)){note.textContent='Amount exceeds available balance.';return;}
   if(!walletPendingRequest&&typeof crypto.randomUUID!=='function'){note.textContent='Secure request unavailable on this device.';return;}
   if(!walletPendingRequest)walletPendingRequest={user:walletUser,amount,value,id:crypto.randomUUID()};
   const requestId=walletPendingRequest.id;button.disabled=true;input.readOnly=true;
   try{
    const result=await supabase.rpc('request_my_creator_withdrawal',{p_amount_minor:amount,p_request_id:requestId});
    if(result.error)throw result.error;
    if(walletPendingRequest?.id===requestId)walletPendingRequest=null;
    if(!current())return;
    await loadMemberWallet();if(version+1===walletLoadVersion)note.textContent='Withdrawal request submitted for review. No money has been transferred.';
   }catch(err){if(!current())return;note.textContent='Request not confirmed. Retry the same amount to reuse the same request ID.';button.disabled=false;}
  });
  const rows=Array.isArray(w.withdrawal_history)?w.withdrawal_history:[];
  for(const x of rows){
   const row=document.createElement('tr');cell(row,'Withdrawal request');cell(row,money(x.amount_minor,currency));const isCancelled=cancelledIds.has(x.id);const labels={pending:'Pending review',approved:'Approved · Awaiting payment',paid:'Paid',rejected:'Rejected'};cell(row,isCancelled?'Cancelled':(labels[x.status]||'Unknown'));
   const d=new Date(x.created_at);cell(row,Number.isNaN(d.getTime())?'—':d.toLocaleString('en-IN'));
   if(x.status==='pending'&&typeof x.id==='string'){const action=document.createElement('button');action.type='button';action.textContent='Cancel withdrawal';action.addEventListener('click',async()=>{if(!window.confirm('Cancel this pending withdrawal request?'))return;action.disabled=true;try{let result=await supabase.rpc('cancel_my_creator_withdrawal',{p_request:x.id});if(result.error)result=await supabase.rpc('cancel_my_creator_withdrawal',{p_request:x.id});if(result.error)throw result.error;if(!current())return;await loadMemberWallet();if(version+1===walletLoadVersion)note.textContent='Withdrawal cancelled. Wallet refreshed.';}catch{note.textContent='Cancellation not confirmed. Refresh and try again.';action.disabled=false;}});row.lastElementChild.append(document.createTextNode(' '),action);}
   history.append(row);
  }
  if(!rows.length){const row=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent='No withdrawal requests yet.';row.append(td);history.append(row);}
  note.textContent='Only verified platform revenue is shown. Holding period: '+Number(w.holding_days??30)+' days. Withdrawal requests are reviewed before payment; approval does not mean money has been transferred.';
 }catch(e){
  if(!current())return;
  stats.textContent='Wallet unavailable';const row=document.createElement('tr'),td=document.createElement('td');td.colSpan=4;td.textContent='Unable to load withdrawal history. Please retry.';row.append(td);history.replaceChildren(row);note.textContent='No balance is estimated. Sign in and try again.';
 }finally{if(current())refresh.disabled=false;}
}

let activeSocialView=null;
function showView(name){
  const target=document.getElementById('view-'+name);
  if(!target)return;
  if(activeSocialView===name&&!target.hidden)return;
  activeSocialView=name;
  document.querySelectorAll('.social-view').forEach(view=>view.hidden=view!==target);
  document.querySelectorAll('.social-nav-item').forEach(button=>button.classList.toggle('active',button.dataset.view===name));
  if(name==='profile'){loadFeed('#my-posts',true);loadProfileStats();}
  if(name==='saved')loadFeed('#saved-posts',false,true);
  if(name==='friends'){loadFriendData().then(loadFriendsCenter).catch(error=>message($('#friends-status'),error.message,true));}
  if(name==='safety')loadSafetySettings();
  if(name==='wallet')loadMemberWallet();
  if(name==='studio'){loadCreatorStudio();loadContentPlanner();loadCreatorGrowth();loadAcademyHub();}
  if(name==='marketplace')loadMarketplace();
  if(name==='brand-hub')loadBrandCollaborationHub();
  if(name==='live'){loadLiveRooms();loadLiveGuestInvites();loadLiveHighlights();}
  if(name==='notifications'){loadNotifications();loadNotificationBadge();loadNotificationPreferences();}
  if(name==='messages')loadMessageInbox();
  if(name==='communities')loadCommunities();
  if(name==='discover'){ $('#discover-search-input').focus(); runCreatorSearch($('#discover-search-input').value); }
  if(name==='reels') loadReels();
  if(name!=='messages'&&chatPoll){clearInterval(chatPoll);chatPoll=null;}
}
async function loadProfileStats(){
  const [{count:followers},{count:following},{count:postCount}]=await Promise.all([
    supabase.from('follows').select('*',{count:'exact',head:true}).eq('following_id',currentUser.id),
    supabase.from('follows').select('*',{count:'exact',head:true}).eq('follower_id',currentUser.id),
    supabase.from('posts').select('*',{count:'exact',head:true}).eq('user_id',currentUser.id)
  ]);
  $('#profile-stats').innerHTML='<div><b>'+(postCount||0)+'</b><small>Posts</small></div><div><b>'+(followers||0)+'</b><small>Followers</small></div><div><b>'+(following||0)+'</b><small>Following</small></div>';
}

 
async function loadStudioLive(days){const box=$('#studio-live-stats'),note=$('#studio-live-note');if(!box)return;try{const {data,error}=await supabase.functions.invoke('creator-live-analytics',{body:{days}});if(error||data?.error)throw error||new Error(data.error);const duration=s=>Math.floor(Number(s||0)/3600)+'h '+Math.floor(Number(s||0)%3600/60)+'m';box.replaceChildren(...[[duration(data.live_watch_seconds),'Live watch time'],[data.live_views,'Viewing sessions'],[data.unique_viewers,'Unique viewers'],[duration(data.average_seconds),'Average duration'],[data.peak_viewers,'Peak viewers'],[duration(data.replay_watch_seconds),'Replay watch time']].map(([v,l])=>{const el=document.createElement('div');el.className='studio-stat';const b=document.createElement('b'),small=document.createElement('small');b.textContent=String(v);small.textContent=l;el.append(b,small);return el;}));note.textContent='Recorded activity; not verified for monetization.';}catch(e){note.textContent='Live analytics unavailable: '+e.message;}}
async function loadCreatorStudio(){
  const requestId=++studioAnalyticsRequest;
  const stats=$('#studio-stats'),period=$('#studio-period-stats'),table=$('#studio-posts'),topTable=$('#studio-top-posts'),chart=$('#studio-activity-chart');
  const days=Number($('#studio-range')?.value||7);loadStudioLive(days);
  const insights=$('#studio-advanced-insights'),mix=$('#studio-content-mix'),note=$('#studio-measurement-note');
  stats.innerHTML='<div class="studio-stat"><b>…</b><small>Posts</small></div><div class="studio-stat"><b>…</b><small>Followers</small></div><div class="studio-stat"><b>…</b><small>Likes</small></div><div class="studio-stat"><b>…</b><small>Comments</small></div>';
  period.innerHTML='<div class="studio-stat"><b>…</b><small>New posts</small></div><div class="studio-stat"><b>…</b><small>New followers</small></div><div class="studio-stat"><b>…</b><small>Likes received</small></div><div class="studio-stat"><b>…</b><small>Comments received</small></div>';
  table.innerHTML='<tr><td colspan="4">Loading your content…</td></tr>';topTable.innerHTML='<tr><td colspan="4">Loading performance…</td></tr>';chart.innerHTML='<div class="empty-state">Loading activity…</div>';
  if(insights)insights.innerHTML='<div class="empty-state">Calculating creator insights…</div>';
  if(mix)mix.innerHTML='<div class="empty-state">Loading content mix…</div>';
  try{
    const {data,error}=await supabase.rpc('get_creator_analytics',{p_days:days});
    if(error)throw error;
    if(requestId!==studioAnalyticsRequest)return;
    const result=data||{},overview=result.overview||{},periodData=result.period||{},trend=result.trend||[],top=result.top_posts||[],recent=result.recent_posts||[],contentMix=result.content_mix||[];
    const number=value=>Number(value||0).toLocaleString();
    stats.innerHTML='<div class="studio-stat"><b>'+number(overview.posts)+'</b><small>Published posts</small></div><div class="studio-stat"><b>'+number(overview.followers)+'</b><small>Total followers</small></div><div class="studio-stat"><b>'+number(overview.likes)+'</b><small>Total likes</small></div><div class="studio-stat"><b>'+number(overview.comments)+'</b><small>Total comments</small></div>';
    period.innerHTML='<div class="studio-stat"><b>'+number(periodData.posts)+'</b><small>New posts</small></div><div class="studio-stat"><b>'+number(periodData.new_followers)+'</b><small>New followers</small></div><div class="studio-stat"><b>'+number(periodData.likes)+'</b><small>Likes received</small></div><div class="studio-stat"><b>'+number(periodData.comments)+'</b><small>Comments received</small></div>';
    if(insights)insights.innerHTML='<div class="studio-stat"><b>'+number(overview.average_interactions_per_post)+'</b><small>Average interactions / post</small></div><div class="studio-stat"><b>'+number(periodData.active_posting_days)+'</b><small>Active posting days</small></div><div class="studio-stat"><b>'+escapeHTML(periodData.best_posting_day||'—')+'</b><small>Most active posting day</small></div><div class="studio-stat"><b>'+number(contentMix.length)+'</b><small>Content formats used</small></div>';
    const bucketCount=days===7?7:days===30?6:9;
    const buckets=Array.from({length:bucketCount},()=>({label:'',startDate:null,endDate:null,posts:0,likes:0,comments:0}));
    trend.forEach((day,index)=>{
      const bucket=Math.min(bucketCount-1,Math.floor(index*bucketCount/Math.max(1,trend.length))),item=buckets[bucket];
      if(!item.startDate)item.startDate=day.date;
      item.endDate=day.date;
      item.posts+=Number(day.posts||0);item.likes+=Number(day.likes||0);item.comments+=Number(day.comments||0);
    });
    const shortDate=value=>value?new Date(value+'T00:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'}):'';
    buckets.forEach((item,index)=>{item.label=days===7?(item.startDate?new Date(item.startDate+'T00:00:00').toLocaleDateString(undefined,{weekday:'short'}):''):(item.startDate?shortDate(item.startDate)+(item.endDate&&item.endDate!==item.startDate?'–'+shortDate(item.endDate):''):'Period '+(index+1));});
    const maxValue=Math.max(1,...buckets.flatMap(b=>[b.posts,b.likes,b.comments]));
    chart.innerHTML=buckets.map(b=>'<div class="studio-chart-group"><div class="studio-chart-bars"><i class="legend-post" style="height:'+Math.max(3,b.posts/maxValue*100)+'%" title="'+number(b.posts)+' posts"></i><i class="legend-like" style="height:'+Math.max(3,b.likes/maxValue*100)+'%" title="'+number(b.likes)+' likes"></i><i class="legend-comment" style="height:'+Math.max(3,b.comments/maxValue*100)+'%" title="'+number(b.comments)+' comments"></i></div><small>'+escapeHTML(b.label)+'</small></div>').join('')||'<div class="empty-state">No activity in this period yet.</div>';
    topTable.innerHTML=top.map(x=>'<tr><td>'+escapeHTML((x.content||'Media post').slice(0,90))+'</td><td><b>'+number(x.engagement)+'</b></td><td>'+number(x.likes)+'</td><td>'+number(x.comments)+'</td></tr>').join('')||'<tr><td colspan="4">Publish a post to see performance here.</td></tr>';
    table.innerHTML=recent.map(x=>'<tr><td>'+escapeHTML((x.content||'Media post').slice(0,90))+'</td><td>'+new Date(x.created_at).toLocaleDateString()+'</td><td>'+number(x.likes)+'</td><td>'+number(x.comments)+'</td></tr>').join('')||'<tr><td colspan="4">You have not published any posts yet.</td></tr>';
    if(mix)mix.innerHTML=contentMix.map(x=>'<div class="studio-stat"><b>'+number(x.posts)+'</b><small>'+escapeHTML(x.type)+' posts</small></div>').join('')||'<div class="empty-state">No published content yet.</div>';
    if(note)note.textContent=result.measurement_note||'Only metrics collected by DILORA LIVE are shown.';
  }catch(error){
    if(requestId!==studioAnalyticsRequest)return;
    stats.innerHTML='<div class="empty-state">Creator stats could not be loaded: '+escapeHTML(error.message)+'</div>';
    period.innerHTML='<div class="empty-state">Period analytics unavailable.</div>';
    chart.innerHTML='<div class="empty-state">Activity trend unavailable.</div>';
    table.innerHTML='<tr><td colspan="4">Please try again later.</td></tr>';topTable.innerHTML='<tr><td colspan="4">Performance data unavailable.</td></tr>';
    if(insights)insights.innerHTML='<div class="empty-state">Creator insights unavailable.</div>';
    if(mix)mix.innerHTML='<div class="empty-state">Content mix unavailable.</div>';
  }
}

async function loadNotificationPreferences(){
  const form=$('#notification-preferences-form');
  if(!form)return;
  const {data,error}=await supabase.from('notification_preferences').select('follow_enabled,like_enabled,comment_enabled,message_enabled').eq('user_id',currentUser.id).maybeSingle();
  if(error){message($('#notification-preferences-status'),'Could not load preferences: '+error.message,true);return;}
  const prefs=data||{follow_enabled:true,like_enabled:true,comment_enabled:true,message_enabled:true};
  form.elements.follow_enabled.checked=prefs.follow_enabled!==false;
  form.elements.like_enabled.checked=prefs.like_enabled!==false;
  form.elements.comment_enabled.checked=prefs.comment_enabled!==false;
  form.elements.message_enabled.checked=prefs.message_enabled!==false;
}
async function saveNotificationPreferences(event){
  event.preventDefault();
  const form=event.currentTarget,button=form.querySelector('button[type="submit"]');
  button.disabled=true;
  try{
    const values={
      user_id:currentUser.id,
      follow_enabled:form.elements.follow_enabled.checked,
      like_enabled:form.elements.like_enabled.checked,
      comment_enabled:form.elements.comment_enabled.checked,
      message_enabled:form.elements.message_enabled.checked,
      updated_at:new Date().toISOString()
    };
    const {error}=await supabase.from('notification_preferences').upsert(values,{onConflict:'user_id'});
    if(error)throw error;
    message($('#notification-preferences-status'),'Notification preferences saved.');
  }catch(error){message($('#notification-preferences-status'),'Could not save preferences: '+(error.message||'Please try again.'),true);}
  finally{button.disabled=false;}
}

async function loadNotificationBadge(){
  const badge=$('#notification-unread-badge');
  const {count,error}=await supabase.from('notifications').select('id',{count:'exact',head:true}).eq('recipient_id',currentUser.id).is('read_at',null);
  if(error){console.warn('Notification count unavailable:',error.message);return;}
  badge.textContent=Number(count||0)>99?'99+':String(count||0);
  badge.hidden=!count;
}
async function markNotificationRead(id){
  const {error}=await supabase.from('notifications').update({read_at:new Date().toISOString()}).eq('id',id).eq('recipient_id',currentUser.id).is('read_at',null);
  if(error){message(status,'Could not update notification: '+error.message,true);return;}
  await Promise.all([loadNotifications(),loadNotificationBadge()]);
}
async function markAllNotificationsRead(){
  const button=$('#mark-all-notifications-read');
  button.disabled=true;
  const {error}=await supabase.from('notifications').update({read_at:new Date().toISOString()}).eq('recipient_id',currentUser.id).is('read_at',null);
  if(error)message(status,'Could not mark notifications as read: '+error.message,true);
  else await Promise.all([loadNotifications(),loadNotificationBadge()]);
  button.disabled=false;
}
async function loadNotifications(){
 const box=$('#notification-list');
 box.innerHTML='<div class="empty-state">Loading notifications…</div>';
 try{
  const {data:events,error}=await supabase.from('notifications').select('id,actor_id,kind,post_id,created_at,read_at').eq('recipient_id',currentUser.id).order('created_at',{ascending:false}).limit(100);
  if(error)throw error;
  const actorIds=[...new Set((events||[]).map(e=>e.actor_id))];
  const postIds=[...new Set((events||[]).map(e=>e.post_id).filter(Boolean))];
  const [profilesResult,postsResult]=await Promise.all([
    actorIds.length?supabase.from('profiles').select('id,full_name,username').in('id',actorIds):Promise.resolve({data:[],error:null}),
    postIds.length?supabase.from('posts').select('id,content').in('id',postIds):Promise.resolve({data:[],error:null})
  ]);
  if(profilesResult.error)throw profilesResult.error;
  if(postsResult.error)throw postsResult.error;
  const people=new Map((profilesResult.data||[]).map(p=>[p.id,p]));
  const posts=new Map((postsResult.data||[]).map(p=>[p.id,p]));
  box.innerHTML=(events||[]).map(e=>{
   const person=people.get(e.actor_id)||{},name=escapeHTML(person.full_name||'A DILORA member'),handle=escapeHTML(person.username||'member');
   const snippet=escapeHTML((posts.get(e.post_id)?.content||'your post').slice(0,70));
   const copy={
    follow:{icon:'＋',title:name+' followed you',detail:'@'+handle+' is now following your profile.'},
    like:{icon:'♥',title:name+' liked your post',detail:snippet},
    comment:{icon:'▢',title:name+' commented on your post',detail:snippet},
    message:{icon:'✉',title:'New message from '+name,detail:'Open Messages to read the message.'}
   }[e.kind]||{icon:'•',title:'New activity',detail:'You have a new notification.'};
   return '<article class="notification-item '+(e.read_at?'is-read':'is-unread')+'"><div class="notification-icon">'+copy.icon+'</div><div class="notification-copy"><b>'+copy.title+'</b><p>'+copy.detail+'</p><small>'+new Date(e.created_at).toLocaleString()+'</small></div>'+(e.read_at?'':'<button class="notification-mark-read" type="button" data-notification-read="'+e.id+'">Mark read</button>')+'</article>';
  }).join('')||'<div class="empty-state">No notifications yet. New followers, likes, comments and messages will appear here.</div>';
  await loadNotificationBadge();
 }catch(error){box.innerHTML='<div class="empty-state">Notifications could not be loaded: '+escapeHTML(error.message)+'</div>'; }
}
async function loadStories(reset=true){
 const strip=$('#stories-strip'),more=$('#stories-load-more');
 if(storyLoading)return;
 storyLoading=true;
 if(reset){storyOffset=0;strip.innerHTML='<label class="story-own"><span>＋</span><small>Add story<input id="story-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,.m4v" hidden></small></label>';}
 if(more){more.disabled=true;more.hidden=true;more.textContent='Loading stories…';}
 try{
  const start=storyOffset;
  const {data,error}=await supabase.from('stories').select('id,user_id,media_url,media_type,caption,created_at,expires_at').gt('expires_at',new Date().toISOString()).order('created_at',{ascending:false}).range(start,start+STORY_PAGE_SIZE-1);
  if(error)throw error;
  storyOffset+=(data||[]).length;
  const ids=[...new Set((data||[]).map(x=>x.user_id))];
  const [signedStories,peopleResult]=await Promise.all([
   Promise.all((data||[]).map(async story=>({...story,media_url:await getPrivateMediaUrl(story.media_url,'stories-media')}))),
   ids.length?supabase.from('profiles').select('id,full_name,username').in('id',ids):Promise.resolve({data:[]})
  ]);
  const people=peopleResult.data||[];
  const map=new Map((people||[]).map(x=>[x.id,x]));
  const markup=signedStories.map(story=>{const p=map.get(story.user_id)||{};const mediaPreview=story.media_type==='video'?'<video muted playsinline preload="metadata" src="'+escapeHTML(story.media_url)+'"></video>':'<img loading="lazy" src="'+escapeHTML(story.media_url)+'" alt="">';return '<button class="story-item '+(story.media_type==='video'?'has-video':'has-image')+'" type="button" data-story="'+story.id+'"><span class="story-thumb">'+mediaPreview+'</span><small>'+escapeHTML(p.username?'@'+p.username:'Member')+'</small></button>';}).join('');
  strip.insertAdjacentHTML('beforeend',markup);
  const storyMap=new Map(signedStories.map(story=>[story.id,story]));
  strip.querySelectorAll('[data-story]').forEach(button=>{if(button.dataset.storyBound)return;button.dataset.storyBound='1';button.addEventListener('click',()=>{const story=storyMap.get(button.dataset.story);if(story)viewStory(story,map.get(story.user_id));});});
  const hasMore=(data||[]).length===STORY_PAGE_SIZE;
  if(more){more.hidden=false;more.disabled=!hasMore;more.textContent=hasMore?'See More':'No more stories';}
  if(reset&&!signedStories.length)strip.insertAdjacentHTML('beforeend','<small class="story-error">No active stories right now.</small>');
 }catch(error){
  if(reset)strip.insertAdjacentHTML('beforeend','<small class="story-error">'+escapeHTML(error.message||'Stories unavailable')+'</small>');
  if(more){more.hidden=false;more.disabled=false;more.textContent='Retry loading stories';}
 }finally{storyLoading=false;}
}
let storyUploading=false;
async function uploadStory(event){
 const input=event.target;
 const file=input.files?.[0];if(!file||storyUploading)return;
 storyUploading=true;
 input.disabled=true;
 try {
 const ext=(file.name.split('.').pop()||'').toLowerCase();
 const mime=file.type||(ext==='mp4'?'video/mp4':ext==='mov'?'video/quicktime':ext==='webm'?'video/webm':ext==='m4v'?'video/mp4':'');
 const normalizedMime=mime==='video/x-m4v'?'video/mp4':mime;
 const allowed=['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/webm','video/quicktime'];
 if(!allowed.includes(normalizedMime)||file.size>20*1024*1024){message(status,'Story video must be MP4, M4V, MOV or WebM (up to 20 MB). 3GP videos are not supported yet.',true);return;}
 message(status,'Uploading story…');
 let storyUploaded=false,storySaved=false;let storyPath='';
 try{
  const ext=(file.name.split('.').pop()||'media').toLowerCase().replace(/[^a-z0-9]/g,'');
  storyPath=currentUser.id+'/'+crypto.randomUUID()+'.'+ext;
  const {error:upErr}=await supabase.storage.from('stories-media').upload(storyPath,file,{contentType:normalizedMime,cacheControl:'3600',upsert:false});
  if(upErr)throw upErr;storyUploaded=true;
  const {data:storyMedia}=supabase.storage.from('stories-media').getPublicUrl(storyPath);
  const {error}=await supabase.from('stories').insert({user_id:currentUser.id,media_url:storyMedia.publicUrl,media_type:normalizedMime.startsWith('video/')?'video':'image'});
  if(error)throw error;storySaved=true;
  message(status,'Your story is live for 24 hours.');await loadStories();
 }catch(e){if(storyUploaded&&!storySaved){try{await supabase.storage.from('stories-media').remove([storyPath]);}catch(cleanupError){}}message(status,e.message,true);}
 } finally {storyUploading=false;input.value='';input.disabled=false;}
}
// Delegate the story picker listener because loadStories() replaces its input markup.
document.addEventListener('change',event=>{if(event.target?.matches?.('#story-file'))uploadStory(event);});

async function loadStoryHighlights(){
 const box=$('#story-highlights-list');if(!box||!currentUser)return;
 box.innerHTML='<span class="editor-help">Loading your highlights…</span>';
 try{
  const {data:albums,error}=await supabase.from('story_highlights').select('id,title,created_at').eq('user_id',currentUser.id).order('created_at',{ascending:false}).limit(30);
  if(error)throw error;
  if(!albums?.length){box.innerHTML='<div class="empty-state">No highlights yet. Open one of your stories and choose “Save to Highlight”.</div>';return;}
  const ids=albums.map(a=>a.id);
  const {data:items,error:itemError}=await supabase.from('story_highlight_items').select('highlight_id').in('highlight_id',ids);
  if(itemError)throw itemError;
  const counts=new Map();(items||[]).forEach(i=>counts.set(i.highlight_id,(counts.get(i.highlight_id)||0)+1));
  box.innerHTML=albums.map(a=>'<button type="button" class="story-highlight-chip" data-story-highlight="'+a.id+'"><span class="story-highlight-icon">✦</span><b>'+escapeHTML(a.title)+'</b><small>'+(counts.get(a.id)||0)+' saved</small></button>').join('');
 }catch(error){box.innerHTML='<div class="empty-state">Highlights unavailable: '+escapeHTML(error.message)+'</div>';}
}
async function saveStoryToHighlight(story){
 if(!story||story.user_id!==currentUser?.id)return;
 const title=(window.prompt('Enter a Highlight name (up to 40 characters):')||'').trim().slice(0,40);
 if(!title)return;
 const button=$('[data-story-save-highlight]');if(button)button.disabled=true;
 try{
  let {data:album,error}=await supabase.from('story_highlights').select('id').eq('user_id',currentUser.id).eq('title',title).maybeSingle();
  if(error)throw error;
  if(!album){const created=await supabase.from('story_highlights').insert({user_id:currentUser.id,title}).select('id').single();if(created.error)throw created.error;album=created.data;}
  const {data:existing,error:existingError}=await supabase.from('story_highlight_items').select('id').eq('highlight_id',album.id).eq('story_id',story.id).maybeSingle();
  if(existingError)throw existingError;
  if(existing){message(status,'This story is already saved in that Highlight.');return;}
  const {count,error:countError}=await supabase.from('story_highlight_items').select('id',{count:'exact',head:true}).eq('highlight_id',album.id);
  if(countError)throw countError;
  const {error:insertError}=await supabase.from('story_highlight_items').insert({highlight_id:album.id,user_id:currentUser.id,story_id:story.id,media_url:story.media_url,media_type:story.media_type,caption:story.caption||'',position:count||0});
  if(insertError)throw insertError;
  message(status,'Story saved to “'+title+'” Highlights.');await loadStoryHighlights();
 }catch(error){message(status,error.message||'Could not save this story.',true);}
 finally{if(button)button.disabled=false;}
}
async function openStoryHighlight(highlightId){
 try{
  const {data:items,error}=await supabase.from('story_highlight_items').select('id,story_id,user_id,media_url,media_type,caption,created_at').eq('highlight_id',highlightId).order('position').order('created_at');
  if(error)throw error;
  if(!items?.length){message(status,'This Highlight has no saved stories yet.');return;}
  let index=0;
  const show=async()=>{
   index=Math.max(0,Math.min(items.length-1,index));
   await viewStory(items[index],{full_name:currentProfile?.full_name||'Your Highlight'});
   if(items.length<2)return;
   const holder=$('#story-viewer-content');
   const nav=document.createElement('div');nav.className='story-highlight-navigation';
   const label=document.createElement('span');label.textContent=(index+1)+' / '+items.length;
   const prev=document.createElement('button');prev.type='button';prev.textContent='Previous';prev.disabled=index===0;
   const next=document.createElement('button');next.type='button';next.textContent='Next';next.disabled=index===items.length-1;
   prev.addEventListener('click',()=>{index--;show();});
   next.addEventListener('click',()=>{index++;show();});
   nav.append(prev,label,next);holder.append(nav);
  };
  await show();
 }catch(error){message(status,error.message||'Could not open Highlight.',true);}
}
let storyViewRequest=0;
async function viewStory(story,person){
 const request=++storyViewRequest;
 if(!story)return;
 const holder=$('#story-viewer-content');
 const viewer=$('#story-viewer');
 const mediaUrl=await getPrivateMediaUrl(story.media_url,'stories-media');
 if(request!==storyViewRequest)return;
 if(!mediaUrl){message(status,'Story media could not be loaded. Please refresh Stories.',true);return;}
 if(story.media_type==='video'){
  holder.innerHTML='<video controls autoplay muted playsinline preload="auto" src="'+escapeHTML(mediaUrl)+'"></video><p>'+escapeHTML(person?.full_name||'DILORA Member')+' · '+escapeHTML(story.caption||'')+'</p>';
 }else{
  holder.innerHTML='<img src="'+escapeHTML(mediaUrl)+'" alt="Story"><p>'+escapeHTML(person?.full_name||'DILORA Member')+' · '+escapeHTML(story.caption||'')+'</p>';
 }
 if(story.user_id===currentUser?.id){const save=document.createElement('button');save.type='button';save.className='button button-small story-save-highlight';save.dataset.storySaveHighlight='1';save.textContent='＋ Save to Highlight';save.addEventListener('click',()=>saveStoryToHighlight(story));holder.append(save);}
 viewer.hidden=false;
}
let reelOffset=0;
const REEL_PAGE_SIZE=4;
let reelLoading=false;
let reelHasMore=true;
async function loadReels(reset=true){
 const box=$('#reels-list'),more=$('#reels-load-more');
 if(reelLoading)return {hasMore:reelHasMore};
 reelLoading=true;
 if(reset){reelHasMore=true;reelOffset=0;if(box)box.innerHTML='<div class="empty-state">Loading Reels…</div>';}
 if(more){more.disabled=true;more.hidden=true;more.textContent='Loading…';}
 try{
  const start=reelOffset;
  const {data:videos,error}=await supabase.from('posts').select('id,user_id,content,media_url,thumbnail_url,created_at').eq('media_type','video').not('media_url','is',null).order('created_at',{ascending:false}).range(start,start+REEL_PAGE_SIZE-1);
  if(error)throw error;
  reelOffset+=((videos||[]).length);
  const rows=(videos||[]).filter(v=>!mutedUserIds.has(v.user_id));
  const profilePromise=rows.length?supabase.from('profiles').select('id,full_name,username,avatar_url').in('id',[...new Set(rows.map(v=>v.user_id))]):Promise.resolve({data:[]});
  const visibleVideos=await Promise.all(rows.map(signPostMedia));
  const markup=visibleVideos.filter(v=>v.media_url).map(v=>'<article class="reel-card" data-reel-id="'+escapeHTML(v.id)+'" data-reel-author="'+escapeHTML(v.user_id)+'"><div class="reel-card-media"><video muted playsinline preload="none" '+(v.thumbnail_url?'poster="'+escapeHTML(v.thumbnail_url)+'" ':'')+'src="'+escapeHTML(v.media_url)+'"></video><button class="reel-open-fullscreen" type="button" aria-label="Play Reel full screen">▶<span>Play full screen</span></button></div><div class="reel-card-author"><b class="reel-author-name">DILORA Member</b><small class="reel-author-handle">@member</small><p>'+escapeHTML(v.content||'')+'</p><button type="button" data-reel-copyright="'+escapeHTML(v.id)+'">Report copyright audio</button></div></article>').join('');
  profilePromise.then(result=>{if(result.error){console.warn('Reel creator details unavailable:',result.error);return;}const map=new Map((result.data||[]).map(p=>[p.id,p]));box.querySelectorAll('.reel-card').forEach(card=>{const p=map.get(card.dataset.reelAuthor);if(!p)return;const name=card.querySelector('.reel-author-name'),handle=card.querySelector('.reel-author-handle');if(name)name.textContent=p.full_name||'DILORA Member';if(handle)handle.textContent='@'+(p.username||'member');});}).catch(error=>console.warn('Reel creator details unavailable:',error));
  if(reset)box.innerHTML=markup||'<div class="empty-state">No Reels to show right now.</div>';
  else if(markup)box.insertAdjacentHTML('beforeend',markup);
  const hasMore=(videos||[]).length===REEL_PAGE_SIZE;
  reelHasMore=hasMore;
  if(more){more.hidden=!hasMore;more.disabled=false;more.textContent=hasMore?'Load more Reels':'No more Reels';}
 }catch(error){
  if(reset)box.innerHTML='<div class="empty-state">'+escapeHTML(error.message||'Reels could not be loaded.')+'</div>';
  if(more){more.hidden=false;more.disabled=false;more.textContent='Retry loading Reels';}
  return {hasMore:false,error:true};
 }finally{reelLoading=false;}
}

let activeReelOverlay=null;
function closeReelOverlay(){
 const overlay=activeReelOverlay;if(!overlay)return;
 activeReelOverlay=null;
 const video=overlay.querySelector('video');if(video){video.pause();video.removeAttribute('src');video.load();}
 if(document.fullscreenElement===overlay&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
 overlay.remove();document.body.classList.remove('dilora-reel-open');
}
function openReelOverlay(card){
 const source=card.querySelector('video');const sourceUrl=source?.getAttribute('src')||source?.currentSrc||source?.src;if(!sourceUrl){window.alert('Reel video URL abhi available nahi hai. Dobara refresh karein.');return;}
 closeReelOverlay();
 const overlay=document.createElement('div');overlay.className='dilora-reel-overlay';overlay.setAttribute('role','dialog');overlay.setAttribute('aria-modal','true');overlay.setAttribute('aria-label','Reel video');
 overlay.style.cssText='position:fixed;inset:0;z-index:100000;background:#000;display:flex;align-items:center;justify-content:center;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
 const video=document.createElement('video');video.setAttribute('playsinline','');video.setAttribute('webkit-playsinline','');video.poster=source.getAttribute('poster')||'';video.controls=true;video.autoplay=true;video.playsInline=true;video.preload='auto';video.muted=true;video.style.cssText='width:100%;height:100%;max-height:100dvh;object-fit:contain;background:#000';
 const close=document.createElement('button');close.type='button';close.textContent='×';close.setAttribute('aria-label','Close Reel');close.style.cssText='position:absolute;z-index:2;top:max(12px,env(safe-area-inset-top));right:14px;width:44px;height:44px;border:0;border-radius:50%;background:#222c;color:#fff;font-size:30px';
 const note=document.createElement('div');note.textContent='Loading video…';note.style.cssText='position:absolute;bottom:20px;left:12px;right:12px;text-align:center;color:white;font:14px system-ui;pointer-events:none';
 video.addEventListener('playing',()=>note.remove(),{once:true});video.addEventListener('error',()=>{note.textContent='Video load nahi hua. Network ya video format check karein.';});video.addEventListener('waiting',()=>{note.textContent='Video buffering…';});video.addEventListener('stalled',()=>{note.textContent='Network slow hai. Video dobara load ho raha hai…';});
 close.addEventListener('click',closeReelOverlay);overlay.addEventListener('click',e=>{if(e.target===overlay)closeReelOverlay();});
 overlay.append(video,close,note);document.body.appendChild(overlay);document.body.classList.add('dilora-reel-open');activeReelOverlay=overlay;
 prepareAdaptivePlayback(video,sourceUrl).then(()=>{if(activeReelOverlay!==overlay)return;const play=video.play();if(play?.catch)play.catch(()=>{note.textContent='Play button dabakar video shuru karein.';video.controls=true;});}).catch(error=>{note.textContent=error.message||'Video load nahi hua. Network ya video format check karein.';video.controls=true;});
 if(overlay.requestFullscreen)overlay.requestFullscreen().catch(()=>{});
}
document.addEventListener('click',event=>{
 const button=event.target.closest('.reel-open-fullscreen');if(!button)return;
 event.preventDefault();event.stopPropagation();const card=button.closest('.reel-card');if(card)openReelOverlay(card);
});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&activeReelOverlay)closeReelOverlay();});
window.diloraLoadMoreReels=async()=>{if(!reelHasMore)return {hasMore:false};try{const result=await loadReels(false);return result||{hasMore:reelHasMore};}catch(error){return {hasMore:false,error:true};}};


let reelGreenScreenEnabled=false,reelBeautyEnabled=false,reelTemplateText='',reelLastRecordedBlob=null;
function setReelStudioStatus(t){const n=$('#reel-studio-status');if(n)n.textContent=t;}
function openReelCreatorTools(){ $('#reel-creator-tools').hidden=false;$('#reel-camera-effect-rail').hidden=true;$('#reel-camera-tools-bottom').hidden=true; }
function closeReelCreatorTools(){ $('#reel-creator-tools').hidden=true;$('#reel-camera-effect-rail').hidden=false;$('#reel-camera-tools-bottom').hidden=false; }
function applyReelBeauty(){const level=Number($('#reel-beauty-level').value||0);$('#reel-camera-preview').style.filter=[reelCameraFilter,level?'brightness('+(1+level/500)+') saturate('+(1+level/180)+') contrast(.98)':''].filter(Boolean).join(' ');}
function applyReelTemplate(){const v=$('#reel-template-select').value,title=$('#reel-template-title').value.trim(),labels={breaking:'BREAKING NEWS',vlog:'MY DAILY VLOG',dance:'DANCE TIME',quote:'A MOMENT TO REMEMBER'};reelTemplateText=v?(title||labels[v]):'';const n=$('#reel-template-overlay');n.textContent=reelTemplateText;n.hidden=!reelTemplateText;setReelStudioStatus(reelTemplateText?'Template applied to camera preview.':'Template cleared.');}
function openReelDraftDB(){return new Promise((resolve,reject)=>{const q=indexedDB.open('dilora-reel-drafts',1);q.onupgradeneeded=()=>q.result.createObjectStore('drafts');q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});}
async function saveReelDraft(){try{const db=await openReelDraftDB(),tx=db.transaction('drafts','readwrite');tx.objectStore('drafts').put({blob:reelLastRecordedBlob,script:$('#reel-teleprompter-text').value,template:reelTemplateText,musicName:reelCameraMusic?.name||'',savedAt:Date.now()},'latest');await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onerror=()=>no(tx.error);});db.close();setReelStudioStatus(reelLastRecordedBlob?'Draft saved on this device.':'Camera settings saved; record a clip to save video.');}catch(e){setReelStudioStatus('Draft save failed: '+(e.message||'storage unavailable'));}}
async function loadReelDraft(){try{const db=await openReelDraftDB(),tx=db.transaction('drafts','readonly'),q=tx.objectStore('drafts').get('latest');const d=await new Promise((ok,no)=>{q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error);});db.close();if(!d){setReelStudioStatus('No saved draft found.');return;}$('#reel-teleprompter-text').value=d.script||'';reelTemplateText=d.template||'';$('#reel-template-overlay').textContent=reelTemplateText;$('#reel-template-overlay').hidden=!reelTemplateText;if(d.blob){reelLastRecordedBlob=d.blob;$('#reel-record-review').hidden=false;$('#reel-review-video').src=URL.createObjectURL(d.blob);}setReelStudioStatus('Draft loaded on this device.');}catch(e){setReelStudioStatus('Draft load failed: '+(e.message||'storage unavailable'));}}
function drawReelGreenScreen(ctx,w,h){if(!reelGreenScreenEnabled)return;try{const frame=ctx.getImageData(0,0,w,h),d=frame.data,blue=$('#reel-greenscreen-color').value==='blue';for(let i=0;i<d.length;i+=4){const r=d[i],g=d[i+1],b=d[i+2],key=blue?(b>r*1.18&&b>g*1.08):(g>r*1.18&&g>b*1.12);if(key&&Math.max(r,g,b)-Math.min(r,g,b)>28){d[i]=35;d[i+1]=25;d[i+2]=65;d[i+3]=255;}}ctx.putImageData(frame,0,0);}catch{}}
async function openReelCamera(){
 const modal=$('#reel-camera-modal');modal.hidden=false;document.body.classList.add('reel-camera-open');
 $('#reel-music-page').hidden=true;$('#reel-record-review').hidden=true;await startReelCamera();
}
let reelCameraRequest=0;
async function startReelCamera(){
 const request=++reelCameraRequest; let acquired=null;
 try{
  stopReelCameraStream();
  if(!navigator.mediaDevices?.getUserMedia)throw new Error('Camera is unavailable. Check Android camera permission and use the installed app.');
  const constraints={audio:{echoCancellation:true,noiseSuppression:true},video:{facingMode:{ideal:reelCameraFacing},width:{ideal:1080},height:{ideal:1920},frameRate:{ideal:30,max:30}}};
  acquired=await navigator.mediaDevices.getUserMedia(constraints);
  if(request!==reelCameraRequest){acquired.getTracks().forEach(t=>t.stop());return;}
  reelCameraStream=acquired;
  const video=$('#reel-camera-preview');video.srcObject=reelCameraStream;video.style.filter=reelCameraFilter;video.style.objectFit='contain';video.style.transform='none';await video.play();
  if(request!==reelCameraRequest)return;
  const track=reelCameraStream.getVideoTracks()[0];try{const caps=track?.getCapabilities?.();if(caps?.zoom&&caps.zoom.min!=null)await track.applyConstraints({advanced:[{zoom:caps.zoom.min}]});}catch(e){console.debug('Minimum zoom unavailable',e);}const settings=track?.getSettings?.()||{};
  if(request!==reelCameraRequest)return;
  video.style.transform=(settings.facingMode||reelCameraFacing)==='user'?'scaleX(-1)':'none';
  message($('#reel-camera-status'),'Camera ready · '+(settings.width||video.videoWidth)+' × '+(settings.height||video.videoHeight));
  $('#reel-camera-top-status').textContent='Live camera';
 }catch(error){
  if(request!==reelCameraRequest){if(acquired)acquired.getTracks().forEach(t=>t.stop());return;}
  if(acquired)acquired.getTracks().forEach(t=>t.stop());
  if(reelCameraStream===acquired)reelCameraStream=null;
  const name=error?.name||'';
  const detail=name==='NotAllowedError'||name==='SecurityError'?'Camera permission denied. Android Settings → Apps → DILORA LIVE → Permissions → Camera and Microphone → Allow.':(error.message||'Camera could not start.');
  message($('#reel-camera-status'),detail,true);
  $('#reel-camera-top-status').textContent='Permission needed';
 }
}
function stopReelCameraStream(){
 if(reelCameraStream){reelCameraStream.getTracks().forEach(track=>track.stop());reelCameraStream=null;}
 if(reelCameraCanvasFrame)cancelAnimationFrame(reelCameraCanvasFrame);reelCameraCanvasFrame=0;
 if(reelCameraAudioContext){reelCameraAudioContext.close().catch(()=>{});reelCameraAudioContext=null;}
}
function closeReelCamera(){
 ++reelCameraRequest;
 clearTimeout(reelCameraMaxTimer);reelCameraMaxTimer=null;
 if(reelCameraRecorder&&reelCameraRecorder.state!=='inactive')reelCameraRecorder.stop();
 stopReelCameraStream();$('#reel-camera-preview').srcObject=null;$('#reel-camera-modal').hidden=true;document.body.classList.remove('reel-camera-open');
}
function setReelCameraFilter(filter){
 reelCameraFilter=filter;const video=$('#reel-camera-preview');if(video)video.style.filter=filter;
 $('#reel-camera-effect-rail')?.querySelectorAll('[data-reel-effect]').forEach(b=>b.classList.toggle('active',b.dataset.reelEffect===filter));
}
function showReelCameraOptions(kind){
 if(kind==='music'){openReelMusicPage();return;}
 const box=$('#reel-camera-options');if(!box)return;
 const options={timer:[['0','Off'],['3','3 sec'],['5','5 sec'],['10','10 sec']],speed:[['0.5','0.5×'],['1','1×'],['1.5','1.5×'],['2','2×']]};
 box.hidden=false;
 if(kind==='music'){openReelMusicPage();return;}
 box.innerHTML='<div class="reel-camera-option-row">'+(options[kind]||[]).map(([value,label])=>'<button type="button" data-reel-option="'+value+'" data-reel-kind="'+kind+'">'+label+'</button>').join('')+'</div>';
}
let reelAudioTab='music',reelAudioRequest=0;
const reelAudioCategories={music:[['instrumental music','Instrumental'],['dance music','Dance'],['Indian music','Indian'],['electronic music','Electronic']],songs:[['Hindi songs','Hindi'],['Assamese songs','Assamese'],['Bengali songs','Bengali'],['English songs','English'],['Punjabi songs','Punjabi'],['folk songs','Folk']]};
function setReelAudioTab(tab){
 if(!reelAudioCategories[tab])return;
 reelAudioTab=tab;
 window.__diloraMusicPreview?.pause();window.__diloraMusicPreview=null;
 document.querySelectorAll('[data-audio-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.audioTab===tab)));
 const categories=$('#reel-audio-categories');categories.replaceChildren();
 reelAudioCategories[tab].forEach(([query,label])=>{const b=document.createElement('button');b.type='button';b.dataset.musicQuery=query;b.textContent=label;categories.appendChild(b);});
 const query=tab==='songs'?'Hindi songs':'instrumental music';$('#reel-music-search').value=query;searchReelMusic(query);
}
document.addEventListener('click',e=>{const tab=e.target.closest('[data-audio-tab]');if(tab)setReelAudioTab(tab.dataset.audioTab);});
async function openReelMusicPage(query='instrumental music'){
 $('#reel-music-page').hidden=false;$('#reel-camera-effect-rail').hidden=true;$('#reel-camera-tools-bottom').hidden=true;
 setReelAudioTab('music');
}
function closeReelMusicPage(){
 $('#reel-music-page').hidden=true;$('#reel-camera-effect-rail').hidden=false;$('#reel-camera-tools-bottom').hidden=false;
}
// Fail closed: only explicitly marked CC0 1.0 or Public Domain Mark 1.0.
function isReelPublicDomain(meta){
 const url=String(meta.LicenseUrl?.value||'').trim();
 try{const u=new URL(url);if(!['http:','https:'].includes(u.protocol)||!['creativecommons.org','www.creativecommons.org'].includes(u.hostname.toLowerCase()))return false;
 const path=u.pathname.replace(/\/+$/,'').toLowerCase();
 return path==='/publicdomain/zero/1.0'||path==='/publicdomain/mark/1.0';
 }catch{return false;}
}
async function searchReelMusic(query){
 const request=++reelAudioRequest;window.__diloraReelMusicResults=[];const list=$('#reel-music-list');list.innerHTML='<p>Searching open-license '+(reelAudioTab==='songs'?'songs':'music')+'…</p>';
 try{
  const params=new URLSearchParams({action:'query',generator:'search',gsrsearch:'filetype:audio '+query,gsrnamespace:'6',gsrlimit:'24',prop:'imageinfo',iiprop:'url|mime|extmetadata',format:'json',origin:'*'});
  const response=await fetch('https://commons.wikimedia.org/w/api.php?'+params.toString());
  if(!response.ok)throw new Error('Music library is temporarily unavailable.');
  const data=await response.json();if(request!==reelAudioRequest)return;const pages=Object.values(data.query?.pages||{});
  const tracks=pages.map(p=>{const info=p.imageinfo?.[0]||{},meta=info.extmetadata||{};return {title:(p.title||'').replace(/^File:/,''),url:info.url,mime:info.mime||'',license:(meta.LicenseShortName?.value||'Licence details unavailable').replace(/<[^>]*>/g,''),artist:(meta.Artist?.value||'Unknown artist').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&'),description:(meta.UsageTerms?.value||'').replace(/<[^>]*>/g,''),publicDomain:isReelPublicDomain(meta)}}).filter(t=>t.publicDomain&&t.url&&t.mime.startsWith('audio/'));
  if(!tracks.length){list.innerHTML='<p>No explicitly CC0 or Public Domain audio found. Try another search.</p>';return;}
  list.innerHTML=tracks.map((t,i)=>'<article class="reel-music-item"><div class="reel-music-track-info"><b>'+escapeHTML(t.title)+'</b><small>'+escapeHTML(t.artist.slice(0,110))+'</small><small>Licence: '+escapeHTML(t.license)+'</small></div><div class="reel-music-track-actions"><button type="button" data-music-preview="'+i+'">Listen</button><button type="button" data-music-use="'+i+'">Use</button><button type="button" data-music-download="'+i+'">Download</button></div></article>').join('');
  window.__diloraReelMusicResults=tracks;
 }catch(error){if(request===reelAudioRequest)list.innerHTML='<p>'+escapeHTML(error.message||'Could not load music.')+'</p>';}
}
async function downloadReelMusic(index){
 const track=window.__diloraReelMusicResults?.[index];if(!track?.publicDomain)return;
 const button=$('#reel-music-list')?.querySelector('[data-music-download="'+index+'"]');if(button){button.disabled=true;button.textContent='Downloading…';}
 try{
  const response=await fetch(track.url,{mode:'cors'});if(!response.ok)throw new Error('Download unavailable.');
  const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=track.title.replace(/[^a-z0-9._-]/gi,'_');document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
   if(button)button.textContent='Download started';
 }catch(error){if(button){button.disabled=false;button.textContent='Retry download';}message($('#reel-camera-status'),'Download failed. Check your connection and try again.',true);}
}
async function useReelMusic(index){
 const track=window.__diloraReelMusicResults?.[index];if(!track)return;
 message($('#reel-camera-status'),'Preparing selected music…');
 try{
  const response=await fetch(track.url,{mode:'cors'});if(!response.ok)throw new Error('Download this track first, then choose it from your device.');
  const blob=await response.blob();reelCameraMusic=new File([blob],track.title.replace(/[^a-z0-9._-]/gi,'_'),{type:blob.type||track.mime});
  reelCameraMusic.name=track.title;
  $('#reel-camera-selected-music').textContent='♫ '+track.title;$('#reel-camera-selected-music').hidden=false;
  $('#reel-camera-music-hint').textContent='♫ '+track.title.slice(0,30);
  closeReelMusicPage();message($('#reel-camera-status'),'Music selected. It will play while you record.');
 }catch(error){
  message($('#reel-camera-status'),error.message||'Could not load this track. Use Download, then choose your audio file.',true);
 }
}
function drawReelCameraFrame(){
 const video=$('#reel-camera-preview');if(!reelCameraCanvas||!video.videoWidth){reelCameraCanvasFrame=requestAnimationFrame(drawReelCameraFrame);return;}
 const ctx=reelCameraCanvas.getContext('2d',{alpha:false});const w=reelCameraCanvas.width,h=reelCameraCanvas.height;
 ctx.save();ctx.clearRect(0,0,w,h);const beauty= reelBeautyEnabled?Number($('#reel-beauty-level')?.value||0):0;ctx.filter=[reelCameraFilter,beauty?'brightness('+(1+beauty/500)+') saturate('+(1+beauty/180)+') contrast(.98)':''].filter(Boolean).join(' ');
 const scale=Math.min(w/video.videoWidth,h/video.videoHeight),sw=video.videoWidth*scale,sh=video.videoHeight*scale,sx=(w-sw)/2,sy=(h-sh)/2;
 /* Record the actual camera orientation; do not mirror saved video. */
 ctx.drawImage(video,sx,sy,sw,sh);ctx.restore();drawReelGreenScreen(ctx,w,h);if(reelTemplateText){ctx.save();ctx.fillStyle='rgba(10,10,18,.68)';ctx.fillRect(0,h-150,w,100);ctx.fillStyle='#fff';ctx.font='bold 42px sans-serif';ctx.textAlign='center';ctx.fillText(reelTemplateText.slice(0,34),w/2,h-88);ctx.restore();}reelCameraCanvasFrame=requestAnimationFrame(drawReelCameraFrame);
}
async function recordReelFromCamera(){
 if(!reelCameraStream){message($('#reel-camera-status'),'Camera is not ready.',true);return;}
 if(!window.MediaRecorder){message($('#reel-camera-status'),'Video recording is not supported on this device.',true);return;}
 const button=$('#reel-camera-record');button.disabled=true;
 const cameraRequest=reelCameraRequest;
 try{
  const countdown=$('#reel-camera-countdown');
  for(let n=reelCameraTimer;n>0;n--){countdown.textContent=String(n);countdown.hidden=false;await new Promise(resolve=>setTimeout(resolve,1000));}
  countdown.hidden=true;
  if(cameraRequest!==reelCameraRequest||!reelCameraStream)return;
  const video=$('#reel-camera-preview');
  const sourceW=video.videoWidth||1080,sourceH=video.videoHeight||1920;
  const cropRatio=9/16,sourceRatio=sourceW/sourceH;
  const outW=Math.min(1080,sourceRatio>cropRatio?Math.round(sourceH*cropRatio):sourceW);
  const outH=Math.round(outW/cropRatio);
  reelCameraCanvas=document.createElement('canvas');reelCameraCanvas.width=Math.max(720,outW);reelCameraCanvas.height=Math.round(reelCameraCanvas.width/cropRatio);
  const canvasStream=reelCameraCanvas.captureStream(30);reelCameraCanvasFrame=requestAnimationFrame(drawReelCameraFrame);
  if(reelCameraMusic){
   try{
    reelCameraAudioContext=new AudioContext();await reelCameraAudioContext.resume();
    const mixedAudio=reelCameraAudioContext.createMediaStreamDestination();
    const micTracks=reelCameraStream.getAudioTracks();
    if(micTracks.length){const micSource=reelCameraAudioContext.createMediaStreamSource(new MediaStream(micTracks));micSource.connect(mixedAudio);}
    reelCameraMusicElement=new Audio(URL.createObjectURL(reelCameraMusic));reelCameraMusicElement.crossOrigin='anonymous';reelCameraMusicElement.loop=true;
    const musicSource=reelCameraAudioContext.createMediaElementSource(reelCameraMusicElement);musicSource.connect(mixedAudio);mixedAudio.stream.getAudioTracks().forEach(track=>canvasStream.addTrack(track));
    await reelCameraMusicElement.play();
   }catch(error){reelCameraStream.getAudioTracks().forEach(track=>canvasStream.addTrack(track));message($('#reel-camera-status'),'Music mixing failed; recording with microphone only.',true);}
  }else{reelCameraStream.getAudioTracks().forEach(track=>canvasStream.addTrack(track));}
  const type=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
  reelCameraChunks=[];reelCameraRecorder=new MediaRecorder(canvasStream,{...(type?{mimeType:type}:{}),videoBitsPerSecond:12000000,audioBitsPerSecond:192000});
  reelCameraRecorder.ondataavailable=e=>{if(e.data?.size)reelCameraChunks.push(e.data);};
  reelCameraRecorder.onstop=()=>{
   clearTimeout(reelCameraMaxTimer);reelCameraMaxTimer=null;
   const blob=new Blob(reelCameraChunks,{type:reelCameraRecorder.mimeType||'video/webm'});
   reelLastRecordedBlob=blob;
   const file=new File([blob],'dilora-reel-'+Date.now()+'.webm',{type:blob.type});
   const input=$('#reel-upload-file'),transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;
   stopReelCameraStream();canvasStream.getTracks().forEach(t=>t.stop());
   if(reelCameraMusicElement){reelCameraMusicElement.pause();reelCameraMusicElement.src='';reelCameraMusicElement=null;}
   $('#reel-camera-preview').srcObject=null;$('#reel-camera-effect-rail').hidden=true;$('#reel-camera-tools-bottom').hidden=true;
   $('#reel-record-review').hidden=false;$('#reel-review-video').src=URL.createObjectURL(blob);
   message($('#reel-review-status'),'Preview your recording. Retake or upload when ready.');
   button.disabled=false;button.classList.remove('recording');
  };
  reelCameraRecorder.start(250);button.classList.add('recording');button.innerHTML='<span></span>';
  message($('#reel-camera-status'),'Recording… maximum 60 seconds. Tap the red button to finish early.');
  clearTimeout(reelCameraMaxTimer);reelCameraMaxTimer=setTimeout(()=>{if(reelCameraRecorder&&reelCameraRecorder.state==='recording'){message($('#reel-camera-status'),'60-second limit reached. Preparing your Reel…');reelCameraRecorder.stop();button.classList.remove('recording');}},60000);
  button.disabled=false;
 }catch(error){button.disabled=false;message($('#reel-camera-status'),error.message||'Could not start recording.',true);}
}

function closeGalleryReelCrop(){
 const modal=$('#reel-gallery-crop');if(modal)modal.hidden=true;
 if(reelGalleryVideo){reelGalleryVideo.pause();reelGalleryVideo.removeAttribute('src');reelGalleryVideo.load();reelGalleryVideo=null;}
 if(reelGalleryObjectUrl){URL.revokeObjectURL(reelGalleryObjectUrl);reelGalleryObjectUrl='';}
}
function updateGalleryReelRange(){
 const start=$('#reel-gallery-start'),end=$('#reel-gallery-end');
 if(!start||!end)return;
 reelGalleryStart=Math.max(0,Math.min(Number(start.value)||0,Math.max(0,reelGalleryDuration-1)));
 reelGalleryEnd=Math.max(reelGalleryStart+1,Math.min(Number(end.value)||1,reelGalleryDuration,reelGalleryStart+60));
 end.value=String(reelGalleryEnd);
 $('#reel-gallery-start-label').textContent=reelGalleryStart+'s';
 $('#reel-gallery-end-label').textContent=reelGalleryEnd+'s';
 $('#reel-gallery-selected-duration').textContent=(reelGalleryEnd-reelGalleryStart)+' / 60 sec';
 if(reelGalleryVideo&&Math.abs(reelGalleryVideo.currentTime-reelGalleryStart)>1)reelGalleryVideo.currentTime=reelGalleryStart;
}
function openGalleryReelCrop(){
 const file=$('#reel-upload-file')?.files?.[0];if(!file)return;
 const ext=(file.name.split('.').pop()||'').toLowerCase();
 const allowed=['mp4','m4v','mov','webm'];
 if(!allowed.includes(ext)){message($('#reel-upload-status'),'Choose an MP4, M4V, MOV or WebM video.',true);return;}
 reelGallerySourceFile=file;
 if(reelGalleryObjectUrl)URL.revokeObjectURL(reelGalleryObjectUrl);
 reelGalleryObjectUrl=URL.createObjectURL(file);
 reelGalleryVideo=$('#reel-gallery-preview');reelGalleryVideo.src=reelGalleryObjectUrl;
 reelGalleryVideo.onloadedmetadata=()=>{
  reelGalleryDuration=Math.max(1,Math.floor(reelGalleryVideo.duration||1));
  reelGalleryStart=0;reelGalleryEnd=Math.min(60,reelGalleryDuration);
  const a=$('#reel-gallery-start'),b=$('#reel-gallery-end');
  a.max=String(Math.max(0,reelGalleryDuration-1));a.value='0';
  b.max=String(reelGalleryDuration);b.value=String(reelGalleryEnd);
  $('#reel-gallery-duration').textContent='Video length: '+Math.floor(reelGalleryDuration/60)+'m '+(reelGalleryDuration%60)+'s';
  $('#reel-gallery-crop').hidden=false;updateGalleryReelRange();
 };
 reelGalleryVideo.onerror=()=>message($('#reel-upload-status'),'This video format cannot be previewed on this device.',true);
}
async function createGalleryReelClip(){
 const video=reelGalleryVideo,file=reelGallerySourceFile,button=$('#reel-gallery-use');
 if(!video||!file)return;
 if(!video.captureStream&&!video.mozCaptureStream){message($('#reel-gallery-status'),'Video trimming is not supported by this device. Try another MP4/WebM video.',true);return;}
 const duration=Math.min(60,reelGalleryEnd-reelGalleryStart);
 if(duration<1){message($('#reel-gallery-status'),'Select at least 1 second.',true);return;}
 button.disabled=true;message($('#reel-gallery-status'),'Preparing your '+duration+'-second Reel…');
 let stream=null,recorder=null,timer=null;
 try{
  const capture=video.captureStream?video.captureStream.bind(video):video.mozCaptureStream.bind(video);
  stream=capture();
  const mime=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));
  if(!mime)throw new Error('Video trimming is not supported by this browser.');
  const chunks=[];recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:8000000});
  const stopped=new Promise((resolve,reject)=>{
   recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data);};
   recorder.onerror=()=>reject(new Error('Could not trim this video.'));
   recorder.onstop=()=>resolve();
  });
  video.pause();
  const start=Math.max(0,reelGalleryStart);
  if(Math.abs(video.currentTime-start)>0.02){
   await new Promise((resolve,reject)=>{
    let timeout;
    const cleanup=()=>{clearTimeout(timeout);video.removeEventListener('seeked',done);video.removeEventListener('error',fail);};
    const done=()=>{cleanup();resolve();};
    const fail=()=>{cleanup();reject(new Error('Could not seek to selected start point.'));};
    video.addEventListener('seeked',done,{once:true});video.addEventListener('error',fail,{once:true});
    timeout=setTimeout(fail,5000);video.currentTime=start;
   });
  }
  recorder.start(200);await video.play();
  timer=setTimeout(()=>{if(recorder.state==='recording')recorder.stop();video.pause();},duration*1000);
  await stopped;clearTimeout(timer);
  stream.getTracks().forEach(t=>t.stop());
  const blob=new Blob(chunks,{type:recorder.mimeType||'video/webm'});
  if(!blob.size)throw new Error('Trimmed video is empty. Please try again.');
  const trimmed=new File([blob],'dilora-reel-'+Date.now()+'.webm',{type:blob.type});
  const transfer=new DataTransfer();transfer.items.add(trimmed);$('#reel-upload-file').files=transfer.files;
  closeGalleryReelCrop();message($('#reel-upload-status'),'60-second Reel clip ready. Starting upload…');await uploadReel();
 }catch(error){
  if(timer)clearTimeout(timer);if(stream)stream.getTracks().forEach(t=>t.stop());
  message($('#reel-gallery-status'),error.message||'Could not prepare this Reel.',true);
 }finally{button.disabled=false;}
}

function requireReelRights(){
 const box=$('#reel-rights-confirm');if(box?.checked)return true;
 message($('#reel-upload-status'),'Please confirm you have rights to all audio and video before uploading.',true);box?.focus();return false;
}
async function uploadReel(){
 const input=$('#reel-upload-file'),file=input?.files?.[0];if(!file||!requireReelRights())return;
 const ext=(file.name.split('.').pop()||'').toLowerCase();
 const byExtension={mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',webm:'video/webm'};
 const detected=(file.type||'').toLowerCase();
 const normalized=['video/mp4','video/webm','video/quicktime','video/x-m4v'].includes(detected)?(detected==='video/x-m4v'?'video/mp4':detected):(byExtension[ext]||'');
 if(!['video/mp4','video/webm','video/quicktime'].includes(normalized)){input.value='';message($('#reel-upload-status'),'Please choose an MP4, M4V, MOV or WebM video.',true);return;}
 if(file.size>50*1024*1024){input.value='';message($('#reel-upload-status'),'Reel must be 50 MB or less.',true);return;}
 const caption=window.prompt('Add a caption for your Reel (optional):')||'';
 const path=currentUser.id+'/'+crypto.randomUUID()+'.'+(ext||'mp4');
 const button=$('#reel-upload-trigger');button.disabled=true;message($('#reel-upload-status'),'Uploading your Reel…');
 let uploaded=false,saved=false;
 try{
  await uploadLargeVideo(file,path,normalized,$('#reel-upload-status'));
  uploaded=true;
  // Store the Supabase object path, not a public URL or an expiring signed URL.
  // Playback resolves this path through the private post-media bucket and RLS.
  const {error}=await supabase.from('posts').insert({user_id:currentUser.id,content:caption.trim(),media_url:path,media_type:'video'});
  if(error)throw error;saved=true;input.value='';$('#reel-rights-confirm').checked=false;message($('#reel-upload-status'),'Your Reel has been uploaded.');await loadReels();await loadFeed();
 }catch(error){if(uploaded&&!saved)try{await supabase.storage.from('post-media').remove([path]);}catch{}message($('#reel-upload-status'),error.message||'Reel upload failed.',true);}
 finally{button.disabled=false;}
}

async function loadMessageInbox(){
 const box=$('#message-inbox-list'),badge=$('#message-unread-badge');
 const [{data:rows,error},{count:unread,error:unreadError}]=await Promise.all([
  supabase.from('direct_messages').select('id,sender_id,recipient_id,content,created_at,read_at').or('sender_id.eq.'+currentUser.id+',recipient_id.eq.'+currentUser.id).order('created_at',{ascending:false}).limit(100),
  supabase.from('direct_messages').select('id',{count:'exact',head:true}).eq('recipient_id',currentUser.id).is('read_at',null)
 ]);
 if(error||unreadError){box.innerHTML='<div class="empty-state">Inbox could not be loaded: '+escapeHTML((error||unreadError).message)+'</div>';return;}
 const messages=rows||[],latest=new Map();
 messages.forEach(m=>{const id=m.sender_id===currentUser.id?m.recipient_id:m.sender_id;if(!latest.has(id))latest.set(id,m);});
 const ids=[...latest.keys()];let profiles=[];
 if(ids.length){const result=await supabase.from('profiles').select('id,full_name,username').in('id',ids);if(result.error){box.innerHTML='<div class="empty-state">'+escapeHTML(result.error.message)+'</div>';return;}profiles=result.data||[];}
 const people=new Map(profiles.map(p=>[p.id,p])),unreadByPeer=new Map();
 messages.forEach(m=>{if(m.recipient_id===currentUser.id&&!m.read_at)unreadByPeer.set(m.sender_id,(unreadByPeer.get(m.sender_id)||0)+1);});
 badge.hidden=!(unread>0);badge.textContent=unread>99?'99+':String(unread||0);
 box.innerHTML=[...latest.entries()].map(([id,m])=>{const p=people.get(id)||{},count=unreadByPeer.get(id)||0;return '<button type="button" class="message-inbox-item" data-chat-peer="'+id+'"><span><b>'+escapeHTML(p.full_name||'DILORA Member')+'</b><small>@'+escapeHTML(p.username||'member')+'</small><small>'+escapeHTML((m.content||'').slice(0,72))+'</small></span><span class="message-inbox-meta"><small>'+new Date(m.created_at).toLocaleDateString()+'</small>'+(count?'<b class="unread-pill">'+count+'</b>':'')+'</span></button>';}).join('')||'<div class="empty-state">No conversations yet. Search a username above to start a chat.</div>';
}
async function openChatByUsername(){
 const username=$('#message-username').value.trim().replace(/^@/,'').toLowerCase();
 if(!username){message($('#message-status'),'Enter a username first.',true);return;}
 const {data,error}=await supabase.from('profiles').select('id,full_name,username').eq('username',username).maybeSingle();
 if(error||!data){message($('#message-status'),error?.message||'Username not found.',true);return;}
 if(data.id===currentUser.id){message($('#message-status'),'You cannot message yourself.',true);return;}
 if(blockedUserIds.has(data.id)){message($('#message-status'),'You cannot open this chat because one of these accounts has blocked the other.',true);return;}
 await selectChatPeer(data);
}
async function selectChatPeer(peer){
 chatLoadRequest++;
 if(blockedUserIds.has(peer.id)){message($('#message-status'),'Messaging is unavailable because one of these accounts has blocked the other.',true);return;}
 chatPeer=peer;$('#chat-peer').textContent=(peer.full_name||'DILORA Member')+' · @'+peer.username;
 await loadChat();
 if(chatPoll)clearInterval(chatPoll);
 chatPoll=setInterval(()=>{if(!document.hidden&&chatPeer&&!$('#view-messages').hidden)loadChat();},8000);
}
async function loadChat(){
 if(!chatPeer)return;
 const requestId=++chatLoadRequest,peerId=chatPeer.id;
 const {data,error}=await supabase.from('direct_messages').select('id,sender_id,recipient_id,content,created_at,read_at').or('and(sender_id.eq.'+currentUser.id+',recipient_id.eq.'+chatPeer.id+'),and(sender_id.eq.'+chatPeer.id+',recipient_id.eq.'+currentUser.id+')').order('created_at',{ascending:true}).limit(100);
 const box=$('#chat-list');
 if(requestId!==chatLoadRequest||chatPeer?.id!==peerId)return;
 if(error){box.innerHTML='<div class="empty-state">'+escapeHTML(error.message)+'</div>';return;}
 box.innerHTML=(data||[]).map(m=>'<div class="chat-bubble '+(m.sender_id===currentUser.id?'mine':'theirs')+'">'+escapeHTML(m.content)+'<small>'+new Date(m.created_at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})+'</small></div>').join('')||'<div class="empty-state">Say hello to start the conversation.</div>';
 box.scrollTop=box.scrollHeight;
 const unreadIds=(data||[]).filter(m=>m.recipient_id===currentUser.id&&!m.read_at).map(m=>m.id);
 if(unreadIds.length){const result=await supabase.from('direct_messages').update({read_at:new Date().toISOString()}).in('id',unreadIds);if(result.error)message($('#message-status'),'Read status could not update: '+result.error.message,true);}
 await loadMessageInbox();
}
async function sendChatMessage(event){
 event.preventDefault();if(!chatPeer){message($('#message-status'),'Open a chat with a username first.',true);return;}
 const form=event.currentTarget,button=form.querySelector('button[type="submit"]'),input=$('#message-text'),content=input.value.trim();
 if(!content)return;
 if(content.length>2000){message($('#message-status'),'Messages must be 2,000 characters or fewer.',true);return;}
 const recipientId=chatPeer.id;button.disabled=true;
 try{
  const {error}=await supabase.from('direct_messages').insert({sender_id:currentUser.id,recipient_id:recipientId,content});
  if(error)throw error;
  input.value='';message($('#message-status'),'');if(chatPeer?.id===recipientId)await loadChat();
 }catch(error){message($('#message-status'),error.message||'Message could not be sent.',true);}
 finally{button.disabled=false;}
}


function openReportModal(targetType,targetId){
  reportTarget={target_type:targetType,target_id:targetId};
  $('#report-title').textContent=targetType==='profile'?'Report this profile':'Report this post';
  $('#report-modal').hidden=false;
  message($('#report-status'),'');
}
async function submitReport(event){
  event.preventDefault();if(!reportTarget)return;
  const button=$('#report-submit');button.disabled=true;message($('#report-status'),'Submitting report…');
  try{
    const {error}=await supabase.from('content_reports').insert({
      reporter_id:currentUser.id,target_type:reportTarget.target_type,target_id:reportTarget.target_id,
      reason:$('#report-reason').value,details:$('#report-details').value.trim()
    });
    if(error)throw error;
    message($('#report-status'),'Report submitted. Our team will review it.');
    $('#report-form').reset();reportTarget=null;
    setTimeout(()=>{$('#report-modal').hidden=true;},1300);
  }catch(error){message($('#report-status'),error.message||'Report could not be submitted.',true);}
  finally{button.disabled=false;}
}




async function loadLiveGuestInvites(){
 const list=$('#live-invite-list');if(!list||!currentUser)return;
 try{const {data,error}=await supabase.from('live_guest_invites').select('id,host_id,guest_id,room_name,status,expires_at,created_at').or('host_id.eq.'+currentUser.id+',guest_id.eq.'+currentUser.id).order('created_at',{ascending:false}).limit(20);if(error)throw error;
 const rows=data||[];const ids=[...new Set(rows.map(x=>x.host_id===currentUser.id?x.guest_id:x.host_id))];const {data:profiles,error:pErr}=ids.length?await supabase.from('profiles').select('id,full_name,username').in('id',ids):{data:[],error:null};if(pErr)throw pErr;const map=new Map((profiles||[]).map(p=>[p.id,p]));
 list.innerHTML=rows.length?rows.map(x=>{const other=map.get(x.host_id===currentUser.id?x.guest_id:x.host_id)||{};const incoming=x.guest_id===currentUser.id&&x.status==='pending'&&new Date(x.expires_at)>new Date();const actions=incoming?'<button type="button" class="button button-small" data-live-invite-accept="'+x.id+'">Accept & join</button><button type="button" class="button button-small" data-live-invite-decline="'+x.id+'">Decline</button>':x.host_id===currentUser.id&&x.status==='pending'?'<button type="button" class="button button-small" data-live-invite-revoke="'+x.id+'">Cancel</button>':'';return '<article class="live-pro-item"><div><b>'+(x.host_id===currentUser.id?'Invite to @':'Invitation from @')+escapeHTML(other.username||'member')+'</b><small>'+escapeHTML(x.status)+(new Date(x.expires_at)<new Date()&&x.status==='pending'?' · expired':'')+'</small></div><div class="live-pro-actions">'+actions+'</div></article>';}).join(''):'<p class="live-empty">No guest invitations yet.</p>';
 }catch(error){list.innerHTML='<p class="live-empty">'+escapeHTML(error.message||'Could not load invitations.')+'</p>';}
}
async function sendLiveGuestInvite(event){
 event.preventDefault();const username=$('#live-invite-username').value.trim().replace(/^@/,'').toLowerCase(),button=event.submitter;if(!username||!liveIsHost)return;button.disabled=true;
 try{const {data:guest,error}=await supabase.from('profiles').select('id,username').eq('username',username).maybeSingle();if(error)throw error;if(!guest){message($('#live-invite-status'),'Member not found.',true);return;}if(guest.id===currentUser.id){message($('#live-invite-status'),'You cannot invite yourself.',true);return;}const {error:insertError}=await supabase.from('live_guest_invites').upsert({host_id:currentUser.id,guest_id:guest.id,room_name:liveRoomName,status:'pending',expires_at:new Date(Date.now()+10*60*1000).toISOString()},{onConflict:'host_id,guest_id'});if(insertError)throw insertError;message($('#live-invite-status'),'Invitation sent to @'+guest.username+'. It expires in 10 minutes.');$('#live-invite-form').reset();await loadLiveGuestInvites();}catch(error){message($('#live-invite-status'),error.message||'Could not send invitation.',true);}finally{button.disabled=false;}
}
async function handleLiveInviteAction(event){
 const accept=event.target.closest('[data-live-invite-accept]'),decline=event.target.closest('[data-live-invite-decline]'),revoke=event.target.closest('[data-live-invite-revoke]');const button=accept||decline||revoke;if(!button)return;button.disabled=true;
 try{if(accept){const {data:invite,error}=await supabase.from('live_guest_invites').select('room_name').eq('id',accept.dataset.liveInviteAccept).single();if(error)throw error;const {error:updateError}=await supabase.from('live_guest_invites').update({status:'accepted'}).eq('id',accept.dataset.liveInviteAccept);if(updateError)throw updateError;await loadLiveGuestInvites();$('#live-room-code').value=invite.room_name;await connectLive(invite.room_name,'guest');}
 else{const id=decline?decline.dataset.liveInviteDecline:revoke.dataset.liveInviteRevoke;const status=decline?'declined':'revoked';const {error}=await supabase.from('live_guest_invites').update({status}).eq('id',id);if(error)throw error;await loadLiveGuestInvites();}}
 catch(error){message($('#live-invite-status'),error.message||'Could not process invitation.',true);button.disabled=false;}
}
async function loadLivePolls(roomName=liveRoomName){
 const list=$('#live-polls-list');if(!list||!roomName)return;const {data:polls,error}=await supabase.from('live_polls').select('id,host_id,question,options,status,created_at').eq('room_name',roomName).order('created_at',{ascending:false}).limit(5);if(error){list.innerHTML='<p class="live-empty">'+escapeHTML(error.message)+'</p>';return;}if(!polls?.length){list.innerHTML='<p class="live-empty">No polls yet.</p>';return;}
 const ids=polls.map(p=>p.id);const {data:votes,error:vErr}=await supabase.from('live_poll_votes').select('poll_id,voter_id,option_index').in('poll_id',ids);if(vErr){list.innerHTML='<p class="live-empty">'+escapeHTML(vErr.message)+'</p>';return;}const mine=new Set((votes||[]).filter(v=>v.voter_id===currentUser.id).map(v=>v.poll_id));
 list.innerHTML=polls.map(p=>{const opts=Array.isArray(p.options)?p.options:[];const counts=opts.map((_,i)=>(votes||[]).filter(v=>v.poll_id===p.id&&v.option_index===i).length);const total=counts.reduce((a,b)=>a+b,0);return '<article class="live-pro-item live-poll-item"><b>'+escapeHTML(p.question)+'</b>'+opts.map((o,i)=>'<div class="live-poll-option"><span>'+escapeHTML(o)+'</span><strong>'+counts[i]+'</strong>'+(p.status==='active'&&!mine.has(p.id)&&liveRoomRole==='viewer'?'<button type="button" data-live-poll-vote="'+p.id+'" data-live-option="'+i+'">Vote</button>':'')+'</div>').join('')+'<small>'+total+' vote(s) · '+escapeHTML(p.status)+'</small>'+(p.host_id===currentUser.id&&p.status==='active'?'<button type="button" class="button button-small" data-live-poll-close="'+p.id+'">Close poll</button>':mine.has(p.id)?'<small>You have voted.</small>':'')+'</article>';}).join('');
}
async function submitLivePoll(event){
 event.preventDefault();if(!liveIsHost||!liveRoomName)return;const question=$('#live-poll-question').value.trim(),options=[$('#live-poll-option-a').value.trim(),$('#live-poll-option-b').value.trim()],button=event.submitter;if(!question||options.some(x=>!x))return;button.disabled=true;
 try{const {error}=await supabase.from('live_polls').insert({host_id:currentUser.id,room_name:liveRoomName,question,options,status:'active'});if(error)throw error;$('#live-poll-form').reset();await loadLivePolls();}catch(error){message($('#live-status'),error.message||'Could not start poll.',true);}finally{button.disabled=false;}
}
async function handleLivePollAction(event){
 const vote=event.target.closest('[data-live-poll-vote]'),close=event.target.closest('[data-live-poll-close]');if(!vote&&!close)return;const button=vote||close;button.disabled=true;
 try{if(vote){const {error}=await supabase.from('live_poll_votes').insert({poll_id:vote.dataset.livePollVote,voter_id:currentUser.id,option_index:Number(vote.dataset.liveOption)});if(error)throw error;}else{const {error}=await supabase.from('live_polls').update({status:'closed',closed_at:new Date().toISOString()}).eq('id',close.dataset.livePollClose);if(error)throw error;}await loadLivePolls();}catch(error){message($('#live-status'),error.message||'Poll action failed.',true);button.disabled=false;}
}
async function loadLiveQuestions(roomName=liveRoomName){
 const list=$('#live-questions-list');if(!list||!roomName)return;const {data:rows,error}=await supabase.from('live_questions').select('id,asker_id,question,is_answered,created_at').eq('room_name',roomName).order('created_at',{ascending:false}).limit(30);if(error){list.innerHTML='<p class="live-empty">'+escapeHTML(error.message)+'</p>';return;}if(!rows?.length){list.innerHTML='<p class="live-empty">No questions yet.</p>';return;}const ids=[...new Set(rows.map(x=>x.asker_id))];const {data:profiles}=await supabase.from('profiles').select('id,username').in('id',ids);const names=new Map((profiles||[]).map(x=>[x.id,x.username]));list.innerHTML=rows.map(x=>'<article class="live-pro-item"><div><b>@'+escapeHTML(names.get(x.asker_id)||'member')+'</b><p>'+escapeHTML(x.question)+'</p><small>'+(x.is_answered?'Answered':'Waiting for answer')+'</small></div>'+(liveIsHost&&!x.is_answered?'<button type="button" data-live-question-answer="'+x.id+'">Mark answered</button>':'')+'</article>').join('');
}
async function submitLiveQuestion(event){
 event.preventDefault();if(!liveRoomName||!liveRoom)return;const question=$('#live-question-input').value.trim(),button=event.submitter;if(!question)return;button.disabled=true;
 try{const {error}=await supabase.from('live_questions').insert({host_id:liveHostId,asker_id:currentUser.id,room_name:liveRoomName,question});if(error)throw error;$('#live-question-form').reset();message($('#live-question-status'),'Your question was sent to the host.');await loadLiveQuestions();}catch(error){message($('#live-question-status'),error.message||'Could not send question.',true);}finally{button.disabled=false;}
}
async function handleLiveQuestionAction(event){
 const button=event.target.closest('[data-live-question-answer]');if(!button)return;button.disabled=true;try{const {error}=await supabase.from('live_questions').update({is_answered:true,answered_at:new Date().toISOString()}).eq('id',button.dataset.liveQuestionAnswer);if(error)throw error;await loadLiveQuestions();}catch(error){message($('#live-question-status'),error.message||'Could not update question.',true);button.disabled=false;}
}
async function loadLiveHighlights(){
 const list=$('#live-highlight-list');if(!list||!currentUser)return;const {data,error}=await supabase.from('live_highlight_markers').select('id,label,elapsed_seconds,created_at').eq('host_id',currentUser.id).order('created_at',{ascending:false}).limit(30);if(error){list.innerHTML='<p class="live-empty">'+escapeHTML(error.message)+'</p>';return;}list.innerHTML=(data||[]).map(x=>'<article class="live-pro-item"><b>'+escapeHTML(x.label)+'</b><small>'+Math.floor(x.elapsed_seconds/60)+':'+String(x.elapsed_seconds%60).padStart(2,'0')+' into live</small></article>').join('')||'<p class="live-empty">No highlight markers saved yet.</p>';
}
async function markLiveHighlight(){
 if(!liveIsHost||!liveStartedAt)return;const elapsed=Math.min(7200,Math.floor((Date.now()-liveStartedAt)/1000));const label=prompt('Highlight label (optional):','Highlight moment');if(label===null)return;try{const {error}=await supabase.from('live_highlight_markers').insert({host_id:currentUser.id,room_name:liveRoomName,label:label.trim().slice(0,80)||'Highlight',elapsed_seconds:elapsed});if(error)throw error;message($('#live-highlight-status'),'Highlight marker saved at '+Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0')+'.');await loadLiveHighlights();}catch(error){message($('#live-highlight-status'),error.message||'Could not save highlight.',true);}
}
function subscribeLiveFeatures(roomName){
 if(liveFeatureChannel)supabase.removeChannel(liveFeatureChannel);liveFeatureChannel=supabase.channel('live-pro-'+roomName).on('postgres_changes',{event:'*',schema:'public',table:'live_polls',filter:'room_name=eq.'+roomName},()=>loadLivePolls(roomName)).on('postgres_changes',{event:'*',schema:'public',table:'live_poll_votes'},()=>loadLivePolls(roomName)).on('postgres_changes',{event:'*',schema:'public',table:'live_questions',filter:'room_name=eq.'+roomName},()=>loadLiveQuestions(roomName)).subscribe();
}

async function loadLiveRooms(){
  const list=$('#live-discovery');
  if(!list)return;
  list.innerHTML='<p class="live-empty">Checking who is live…</p>';
  const {data,error}=await supabase.functions.invoke('livekit-rooms',{body:{}});
  if(error||data?.error){list.innerHTML='<p class="live-empty">Could not load live rooms. '+escapeHTML(error?.message||data?.error||'Please try again.')+'</p>';return;}
  const rooms=Array.isArray(data?.rooms)?data.rooms:[];
  if(!rooms.length){list.innerHTML='<p class="live-empty">No one is live right now. Start your live and invite your community.</p>';return;}
  list.innerHTML=rooms.map(item=>'<article class="live-discovery-card"><div><span class="live-now-dot"></span><strong>Creator is live</strong><small>'+Number(item.participants||0)+' participant(s)</small></div><button type="button" class="button button-small" data-live-room="'+escapeHTML(item.room)+'">Watch live</button></article>').join('');
}


function addLiveChatMessage(name, body, mine=false, sentAt=Date.now()){
  const list=$('#live-chat-messages');if(!list||typeof body!=='string')return;
  list.querySelector('.live-empty')?.remove();
  const item=document.createElement('div');item.className='live-chat-message'+(mine?' mine':'');
  const author=document.createElement('strong');author.textContent=mine?'You':(name||'DILORA Member');
  const content=document.createElement('p');content.textContent=body.slice(0,300);
  const time=document.createElement('time');
  const stamp=Number(sentAt);
  const date=Number.isFinite(stamp)&&stamp>0&&stamp<=8640000000000000?new Date(stamp):new Date();
  time.dateTime=date.toISOString();time.textContent=date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  item.append(author,content,time);list.append(item);
  while(list.querySelectorAll('.live-chat-message').length>100)list.querySelector('.live-chat-message')?.remove();
  list.scrollTop=list.scrollHeight;
}
function addLiveSystemMessage(text){
  const list=$('#live-chat-messages');if(!list)return;
  list.querySelector('.live-empty')?.remove();
  const item=document.createElement('div');item.className='live-chat-system';
  item.textContent=text;
  list.append(item);
  while(list.querySelectorAll('.live-chat-message,.live-chat-system').length>100)list.firstElementChild?.remove();
  list.scrollTop=list.scrollHeight;
}
const LIVE_REACTIONS=['❤️','👏','😂','🔥','😍'];
function showLiveReaction(emoji){
  if(!LIVE_REACTIONS.includes(emoji))return;
  const stage=$('#live-stage');if(!stage)return;
  const bubble=document.createElement('span');bubble.className='live-reaction-float';bubble.textContent=emoji;
  bubble.setAttribute('aria-hidden','true');stage.append(bubble);
  window.setTimeout(()=>bubble.remove(),1900);
}
async function sendLiveReaction(emoji){
  if(!liveRoom||!LIVE_REACTIONS.includes(emoji))return;
  try{
    const packet={type:'reaction',emoji};
    const payload=new TextEncoder().encode(JSON.stringify(packet));
    await liveRoom.localParticipant.publishData(payload,{reliable:false,topic:'dilora-live-reactions'});
    showLiveReaction(emoji);
  }catch(error){message($('#live-status'),error.message||'Could not send reaction.',true);}
}
function setLiveChatEnabled(enabled){
  $('#live-chat-input').disabled=!enabled;$('#live-chat-send').disabled=!enabled;
  document.querySelectorAll('#live-reactions [data-live-reaction]').forEach(button=>{button.disabled=!enabled;});
}
function refreshLiveParticipants(){
  const list=$('#live-participant-list');
  if(!list)return;
  if(!liveRoom||!liveIsHost){list.hidden=true;list.innerHTML='';return;}
  list.hidden=false;
  const participants=[...liveRoom.remoteParticipants.values()];
  if(!participants.length){list.innerHTML='<p class="live-empty">No viewers connected yet.</p>';return;}
  list.innerHTML='';
  participants.forEach(participant=>{
    const row=document.createElement('div');row.className='live-participant-row';
    const label=document.createElement('span');label.textContent=participant.name||participant.identity||'Viewer';
    const actions=document.createElement('div');actions.className='live-moderation-actions';
    const remove=document.createElement('button');remove.type='button';remove.className='live-remove-viewer';remove.textContent='Remove';remove.dataset.liveRemove=participant.identity;
    const block=document.createElement('button');block.type='button';block.className='live-block-viewer';block.textContent='Block';block.dataset.liveBlock=participant.identity;
    actions.append(remove,block);row.append(label,actions);list.append(row);
  });
}
async function loadBlockedViewers(){
  const list=$('#live-blocked-list');
  if(!list||!liveIsHost)return;
  list.innerHTML='<p class="live-empty">Loading blocked viewers…</p>';
  const {data,error}=await supabase.from('live_blocked_viewers').select('viewer_id,created_at').eq('host_id',currentUser.id).order('created_at',{ascending:false});
  if(error){list.innerHTML='<p class="live-empty">Could not load blocked viewers.</p>';return;}
  list.innerHTML='';
  if(!data?.length){list.innerHTML='<p class="live-empty">No blocked viewers.</p>';return;}
  data.forEach(item=>{
    const row=document.createElement('div');row.className='live-participant-row';
    const label=document.createElement('span');label.textContent='Blocked member · '+item.viewer_id;
    const unblock=document.createElement('button');unblock.type='button';unblock.className='live-unblock-viewer';unblock.textContent='Unblock';unblock.dataset.liveUnblock=item.viewer_id;
    row.append(label,unblock);list.append(row);
  });
}
async function moderateLiveViewer(identity,action,button){
  if(!liveRoom||!liveIsHost||!identity)return;
  button.disabled=true;
  try{
    const {data,error}=await supabase.functions.invoke('livekit-block-viewer',{body:{room:'dilora-'+currentUser.id,identity,action}});
    if(error)throw error;
    if(data?.error)throw new Error(data.error);
    message($('#live-status'),action==='block'?'Viewer blocked and removed from your live.':'Viewer unblocked.');
    refreshLiveParticipants();await loadBlockedViewers();
  }catch(error){
    message($('#live-status'),error.message||'Could not update viewer block.',true);
    button.disabled=false;
  }
}
async function removeLiveViewer(identity,button){
  if(!liveRoom||!liveIsHost||!identity)return;
  button.disabled=true;
  try{
    const {data,error}=await supabase.functions.invoke('livekit-remove-participant',{body:{room:'dilora-'+currentUser.id,identity}});
    if(error)throw error;
    if(data?.error)throw new Error(data.error);
    message($('#live-status'),'Viewer removed from your live.');
    refreshLiveParticipants();
  }catch(error){
    message($('#live-status'),error.message||'Could not remove this viewer.',true);
    button.disabled=false;
  }
}
async function sendLiveChatMessage(event){
  event.preventDefault();
  const input=$('#live-chat-input'), button=$('#live-chat-send'), body=input.value.trim();
  if(!body||!liveRoom||button.disabled)return;
  button.disabled=true;
  try{
    const packet={type:'chat',body:body.slice(0,300),name:currentProfile?.username||currentProfile?.full_name||'DILORA Member',sentAt:Date.now()};
    const payload=new TextEncoder().encode(JSON.stringify(packet));
    await liveRoom.localParticipant.publishData(payload,{reliable:true,topic:'dilora-live-chat'});
    addLiveChatMessage(packet.name,packet.body,true,packet.sentAt);input.value='';
  }catch(error){message($('#live-status'),error.message||'Could not send live chat message.',true);}
  finally{button.disabled=!liveRoom;}
}
function syncLiveQuickControls(){
  const panel=$('#live-quick-controls');if(!panel)return;
  const active=!!liveRoom&&!!liveRoomRole;panel.hidden=!active;
  const host=liveRoomRole==='host',publisher=host||liveRoomRole==='guest';
  const end=$('#live-quick-end');end.textContent=host?'End live':'Leave live';end.setAttribute('aria-label',host?'End live for everyone':'Leave live');
  for(const [id,track,label] of [['live-quick-mic','audio',liveMicMuted?'🎙 Unmute':'🎙 Mic'],['live-quick-camera','video',liveCameraOff?'📷 Camera on':'📷 Camera']]){const b=$('#'+id);b.hidden=!publisher;b.disabled=!liveLocalTracks.some(t=>t.kind===track);b.textContent=label;}
}
let liveExitPending=false;
async function requestLiveExit(){
  if(!liveRoom||liveExitPending)return;
  const host=liveIsHost;
  if(!window.confirm(host?'End this live for everyone? Viewers will be disconnected.':'Leave this live?'))return;
  liveExitPending=true;const buttons=[$('#live-quick-end'),$('#live-screen-end'),$('#live-leave')].filter(Boolean);buttons.forEach(b=>b.disabled=true);
  try{await leaveLive();}finally{liveExitPending=false;buttons.forEach(b=>b.disabled=!liveRoom);syncLiveQuickControls();}
}
let liveConnectBusy=false;
async function connectLive(roomName, role){
 if(liveConnectBusy)throw new Error('Live connection is already in progress.');
 liveConnectBusy=true;
 try{return await connectLiveRoom(roomName,role);}
 catch(error){if(liveRoom){const failed=liveRoom;liveRoom=null;try{await failed.disconnect();}catch{}}liveLocalTracks.forEach(t=>{try{t.stop();}catch{}});liveLocalTracks=[];throw error;}
 finally{liveConnectBusy=false;}
}
async function connectLiveRoom(roomName, role){
  const liveStatus=$('#live-status'), stage=$('#live-stage');
  if(liveRoom) await leaveLive();
  message(liveStatus,'Connecting to live room…');
  const {data,error}=await supabase.functions.invoke('livekit-token',{body:{room:roomName,role}});
  if(error) throw new Error(error.message||'Could not get live token.');
  if(data?.error) throw new Error(data.error);
  const {Room,RoomEvent,createLocalTracks}=await getLiveKit();
  const room=new Room({adaptiveStream:true,dynacast:true});
  liveRoom=room;
  const addTrack=(track,participant,isLocal=false)=>{
    if(track.kind==='video'){
      const tile=document.createElement('div');tile.className='live-tile';
      const video=track.attach();video.autoplay=true;video.playsInline=true;tile.append(video);
      const label=document.createElement('span');label.textContent=isLocal?'You':(participant.name||'DILORA Member');tile.append(label);
      stage.querySelector('.live-placeholder')?.remove();stage.append(tile);
    }else if(track.kind==='audio'){const audio=track.attach();audio.autoplay=true;stage.append(audio);}
  };
  room.on(RoomEvent.TrackSubscribed,(track,publication,participant)=>addTrack(track,participant,false));
  room.on(RoomEvent.DataReceived,(payload,participant,kind,topic)=>{
    try{
      const packet=JSON.parse(new TextDecoder().decode(payload));
      if(topic==='dilora-live-chat'&&packet.type==='chat'&&typeof packet.body==='string')addLiveChatMessage(packet.name,packet.body,false,packet.sentAt);
      if(topic==='dilora-live-reactions'&&packet.type==='reaction')showLiveReaction(packet.emoji);
      
    }catch{}
  });
  room.on(RoomEvent.TrackUnsubscribed,(track)=>{
    const elements=track.detach();
    const tile=track.kind==='video'?elements[0]?.closest('.live-tile'):null;
    elements.forEach(el=>el.remove());
    if(tile)tile.remove();
    if(track.kind==='video'&&!stage.querySelector('.live-tile')&&!stage.querySelector('.live-placeholder')){
      const placeholder=document.createElement('div');
      placeholder.className='live-placeholder';
      placeholder.textContent='Video is temporarily unavailable. Waiting for the stream…';
      stage.append(placeholder);
    }
  });
  const updateLiveParticipantCount=()=>{
    const count=$('#live-participant-count');
    if(count&&liveRoom===room){
      const total=room.remoteParticipants.size+1;
      count.hidden=false;
      count.textContent=total+' '+(total===1?'person':'people')+' in this live';
    }
  };
  room.on(RoomEvent.ParticipantConnected,(participant)=>{
    updateLiveParticipantCount();
    refreshLiveParticipants();
    addLiveSystemMessage((participant.name||'A viewer')+' joined the live.');
  });
  room.on(RoomEvent.ParticipantDisconnected,(participant)=>{
    updateLiveParticipantCount();
    refreshLiveParticipants();
    addLiveSystemMessage((participant.name||'A viewer')+' left the live.');
  });
  room.on(RoomEvent.Reconnecting,()=>{
    if(liveRoom!==room)return;
    message(liveStatus,'Connection interrupted. Trying to reconnect…');
    setLiveChatEnabled(false);
  });
  room.on(RoomEvent.Reconnected,()=>{
    if(liveRoom!==room)return;
    message(liveStatus,'Connection restored.');
    setLiveChatEnabled(true);
    updateLiveParticipantCount();
    if(liveIsHost) refreshLiveParticipants();
  });
  room.on(RoomEvent.Disconnected,()=>{
    if(liveRoom!==room)return;
    document.body.classList.remove('live-active');$('#live-quick-controls').hidden=true;
    liveRoom=null;
    liveLocalTracks.forEach(track=>{try{track.stop();track.detach().forEach(el=>el.remove());}catch{}});
    liveLocalTracks=[];
    liveIsHost=false;liveHostId=null;liveRoomName=null;liveRoomRole=null;liveStartedAt=0;
    if(liveFeatureChannel){supabase.removeChannel(liveFeatureChannel);liveFeatureChannel=null;}
    setLiveChatEnabled(false);
    $('#live-host-controls').hidden=true;
    $('#live-host-moderation').hidden=true;$('#live-invite-form').hidden=true;$('#live-poll-form').hidden=true;$('#live-question-form').hidden=false;$('#live-highlights-panel').hidden=true;
    $('#live-room-share').hidden=true;
    const count=$('#live-participant-count');if(count)count.hidden=true;
    const leave=$('#live-leave');if(leave)leave.disabled=true;
    stage.innerHTML='<button id="live-fullscreen" class="live-fullscreen-button" type="button" disabled aria-label="View live in full screen" title="Full screen">⛶ Full screen</button><div class="live-placeholder">Live connection ended. You can join again.</div>';
    message(liveStatus,'Live connection ended. Please reconnect.',true);
  });
  await room.connect(data.url,data.token);
  if(liveRoom!==room){await room.disconnect();throw new Error('Live connection was closed.');}
  document.body.classList.add('live-active');
  const screenActions=$('#live-screen-actions');if(screenActions)screenActions.hidden=false;
  const screenTitle=$('#live-screen-title');if(screenTitle)screenTitle.textContent='● LIVE · '+(role==='host'?'You are live':'Watching live');
  const screenFollow=$('#live-screen-follow');if(screenFollow){screenFollow.hidden=role==='host';screenFollow.textContent=followingIds.has(liveHostId)?'✓ Following':'＋ Follow';}
  const fullscreenButton=$('#live-fullscreen');if(fullscreenButton)fullscreenButton.disabled=false;
  liveIsHost=role==='host';
  liveHostId=roomName.startsWith('dilora-')?roomName.slice(7):null;
  liveRoomName=roomName;liveRoomRole=role;liveStartedAt=Date.now();subscribeLiveFeatures(roomName);syncLiveQuickControls();
  await Promise.all([loadLivePolls(roomName),loadLiveQuestions(roomName)]);
  updateLiveParticipantCount();
  $('#live-chat-messages').innerHTML='';setLiveChatEnabled(true);
  let hostMediaNotice='';
  if(role==='host'||role==='guest'){
    try{
      const tracks=await createLocalTracks({audio:true,video:{facingMode:'user',width:{ideal:640,max:1280},height:{ideal:960,max:1280},frameRate:{ideal:24,max:30}}});
      if(liveRoom!==room){tracks.forEach(t=>t.stop());return;}
      liveLocalTracks=tracks;
    }catch(videoError){
      try{
        const tracks=await createLocalTracks({audio:true,video:false});
        if(liveRoom!==room){tracks.forEach(t=>t.stop());return;}
        liveLocalTracks=tracks;
        hostMediaNotice='Camera unavailable or permission denied. You are live with audio only.';
      }catch(audioError){
        liveLocalTracks=[];
        hostMediaNotice='Camera and microphone are unavailable. You joined the room without broadcasting media.';
      }
    }
    if(liveRoom!==room)return;
    for(const track of liveLocalTracks){
      try{await room.localParticipant.publishTrack(track);addTrack(track,room.localParticipant,true);}
      catch(publishError){try{track.stop();}catch{};liveLocalTracks=liveLocalTracks.filter(item=>item!==track);}
    }
    if(!liveLocalTracks.length&&!hostMediaNotice)hostMediaNotice='Could not start camera or microphone. Check device permissions.';
  }
  $('#live-leave').disabled=false;
  $('#live-leave').textContent=role==='host'?'End live':'Leave live';syncLiveQuickControls();
  if(role==='host'||role==='guest'){
    liveMicMuted=false;liveCameraOff=false;
    $('#live-host-controls').hidden=false;
    $('#live-mic-toggle').disabled=!liveLocalTracks.some(track=>track.kind==='audio');
    $('#live-camera-toggle').disabled=!liveLocalTracks.some(track=>track.kind==='video');
    $('#live-host-moderation').hidden=role!=='host';
    if(role==='host'){
      refreshLiveParticipants();await loadBlockedViewers();
      // Recording is optional: a failure must never interrupt the live broadcast.
      if(liveLocalTracks.some(track=>track.kind==='video')){
        const recordingRoom=roomName;
        supabase.functions.invoke('live-replay-start',{body:{room:recordingRoom}})
          .then(({data,error})=>{
            if(liveRoom!==room||liveRoomName!==recordingRoom)return;
            if(error||!data?.recording){
              addLiveSystemMessage('Replay recording is unavailable for this live. Broadcasting continues normally.');
              return;
            }
            addLiveSystemMessage('Replay recording request accepted. Replay is not ready until processing completes.');
          })
          .catch(()=>{
            if(liveRoom===room&&liveRoomName===recordingRoom)addLiveSystemMessage('Replay recording is unavailable. Broadcasting continues normally.');
          });
      }
    }
    $('#live-invite-form').hidden=role!=='host';$('#live-poll-form').hidden=role!=='host';$('#live-question-form').hidden=role==='host';$('#live-highlights-panel').hidden=role!=='host';
    $('#live-mic-toggle').textContent='Mute microphone';$('#live-mic-toggle').setAttribute('aria-pressed','true');
    $('#live-camera-toggle').textContent='Turn camera off';$('#live-camera-toggle').setAttribute('aria-pressed','true');
    $('#live-room-share').hidden=role!=='host';$('#live-room-code-display').textContent=roomName;
    message(liveStatus,hostMediaNotice||(role==='host'?'You are live! Share the room code so members can join.':'You joined as a guest speaker.'),!!hostMediaNotice);
    await loadLiveGuestInvites();if(role==='host'){await loadLiveHighlights();}
  }else{
    $('#live-host-controls').hidden=true;
    $('#live-host-moderation').hidden=true;$('#live-invite-form').hidden=true;$('#live-poll-form').hidden=true;$('#live-question-form').hidden=false;$('#live-highlights-panel').hidden=true;
    refreshLiveParticipants();
    $('#live-room-share').hidden=true;message(liveStatus,'Connected as a viewer. You can vote in polls and ask questions.');
  }
}
// Host-authenticated, idempotent replay publishing; only verified own recordings qualify.
let replayClaimBusy=false;
async function claimReadyLiveReplays(){
 if(replayClaimBusy||!currentUser)return;
 replayClaimBusy=true;
 try{const {data,error}=await supabase.rpc('claim_ready_live_replays');if(error)throw error;if(data?.length){await loadFeed();}}catch(error){console.warn('Replay publishing pending:',error);}
 finally{replayClaimBusy=false;}
}
claimReadyLiveReplays();
setInterval(()=>{if(!document.hidden)claimReadyLiveReplays();},60000);
async function startLive(){
  const roomName='dilora-'+currentUser.id;
  const button=$('#live-start');if(button)button.disabled=true;
  try{await connectLive(roomName,'host');}
  catch(error){message($('#live-status'),error.message||'Could not start live.',true);}
  finally{if(button)button.disabled=false;}
}
async function joinLive(){
  const roomName=$('#live-room-code').value.trim();
  if(!roomName){message($('#live-status'),'Enter the room code shared by the host.',true);return;}
  const button=$('#live-join');if(button)button.disabled=true;
  try{await connectLive(roomName,'viewer');}
  catch(error){message($('#live-status'),error.message||'Could not join live.',true);}
  finally{if(button)button.disabled=false;}
}

async function toggleLiveMicrophone(){
  const track=liveLocalTracks.find(item=>item.kind==='audio');
  if(!track)return;
  try{
    if(liveMicMuted){await track.unmute();liveMicMuted=false;}
    else{await track.mute();liveMicMuted=true;}
    const button=$('#live-mic-toggle');button.textContent=liveMicMuted?'Unmute microphone':'Mute microphone';button.setAttribute('aria-pressed',String(!liveMicMuted));
  }catch(error){message($('#live-status'),error.message||'Could not change microphone state.',true);}
}
async function toggleLiveCamera(){
  const track=liveLocalTracks.find(item=>item.kind==='video');
  if(!track)return;
  try{
    if(liveCameraOff){await track.unmute();liveCameraOff=false;}
    else{await track.mute();liveCameraOff=true;}
    const button=$('#live-camera-toggle');button.textContent=liveCameraOff?'Turn camera on':'Turn camera off';button.setAttribute('aria-pressed',String(!liveCameraOff));
  }catch(error){message($('#live-status'),error.message||'Could not change camera state.',true);}
}
async function leaveLive(){
  const endingHost=liveIsHost&&!!liveRoom;
  if(endingHost){
    message($('#live-status'),'Ending your live and disconnecting viewers…');
    try{
      const {data,error}=await supabase.functions.invoke('livekit-end-room',{body:{room:'dilora-'+currentUser.id}});
      if(error)throw error;
      if(data?.error)throw new Error(data.error);
    }catch(error){
      message($('#live-status'),error.message||'Could not end the live room. Please try again.',true);
      return;
    }
  }
  liveLocalTracks.forEach(track=>{try{track.stop();track.detach().forEach(el=>el.remove());}catch{}});
  liveLocalTracks=[];
  if(liveRoom){const room=liveRoom;liveRoom=null;try{await room.disconnect();}catch{}}
  document.body.classList.remove('live-active');$('#live-quick-controls').hidden=true;const screenActions=$('#live-screen-actions');if(screenActions)screenActions.hidden=true;
  setLiveChatEnabled(false);liveIsHost=false;liveHostId=null;liveRoomName=null;liveRoomRole=null;liveStartedAt=0;if(liveFeatureChannel){supabase.removeChannel(liveFeatureChannel);liveFeatureChannel=null;}
  $('#live-invite-form').hidden=true;$('#live-poll-form').hidden=true;$('#live-question-form').hidden=false;$('#live-highlights-panel').hidden=true;
  const participantList=$('#live-participant-list');if(participantList){participantList.hidden=true;participantList.innerHTML='';}
  const participantCount=$('#live-participant-count');if(participantCount)participantCount.hidden=true;
  $('#live-host-controls').hidden=true;$('#live-mic-toggle').disabled=false;$('#live-camera-toggle').disabled=false;$('#live-host-moderation').hidden=true;liveMicMuted=false;liveCameraOff=false;
  const chat=$('#live-chat-messages');if(chat)chat.innerHTML='<p class="live-empty">Join a live room to chat.</p>';
  const leave=$('#live-leave');if(leave){leave.disabled=true;leave.textContent='Leave live';}
  const share=$('#live-room-share');if(share)share.hidden=true;
  const stage=$('#live-stage');if(stage){stage.querySelectorAll('.live-tile,audio').forEach(node=>node.remove());if(!stage.querySelector('.live-placeholder')){const placeholder=document.createElement('div');placeholder.className='live-placeholder';placeholder.textContent='Your live video will appear here.';stage.append(placeholder);}const fullscreen=$('#live-fullscreen');if(fullscreen)fullscreen.disabled=true;}
  if(endingHost){
    message($('#live-status'),'Live ended. Checking whether your replay is ready to publish…');
    if(replayClaimBusy){message($('#live-status'),'Live ended. Replay processing may still be pending; keep the app online to check again.');}
    else{
      try{
        replayClaimBusy=true;
        const {data,error}=await supabase.rpc('claim_ready_live_replays');
        if(error)throw error;
        if(Array.isArray(data)&&data.length){
          message($('#live-status'),'Your replay was published. Refreshing Home Feed…');
          try{await loadFeed();}catch(feedError){console.warn('Feed refresh failed',feedError);message($('#live-status'),'Replay published. Home Feed could not refresh; try refreshing manually.');}
        }else message($('#live-status'),'Live ended. Replay is not ready yet or recording was unavailable. We will check again while the app is open.');
      }catch(error){console.warn('Replay claim failed',error);message($('#live-status'),'Live ended, but replay publishing could not be confirmed. We will retry while the app is open.',true);}
      finally{replayClaimBusy=false;}
    }
  }
}


let activeCommunity=null;
function communityMsg(id,msg,bad=false){const el=$('#'+id);if(el){el.textContent=msg;el.classList.toggle('error',bad);}}
function communityCard(space,membership){
 const joined=membership?.member_status==='active',pending=membership?.member_status==='pending';
 const role=membership?.member_role||'';
 const action=joined?'Open':pending?'Request Pending':'Join';
 return '<article class="community-card"><div class="community-card-top"><span class="community-type">'+escapeHTML(space.space_type.replace('_',' '))+'</span><span class="community-visibility">'+(space.visibility==='private'?'Private':'Public')+'</span></div><h4>'+escapeHTML(space.name)+'</h4><p>'+escapeHTML(space.description||'No description yet.')+'</p><small>'+escapeHTML(space.category||'General')+' · '+Number(space.member_count||0)+' members</small><div class="community-card-actions"><button type="button" class="button button-small" data-community-open="'+space.id+'" '+(!joined?'disabled':'')+'>'+action+'</button>'+(!joined&&!pending?'<button type="button" class="button button-small" data-community-join="'+space.id+'">Join</button>':'')+(role==='owner'?' <span class="community-role">Owner</span>':'')+'</div></article>';
}
async function loadCommunities(){
 const discover=$('#community-discover-list'),mine=$('#community-mine-list');
 discover.innerHTML='<p class="empty-state">Loading…</p>';mine.innerHTML='<p class="empty-state">Loading…</p>';
 const [spacesRes,membersRes]=await Promise.all([
  supabase.from('community_spaces').select('id,owner_id,name,slug,description,category,space_type,visibility,creator_id,status,created_at').eq('status','active').order('created_at',{ascending:false}).limit(100),
  supabase.from('community_members').select('id,community_id,user_id,member_role,member_status').eq('user_id',currentUser.id)
 ]);
 if(spacesRes.error)throw spacesRes.error;if(membersRes.error)throw membersRes.error;
 const spaces=spacesRes.data||[],members=membersRes.data||[],map=new Map(members.map(m=>[m.community_id,m]));
 const visible=spaces.filter(s=>s.visibility==='public'||map.has(s.id));
 const memberIds=visible.map(s=>s.id);
 let counts={};if(memberIds.length){const {data,error}=await supabase.from('community_members').select('community_id').in('community_id',memberIds).eq('member_status','active');if(error)throw error;(data||[]).forEach(x=>counts[x.community_id]=(counts[x.community_id]||0)+1);}
 visible.forEach(s=>s.member_count=counts[s.id]||0);
 discover.innerHTML=visible.length?visible.map(s=>communityCard(s,map.get(s.id))).join(''):'<p class="empty-state">No communities yet. Create the first one!</p>';
 const mySpaces=spaces.filter(s=>map.has(s.id));
 mine.innerHTML=mySpaces.length?mySpaces.map(s=>communityCard(s,map.get(s.id))).join(''):'<p class="empty-state">You have not joined any community yet.</p>';
}
async function createCommunity(event){
 event.preventDefault();const button=event.submitter;button.disabled=true;
 try{
  const name=$('#community-name').value.trim(),type=$('#community-type').value;
  let slug=name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,54);
  slug=(slug.length<3?'community-'+Math.random().toString(36).slice(2,7):slug)+'-'+Math.random().toString(36).slice(2,6);
  const payload={owner_id:currentUser.id,name,slug,description:$('#community-description').value.trim(),category:$('#community-category').value.trim()||'General',space_type:type,visibility:$('#community-visibility').value,creator_id:type==='fan_club'?currentUser.id:null};
  const {data,error}=await supabase.from('community_spaces').insert(payload).select('id').single();if(error)throw error;
  const {error:joinError}=await supabase.from('community_members').insert({community_id:data.id,user_id:currentUser.id,member_role:'owner',member_status:'active'});if(joinError)throw joinError;
  event.target.reset();communityMsg('community-create-status','Community created successfully.');await loadCommunities();
 }catch(e){communityMsg('community-create-status',e.message,true);}finally{button.disabled=false;}
}
async function joinCommunity(id){
 const {data:space,error:spaceError}=await supabase.from('community_spaces').select('id,visibility').eq('id',id).single();if(spaceError){communityMsg('community-create-status',spaceError.message,true);return;}
 const {error}=await supabase.from('community_members').insert({community_id:id,user_id:currentUser.id,member_role:'member',member_status:space.visibility==='public'?'active':'pending'});
 if(error){communityMsg('community-create-status',error.message,true);return;}
 await loadCommunities();
}
async function openCommunity(id){
 const {data:space,error}=await supabase.from('community_spaces').select('*').eq('id',id).single();if(error){communityMsg('community-post-status',error.message,true);return;}
 const {data:membership}=await supabase.from('community_members').select('member_role,member_status').eq('community_id',id).eq('user_id',currentUser.id).maybeSingle();
 if(!membership||membership.member_status!=='active')return;
 activeCommunity={...space,...membership};
 $('#community-detail').hidden=false;$('#community-detail-title').textContent=space.name;$('#community-detail-meta').textContent=space.space_type.replace('_',' ')+' · '+space.visibility+' · '+membership.member_role;
 $('#community-post-form').hidden=space.space_type==='broadcast'&& !['owner','moderator'].includes(membership.member_role);
 await Promise.all([loadCommunityPosts(),loadCommunityEvents(),loadCommunityRequests()]);
 $('#community-detail').scrollIntoView({behavior:'smooth',block:'start'});
}
async function loadCommunityPosts(){
 const box=$('#community-post-list');box.innerHTML='<p class="empty-state">Loading updates…</p>';
 const {data,error}=await supabase.from('community_posts').select('id,author_id,content,created_at').eq('community_id',activeCommunity.id).order('created_at',{ascending:false}).limit(50);if(error)throw error;
 const rows=data||[];const ids=[...new Set(rows.map(r=>r.author_id))];let names={};
 if(ids.length){const {data:profiles}=await supabase.from('profiles').select('id,full_name,username').in('id',ids);(profiles||[]).forEach(p=>names[p.id]=p.full_name||p.username||'Member');}
 box.innerHTML=rows.length?rows.map(r=>'<article class="community-post"><b>'+escapeHTML(names[r.author_id]||'Member')+'</b><small>'+new Date(r.created_at).toLocaleString()+'</small><p>'+escapeHTML(r.content)+'</p></article>').join(''):'<p class="empty-state">No updates yet. Start the conversation.</p>';
}
async function loadCommunityRequests(){
 const box=$('#community-pending-requests');
 if(!['owner','moderator'].includes(activeCommunity.member_role)||activeCommunity.visibility!=='private'){box.innerHTML='';return;}
 const {data,error}=await supabase.from('community_members').select('id,user_id,member_status').eq('community_id',activeCommunity.id).eq('member_status','pending');if(error)throw error;
 const rows=data||[];box.innerHTML=rows.length?'<h4>Join requests</h4>'+rows.map(r=>'<div class="community-request"><span>'+escapeHTML(r.user_id.slice(0,8))+'… requested to join</span><button type="button" class="button button-small" data-community-approve="'+r.id+'">Approve</button></div>').join(''):'';
}
async function loadCommunityEvents(){
 const box=$('#community-event-list');box.innerHTML='<p class="empty-state">Loading events…</p>';
 const {data,error}=await supabase.from('community_events').select('id,title,description,starts_at,location,event_mode,host_id').eq('community_id',activeCommunity.id).order('starts_at',{ascending:true}).limit(50);if(error)throw error;
 const rows=data||[];const ids=rows.map(x=>x.id);let counts={};
 if(ids.length){const {data:rsvps}=await supabase.from('community_event_rsvps').select('event_id,response').in('event_id',ids);(rsvps||[]).forEach(x=>{counts[x.event_id]??={going:0,interested:0};counts[x.event_id][x.response]++;});}
 box.innerHTML=rows.length?rows.map(e=>'<article class="community-post"><b>'+escapeHTML(e.title)+'</b><small>'+new Date(e.starts_at).toLocaleString()+' · '+escapeHTML(e.event_mode)+'</small><p>'+escapeHTML(e.description||'')+'</p><p>'+escapeHTML(e.location||'')+' · '+(counts[e.id]?.going||0)+' going · '+(counts[e.id]?.interested||0)+' interested</p><button type="button" class="button button-small" data-event-rsvp="'+e.id+'" data-response="going">I’m going</button> <button type="button" class="button button-small" data-event-rsvp="'+e.id+'" data-response="interested">Interested</button></article>').join(''):'<p class="empty-state">No events scheduled yet.</p>';
}
async function publishCommunityPost(event){
 event.preventDefault();if(!activeCommunity)return;const button=event.submitter;button.disabled=true;
 const content=$('#community-post-content').value.trim();const {error}=await supabase.from('community_posts').insert({community_id:activeCommunity.id,author_id:currentUser.id,content});
 if(error)communityMsg('community-post-status',error.message,true);else{event.target.reset();communityMsg('community-post-status','Update published.');await loadCommunityPosts();}button.disabled=false;
}
async function createCommunityEvent(event){
 event.preventDefault();if(!activeCommunity)return;const button=event.submitter;button.disabled=true;
 try{const starts=new Date($('#community-event-time').value);if(!Number.isFinite(starts.getTime())||starts<=new Date())throw new Error('Please choose a future date and time.');
 const {error}=await supabase.from('community_events').insert({community_id:activeCommunity.id,host_id:currentUser.id,title:$('#community-event-title').value.trim(),description:$('#community-event-description').value.trim(),starts_at:starts.toISOString(),event_mode:$('#community-event-mode').value,location:$('#community-event-location').value.trim()});if(error)throw error;
 event.target.reset();communityMsg('community-event-status','Event created.');await loadCommunityEvents();
 }catch(e){communityMsg('community-event-status',e.message,true);}finally{button.disabled=false;}
}
async function approveCommunityRequest(id){
 const {error}=await supabase.from('community_members').update({member_status:'active',member_role:'member'}).eq('id',id);if(error)communityMsg('community-post-status',error.message,true);else await loadCommunityRequests();
}
async function rsvpCommunityEvent(id,response){
 const {error}=await supabase.from('community_event_rsvps').upsert({event_id:id,user_id:currentUser.id,response},{onConflict:'event_id,user_id'});if(error)communityMsg('community-event-status',error.message,true);else await loadCommunityEvents();
}

async function init(){
  const {data:{session}}=await supabase.auth.getSession();
  if(!session){const postHash=/^#post-[0-9a-f-]{36}$/i.test(location.hash)?location.hash:'';location.replace('member.html'+postHash);return;}
  currentUser=session.user;
  setupCreatorMediaPreferences();
  const accountState=await supabase.from('account_status').select('status,reason').eq('user_id',currentUser.id).maybeSingle();
  if(accountState.error)throw accountState.error;
  if(accountState.data?.status==='suspended'){await supabase.auth.signOut();document.body.innerHTML='<main style="max-width:560px;margin:12vh auto;padding:28px;font:16px system-ui;text-align:center"><h1>Account suspended</h1><p>This DILORA LIVE account is currently suspended by an administrator.</p><p>'+escapeHTML(accountState.data.reason||'Please contact platform support for more information.')+'</p><a href="member.html">Return to sign in</a></main>';return;}
  try{const safetyReady=loadSafetyLists().catch(error=>console.warn('Safety lists unavailable; feed startup continues:',error));const profileReady=loadProfile();const followingReady=loadFollowing();const feedReady=loadFeed().catch(error=>message(status,error.message||'Feed load nahi hua.',true));const defer=window.requestIdleCallback||((callback)=>setTimeout(callback,1200));defer(()=>{if(!document.hidden){loadStories();loadStoryHighlights();loadFollowRequests().catch(error=>console.warn('Follow requests unavailable:',error));}});Promise.allSettled([safetyReady,profileReady,followingReady,feedReady]).then(results=>{for(const result of results)if(result.status==='rejected')console.warn('Profile or following data unavailable:',result.reason);});}catch(error){message(status,error.message,true);}
  document.querySelectorAll('.social-nav-item').forEach(button=>button.addEventListener('click',()=>showView(button.dataset.view)));
  document.addEventListener('click',event=>{const button=event.target.closest('[data-feed-load-more]');if(!button)return;const target='#'+button.dataset.feedLoadMore;const state=feedPageState.get(button.dataset.feedLoadMore);loadFeed(target,target==='#my-posts',target==='#saved-posts',!!state);});
  document.addEventListener('click',event=>{
    const photo=event.target.closest('#feed-list .feed-post img.post-media, #my-posts .feed-post img.post-media, #saved-posts .feed-post img.post-media');
    if(!photo)return;
    event.preventDefault();openFeedImageViewer(photo.currentSrc||photo.src,photo.alt||'Post photo');
  });
  document.addEventListener('keydown',event=>{if(event.key==='Escape')closeFeedImageViewer();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)document.querySelectorAll('#feed-list video.post-media,#my-posts video.post-media,#saved-posts video.post-media').forEach(v=>v.pause());else if(creatorVideoAutoplay)observeFeedVideos();});

  $('#post-form').addEventListener('submit',publishPost);
   $('#preview-post').addEventListener('click',previewPostDraft);
   $('#edit-post').addEventListener('click',closePostPreview);
  $('#story-close').addEventListener('click',()=>{storyViewRequest++;$('#story-viewer').hidden=true;$('#story-viewer-content').innerHTML='';});
  $('#report-close').addEventListener('click',()=>{$('#report-modal').hidden=true;reportTarget=null;});
  $('#report-modal').addEventListener('click',event=>{if(event.target.id==='report-modal'){$('#report-modal').hidden=true;reportTarget=null;}});
  $('#report-form').addEventListener('submit',submitReport);
  $('#message-open').addEventListener('click',openChatByUsername);
  $('#message-inbox-list').addEventListener('click',async event=>{const button=event.target.closest('[data-chat-peer]');if(!button)return;const {data,error}=await supabase.from('profiles').select('id,full_name,username').eq('id',button.dataset.chatPeer).maybeSingle();if(error||!data){message($('#message-status'),error?.message||'Member not found.',true);return;}await selectChatPeer(data);});
  $('#refresh-notifications').addEventListener('click',loadNotifications);
  $('#notification-preferences-form').addEventListener('submit',saveNotificationPreferences);
  $('#mark-all-notifications-read').addEventListener('click',markAllNotificationsRead);
  $('#notification-list').addEventListener('click',event=>{const button=event.target.closest('[data-notification-read]');if(button)markNotificationRead(button.dataset.notificationRead);});
  $('#wallet-refresh').addEventListener('click',loadMemberWallet);
  $('#wallet-open-studio').addEventListener('click',()=>showView('studio'));
  $('#wallet-open-live').addEventListener('click',()=>showView('live'));
  $('#studio-range').addEventListener('change',loadCreatorStudio);
  $('#studio-refresh').addEventListener('click',loadCreatorStudio);
  $('#planner-refresh').addEventListener('click',loadContentPlanner);
  $('#growth-refresh').addEventListener('click',loadCreatorGrowth);
  $('#collab-invite-form').addEventListener('submit',sendCollaborationInvite);
  $('#collab-incoming').addEventListener('click',handleGrowthClick);
  $('#collab-outgoing').addEventListener('click',handleGrowthClick);
  $('#creator-challenges').addEventListener('click',handleGrowthClick);
  $('#planner-save-draft').addEventListener('click',()=>saveContentPlan('draft'));
  $('#planner-schedule').addEventListener('click',()=>saveContentPlan('scheduled'));
  $('#planner-cancel-edit').addEventListener('click',resetPlannerForm);
  $('#planner-drafts').addEventListener('click',handlePlannerAction);
  $('#planner-scheduled').addEventListener('click',handlePlannerAction);
  $('#refresh-friends').addEventListener('click',async()=>{try{await loadFriendData();await loadFriendsCenter();}catch(error){message($('#friends-status'),error.message,true);}});
  ['friend-requests-incoming','friend-requests-outgoing','friends-list'].forEach(id=>$('#'+id).addEventListener('click',async event=>{const button=event.target.closest('[data-friend-action]');if(!button)return;await handleFriendAction(button.dataset.friendAction,button.dataset.friendRequest,null);}));
  $('#followers-list').addEventListener('click',handleFollowBackClick);
  $('#reel-upload-trigger').addEventListener('click',()=>{if(requireReelRights())$('#reel-upload-file').click();});
  $('#reel-camera-open').addEventListener('click',openReelCamera);
  const studioButton=document.createElement('button');studioButton.type='button';studioButton.id='reel-camera-studio-tools';studioButton.textContent='✦ Studio';$('#reel-camera-tools-bottom').appendChild(studioButton);studioButton.addEventListener('click',openReelCreatorTools);
  $('#reel-tools-close').addEventListener('click',closeReelCreatorTools);
  $('#reel-teleprompter-toggle').addEventListener('click',()=>{const n=$('#reel-teleprompter-overlay'),t=$('#reel-teleprompter-text').value.trim();if(!t){setReelStudioStatus('Add your script first.');return;}n.textContent=t;n.hidden=!n.hidden;$('#reel-teleprompter-toggle').textContent=n.hidden?'Show teleprompter':'Hide teleprompter';});
  $('#reel-greenscreen-toggle').addEventListener('click',()=>{reelGreenScreenEnabled=!reelGreenScreenEnabled;$('#reel-greenscreen-toggle').textContent='Green screen: '+(reelGreenScreenEnabled?'On':'Off');setReelStudioStatus(reelGreenScreenEnabled?'Green/blue pixels will be keyed out in the recording.':'Green screen disabled.');});
  $('#reel-beauty-toggle').addEventListener('click',()=>{reelBeautyEnabled=!reelBeautyEnabled;applyReelBeauty();$('#reel-beauty-toggle').textContent='Beauty: '+(reelBeautyEnabled?'On':'Off');});
  $('#reel-beauty-level').addEventListener('input',()=>{if(reelBeautyEnabled)applyReelBeauty();});
  $('#reel-template-apply').addEventListener('click',applyReelTemplate);
  $('#reel-draft-save').addEventListener('click',saveReelDraft);$('#reel-draft-load').addEventListener('click',loadReelDraft);
  $('#reel-camera-close').addEventListener('click',closeReelCamera);
  $('#reel-camera-gallery').addEventListener('click',()=>{closeReelCamera();showView('reels');if(requireReelRights())$('#reel-upload-file').click();});
  $('#reel-camera-record').addEventListener('click',()=>{if(reelCameraRecorder&&reelCameraRecorder.state==='recording'){clearTimeout(reelCameraMaxTimer);reelCameraMaxTimer=null;reelCameraRecorder.stop();$('#reel-camera-record').classList.remove('recording');}else recordReelFromCamera();});
  $('#reel-camera-modal').addEventListener('click',event=>{
   const effect=event.target.closest('[data-reel-effect]');if(effect){setReelCameraFilter(effect.dataset.reelEffect);return;}
   const tool=event.target.closest('[data-reel-tool]');if(tool){const kind=tool.dataset.reelTool;if(kind==='flip'){if(reelCameraRecorder&&reelCameraRecorder.state!=='inactive')return;reelCameraFacing=reelCameraFacing==='user'?'environment':'user';startReelCamera();}else showReelCameraOptions(kind);return;}
   const option=event.target.closest('[data-reel-option]');if(option){const kind=option.dataset.reelKind,value=option.dataset.reelOption;if(kind==='timer')reelCameraTimer=Number(value);if(kind==='speed'){reelCameraSpeed=Number(value);$('#reel-camera-preview').playbackRate=reelCameraSpeed;}return;}
   const preview=event.target.closest('[data-music-preview]');if(preview){const track=window.__diloraReelMusicResults?.[Number(preview.dataset.musicPreview)];if(track){window.__diloraMusicPreview?.pause();window.__diloraMusicPreview=new Audio(track.url);window.__diloraMusicPreview.play().catch(()=>message($('#reel-camera-status'),'Preview could not play on this device.',true));}return;}
   const download=event.target.closest('[data-music-download]');if(download){downloadReelMusic(Number(download.dataset.musicDownload));return;}
   const use=event.target.closest('[data-music-use]');if(use){window.__diloraMusicPreview?.pause();useReelMusic(Number(use.dataset.musicUse));return;}
   const category=event.target.closest('[data-music-query]');if(category){searchReelMusic(category.dataset.musicQuery);$('#reel-music-search').value=category.dataset.musicQuery;return;}
  });
  $('#reel-music-back').addEventListener('click',closeReelMusicPage);
  $('#reel-music-choose-file').hidden=true;
  $('#reel-music-search').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();searchReelMusic(event.currentTarget.value.trim()||'instrumental music');}});
  $('#reel-review-retake').addEventListener('click',async()=>{$('#reel-record-review').hidden=true;$('#reel-camera-effect-rail').hidden=false;$('#reel-camera-tools-bottom').hidden=false;$('#reel-camera-preview').srcObject=null;await startReelCamera();});
  $('#reel-review-close').addEventListener('click',()=>{$('#reel-record-review').hidden=true;closeReelCamera();});
  $('#reel-review-upload').addEventListener('click',async()=>{$('#reel-review-upload').disabled=true;$('#reel-review-status').textContent='Uploading your Reel…';closeReelCamera();await uploadReel();$('#reel-review-upload').disabled=false;});
  $('#reel-camera-music-file').addEventListener('change',event=>{event.target.value='';message($('#reel-camera-status'),'Local audio is disabled because its publishing rights cannot be verified. Choose a CC0 or Public Domain track from the library.',true);});

  $('#reel-upload-trigger').addEventListener('click',()=>{message($('#reel-upload-status'),'');if(requireReelRights())$('#reel-upload-file').click();});
  $('#reel-upload-file').addEventListener('click',()=>message($('#reel-upload-status'),''));
  $('#reel-upload-file').addEventListener('change',openGalleryReelCrop);
  $('#reel-gallery-cancel').addEventListener('click',()=>{closeGalleryReelCrop();$('#reel-upload-file').value='';});
  $('#reel-gallery-use').addEventListener('click',createGalleryReelClip);
  $('#reel-gallery-start').addEventListener('input',updateGalleryReelRange);
  $('#reel-gallery-end').addEventListener('input',updateGalleryReelRange);
  $('#stories-load-more').addEventListener('click',()=>loadStories(false));
  $('#story-highlights-refresh').addEventListener('click',loadStoryHighlights);
  $('#story-highlights-list').addEventListener('click',event=>{const button=event.target.closest('[data-story-highlight]');if(button)openStoryHighlight(button.dataset.storyHighlight);});
  $('#reels-load-more').addEventListener('click',()=>loadReels(false));
  $('#feed-refresh').addEventListener('click',async()=>{const b=$('#feed-refresh');b.disabled=true;b.textContent='Refreshing…';try{await loadFeed();}finally{b.disabled=false;b.textContent='↻ Refresh';}});
  $('#reels-refresh').addEventListener('click',async()=>{const b=$('#reels-refresh');b.disabled=true;b.textContent='Refreshing…';try{await loadReels(true);}finally{b.disabled=false;b.textContent='↻ Refresh';}});
  $('#live-start').addEventListener('click',startLive);
  $('#live-screen-like').addEventListener('click',()=>sendLiveReaction('❤️'));
  $('#live-screen-emoji').addEventListener('click',()=>sendLiveReaction('😍'));
  $('#live-screen-follow').addEventListener('click',async()=>{if(!liveHostId||liveIsHost)return;const b=$('#live-screen-follow');b.disabled=true;try{if(!followingIds.has(liveHostId)){const {data,error}=await supabase.rpc('request_to_follow',{p_recipient:liveHostId});if(error)throw error;await loadFollowing();b.textContent=data==='requested'?'Request sent':'✓ Following';}}catch(e){message($('#live-status'),e.message,true);}finally{b.disabled=false;}});
  $('#live-screen-share').addEventListener('click',async()=>{const url=location.origin+location.pathname+'?live='+encodeURIComponent(liveRoomName||'');try{if(navigator.share)await navigator.share({title:'DILORA LIVE',text:'Join this live stream on DILORA LIVE',url});else{await navigator.clipboard.writeText(url);message($('#live-status'),'Live link copied.');}}catch(e){if(e?.name!=='AbortError')message($('#live-status'),'Could not share this live link.',true);}});
  $('#live-screen-end').addEventListener('click',requestLiveExit);
  $('#live-quick-end').addEventListener('click',requestLiveExit);
  $('#live-quick-mic').addEventListener('click',async()=>{await toggleLiveMicrophone();syncLiveQuickControls();});
  $('#live-quick-camera').addEventListener('click',async()=>{await toggleLiveCamera();syncLiveQuickControls();});
  $('#live-quick-chat').addEventListener('click',()=>{$('.live-chat-panel')?.scrollIntoView({behavior:'smooth',block:'start'});$('#live-chat-input')?.focus({preventScroll:true});});
  let lastLiveTap=0;$('#live-stage').addEventListener('pointerup',event=>{if(event.target.closest('button'))return;const now=Date.now();if(now-lastLiveTap<320){sendLiveReaction('❤️');lastLiveTap=0;}else lastLiveTap=now;});
  $('#live-stage').addEventListener('click',async event=>{if(!event.target.closest('#live-fullscreen'))return;const stage=$('#live-stage');try{if(document.fullscreenElement){await document.exitFullscreen();}else if(stage.requestFullscreen){await stage.requestFullscreen();}else if(stage.webkitRequestFullscreen){stage.webkitRequestFullscreen();}else{message($('#live-status'),'Full screen is not supported by this browser.',true);}}catch(error){message($('#live-status'),error.message||'Could not enter full screen.',true);}});
  document.addEventListener('fullscreenchange',()=>{const button=$('#live-fullscreen');if(button){const active=document.fullscreenElement===$('#live-stage');button.textContent=active?'✕ Exit full screen':'⛶ Full screen';button.setAttribute('aria-label',active?'Exit full screen':'View live in full screen');}});
  $('#live-invite-form').addEventListener('submit',sendLiveGuestInvite);
  $('#live-invite-list').addEventListener('click',handleLiveInviteAction);
  $('#live-poll-form').addEventListener('submit',submitLivePoll);
  $('#live-polls-list').addEventListener('click',handleLivePollAction);
  $('#live-question-form').addEventListener('submit',submitLiveQuestion);
  $('#live-questions-list').addEventListener('click',handleLiveQuestionAction);
  $('#live-highlight-mark').addEventListener('click',markLiveHighlight);
  $('#live-refresh').addEventListener('click',loadLiveRooms);
  $('#live-discovery').addEventListener('click',event=>{const button=event.target.closest('[data-live-room]');if(button){$('#live-room-code').value=button.dataset.liveRoom;joinLive();}});
  $('#live-join').addEventListener('click',joinLive);
  $('#live-leave').addEventListener('click',requestLiveExit);
  $('#live-mic-toggle').addEventListener('click',toggleLiveMicrophone);
  $('#live-participant-list').addEventListener('click',event=>{
    const remove=event.target.closest('[data-live-remove]');
    const block=event.target.closest('[data-live-block]');
    if(remove)removeLiveViewer(remove.dataset.liveRemove,remove);
    if(block)moderateLiveViewer(block.dataset.liveBlock,'block',block);
  });
  $('#live-blocked-list').addEventListener('click',event=>{
    const unblock=event.target.closest('[data-live-unblock]');
    if(unblock)moderateLiveViewer(unblock.dataset.liveUnblock,'unblock',unblock);
  });
  $('#live-camera-toggle').addEventListener('click',toggleLiveCamera);
  $('#live-chat-form').addEventListener('submit',sendLiveChatMessage);
  $('#live-reactions').addEventListener('click',event=>{const button=event.target.closest('[data-live-reaction]');if(button)sendLiveReaction(button.dataset.liveReaction);});
  $('#live-copy-code').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('#live-room-code-display').textContent);message($('#live-status'),'Room code copied. Share it with viewers.');}catch{message($('#live-status'),'Please copy the room code manually.');}});
  window.addEventListener('beforeunload',()=>{liveLocalTracks.forEach(track=>track.stop());liveRoom?.disconnect();if(messageRealtimeChannel)supabase.removeChannel(messageRealtimeChannel);if(notificationRealtimeChannel)supabase.removeChannel(notificationRealtimeChannel);});
  $('#message-username').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();openChatByUsername();}});
  $('#message-form').addEventListener('submit',sendChatMessage);
  messageRealtimeChannel=supabase.channel('member-direct-messages-'+currentUser.id).on('postgres_changes',{event:'INSERT',schema:'public',table:'direct_messages',filter:'recipient_id=eq.'+currentUser.id},payload=>{loadMessageInbox();if(chatPeer&&payload.new.sender_id===chatPeer.id&&!$('#view-messages').hidden)loadChat();if(!$('#view-notifications').hidden)loadNotifications();}).subscribe();
  notificationRealtimeChannel=supabase.channel('member-notifications-'+currentUser.id).on('postgres_changes',{event:'*',schema:'public',table:'notifications',filter:'recipient_id=eq.'+currentUser.id},()=>{loadNotificationBadge();if(!$('#view-notifications').hidden)loadNotifications();}).subscribe();
  loadNotificationBadge();
  $('#post-media').addEventListener('change',event=>{
    selectedFile=event.target.files?.[0]||null;const preview=$('#media-preview');preview.innerHTML='';preview.hidden=!selectedFile;
    if(selectedFile){if(selectedFile.type.startsWith('video/')){preview.hidden=true;loadVideoEditor(selectedFile);}else{loadVideoEditor(null);const url=URL.createObjectURL(selectedFile);const element=document.createElement('img');element.src=url;preview.append(element);}}else{loadVideoEditor(null);}
  });
  $('#video-editor-export').addEventListener('click',exportEditedVideo);
  $('#caption-generate').addEventListener('click',makeCaptionIdeas);
  $('#caption-suggestions').addEventListener('click',event=>{const button=event.target.closest('[data-caption-choice]');if(!button)return;const chosen=button.querySelector('span')?.textContent||'';$('#post-content').value=chosen;$('#post-content').focus();});
  $('#thumbnail-use-current').addEventListener('click',()=>{$('#thumbnail-time').value=($('#video-editor-preview').currentTime||0).toFixed(1);});
  $('#thumbnail-capture').addEventListener('click',captureVideoThumbnail);
  $('#thumbnail-clear').addEventListener('click',()=>{editorThumbnailBlob=null;if(editorThumbnailUrl)URL.revokeObjectURL(editorThumbnailUrl);editorThumbnailUrl=null;$('#thumbnail-preview-wrap').hidden=true;message($('#thumbnail-status'),'Thumbnail removed.');});
  $('#auto-subtitle-start').addEventListener('click',startAutoSubtitles);
  $('#auto-subtitle-stop').addEventListener('click',stopAutoSubtitles);

  $('#video-editor-reset').addEventListener('click',resetVideoEditor);
  ['video-editor-filter','video-editor-caption'].forEach(id=>$('#'+id).addEventListener('input',applyVideoEditorPreview));
  $('#video-editor-subtitle-file').addEventListener('change',async event=>{const file=event.target.files?.[0];if(!file)return;try{if(file.size>256*1024)throw new Error('Subtitle file must be 256 KB or less.');const cues=parseSubtitleText(await file.text());if(!cues.length)throw new Error('No valid SRT/VTT subtitles were found.');editorSubtitleCues=cues;$('#video-editor-subtitles').value=formatSubtitleCues(cues);updateSubtitlePreview();setVideoEditorStatus(cues.length+' subtitle cues imported.');}catch(error){setVideoEditorStatus(error.message,true);}});
  $('#video-editor-subtitles').addEventListener('input',()=>{try{editorSubtitleCues=parseSubtitleText($('#video-editor-subtitles').value);updateSubtitlePreview();}catch(error){setVideoEditorStatus(error.message,true);}});
  $('#video-editor-audio-file').addEventListener('change',event=>{const file=event.target.files?.[0];if(!file)return;if(file.size>15*1024*1024){setVideoEditorStatus('Audio file must be 15 MB or less.',true);event.target.value='';return;}if(!file.type.startsWith('audio/')){setVideoEditorStatus('Please choose an audio file.',true);return;}setEditorAudio(file);});
  $('#video-editor-record-voice').addEventListener('click',startVoiceoverRecording);
  $('#video-editor-stop-voice').addEventListener('click',stopVoiceoverRecording);
  $('#video-editor-clear-audio').addEventListener('click',()=>{clearEditorAudio();setVideoEditorStatus('Extra audio removed.');});
  $('#follow-requests-incoming').addEventListener('click',handleFollowRequestAction);
  $('#feed-list').addEventListener('click',handleFeedClick);$('#my-posts').addEventListener('click',handleFeedClick);$('#creator-results').addEventListener('click',handleFeedClick);$('#blocked-members-list').addEventListener('click',handleFeedClick);$('#muted-members-list').addEventListener('click',handleFeedClick);
  $('#feed-list').addEventListener('submit',handleComment);$('#my-posts').addEventListener('submit',handleComment);
  $('#creator-search').addEventListener('keydown',event=>{if(event.key==='Enter'){showView('discover');$('#discover-search-input').value=event.target.value;runCreatorSearch(event.target.value);}});
  $('#discover-search-button').addEventListener('click',()=>runCreatorSearch($('#discover-search-input').value));
  $('#discover-sort-controls').addEventListener('click',event=>{const button=event.target.closest('[data-discover-sort]');if(!button)return;discoverSort=button.dataset.discoverSort;document.querySelectorAll('[data-discover-sort]').forEach(item=>item.classList.toggle('active',item===button));runCreatorSearch($('#discover-search-input').value);});
  $('#discover-search-input').addEventListener('keydown',event=>{if(event.key==='Enter')runCreatorSearch(event.target.value);});
  $('#profile-form').addEventListener('submit',async event=>{
    event.preventDefault();
    const button=event.submitter;
    const full_name=$('#profile-full-name').value.trim();
    const bio=$('#profile-bio').value.trim();
    const location=$('#profile-location').value.trim();
    const website=$('#profile-website').value.trim();
    if(!full_name){message($('#profile-status'),'Display name is required.',true);return;}
    if(website){try{const parsed=new URL(website);if(!['http:','https:'].includes(parsed.protocol))throw new Error();}catch{message($('#profile-status'),'Enter a valid website URL starting with https://',true);return;}}
    button.disabled=true;
    const {error}=await supabase.from('profiles').update({
      full_name,bio,location,website,
      is_discoverable:$('#profile-discoverable').checked,
      is_private:$('#profile-private').checked,
      updated_at:new Date().toISOString()
    }).eq('id',currentUser.id);
    if(error)message($('#profile-status'),error.message,true);
    else{message($('#profile-status'),'Profile updated successfully.');await loadProfile();runCreatorSearch($('#discover-search-input').value);}
    button.disabled=false;
  });

  $('#community-create-form').addEventListener('submit',createCommunity);
  $('#communities-refresh').addEventListener('click',loadCommunities);
  $('#community-discover-list').addEventListener('click',event=>{const join=event.target.closest('[data-community-join]');const open=event.target.closest('[data-community-open]');if(join)joinCommunity(join.dataset.communityJoin);if(open)openCommunity(open.dataset.communityOpen);});
  $('#community-mine-list').addEventListener('click',event=>{const join=event.target.closest('[data-community-join]');const open=event.target.closest('[data-community-open]');if(join)joinCommunity(join.dataset.communityJoin);if(open)openCommunity(open.dataset.communityOpen);});
  $('#community-post-form').addEventListener('submit',publishCommunityPost);
  $('#community-event-form').addEventListener('submit',createCommunityEvent);
  $('#community-pending-requests').addEventListener('click',event=>{const b=event.target.closest('[data-community-approve]');if(b)approveCommunityRequest(b.dataset.communityApprove);});
  $('#community-event-list').addEventListener('click',event=>{const b=event.target.closest('[data-event-rsvp]');if(b)rsvpCommunityEvent(b.dataset.eventRsvp,b.dataset.response);});
  $('#community-detail-close').addEventListener('click',()=>{$('#community-detail').hidden=true;activeCommunity=null;});

  $('#academy-refresh').addEventListener('click',loadAcademyHub);
  $('#academy-courses').addEventListener('click',event=>{const b=event.target.closest('[data-academy-complete]');if(b)completeAcademyLesson(b.dataset.academyComplete,b);});
  $('#creator-match-form').addEventListener('submit',saveCreatorMatchProfile);
  $('#brand-profile-form').addEventListener('submit',saveBrandProfile);
  $('#brand-campaign-form').addEventListener('submit',createBrandCampaign);
  $('#creator-support-ticket-form').addEventListener('submit',submitCreatorSupportTicket);
  $('#brand-hub-refresh').addEventListener('click',loadBrandCollaborationHub);
  $('#brand-campaign-list').addEventListener('click',event=>{const b=event.target.closest('[data-brand-apply]');if(b)applyBrandCampaign(b.dataset.brandApply);});
  $('#brand-my-applications').addEventListener('click',event=>{const b=event.target.closest('[data-brand-withdraw]');if(b)withdrawBrandApplication(b.dataset.brandWithdraw);});
  $('#brand-applicants').addEventListener('click',event=>{const b=event.target.closest('[data-brand-review]');if(b)reviewBrandApplication(b.dataset.brandReview,b.dataset.status);});
  $('#business-profile-form').addEventListener('submit',saveBusinessProfile);
  $('#marketplace-listing-form').addEventListener('submit',createMarketplaceListing);
  $('#marketplace-refresh').addEventListener('click',loadMarketplace);
  let pullStartY=0,pullStartX=0,pullArmed=false;
  document.addEventListener('touchstart',event=>{if(event.target.closest('#reel-fullscreen')||window.scrollY>0||event.touches.length!==1)return;pullStartY=event.touches[0].clientY;pullStartX=event.touches[0].clientX;pullArmed=true;},{passive:true});
  document.addEventListener('touchend',async event=>{if(!pullArmed||!event.changedTouches.length)return;pullArmed=false;const dy=event.changedTouches[0].clientY-pullStartY,dx=Math.abs(event.changedTouches[0].clientX-pullStartX);if(dy<95||dx>65||window.scrollY>0)return;const active=document.querySelector('.social-view:not([hidden])')?.id||'view-feed';const statusNode=$('#member-status');message(statusNode,'Refreshing…');try{if(active==='view-feed'){await loadFeed();await loadStories();}else if(active==='view-reels')await loadReels();else if(active==='view-friends'){await loadFriendData();await loadFollowing();await loadFriendsCenter();}else if(active==='view-live')await loadLiveRooms();else if(active==='view-notifications')await loadNotifications();else if(active==='view-profile')await loadProfile();else if(active==='view-communities')await loadCommunities();else if(active==='view-wallet')await loadMemberWallet();message(statusNode,'Page refreshed.');}catch(error){message(statusNode,error.message||'Refresh failed.',true);}},{passive:true});
  $('#member-logout').addEventListener('click',async()=>{const button=$('#member-logout');button.disabled=true;const {error}=await supabase.auth.signOut();if(error){message(status,error.message,true);button.disabled=false;}else location.replace('member.html');});
}
init();

/* Full-screen Reel actions reuse the authenticated feed data model. */
window.diloraReelAction = async (action, postId, authorId, content) => {
 if (!currentUser?.id) throw new Error('Please sign in first.');
 const uid=currentUser.id;
 if(action==='state'){
  const [l,b,cm]=await Promise.all([supabase.from('post_likes').select('user_id').eq('post_id',postId),supabase.from('post_bookmarks').select('post_id').eq('post_id',postId).eq('user_id',uid),supabase.from('comments').select('id,content,user_id').eq('post_id',postId).order('created_at',{ascending:true}).limit(50)]);
  for(const x of [l,b,cm])if(x.error)throw x.error;
  return {likes:l.data.length,liked:l.data.some(x=>x.user_id===uid),saved:b.data.length>0,comments:cm.data,following:followingIds.has(authorId),pending:followRequestPendingIds.has(authorId),own:authorId===uid};
 }
 if(action==='like'||action==='save'){
  const state=await window.diloraReelAction('state',postId,authorId);
  const table=action==='like'?'post_likes':'post_bookmarks',active=action==='like'?state.liked:state.saved;
  const res=active?await supabase.from(table).delete().eq('post_id',postId).eq('user_id',uid):await supabase.from(table).insert({post_id:postId,user_id:uid});
  if(res.error)throw res.error;
 }else if(action==='comment'){
  if(!content?.trim())throw new Error('Write a comment first.');
  const res=await supabase.from('comments').insert({post_id:postId,user_id:uid,content:content.trim()});if(res.error)throw res.error;
 }else if(action==='follow'){
  if(authorId===uid)throw new Error('This is your own Reel.');
  let res;
  if(followRequestPendingIds.has(authorId))res=await supabase.rpc('cancel_follow_request',{p_recipient:authorId});
  else if(followingIds.has(authorId))res=await supabase.from('follows').delete().eq('follower_id',uid).eq('following_id',authorId);
  else res=await supabase.rpc('request_to_follow',{p_recipient:authorId});
  if(res.error)throw res.error;
  await loadFollowing();await loadFollowRequests();
 }
 return window.diloraReelAction('state',postId,authorId);
};

document.addEventListener('click',async event=>{const b=event.target.closest('[data-reel-copyright]');if(!b)return;event.stopPropagation();const details=window.prompt('Describe the copyright audio issue. Rights owners: include work title and contact details.');if(!details?.trim())return;b.disabled=true;try{const result=await supabase.from('content_reports').insert({reporter_id:currentUser.id,target_type:'post',target_id:b.dataset.reelCopyright,reason:'Copyright',details:'Audio: '+details.trim().slice(0,1000)});if(result.error)throw result.error;window.alert('Report submitted for review.');}catch(error){window.alert('Report could not be submitted: '+error.message);}finally{b.disabled=false;}});

/* DILORA immersive live stage controls */
{
 const status=document.getElementById('dilora-stage-status');
 const mic=document.getElementById('dilora-stage-mic');
 const camera=document.getElementById('dilora-stage-camera');
 const flip=document.getElementById('dilora-stage-flip');
 const chat=document.getElementById('dilora-stage-chat');
 const say=t=>{if(status)status.textContent=t};
 let facing='user',flipping=false;
 const sync=()=>{
   const publisher=liveRoomRole==='host'||liveRoomRole==='guest';
   if(!mic)return;
   mic.hidden=camera.hidden=flip.hidden=!publisher;
   mic.disabled=!liveLocalTracks.some(t=>t.kind==='audio');
   camera.disabled=!liveLocalTracks.some(t=>t.kind==='video');
   flip.disabled=flipping||camera.disabled||liveCameraOff;
   mic.textContent=liveMicMuted?'Unmute':'Mic on';
   camera.textContent=liveCameraOff?'Camera off':'Camera on';
   mic.setAttribute('aria-pressed',String(!liveMicMuted));
   camera.setAttribute('aria-pressed',String(!liveCameraOff));
   const video=document.querySelector('#live-stage .live-tile video');
   if(video)video.style.transform=publisher&&facing==='user'?'scaleX(-1)':'none';
 };
 mic?.addEventListener('click',async()=>{mic.disabled=true;try{await toggleLiveMicrophone();}finally{sync();}});
 camera?.addEventListener('click',async()=>{camera.disabled=true;try{await toggleLiveCamera();}finally{sync();}});
 flip?.addEventListener('click',async()=>{
   if(flipping)return;
   const track=liveLocalTracks.find(t=>t.kind==='video');
   if(!track||typeof track.restartTrack!=='function'){say('Camera flip is not available on this device.');return;}
   const room=liveRoom,next=facing==='user'?'environment':'user';flipping=true;sync();
   try{
     await track.restartTrack({facingMode:{exact:next}});
     if(liveRoom!==room)return;
     facing=next;say('');
   }catch(error){say('Could not switch camera. Your previous camera may still be available.');}
   finally{flipping=false;sync();}
 });
 chat?.addEventListener('click',()=>{
   document.getElementById('live-fullscreen')?.click();
   setTimeout(()=>{document.getElementById('live-chat-input')?.focus();},250);
 });
 document.addEventListener('click',e=>{
   if(e.target.closest('#live-start,#live-join,#live-quick-end,#live-screen-end,#live-leave,#live-quick-mic,#live-quick-camera'))setTimeout(sync,300);
 });
 new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['class']});
 document.getElementById('live-stage')?.addEventListener('loadedmetadata',sync,true);
 document.getElementById('live-stage')?.addEventListener('play',sync,true);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&document.body.classList.contains('live-active'))sync();});
}
