document.addEventListener('DOMContentLoaded',()=>{const toggle=document.querySelector('.menu-toggle');const nav=document.querySelector('.main-nav');if(toggle&&nav){toggle.addEventListener('click',()=>{const open=nav.classList.toggle('open');toggle.setAttribute('aria-expanded',String(open));toggle.textContent=open?'×':'☰';});}document.querySelectorAll('[data-demo-form]').forEach(form=>form.addEventListener('submit',event=>{event.preventDefault();const note=form.querySelector('[data-form-message]');if(note)note.textContent='This is the initial interface preview. Secure account login will be connected during backend setup.';}));if('serviceWorker' in navigator&&location.protocol.startsWith('http')){window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));}
let installPrompt=null;
const installButton=document.createElement('button');
installButton.type='button';installButton.id='dilora-install-button';installButton.textContent='Install DILORA';
installButton.setAttribute('aria-label','Install DILORA LIVE app');
installButton.style.cssText='position:fixed;right:16px;bottom:18px;z-index:1000;display:none;border:0;border-radius:999px;padding:13px 18px;background:#7955e8;color:#fff;font:700 13px system-ui;box-shadow:0 8px 28px #17132940;cursor:pointer';
document.body.appendChild(installButton);
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;installButton.style.display='block';});
installButton.addEventListener('click',async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;installButton.style.display='none';});
window.addEventListener('appinstalled',()=>{installPrompt=null;installButton.style.display='none';});
const connectionBanner=document.createElement('div');
connectionBanner.setAttribute('role','status');connectionBanner.textContent='You are offline. Some DILORA LIVE features need an internet connection.';
connectionBanner.style.cssText='position:fixed;left:12px;right:12px;top:12px;z-index:1100;display:none;padding:11px 14px;border-radius:12px;background:#30234f;color:#fff;text-align:center;font:600 12px system-ui;box-shadow:0 6px 24px #17132930';
document.body.appendChild(connectionBanner);
const updateConnection=()=>{connectionBanner.style.display=navigator.onLine?'none':'block';};
window.addEventListener('online',updateConnection);window.addEventListener('offline',updateConnection);updateConnection();
});
document.addEventListener('DOMContentLoaded',()=>{const tabs=document.querySelectorAll('[data-member-tab]');if(tabs.length){tabs.forEach(tab=>tab.addEventListener('click',()=>{const target=tab.dataset.memberTab;tabs.forEach(item=>{const active=item===tab;item.classList.toggle('active',active);item.setAttribute('aria-selected',String(active));});document.querySelectorAll('[data-member-panel]').forEach(panel=>{panel.hidden=panel.dataset.memberPanel!==target;});}));}});
