"use client";

import { useEffect, useState, type ReactNode, type FormEvent } from "react";
import { ArrowRight, Box, Layers, KeyRound, UserRound, ShieldCheck, LogOut, ChevronDown } from "lucide-react";

type Profile = { managed: boolean; name: string; user: string; role: string; tools: string[] };

function headers() {
  return { Authorization: "Bearer " + (sessionStorage.getItem("erp.bearer") || "") };
}
function forget() {
  for (const k of ["user", "bearer", "name"]) sessionStorage.removeItem("erp." + k);
}

export default function Access({children}: {children:ReactNode}) {
  const [profile, set] = useState<Profile|null>();
  const [notice, message] = useState("");
  const [busy, waiting] = useState(false);
  useEffect(() => {
    let stopped = false;
    function expired() {
      if (stopped) return;
      if (sessionStorage.getItem("erp.bearer")) message("登录已失效，请使用有效的个人凭证重新登录。");
      forget(); set(null);
    }
    async function refresh() {
      try {
        const r = await fetch("/api/identity/me", {headers:headers(),cache:"no-store"});
        if (stopped) return;
        if (r.status === 401 || r.status === 403) return expired();
        if (!r.ok) throw Error();
        const p = await r.json();
        if (p.managed && p.user !== sessionStorage.getItem("erp.user")) return expired();
        if (!stopped) set(p);
      } catch {
        if (!stopped) {message("身份服务暂不可用，请稍后刷新。");set(null);}
      }
    }
    refresh();
    const interval = setInterval(()=>{if(sessionStorage.getItem("erp.bearer")) refresh();},5000);
    window.addEventListener("erp-invalid", expired);
    return ()=>{stopped=true;clearInterval(interval);window.removeEventListener("erp-invalid", expired);};
  },[]);
  async function login(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    waiting(true); message("");
    try {
      const r = await fetch("/api/identity/login", {method:"POST",headers:{"Content-Type":"application/json"},
        body: JSON.stringify({user:String(data.get("user")).trim(),credential:String(data.get("credential")).trim()})});
      if (!r.ok) {message(r.status>=500?"网关暂不可用，请稍后重试。":"账号或凭证无效，请检查输入、有效期或账户状态。");return;}
      const {profile:p,session} = await r.json();
      sessionStorage.setItem("erp.bearer",session);
      sessionStorage.setItem("erp.user",p.user);
      sessionStorage.setItem("erp.name",p.name);
      location.reload();
    } catch {message("连接失败，请稍后重试。");} finally {waiting(false);}
  }
  if (profile === undefined) return <div className="m-auto text-sm text-slate-500">正在连接采购工作台…</div>;
  if (profile) return <>{children}{profile.managed && <details className="erp-account">
    <summary><ShieldCheck size={15}/>{profile.name} · {profile.role}<ChevronDown size={15}/></summary>
    <div><b>{profile.user}</b><p>当前可用的 ERP 工具 · {profile.tools.length}</p>
    {profile.tools.map(t=><code key={t}>{t}</code>)}
    <button onClick={async()=>{try {await fetch("/api/identity/logout",{method:"POST",headers:headers()});} finally {forget();location.reload();}}}><LogOut size={15}/>退出登录</button></div>
  </details>}</>;
  return <main className="erp-sign">
    <section>
      <aside>
        <strong><Layers size={22}/> 采购工作台</strong>
        <div className="erp-figure" aria-hidden="true"><i/><i/><i/><Box size={86} strokeWidth={1.1}/></div>
        <div><small>ERP  /  PROCUREMENT</small><h1>智能采购助手</h1><p>查询零件、核对库存，跟进采购进度。</p></div>
      </aside>
      <form onSubmit={login}>
        <h2>登录工作台</h2><p>请使用管理员为你签发的个人凭证。</p>
        <label>用户 ID<span><UserRound/><input name="user" autoComplete="username" required placeholder="请输入用户 ID"/></span></label>
        <label>个人凭证<span><KeyRound/><input name="credential" type="password" autoComplete="current-password" required placeholder="粘贴 agp_ 开头的凭证"/></span></label>
        {notice && <div role="alert">{notice}</div>}
        <button disabled={busy}>{busy?"正在验证…":"进入工作台"}<ArrowRight size={17}/></button>
        <footer><ShieldCheck size={15}/>登录最长有效 8 小时，权限变更自动同步</footer>
      </form>
    </section>
  </main>;
}
