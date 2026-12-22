import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const supabase = createClient(
  'https://trxwzrdwessbcqfujswm.supabase.co',
  'sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa'
);

const setMessage = (form, message, isError = false) => {
  const note = form.querySelector('[data-form-message]');
  if (note) {
    note.textContent = message;
    note.style.color = isError ? '#ff9b9b' : '';
  }
};
const cleanUsername = value => value.trim().toLowerCase();

document.querySelectorAll('[data-member-panel="signup"]').forEach(form => {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const fullName = document.querySelector('#member-name').value.trim();
    const username = cleanUsername(document.querySelector('#member-username').value);
    const email = document.querySelector('#member-contact').value.trim().toLowerCase();
    const password = document.querySelector('#member-password').value;
    if (!/^[a-z0-9_]{3,24}$/.test(username)) {
      setMessage(form, 'Username 3–24 characters ka ho: letters, numbers ya underscore.', true);
      return;
    }
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    setMessage(form, 'Account create ho raha hai…');
    try {
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: { data: { full_name: fullName, username }, emailRedirectTo: location.origin + location.pathname.replace(/[^/]*$/, 'member-home.html') }
      });
      if (error) throw error;
      if (data.session) {
        location.href = 'member-home.html';
      } else {
        setMessage(form, 'Signup request successful. Apna email inbox check karke verification link open karein, phir login karein.');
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
      location.href = 'member-home.html';
    } catch (error) {
      setMessage(form, error.message || 'Login nahi ho paya.', true);
    } finally {
      button.disabled = false;
    }
  });
});
