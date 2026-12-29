"use client";
import {useState,useEffect} from "react";
import {ShieldCheck, RefreshCw} from "lucide-react";
import {api,errorMessage} from "./api";
import "./permissions.css";

type Policy={role:string;permissions:string[];available:string[];revision:number;editor?:string};
const names:Record<string,string>={warehouse:"仓库管理员",buyer:"采购员",supervisor:"采购主管"};
const labels:Record<string,string>={
  catalog:"查询物料档案",inventory:"查询库存与补货建议","parts.edit":"维护物料档案",
  issue:"销售出库",request:"创建和提交采购申请",receive:"收货入库",
  quotes:"查看供应商与报价","quotes.edit":"维护供应商与报价",order:"建单与订单履约",approve:"审批采购申请"
};
export default function Permissions(){
  const [items,setItems]=useState<Policy[]>([]);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  async function load(){
    setBusy(true);setNotice("");
    try{setItems([]);setItems(await api("/permissions"))}catch(e){setNotice(errorMessage(e))}finally{setBusy(false)}
  }
  useEffect(()=>{void load()},[]);
  async function save(row:Policy,permissions:string[]){
    setBusy(true);setNotice("");
    try{
      const result=await api("/permissions",{role:row.role,permissions,revision:row.revision});
      setItems(old=>old.map(x=>x.role===row.role?result:x));
      setNotice(names[row.role]+"权限已保存，下次业务请求生效。");
    }catch(e){setNotice(errorMessage(e))}finally{setBusy(false)}
  }
  return <section className="perm">
    <header><div><small>PartsERP / 系统管理</small><h1>业务权限</h1>
      <p>在各岗位的职责范围内授权。账号和 AI 工具由 AgentGate 管理。</p></div>
      <button disabled={busy} onClick={load}><RefreshCw size={15}/> 重新加载</button></header>
    <div role="status">{notice}</div>
    <div className="perm-grid">{items.map(p=><Card key={p.role+p.revision} row={p} busy={busy} save={save}/>)}</div>
    <p>关闭查询权限也会限制依赖该数据的操作。库存与补货需要物料查询权限，订单履约需要库存和报价权限。禁止自批、审批额度和库存校验始终生效。</p>
  </section>
}
function Card({row,busy,save}:{row:Policy;busy:boolean;save:(p:Policy,values:string[])=>void}){
  const [values,set]=useState(row.permissions);
  const dirty=row.available.some(x=>values.includes(x)!==row.permissions.includes(x));
  return <fieldset disabled={busy} className="pe-panel">
    <h2><ShieldCheck size={21}/>{names[row.role]}</h2>
    <small>版本 {row.revision} · 已勾选 {values.length} / {row.available.length}</small>
    {row.available.map(x=><label key={x}>
      <input aria-label={names[row.role]+" · "+labels[x]} type="checkbox" checked={values.includes(x)}
        onChange={e=>set(e.target.checked?[...values,x]:values.filter(v=>v!==x))}/>{labels[x]}
    </label>)}
    <footer><button disabled={!dirty} onClick={()=>set(row.permissions)}>撤销</button>
      <button className="pe-primary" disabled={!dirty} onClick={()=>save(row,values)}>保存{names[row.role]}权限</button></footer>
  </fieldset>
}
