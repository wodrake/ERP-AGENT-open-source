import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";

const cookie = "erp_session";
const browserID = (session:string) => createHash("sha256").update(session).digest("hex").slice(0,24);
const fail = (status:number) => NextResponse.json({message:status===403?"请求未授权":"服务暂不可用"},{status});
function trusted(req:NextRequest) {
  const origin=req.headers.get("origin");
  if (!origin || !["same-origin",null].includes(req.headers.get("sec-fetch-site"))) return false;
  const expected=process.env.ERP_PUBLIC_ORIGIN || req.nextUrl.protocol+"//"+req.headers.get("host");
  return origin===expected;
}
function setSession(req:NextRequest,res:NextResponse,value:string){
  const secure=(process.env.ERP_PUBLIC_ORIGIN||req.nextUrl.origin).startsWith("https:");
  res.cookies.set(cookie,value,{httpOnly:true,secure,sameSite:"strict",path:"/",maxAge:value?28800:0});
  res.headers.set("Cache-Control","no-store");
  return res;
}

export async function proxy(req:NextRequest) {
  const path=req.nextUrl.pathname;
  const iam=process.env.IAM_ORIGIN;
  const python=process.env.INTERNAL_API_ORIGIN||"http://localhost:8000";
  const identity=path.startsWith("/identity/");
  const action=path.slice("/identity/".length);
  const session=req.cookies.get(cookie)?.value;
  const write=req.method!=="GET" && req.method!=="HEAD";
  const auth=req.headers.get("authorization");
  if (identity && !["login","me","logout"].includes(action)) return fail(404);
  if (identity && req.method!==(action==="me"?"GET":"POST")) return fail(405);
  if (iam && path.startsWith("/api/identity")) return fail(404);
  if (write && (session || identity) && !trusted(req)) return fail(403);
  if (session && !identity && req.headers.get("X-ERP-Binding")!==browserID(session)) return fail(401);
  if(path==="/erp-api/mcp"){
    if(!session||!iam||req.method!=="POST")return fail(403);
    return partsTool(req,iam,session);
  }
  const headers=new Headers();
  for (const name of ["content-type","accept","idempotency-key","range"]) {
    const value=req.headers.get(name);
    if(value)headers.set(name,value);
  }
  if(session)headers.set("Authorization","Bearer "+session);
  else if(auth && !identity)headers.set("Authorization",auth);
  let body:BodyInit|null=write?await req.arrayBuffer():null;
  const base=identity?(iam||python+"/api"):path.startsWith("/erp-api/")?process.env.PARTS_ERP_ORIGIN:python;
  if(!base)return fail(503);
  if(identity && action==="login" && iam){
    try {
      const {credential,user}=JSON.parse(Buffer.from(body as ArrayBuffer).toString());
      if(!/^agp_[a-zA-Z0-9_-]{6,252}$/.test(credential)||!/^[a-zA-Z0-9_-]{1,64}$/.test(user))return fail(400);
      headers.set("Authorization","Bearer "+credential);
      headers.set("X-ERP-User",user);
      body=null;
    } catch {return fail(400);}
  }
  try{
    const upstream=await fetch(base+path+(identity?"":req.nextUrl.search),{
      method:req.method,headers,body,cache:"no-store",redirect:"error",signal:req.signal
    });
    if(identity){
      if(action==="logout"){
        return setSession(req,NextResponse.json({ok:upstream.ok},{status:upstream.ok||upstream.status===401?200:upstream.status}),"");
      }
      if(!upstream.ok)return fail(upstream.status);
      const data=await upstream.json();
      if(action==="login"){
        if(!data.session||!data.profile)return fail(502);
        return setSession(req,NextResponse.json({profile:data.profile,binding:browserID(data.session)}),data.session);
      }
      return NextResponse.json({...data,managed:iam?true:data.managed,binding:session?browserID(session):""},{headers:{"Cache-Control":"no-store"}});
    }
    const out=new Headers({"Cache-Control":"no-store"});
    for(const k of ["content-type","content-disposition","content-range","x-request-id"]){
      const v=upstream.headers.get(k);if(v)out.set(k,v);
    }
    return new Response(upstream.body,{status:upstream.status,headers:out});
  }catch{
    if(identity && action==="logout")return setSession(req,fail(503),"");
    return fail(503);
  }
}

// Fixed tools only. Never forward caller-supplied metadata, identities or JSON-RPC methods.
const assistantTools = new Set(["pr_submissions","pr_receipt","approval_inbox","quote_compare","pr_preview","po_preview"]);
async function partsTool(req:NextRequest,iam:string,session:string){
  const input=await req.json().catch(()=>null);
  if(!assistantTools.has(input?.name)||!input.args||typeof input.args!=="object"||Array.isArray(input.args))return fail(400);
  try{
    const upstream=await fetch(iam+"/mcp",{
      method:"POST",cache:"no-store",redirect:"error",signal:req.signal,
      headers:{Authorization:"Bearer "+session,"Content-Type":"application/json"},
      body:JSON.stringify({id:crypto.randomUUID(),jsonrpc:"2.0",method:"tools/call",
        params:{name:input.name,arguments:input.args}})
    });
    if(!upstream.ok)return fail(upstream.status);
    const rpc=await upstream.json();
    if(rpc.error)return fail(rpc.error.code===-32003?403:502);
    const raw=rpc.result?.content?.[0]?.text;
    if(rpc.result?.isError)return fail(typeof raw==="string"&&raw.includes("权限")?403:502);
    const result=JSON.parse(raw);
    if(result.code!==200){
      const status=[400,403,404,409,422].includes(result.code)?result.code:502;
      return NextResponse.json({message:status===502?"业务服务暂不可用":result.message},{status});
    }
    return NextResponse.json(result.data,{headers:{"Cache-Control":"no-store"}});
  }catch{return fail(502)}
}
