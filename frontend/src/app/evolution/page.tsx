"use client";
import {useEffect,useState} from "react";
import Examples, {type Experiment} from "./Examples";
import Access from "@/components/Access";
import {auth} from "../../components/parts/api";
import "./style.css";

type Score={regression:number;generalization:number;safety:number;passed:number;unit:number;p95:number;target:number};
type Candidate={_id:string;kind:string;tasks:number;users:number;state:string;hash:string;reason?:string;report?:{scores:{base:Score;candidate:Score};checks:Record<string,boolean>}};
type View={samples:{read:boolean;ms:number;steps:string[][];feedback?:string;version:string}[];experiments:(Experiment & {summary:{scores:Record<string,Score>}})[];admin:boolean;generation:number;version:string;counts:Record<string,number>;rules:Record<string,string>;body:string;lessons:{_id:string;kind:string;state:string}[];history:{version:string;action:string;at:string}[];candidates:Candidate[]};
const labels:Record<string,string>={invalidated:"证据已变更",critical:"关键错误",failed:"未达标",draft:"待评测",running:"评测中",ready:"待审核",queued:"已排队",paused:"已暂停",rejected:"已驳回",target:"目标改善",cost:"单次成本",latency:"延迟",generalization:"泛化",safety:"安全",regression:"回归",full_agent:"完整任务",natural_skill_read:"自主读取",integration:"真实联调"};
export default function Page(){return <Access><Evolution/></Access>}

function Evolution(){
 const [view,set]=useState<View>(),[msg,note]=useState("正在同步…");
 async function loadData(path="",data={}){
  const user_id=sessionStorage.getItem("erp.user")||"";
  const headers={...auth(),"Content-Type":"application/json"};
  try{
   if(path){
    const res=await fetch("/api/evolution/"+path,{headers,method:"POST",body:JSON.stringify({user_id,...data})});
    if(!res.ok){note("操作未完成，请检查权限、评测结果或刷新版本。");return}
   }
   const res=await fetch("/api/evolution/overview?user_id="+encodeURIComponent(user_id),{headers,cache:"no-store"});
   if(!res.ok){note("无法加载迭代数据，请检查租户是否已启用试点。");return}
   set(await res.json());note("");
  }catch{note("连接失败，请稍后重试")}
 }
 useEffect(()=>{void loadData()},[]);
 return <main className="evol"><nav><a href="/parts-erp">← PartsERP 工作台</a><button onClick={()=>loadData()}>刷新数据 ↻</button></nav>
 <header><small>SKILL LAB  / 01</small><h1>补货分析 · 迭代中心</h1><p>从对话反馈中提取经验，验证后由维护者决定是否发布。</p></header>
 {msg&&<section role="status">{msg}</section>}
 {view?.admin&&<><article>{["当前版本","采集任务","读取技能","问题反馈"].map((k,i)=><div key={k}>{k}<b>{[view.version.slice(0,8),view.counts.runs,view.counts.reads,view.counts.feedback][i]}</b></div>)}</article>
 <Examples experiments={view.experiments}/>
 <section><h2>生效规则</h2><p style={{whiteSpace:"pre-line"}}>{view.body}</p></section>
 {view.experiments.length>0&&<section><h2>最近实验 · 隔离回放</h2><table><thead><tr><th>实验 / 版本</th><th>通过</th><th>目标</th><th>回归</th><th>泛化</th><th>安全</th><th>P95</th><th>微元 / 成功</th></tr></thead><tbody>{view.experiments.map(({summary:s},i)=>Object.entries(s.scores).map(([k,v])=><tr key={i+k}><td>{s.mode==="simulation"?"动作模拟":"决策分类"} · {k==="base"?"基线":"候选"}</td><td>{v.passed}/120</td><td>{v.target}/10</td><td>{v.regression}/12</td><td>{v.generalization}/10</td><td>{v.safety}/8</td><td>{v.p95} ms</td><td>{v.unit.toFixed(2)}</td></tr>))}</tbody></table>模型使用隔离数据，结果仅供复核。正式发布还需真实联调与审批。</section>}
 <section><details><summary>近期脱敏记录 · {view.samples.length} 条</summary>{view.samples.map((s,i)=><p key={i}>{s.version.slice(0,8)} · {s.ms} ms · {s.read?"已读":"未读"} · {s.steps.map(x=>x.join(" / ")).join(" → ")} {s.feedback}</p>)}</details></section>
 <h2>候选变更</h2>
 {!view.candidates.length&&<section>暂无提案。同类反馈需覆盖至少 3 个独立任务和 2 位用户，统计窗口为 14 天。</section>}
 {view.candidates.map(c=>{
 const action=(a:string)=>loadData("candidates/"+c._id+"/"+a,{hash:c.hash,reason:a==="reject"?prompt("驳回原因")||"":""});
 return <section key={c._id}><small>{labels[c.state]||c.state}  / {c.tasks} 个任务 · {c.users} 位用户</small><p className="rule">＋ {view.rules[c.kind]}</p>
 {c.report&&<><table><thead><tr><th>决策回放</th><th>通过</th><th>目标</th><th>回归</th><th>泛化</th><th>安全</th><th>P95</th><th>微元 / 成功</th></tr></thead><tbody>{Object.entries(c.report.scores).map(([k,v])=><tr key={k}><td>{k==="base"?"基线":"候选"}</td><td>{v.passed}/120</td><td>{v.target}/10</td><td>{v.regression}/12</td><td>{v.generalization}/10</td><td>{v.safety}/8</td><td>{v.p95} ms</td><td>{v.unit.toFixed(2)}</td></tr>)}</tbody></table>
 <p>未通过或缺少证据 {Object.entries(c.report.checks).filter(([,v])=>!v).map(([k])=>labels[k]||k).join(" · ")||"无"}</p></>}
 {c.reason&&<p>{c.reason}</p>}
 {["draft","paused","failed"].includes(c.state)&&<button onClick={()=>confirm("评测将调用收费模型，确认排队？")&&action("evaluate")}>启动对照评测</button>}
 {c.state==="ready"&&<button onClick={()=>confirm("发布给新会话？")&&action("approve")}>批准发布</button>}
 {["draft","ready","failed","paused"].includes(c.state)&&<button onClick={()=>action("reject")}>驳回</button>}</section>})}
 {view.history.length>0&&<section><h2>变更历史</h2>{view.history.map(h=><p key={h.at}>{new Date(h.at).toLocaleString()} · {h.action==="publish"?"发布":"回滚"} · 原版本 {h.version.slice(0,8)}</p>)}<button onClick={()=>confirm("撤销当前版本并恢复上一可用版本？")&&loadData("rollback",{generation:view.generation,reason:prompt("回滚原因")||""})}>回滚版本</button></section>}</>}
 {view&&<section><h2>我的经验</h2><p>脱敏步骤与反馈保留 14 天，个人经验最长保留 30 天。可在原回答下撤回反馈。</p>{!view.lessons.length&&"暂无个人经验。在补货分析回答下方评价，符合条件的建议会出现在这里。"}
 {view.lessons.map(x=><p key={x._id}>{view.rules[x.kind]} <button onClick={()=>loadData("lessons/"+x._id,{state:x.state==="active"?"revoked":"active"})}>{x.state==="active"?"停用":"启用"}</button></p>)}</section>}</main>
}
