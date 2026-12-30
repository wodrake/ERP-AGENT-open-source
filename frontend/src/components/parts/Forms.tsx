"use client";

import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { errorMessage, type Line, type Payload, type Dialog, type Row } from "./api";

export function LineItems({lines}:{lines:Line[]}){
  return <div className="pe-scroll"><table><thead><tr><th>物料</th><th>数量</th><th>单价 / 收货</th></tr></thead><tbody>{lines.map(x=><tr key={x.partId}><td>{x.name} <small>{x.partCode}</small></td><td>{x.quantity} {x.unit}</td><td>{x.unitPrice!==undefined&&"¥ "+x.unitPrice}{x.received!==undefined&&" · 已收 "+x.received}</td></tr>)}</tbody></table></div>;
}
export function Entry({dialog,parts,close}:{dialog:Dialog;parts:Row[];close:()=>void}){
  const [lines,setLines]=useState<Line[]>(dialog.lines||[{partId:parts[0]?.id||"",quantity:1,unitPrice:parts[0]?.referencePrice||0}]);
  const [error,setError]=useState("");const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError("");
    const result:Payload=Object.fromEntries(new FormData(event.currentTarget));
    if("enabled" in result)result.enabled=result.enabled==="true";
    if(dialog.lineKind)result.lines=lines;
    try{await dialog.submit(result);close();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}
  }
  return <div className="pe-overlay pe-layer3"><section className="pe-modal"><header><h2>{dialog.title}</h2><button aria-label="关闭表单" onClick={close}><X size={20}/></button></header>
    <form onSubmit={submit}><div className="pe-fields">{dialog.fields.map(x=><label key={x.name}>{x.label}{x.choices?<select name={x.name} defaultValue={x.value||""} required={!x.optional}><option value="">请选择</option>{x.choices.map(c=><option key={c.value} value={c.value}>{c.label}</option>)}</select>:<input name={x.name} type={x.type==="money"?"number":x.type||"text"} step={x.type==="money"?"0.01":undefined} min={x.type==="number"||x.type==="money"?0:undefined} defaultValue={x.value} required={!x.optional}/>}</label>)}</div>
    {dialog.lineKind&&<div className="pe-lineedit">{lines.map((line,i)=><div key={i}><select aria-label="物料" value={line.partId} onChange={e=>setLines(rows=>rows.map((r,j)=>j===i?{...r,partId:+e.target.value,unitPrice:parts.find(p=>p.id===+e.target.value)?.referencePrice||0}:r))}><option value="">选择物料</option>{parts.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select><input aria-label="数量" type="number" min={1} required value={line.quantity} onChange={e=>setLines(rows=>rows.map((r,j)=>j===i?{...r,quantity:e.target.value}:r))}/>{dialog.lineKind==="price"&&<input aria-label="含税单价" type="number" min={0} step="0.01" required value={line.unitPrice} onChange={e=>setLines(rows=>rows.map((r,j)=>j===i?{...r,unitPrice:e.target.value}:r))}/>}<button type="button" aria-label="删除明细" onClick={()=>setLines(rows=>rows.filter((_,j)=>j!==i))}><X size={15}/></button></div>)}<button type="button" onClick={()=>setLines(rows=>[...rows,{partId:"",quantity:1,unitPrice:0}])}>添加明细</button></div>}
    {error&&<p className="pe-notice">{error}</p>}<div className="pe-modal-actions"><button type="button" onClick={close}>取消</button><button disabled={busy} className="pe-primary">{busy?"提交中…":"确认"}</button></div></form>
    </section></div>;
}
