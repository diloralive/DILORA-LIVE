import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import { WebhookReceiver } from "npm:livekit-server-sdk@2.13.3";
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const apiKey = Deno.env.get("LIVEKIT_API_KEY"), secret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!apiKey || !secret) return new Response("Webhook configuration missing", { status: 503 });
  const raw = await req.text();
  if (raw.length > 262144) return new Response("Too large", { status: 413 });
  let event;
  try { event = await new WebhookReceiver(apiKey, secret).receive(raw, req.headers.get("Authorization") || ""); }
  catch { return new Response("Invalid signature", { status: 401 }); }
  if (!["participant_joined", "participant_left", "room_finished"].includes(event.event)) return new Response("ok");
  if (!event.id || !event.room?.sid || !event.room?.name || !event.createdAt) return new Response("Invalid event", { status: 400 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const at = new Date(Number(event.createdAt) * 1000).toISOString();
  const { error } = await db.rpc("record_live_watch_event", {
    p_event_id: event.id, p_event: event.event, p_room_sid: event.room.sid,
    p_room: event.room.name, p_identity: event.participant?.identity || null,
    p_participant_sid: event.participant?.sid || null, p_at: at,
  });
  if (error) { console.error(error); return new Response("Database unavailable", { status: 500 }); }
  return new Response("ok");
});