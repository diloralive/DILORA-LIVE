import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const supabase = createClient(
  'https://trxwzrdwessbcqfujswm.supabase.co',
  'sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa'
);

const form = document.querySelector('#creator-login-form');
const button = document.querySelector('#creator-login-button');
const message = document.querySelector('#creator-login-message');

form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  button.disabled = true;
  message.textContent = 'Signing in…';
  message.style.color = '';
  try {
    const email = document.querySelector('#creator-email').value.trim().toLowerCase();
    const password = document.querySelector('#creator-password').value;
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
    message.textContent = 'Login successful. Opening your DILORA creator account…';
    location.replace('member-home.html');
  } catch (error) {
    message.textContent = error.message || 'Login nahi ho paya. Email aur password check karein.';
    message.style.color = '#c62828';
    button.disabled = false;
  }
});
