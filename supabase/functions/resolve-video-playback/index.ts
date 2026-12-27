import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';

const allowedOrigins = new Set(['https://diloralive.github.io']);
const ref = /^[0-9a-f]{32}$/;
const hostPattern = /^customer-[a-z0-9-]+\.cloudflarestream\.com$/;
Deno.serve(async req => {
  const origin = req.headers.get('origin');
  const cors = origin && allowedOrigins.has(origin) ? {'Access-Control-Allow-Origin':origin,'Vary':'Origin'} : {};
  const headers = {...cors,'Access-Control-Allow-Headers':'authorization, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
  const reply = (status:number, body:unknown) => new Response(JSON.stringify(body),{status,headers});
  if(origin && !allowedOrigins.has(origin)) return reply(403,{error:'Origin denied'});
  if(req.method==='OPTIONS') return new Response(null,{status:204,headers});
  if(req.method!=='POST') return reply(405,{error:'Method not allowed'});
  const auth=req.headers.get('authorization')||'';
  if(!auth.startsWith('Bearer ')) return reply(401,{error:'Sign in required'});
  const supabase=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{global:{headers:{Authorization:auth}},auth:{persistSession:false}});
  const {data:user,error:userError}=await supabase.auth.getUser();
  if(userError||!user.user) return reply(401,{error:'Sign in required'});
  let videoId:string;
  try {const body=await req.json();videoId=body.videoId;} catch {return reply(400,{error:'Invalid request'});}
  if(typeof videoId!=='string'||!ref.test(videoId)) return reply(400,{error:'Invalid video reference'});
  videoId=videoId.toLowerCase();
  const {data:post,error:postError}=await supabase.from('posts').select('id').eq('media_url','cfstream:'+videoId).eq('media_type','video').limit(1).maybeSingle();
  if(postError) return reply(503,{error:'Authorization check unavailable'});
  if(!post) return reply(404,{error:'Video unavailable'});
  const account=Deno.env.get('CLOUDFLARE_ACCOUNT_ID')||'';
  const apiKey=Deno.env.get('CLOUDFLARE_STREAM_TOKEN')||'';
  const host=Deno.env.get('CLOUDFLARE_STREAM_HOST')||'';
  if(!account||!apiKey||!hostPattern.test(host)) return reply(503,{error:'Video provider not configured'});
  try {
    const expiresAt=Math.floor(Date.now()/1000)+900;
    const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+encodeURIComponent(account)+'/stream/'+videoId+'/token',{method:'POST',headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},body:JSON.stringify({exp:expiresAt,downloadable:false}),signal:AbortSignal.timeout(10000)});
    const payload=await response.json();
    const token=payload?.result?.token;
    if(!response.ok||typeof token!=='string'||!/^[A-Za-z0-9._-]+$/.test(token)) return reply(502,{error:'Video provider unavailable'});
    return reply(200,{url:'https://'+host+'/'+token+'/manifest/video.m3u8',expiresAt:expiresAt*1000});
  } catch {return reply(502,{error:'Video provider unavailable'});}
});
