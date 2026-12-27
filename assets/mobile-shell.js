(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const drawer = $('#mobile-menu-drawer');
  const backdrop = $('#mobile-menu-backdrop');
  const player = $('#reel-fullscreen');
  const playerVideo = $('#reel-fullscreen-video');
  let reelSources = [];
  let reelIndex = 0;
  let touchStartY = 0;
  let touchStartX = 0;
  let reelNavigationBusy = false;
  let reelOpener = null;
  let reelAutoOpen = false;
  let reelOpenedForView = false;
  let reelOpenToken=0;

  function showDrawer(open) {
    if (!drawer || !backdrop) return;
    $$('[data-mobile-menu]').forEach(button => button.setAttribute('aria-expanded', String(open)));
    drawer.hidden = !open;
    backdrop.hidden = !open;
    document.body.classList.toggle('mobile-menu-open', open);
  }
  function navigate(view) {
    const target = $('.social-nav-item[data-view="' + view + '"]');
    if (target) target.click();
    $$('.mobile-app-nav [data-mobile-view]').forEach(button => {
      button.classList.toggle('active', button.dataset.mobileView === view);
    });
    showDrawer(false);
    if(view==='reels' && matchMedia('(max-width: 800px)').matches){
      reelAutoOpen=true;reelOpenedForView=false;
      if(player){player.hidden=false;player.dataset.playback='loading';document.body.classList.add('reel-playing');}
      requestAnimationFrame(()=>{if(reelAutoOpen&&getReels().length){reelOpenedForView=true;openReel(0);}});
    } else {reelAutoOpen=false;reelOpenedForView=false;if(player&&!player.hidden)closeReel();}
    if (view === 'feed') window.scrollTo({ top: 0, behavior: 'instant' });
  }
  function openWallet() { navigate('wallet'); }

  function getReels() {
    return $$('#reels-list .reel-card').map(card => ({
      id: card.dataset.reelId, authorId: card.dataset.reelAuthor,
      src: $('video', card)?.currentSrc || $('video', card)?.src,
      caption: $('p', card)?.textContent || '',
      author: $('b', card)?.textContent || 'DILORA Member',
      handle: $('small', card)?.textContent || '',
      poster: $('video', card)?.poster || ''
    })).filter(item => item.src);
  }
  async function openReel(index) {
    reelSources = getReels();
    if (!reelSources.length || !player || !playerVideo) return;
    reelIndex = Math.max(0, Math.min(index, reelSources.length - 1));
    const reel = reelSources[reelIndex];
    const token=++reelOpenToken;
    player.dataset.currentReel=reel.id;
    player.querySelector('[data-reel-comments-panel]')?.removeAttribute('open');
    if(window.diloraReelRefresh) window.diloraReelRefresh(reel);
    if (!player.hidden && playerVideo) playerVideo.pause();
    $$('#reels-list .reel-card video').forEach(video => { video.pause(); video.removeAttribute('autoplay'); });
    playerVideo.src = reel.src;
    playerVideo.poster = reel.poster;
    const caption=$('#reel-player-caption');
    caption.replaceChildren();
    const author=document.createElement('strong');author.textContent=reel.author;
    const handle=document.createElement('small');handle.textContent=reel.handle;
    const description=document.createElement('p');description.textContent=reel.caption;
    caption.append(author,handle,description);
    const counter=player.querySelector('.dilora-reel-counter');if(counter)counter.textContent=(reelIndex+1)+' / '+reelSources.length;
    player.hidden = false;
    document.body.classList.add('reel-playing');
    player.setAttribute('aria-label', 'Playing reel ' + (reelIndex + 1) + ' of ' + reelSources.length);
    $('[data-reel-close]')?.focus();
    playerVideo.load();
    try { await playerVideo.play(); if(token!==reelOpenToken)return;player.dataset.playback='playing'; } catch (_) { if(token===reelOpenToken)player.setAttribute('data-playback','paused'); }
  }
  function closeReel() {
    if (!player || !playerVideo || player.hidden) return;
    reelOpenToken++;
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    playerVideo.pause();
    playerVideo.removeAttribute('src');
    playerVideo.load();
    player.hidden = true;
    document.body.classList.remove('reel-playing');
    reelAutoOpen=false;
    if(!$('#view-reels')?.hidden && matchMedia('(max-width: 800px)').matches) navigate('feed');
    if (reelOpener?.isConnected) reelOpener.focus();
    reelOpener = null;
  }
  async function toggleNativeFullscreen() {
    if (!playerVideo) return;
    try {
      if (playerVideo.webkitEnterFullscreen) playerVideo.webkitEnterFullscreen();
      else if (playerVideo.requestFullscreen) await playerVideo.requestFullscreen();
      else if (player.requestFullscreen) await player.requestFullscreen();
    } catch (_) { /* The CSS player remains edge-to-edge if native fullscreen is unavailable. */ }
  }

  document.addEventListener('click', event => {
    const viewButton = event.target.closest('[data-mobile-view]');
    if (viewButton) { navigate(viewButton.dataset.mobileView); return; }
    if (event.target.closest('[data-mobile-menu]')) { showDrawer(true); return; }
    if (event.target.closest('[data-mobile-menu-close]') || event.target === backdrop) { showDrawer(false); return; }
    if (event.target.closest('[data-mobile-create]')) {
      navigate('feed');
      window.setTimeout(() => { $('#post-content')?.focus(); $('#post-content')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 120);
      return;
    }
    if (event.target.closest('[data-mobile-logout]')) { showDrawer(false); $('#member-logout')?.click(); return; }
    const reelTrigger = event.target.closest('#reels-list .reel-card video, #reels-list .reel-card .reel-open-fullscreen');
    if (reelTrigger) {
      reelAutoOpen=false;
      event.preventDefault();
      const card = reelTrigger.closest('.reel-card');
      reelOpener = $('video', card);
      const cards = $$('#reels-list .reel-card');
      openReel(cards.indexOf(card));
      return;
    }
    if (event.target.closest('[data-reel-close]')) { closeReel(); return; }
    if (event.target.closest('[data-reel-expand]')) { toggleNativeFullscreen(); return; }
    if (event.target.closest('[data-reel-next]')) { navigateReel(1); return; }
    if (event.target.closest('[data-reel-prev]')) { navigateReel(-1); return; }
  });

  async function navigateReel(direction) {
    if (reelNavigationBusy || !reelSources.length) return;
    reelNavigationBusy = true;
    try {
      const next = reelIndex + direction;
      if (next >= reelSources.length && direction > 0 && typeof window.diloraLoadMoreReels === 'function') {
        // Some pages contain only muted users or unavailable signed media.
        // Keep advancing while the API reports more pages, with a safety bound.
        for (let page = 0; page < 20 && next >= reelSources.length; page++) {
          const state = await window.diloraLoadMoreReels();
          reelSources = getReels();
          if (state !== true && !state?.hasMore) break;
        }
      }
      const target = reelIndex + direction;
      if (target < 0) return;
      if (target >= reelSources.length) return;
      await openReel(target);
    } finally { reelNavigationBusy = false; }
  }
  player?.addEventListener('touchstart', event => {
    touchStartY = event.changedTouches[0]?.clientY || 0;
    touchStartX = event.changedTouches[0]?.clientX || 0;
  }, { passive: true });
  player?.addEventListener('touchend', event => {
    const endY = event.changedTouches[0]?.clientY || 0;
    const endX = event.changedTouches[0]?.clientX || 0;
    if(event.target.closest('button,input,textarea,[data-reel-comments-panel],.reel-comment-panel'))return;
    const deltaY = touchStartY - endY;
    const deltaX = touchStartX - endX;
    if (Math.abs(deltaY) > 65 && Math.abs(deltaY) > Math.abs(deltaX) * 1.2) navigateReel(deltaY > 0 ? 1 : -1);
  }, { passive: true });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (player && !player.hidden) closeReel();
      else if (drawer && !drawer.hidden) showDrawer(false);
    }
    if (!player?.hidden && event.key === 'ArrowDown') { event.preventDefault(); navigateReel(1); }
    if (!player?.hidden && event.key === 'ArrowUp') { event.preventDefault(); navigateReel(-1); }
  });

  const reels = $('#reels-list');
  if (reels) new MutationObserver(() => {
    $('#reels-list .reel-card video').forEach(video => {
      video.setAttribute('aria-label', 'Tap to open this real video full screen');
      video.setAttribute('playsinline', '');
    });
   
    if(reelAutoOpen&&!reelOpenedForView&&getReels().length){reelOpenedForView=true;openReel(0);}
  }).observe(reels, { childList: true, subtree: true });
  if(player&&!player.querySelector('.dilora-reel-counter')){const counter=document.createElement('span');counter.className='dilora-reel-counter';counter.setAttribute('aria-live','polite');player.append(counter);}
  playerVideo?.addEventListener('ended',()=>{if(player.hidden)return;navigateReel(1).then(()=>{if(!player.hidden&&reelIndex===reelSources.length-1){playerVideo.currentTime=0;playerVideo.play().catch(()=>{});}});});

  function pauseAllMemberVideos() {
    $$('#reels-list .reel-card video').forEach(video => video.pause());
    if (playerVideo && !player.hidden) playerVideo.pause();
    const storyVideo = $('#story-viewer-content video');
    if (storyVideo) storyVideo.pause();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseAllMemberVideos();
  });
  window.addEventListener('pagehide', pauseAllMemberVideos);

  window.addEventListener('resize', () => {
    if (window.innerWidth > 700) showDrawer(false);
  });
})();
/* Reel interaction overlay */
(() => {
 const player=document.querySelector('#reel-fullscreen');if(!player)return;
 const style=document.createElement('style');style.textContent=`
 #reel-fullscreen .reel-actions{position:absolute;z-index:20;right:12px;bottom:17%;display:grid;gap:12px;color:white}
 #reel-fullscreen .reel-actions button{border:0;background:rgba(0,0,0,.45);color:white;border-radius:22px;min-width:54px;min-height:48px;display:grid;place-items:center;padding:5px;font:600 14px system-ui}
 #reel-fullscreen .reel-actions button[aria-pressed=true]{color:#ff486c}
 #reel-fullscreen .reel-actions .reel-icon{font-size:25px;line-height:1}
 #reel-fullscreen [data-reel-prev],#reel-fullscreen [data-reel-next]{right:74px}
 #reel-fullscreen .reel-follow{position:absolute;z-index:21;left:20px;bottom:23%;border:1px solid white;border-radius:20px;padding:6px 14px;background:#1118;color:white}
 #reel-fullscreen .reel-progress{position:absolute;z-index:21;bottom:3px;left:0;width:100%;height:4px;accent-color:white}
 #reel-fullscreen .reel-comment-panel{position:absolute;z-index:30;bottom:0;left:0;right:0;max-height:60%;background:#181818;color:white;border-radius:18px 18px 0 0;padding:16px;overflow:auto}
 #reel-fullscreen .reel-comment-panel[hidden]{display:none}
 #reel-fullscreen .reel-comment-panel form{display:flex;gap:8px}
 #reel-fullscreen .reel-comment-panel input{min-width:0;flex:1}
 #reel-fullscreen .reel-action-status{position:absolute;bottom:25px;left:16px;color:white;background:#111a;z-index:31}
 `;document.head.append(style);
 const actions=document.createElement('div');actions.className='reel-actions';actions.innerHTML='<button data-ra="like" aria-label="Like" aria-pressed="false"><span class="reel-icon">♡</span><span data-count="like">0</span></button><button data-ra="comments" aria-label="Comments"><span class="reel-icon">💬</span><span data-count="comments">0</span></button><button data-ra="share" aria-label="Share"><span class="reel-icon">➤</span>Share</button><button data-ra="save" aria-label="Save" aria-pressed="false"><span class="reel-icon">♧</span>Save</button>';player.append(actions);
 const follow=document.createElement('button');follow.className='reel-follow';follow.textContent='Follow';follow.hidden=true;player.append(follow);
 const progress=document.createElement('input');progress.type='range';progress.min=0;progress.max=1000;progress.value=0;progress.className='reel-progress';progress.setAttribute('aria-label','Video progress');player.append(progress);
 const panel=document.createElement('section');panel.className='reel-comment-panel';panel.hidden=true;panel.innerHTML='<button type="button" data-comment-close>Close ×</button><h3>Comments</h3><div data-comment-list></div><form><input maxlength="1000" required placeholder="Write a comment"><button type="submit">Send</button></form>';player.append(panel);
 const status=document.createElement('div');status.className='reel-action-status';status.setAttribute('role','status');player.append(status);
 const video=player.querySelector('video');let reel=null,state=null,token=0;const say=t=>{status.textContent=t||''};
 function paint(){if(!state)return;actions.querySelector('[data-ra=like]').setAttribute('aria-pressed',state.liked);actions.querySelector('[data-ra=like] .reel-icon').textContent=state.liked?'♥':'♡';actions.querySelector('[data-count=like]').textContent=state.likes;actions.querySelector('[data-ra=save]').setAttribute('aria-pressed',state.saved);actions.querySelector('[data-count=comments]').textContent=state.comments.length;follow.hidden=state.own;follow.textContent=state.following?'Following':state.pending?'Requested':'Follow';const list=panel.querySelector('[data-comment-list]');list.replaceChildren();state.comments.forEach(x=>{const p=document.createElement('p');p.textContent=x.content;list.append(p)});}
 window.diloraReelRefresh=async r=>{reel=r;state=null;const n=++token;panel.hidden=true;progress.value=0;say('');try{if(!r.id||!window.diloraReelAction)throw new Error('Reel actions unavailable.');const s=await window.diloraReelAction('state',r.id,r.authorId);if(n===token){state=s;paint();}}catch(e){if(n===token)say(e.message);}};
 async function run(action,content){if(!reel||!window.diloraReelAction)return;const r=reel,n=token;try{const s=await window.diloraReelAction(action,r.id,r.authorId,content);if(n===token){state=s;paint();say('');}}catch(e){if(n===token)say(e.message||'Action failed');}}
 actions.addEventListener('click',async e=>{const b=e.target.closest('[data-ra]');if(!b||!reel)return;const a=b.dataset.ra;if(a==='comments'){panel.hidden=false;panel.querySelector('input').focus();return;}if(a==='like'||a==='save'){const current=state;if(current){if(a==='like'){current.liked=!current.liked;current.likes=Math.max(0,Number(current.likes||0)+(current.liked?1:-1));}else current.saved=!current.saved;paint();say('Updating…');}}if(a==='share'){const url=new URL(location.href);url.hash='reel-'+reel.id;try{if(navigator.share)await navigator.share({title:'DILORA LIVE',text:reel.caption,url:url.href});else if(navigator.clipboard)await navigator.clipboard.writeText(url.href);else say('Share link: '+url.href);}catch(e){if(e.name!=='AbortError')say(url.href);}return;}b.disabled=true;await run(a);b.disabled=false;});
 follow.onclick=async()=>{follow.disabled=true;await run('follow');follow.disabled=false;};
 panel.querySelector('[data-comment-close]').onclick=()=>{panel.hidden=true;};
 panel.querySelector('form').onsubmit=async e=>{e.preventDefault();const input=panel.querySelector('input');await run('comment',input.value);if(!status.textContent)input.value='';};
 video.addEventListener('timeupdate',()=>{if(Number.isFinite(video.duration)&&video.duration>0)progress.value=Math.round(video.currentTime/video.duration*1000)});
 progress.addEventListener('input',()=>{if(Number.isFinite(video.duration))video.currentTime=video.duration*Number(progress.value)/1000});
 let last=0;video.addEventListener('click',()=>{const now=Date.now();if(now-last<350){last=0;run('like');}else last=now;});
})();
/* Keep custom Reel controls above the video on mobile WebView. */
(() => {
 const p=document.getElementById('reel-fullscreen');if(!p)return;
 const v=p.querySelector('video');if(!v)return;
 const enforce=()=>{if(v.controls){v.controls=false;v.removeAttribute('controls')}};
 enforce();new MutationObserver(enforce).observe(v,{attributes:true,attributeFilter:['controls']});
 const s=document.createElement('style');s.textContent=`
 #reel-fullscreen:not([hidden]){position:fixed!important;inset:0!important;display:block!important;width:100%!important;height:100%!important;overflow:hidden!important;background:#000!important;isolation:isolate!important}
 #reel-fullscreen:not([hidden]) #reel-fullscreen-video{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:cover!important;z-index:0!important}
 #reel-fullscreen:not([hidden]) #reel-fullscreen-video::-webkit-media-controls{display:none!important}
 #reel-fullscreen:not([hidden]) .reel-actions{position:absolute!important;right:10px!important;left:auto!important;top:auto!important;bottom:12%!important;z-index:2147483000!important;display:flex!important;flex-direction:column!important;gap:10px!important;width:58px!important;transform:none!important;pointer-events:auto!important}
 #reel-fullscreen:not([hidden]) .reel-actions button{position:static!important;inset:auto!important;transform:none!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;width:54px!important;height:53px!important;min-height:0!important;padding:2px!important;border:0!important;border-radius:14px!important;background:rgba(0,0,0,.45)!important;color:white!important;font:600 12px system-ui!important;pointer-events:auto!important}
 #reel-fullscreen:not([hidden]) .reel-actions button[aria-pressed=true]{color:#ff4266!important}
 #reel-fullscreen:not([hidden]) .reel-actions .reel-icon{font-size:24px!important;line-height:26px!important}
 #reel-fullscreen:not([hidden]) [data-reel-prev],#reel-fullscreen:not([hidden]) [data-reel-next]{right:78px!important;left:auto!important;width:42px!important;height:42px!important;z-index:2147482999!important}
 #reel-fullscreen:not([hidden]) .reel-follow{position:absolute!important;left:16px!important;bottom:19%!important;z-index:2147483001!important;pointer-events:auto!important}
 #reel-fullscreen:not([hidden]) .reel-progress{position:absolute!important;left:0!important;right:0!important;bottom:0!important;top:auto!important;width:100%!important;height:4px!important;margin:0!important;z-index:2147483002!important;pointer-events:auto!important;accent-color:#fff!important}
 #reel-fullscreen:not([hidden]) #reel-player-caption{position:absolute!important;left:16px!important;right:75px!important;bottom:8%!important;z-index:2147482998!important;pointer-events:none!important}
 #reel-fullscreen:not([hidden]) .reel-comment-panel{position:absolute!important;z-index:2147483003!important;bottom:0!important;left:0!important;right:0!important;max-height:65%!important;overflow:auto!important;pointer-events:auto!important}
 #reel-fullscreen:not([hidden]) .reel-comment-panel[hidden]{display:none!important}
 #reel-fullscreen:not([hidden]) [data-reel-close],#reel-fullscreen:not([hidden]) [data-reel-expand],#reel-fullscreen:not([hidden]) .dilora-reel-counter{z-index:2147483004!important}
 `;document.head.append(s);
})();