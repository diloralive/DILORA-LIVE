import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.8";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!serviceKey || !supabaseUrl) return json({ error: "Server configuration unavailable" }, 503);
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "");
  if (!token) return json({ error: "Sign in required" }, 401);
  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: authData, error: authError } = await admin.auth.getUser(token);
  if (authError || !authData.user) return json({ error: "Invalid session" }, 401);
  const { data: adminRow, error: adminError } = await admin.from("admin_users").select("user_id").eq("user_id", authData.user.id).maybeSingle();
  if (adminError) return json({ error: "Could not verify admin access" }, 503);
  if (!adminRow) return json({ error: "Admin access required" }, 403);
  const { data: bucket, error: bucketError } = await admin.storage.getBucket("live-replays");
  const endpoint = Deno.env.get("REPLAY_S3_ENDPOINT") || "";
  let endpointValid = false;
  try { const parsed = new URL(endpoint); endpointValid = parsed.protocol === "https:" && parsed.pathname.endsWith("/storage/v1/s3"); } catch {}
  const required = {
    livekit_url: Boolean(Deno.env.get("LIVEKIT_URL")),
    livekit_api_key: Boolean(Deno.env.get("LIVEKIT_API_KEY")),
    livekit_api_secret: Boolean(Deno.env.get("LIVEKIT_API_SECRET")),
    replay_s3_access_key: Boolean(Deno.env.get("REPLAY_S3_ACCESS_KEY")),
    replay_s3_secret_key: Boolean(Deno.env.get("REPLAY_S3_SECRET_KEY")),
    replay_s3_endpoint: endpointValid,
    replay_s3_region: Boolean(Deno.env.get("REPLAY_S3_REGION")),
  };
  const bucketReady = !bucketError && !!bucket && bucket.public === false &&
    Number(bucket.file_size_limit) >= 2147483648 && Array.isArray(bucket.allowed_mime_types) &&
    bucket.allowed_mime_types.includes("video/mp4");
  return json({
    success: true,
    checks: {
      ...required, replay_bucket: bucketReady,
      replay_bucket_private: !!bucket && bucket.public === false,
      replay_bucket_mp4_allowed: !!bucket?.allowed_mime_types?.includes("video/mp4"),
    },
    ready: Object.values(required).every(Boolean) && bucketReady,
    webhook: {
      replay_url: supabaseUrl + "/functions/v1/live-replay-webhook",
      watchtime_url: supabaseUrl + "/functions/v1/livekit-watch-webhook",
      replay_events: ["egress_ended"],
      watchtime_events: ["participant_joined", "participant_left", "room_finished"],
      instruction: "Register these HTTPS URLs in LiveKit Cloud Webhooks. Registration cannot be verified from Supabase.",
    },
    bucket_error: bucketError ? "Could not read replay bucket configuration" : null,
    checked_at: new Date().toISOString(),
  });
});