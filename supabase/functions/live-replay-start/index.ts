import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.8";
import { EgressClient, RoomServiceClient, EncodedFileOutput, S3Upload } from "npm:livekit-server-sdk@2.13.3";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return reply({ error: "Server configuration unavailable" }, 503);
  const authorization = req.headers.get("Authorization") || "";
  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data: authData, error: authError } = await db.auth.getUser(authorization.replace(/^Bearer\\s+/i, ""));
  const user = authData?.user;
  if (authError || !user) return reply({ error: "Unauthorized" }, 401);
  const body = await req.json().catch(() => ({}));
  const room = String(body.room || "");
  if (room !== "dilora-" + user.id) return reply({ error: "Invalid room" }, 403);
  const livekitUrl = Deno.env.get("LIVEKIT_URL");
  const livekitKey = Deno.env.get("LIVEKIT_API_KEY");
  const livekitSecret = Deno.env.get("LIVEKIT_API_SECRET");
  const s3Access = Deno.env.get("REPLAY_S3_ACCESS_KEY");
  const s3Secret = Deno.env.get("REPLAY_S3_SECRET_KEY");
  const s3Endpoint = Deno.env.get("REPLAY_S3_ENDPOINT");
  const s3Region = Deno.env.get("REPLAY_S3_REGION");
  const missing = [
    ["LIVEKIT_URL", livekitUrl], ["LIVEKIT_API_KEY", livekitKey], ["LIVEKIT_API_SECRET", livekitSecret],
    ["REPLAY_S3_ACCESS_KEY", s3Access], ["REPLAY_S3_SECRET_KEY", s3Secret],
    ["REPLAY_S3_ENDPOINT", s3Endpoint], ["REPLAY_S3_REGION", s3Region],
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) return reply({ error: "Recording is not configured", missing }, 503);
  let endpoint: URL;
  try { endpoint = new URL(s3Endpoint!); } catch { return reply({ error: "Replay S3 endpoint is invalid" }, 503); }
  if (endpoint.protocol !== "https:" || !endpoint.pathname.endsWith("/storage/v1/s3")) {
    return reply({ error: "Replay S3 endpoint must be the HTTPS Supabase Storage S3 endpoint" }, 503);
  }
  const egress = new EgressClient(livekitUrl!, livekitKey!, livekitSecret!);
  const rooms = new RoomServiceClient(livekitUrl!, livekitKey!, livekitSecret!);
  try {
    const participant = await rooms.getParticipant(room, user.id);
    if (!participant.tracks.some((track) => track.type === 1 && !track.muted)) return reply({ error: "Active camera required" }, 409);
  } catch { return reply({ error: "Active host required" }, 409); }
  const jobId = crypto.randomUUID();
  const { data: storagePath, error: reserveError } = await db.rpc("reserve_live_recording", {
    p_room: room, p_host: user.id, p_job: jobId,
  });
  if (reserveError || !storagePath) return reply({ error: "Recording reservation unavailable" }, 409);
  try {
    const output = { file: new EncodedFileOutput({
      filepath: storagePath,
      output: { case: "s3", value: new S3Upload({
        accessKey: s3Access!, secret: s3Secret!, endpoint: s3Endpoint!, region: s3Region!,
        bucket: "live-replays", forcePathStyle: true,
      }) },
    }) };
    const info = await egress.startRoomCompositeEgress(room, output, { layout: "speaker" });
    const { data: bound, error: bindError } = await db.rpc("bind_live_recording", {
      p_job: jobId, p_room: room, p_egress: info.egressId,
    });
    if (bindError || !bound) {
      try { await egress.stopEgress(info.egressId); } catch {}
      return reply({ error: "Recording confirmation unavailable" }, 503);
    }
    return reply({ recording: true, job: jobId });
  } catch (error) {
    console.error("Live replay egress start failed", error instanceof Error ? error.name : "UnknownError");
    return reply({ error: "Recording start unavailable" }, 503);
  }
});