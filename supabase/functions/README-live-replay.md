# DILORA LIVE — Live recording and replay setup

## Required Supabase Edge Function secrets

Set these in Supabase Dashboard → Edge Functions → Secrets. Never commit secret values to GitHub.

- `LIVEKIT_URL` — LiveKit server URL from LiveKit Cloud.
- `LIVEKIT_API_KEY` — LiveKit API key.
- `LIVEKIT_API_SECRET` — LiveKit API secret.
- `REPLAY_S3_ACCESS_KEY` — generated Supabase Storage S3 access key.
- `REPLAY_S3_SECRET_KEY` — matching S3 secret access key.
- `REPLAY_S3_ENDPOINT` — exact S3 endpoint from Storage → S3 Configuration; use the direct storage hostname where supplied, e.g. `https://<project-ref>.storage.supabase.co/storage/v1/s3`.
- `REPLAY_S3_REGION` — exact region shown on the same S3 Configuration page.

The S3 credentials grant broad storage access. Keep them server-side only and rotate them if exposed.

## LiveKit Cloud webhook configuration

In LiveKit Cloud → Settings → Webhooks, register:

- Replay URL: `https://trxwzrdwessbcqfujswm.supabase.co/functions/v1/live-replay-webhook`
  - Event: `egress_ended`
- Watchtime URL: `https://trxwzrdwessbcqfujswm.supabase.co/functions/v1/livekit-watch-webhook`
  - Events: `participant_joined`, `participant_left`, `room_finished`

Both endpoints validate the LiveKit webhook signature using the same API key and secret. Do not add a Supabase JWT to LiveKit webhook requests.

## Validation

1. Sign in to the DILORA LIVE Admin Panel and open Settings → Live Recording & Replay Setup.
2. Select **Check setup**. All required checks should pass.
3. Confirm both webhook URLs and event subscriptions in LiveKit Cloud.
4. Start a short test live from a creator account with camera enabled.
5. End the live. Wait for the `egress_ended` webhook.
6. Confirm a recording job reaches `uploaded`, then the object verifier marks it `verified`.
7. Confirm the host's replay is published into the feed as a video post and plays for another account.

A successful configuration check does not itself prove that LiveKit Egress can upload. The end-to-end test above is still required.
