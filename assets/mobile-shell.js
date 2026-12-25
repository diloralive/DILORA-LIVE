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

  function showDrawer(open) {
    if (!drawer || !backdrop) return;
    $('[data-mobile-menu]').forEach(button => button.setAttribute('aria-expanded', String(open)));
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
    if(view==='reels' && matchMedia('(max-width: 800px)').matches){reelAutoOpen=true;reelOpenedForView=false;requestAnimationFrame(()=>{if(reelAutoOpen&&getReels().length){reelOpenedForView=true;openReel(0);}});} else {reelAutoOpen=false;reelOpenedForView=false;if(player&&!player.hidden)closeReel();}
    if (view === 'feed') window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function openWallet() { navigate('wallet'); }

  function getReels() {
    return $$('#reels-list .reel-card').map(card => ({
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
    try { await playerVideo.play(); } catch (_) { /* User can press play if autoplay is blocked. */ }
  }
  function closeReel() {
    if (!player || !playerVideo || player.hidden) return;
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
  playerVideo?.addEventListener('ended',()=>{playerVideo.currentTime=0;playerVideo.play().catch(()=>{});});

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