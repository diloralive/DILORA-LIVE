import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
const supabase = createClient('https://trxwzrdwessbcqfujswm.supabase.co','sb_publishable_foBb5oAjTpr3vL2nfzwoiw_HOnsYCNa');
const status = document.querySelector('#member-status');
const { data: { session } } = await supabase.auth.getSession();
if (!session) {
  location.replace('member.html');
} else {
  const meta = session.user.user_metadata || {};
  document.querySelector('#member-display-name').textContent = meta.full_name || meta.username || 'Member';
  document.querySelector('#member-email').textContent = session.user.email || 'Signed in';
  const { data: profile } = await supabase.from('profiles').select('username').eq('id', session.user.id).single();
  document.querySelector('#member-username').textContent = profile?.username ? '@' + profile.username : '';
}
document.querySelector('#member-logout').addEventListener('click', async () => {
  const button = document.querySelector('#member-logout');
  button.disabled = true;
  const { error } = await supabase.auth.signOut();
  if (error) {
    status.textContent = error.message;
    button.disabled = false;
  } else {
    location.replace('member.html');
  }
});
