import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { WebhookReceiver } from "npm:livekit-server-sdk@2.13.3";
const reply = (status: number) => new Response(status === 200 ? "ok" : "invalid", { status });
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply(405);
  const key = Deno.env.get("LIVEKIT_API_KEY"), secret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!key || !secret) return reply(503);
  const raw = await req.text();
  if (raw.length > 262144) return reply(413);
  let event;
  try { event = await new WebhookReceiver(key, secret).receive(raw, req.headers.get("Authorization") || ""); }
  catch { return reply(401); }
  if (event.event !== "egress_ended") return reply(200);
  const e = event.egressInfo;
  if (!e?.egressId || !e.roomName || !e.roomId) return reply(400);
  const files = e.fileResults || [], file = files[0], filename = file?.filename || "", room = e.roomName;
  if (!/^dilora-[a-f0-9-]{36}$/.test(room)) return reply(400);
  if (filename) {
    const parts = filename.split("/");
    if (parts.length !== 2 || parts[0] !== room.slice(7) || !/^[A-Za-z0-9_-]+[.]mp4$/.test(parts[1])) return reply(400);
  }
  const nanos = Number(file?.endedAt || 0) - Number(file?.startedAt || 0);
  const duration = Math.floor(nanos / 1e9), bytes = Number(file?.size || 0);
  const success = e.status === 3 && !!filename && !e.backupStorageUsed && files.length === 1 &&
    duration > 0 && duration <= 21600 && Number.isSafeInteger(bytes) && bytes > 0;
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await admin.rpc("reconcile_live_recording", {
    p_egress: e.egressId, p_room: room, p_path: filename || null,
    p_duration: success ? duration : null, p_bytes: success ? bytes : null,
    p_success: success, p_reason: success ? null : "Egress failed, backup storage used, or output invalid",
  });
  if (error) { console.error("Replay reconciliation failed", error); return reply(503); }
  return reply(data === "updated" || data === "duplicate" ? 200 : data === "not_found" ? 409 : 400);
});