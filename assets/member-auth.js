import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const supabase = createClient(
  'https://trxwzrdwessbcqfujswm.supabase.co',
  'sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa',
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: window.localStorage } }
);

function memberDestination(){
 const match=location.hash.match(/^#post-([0-9a-f-]{36})$/i);
 return 'member-home.html'+(match?location.hash:'');
}
// Keep the existing device session across app restarts; only sign out explicitly.
async function restoreMemberSession(){
  try {
    const { data: existingSession, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (!existingSession.session) return;
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user && location.pathname.endsWith('/member.html')) location.replace(memberDestination());
  } catch (error) {
    console.warn('Session restore unavailable', error);
  }
}
await restoreMemberSession();

const setMessage = (form, message, isError = false) => {
  const note = form.querySelector('[data-form-message]');
  if (note) {
    note.textContent = message;
    note.style.color = isError ? '#ff9b9b' : '';
  }
};

document.querySelectorAll('[data-member-panel="signup"]').forEach(form => {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const fullName = document.querySelector('#member-name').value.trim();
    const email = document.querySelector('#member-contact').value.trim().toLowerCase();
    const password = document.querySelector('#member-password').value;
    const baseUsername = fullName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'member';
    const usernameSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    const generatedUsername = `${baseUsername}_${usernameSuffix}`;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    setMessage(form, 'Account create ho raha hai…');
    try {
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: { data: { full_name: fullName, username: generatedUsername }, emailRedirectTo: 'https://diloralive.github.io/DILORA-LIVE/member-home.html' }
      });
      if (error) throw error;
      if (data.session) {
        location.href = memberDestination();
      } else {
        setMessage(form, `Aapka username ban gaya: @${generatedUsername}. Ab email inbox me verification link open karein, phir login karein.`);
      }
    } catch (error) {
      setMessage(form, error.message || 'Signup nahi ho paya. Dobara koshish karein.', true);
    } finally {
      button.disabled = false;
    }
  });
});

document.querySelectorAll('[data-member-panel="login"]').forEach(form => {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const email = document.querySelector('#member-login-id').value.trim().toLowerCase();
    const password = document.querySelector('#member-login-password').value;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    setMessage(form, 'Signing in…');
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      location.href = memberDestination();
    } catch (error) {
      setMessage(form, error.message || 'Login nahi ho paya.', true);
    } finally {
      button.disabled = false;
    }
  });
});
