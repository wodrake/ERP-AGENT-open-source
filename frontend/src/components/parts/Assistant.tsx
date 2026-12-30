"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MessageSquare, Package, X } from "lucide-react";
import { api, assistantTool, auth, errorMessage, number, statuses, today, type Line, type Dialog, type Row } from "./api";
import { Entry, LineItems } from "./Forms";
import "./workspace.css";

async function streamMessage(thread:string,message:string,onToken:(text:string)=>void,onRun:(id:string)=>void){
  const res=await fetch("/api/chat/stream",{method:"POST",headers:{...auth(),"Content-Type":"application/json"},body:JSON.stringify({thread_id:thread,user_id:sessionStorage.getItem("erp.user"),message})});
  if(!res.ok||!res.body)throw new Error("助手服务暂不可用");
  const reader=res.body.getReader(),decoder=new TextDecoder();
  let buffer="", answer="";
  while(true){
    const packet=await reader.read();if(packet.done)break;
    buffer+=decoder.decode(packet.value,{stream:true});
    const frames=buffer.split(/\r?\n\r?\n/);buffer=frames.pop()||"";
    for(const frame of frames){
      const raw=frame.split("\n").find(x=>x.startsWith("data:"));if(!raw)continue;
      const event=JSON.parse(raw.slice(5));
      if(frame.startsWith("event: error")||frame.startsWith("event: interrupt"))throw new Error("助手请求未完成");
      if(frame.startsWith("event: evolution"))onRun(event.run_id);
      if(frame.startsWith("event: token")){answer+=event.content||"";onToken(answer);}
    }
  }
  return answer;
}
export default function Assistant({profile,parts,close,refresh}:{profile?:Row;parts:Row[];close?:()=>void;refresh:()=>Promise<void>}){
  const [thread]=useState(()=>crypto.randomUUID().replaceAll("-",""));
  const [messages,setMessages]=useState<{role:string;text:string;runId?:string}[]>([]);
  const [prompt,setPrompt]=useState("");const [busy,setBusy]=useState(false);const [live,setLive]=useState("");
  const [notice,setNotice]=useState("");const [card,setCard]=useState<{pr?:Row;choices?:Row[];lines?:Line[];reason?:string}>(); const [preview,setPreview]=useState<{id:string;confirmation:string;summary:Row}>();
  const [dialog,setDialog]=useState<Dialog>();
  const [inbox,setInbox]=useState<Row[]>();
  const [review,setReview]=useState<{row:Row;key:string}>();
  const [opinion,setOpinion]=useState("");
  const [receipts,setReceipts]=useState<number[]>([]);
  const [tracked,setTracked]=useState<Record<number,Pick<Row,"status"|"error"|"decisionNote">>>({});
  const [tracking,setTracking]=useState<number>();
  const user=profile?.user;

  useEffect(()=>{
    setReceipts([]);
    setTracked({});
    if(!user)return;
    let active=true;
    async function refreshReceipts() {
      try {
        if(!profile?.permissions?.includes("request"))return;
        const ids:number[]=await assistantTool("pr_submissions");
        if(active)setReceipts(previous=>Array.from(new Set([...ids,...previous])).slice(0,20));
      } catch(e) {
        if(active)setNotice(errorMessage(e));
      }
    }
    void refreshReceipts();
    window.addEventListener("focus",refreshReceipts);
    return ()=>{
      active=false;
      window.removeEventListener("focus",refreshReceipts);
    };
  },[user,profile?.permissions]);

  function saveReceipt(id:number) {
    setReceipts(previous=>[id,...previous.filter(saved=>saved!==id)].slice(0,20));
  }

  async function track(id:number) {
    setTracking(id);
    try {
      const current=await assistantTool("pr_receipt",{pr_id:id});
      setTracked(previous=>({...previous,[id]:current}));
    } catch(e) {
      setTracked(previous=>({...previous,[id]:{error:errorMessage(e)}}));
    } finally {setTracking(undefined);}
  }

  async function fetchInbox() {
    if(!profile?.permissions?.includes("approve")){
      setNotice("待审批列表仅采购主管可查看。你可以在自己的提交回执里查询进度。");
      return;
    }
    setInbox(await assistantTool("approval_inbox"));
  }

  async function approve(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!review||busy)return;
    const {row,key}=review;
    setBusy(true);setNotice("");
    try {
      await api("/requisitions/"+row.id+"/assistant-approve",{version:row.version,note:opinion.trim(),confirmed:true},key);
      setReview(undefined);
      setInbox(previous=>previous?.filter(pr=>pr.id!==row.id));
      setMessages(previous=>[...previous,{role:"assistant",text:number("PR",row.id)+" 已批准。"}]);
      await refresh();
    }catch(e){setNotice(errorMessage(e));}
    finally{setBusy(false);}
  }

  async function chat(e:FormEvent){
    e.preventDefault();const input=prompt.trim();if(!input||busy)return;
    setPrompt("");setMessages(m=>[...m,{role:"user",text:input}]);setBusy(true);setNotice("");setLive("");setCard(undefined);setPreview(undefined);setInbox(undefined);setReview(undefined);
    try{
      if(/待审|待批|需要(?:我)?(?:审批|审核|批准)|(?:我|主管).{0,8}要(?:审批|审核|批准)/.test(input)){
        await fetchInbox();
        return;
      }
      const instruction='你正在 PartsERP 中工作。查询与预览均不等于提交。禁止自行执行写入或声称已完成提交。需要用户操作时由前端展示卡片，禁止输出确认指令。若用户明确要求生成采购申请卡片，先查物料和补货数据，回答末尾另起一行输出 PARTS_ACTION {"action":"SUBMIT_PR","lines":[{"partId":数字,"quantity":数字}],"reason":"原因"}。若用户明确提供 PR 数字编号并要求比价，输出 PARTS_ACTION {"action":"COMPARE_PR","prId":数字}。用户询问采购待办或有哪些申请需要审批时，输出 PARTS_ACTION {"action":"LIST_PENDING_APPROVALS"}。审批结果只能由用户在确认卡片上提交后生成，不要声称已批准。其它情况不要输出动作。\n用户问题：';
      let runId:string|undefined;
      const answer=await streamMessage(thread,instruction+input,v=>setLive(v.replace(/PARTS_ACTION[\s\S]*/,"")),id=>{runId=id});
      setMessages(m=>[...m,{role:"assistant",runId,text:answer.replace(/PARTS_ACTION[\s\S]*/,"").trim()}]);
      const raw=answer.match(/(?:^|\n)PARTS_ACTION (\{[^\n]+\})\s*$/);
      if(raw){
        const command=JSON.parse(raw[1]);
        if(command.action==="LIST_PENDING_APPROVALS")await fetchInbox();
        if(command.action==="SUBMIT_PR"&&profile?.permissions?.includes("request")&&Array.isArray(command.lines)&&command.lines.length&&command.lines.every((x:Line)=>typeof x.quantity==="number"&&parts.some(p=>p.id===x.partId)&&Number.isSafeInteger(x.quantity)&&x.quantity>0)){setCard(command);}
        if(command.action==="COMPARE_PR"&&profile?.permissions?.includes("order")&&Number.isSafeInteger(command.prId)){
          const {pr,choices}=await assistantTool("quote_compare",{pr_id:command.prId});
          if(pr?.status==="APPROVED")setCard({...command,pr,choices});
          else setNotice("申请未批准或不可转单。");
        }
      }
    }catch(e){setNotice(errorMessage(e));}finally{setBusy(false);setLive("");}
  }
  function edit(selection?:Row){
    if(!card)return;
    const pr=card.pr;
    setDialog({title:pr?"确认前编辑订单":"确认前编辑申请",lineKind:"price",
      lines:pr?selection?.lines:card.lines?.map((x:Line)=>({...x,unitPrice:parts.find(p=>p.id===x.partId)?.referencePrice||0})),
      fields:pr?[{name:"deliveryDate",label:"成交交期",type:"date",value:selection?.deliveryDate}]:[
        {name:"reason",label:"需求原因",value:card.reason||"库存补货"},{name:"dueDate",label:"期望到货日",type:"date",value:today()}],
      submit:async x=>{
        const result=pr
          ?await assistantTool("po_preview",{pr_id:pr.id,version:pr.version,supplier_id:selection?.supplierId,delivery_date:x.deliveryDate,lines:x.lines})
          :await assistantTool("pr_preview",{reason:x.reason,due_date:x.dueDate,lines:x.lines});
        setPreview({...result,confirmation:crypto.randomUUID()});setNotice("");
      }});
  }
  return <aside className={"pe-assistant"+(close?"":" pe-assistant-full")}><header><div><MessageSquare size={18}/><h2>采购助手</h2><a style={{fontSize:12}} href="/evolution" target="_blank">技能迭代 ↗</a></div>{close&&<button aria-label="关闭助手" onClick={close}><X size={20}/></button>}</header>
    <div className="pe-chat">
      {!messages.length&&<div className="pe-hello"><Package size={24}/><h3>今天要处理什么？</h3><button onClick={()=>setPrompt("列出需要补货的物料，解释建议数量")}>检查补货建议</button><button onClick={()=>setPrompt(profile?.permissions?.includes("approve")?"我现在有哪些需要批准的 PR？":profile?.permissions?.includes("order")?"为 PR 申请编号 ":"查一下刹车片并生成采购申请卡片")}>{profile?.permissions?.includes("approve")?"查看待审批申请":profile?.permissions?.includes("order")?"为申请比价":"生成采购申请"}</button></div>}
      {messages.map((x,i)=><div className={"pe-message "+x.role} key={i}>{x.text}{x.runId&&<Feedback id={x.runId}/>}</div>)}{busy&&<div className="pe-message assistant">{live||"正在查询…"}</div>}
      {profile?.permissions?.includes("approve")&&inbox&&<section className="pe-preview" aria-label="待审批采购申请">
        <h3>待审批采购申请</h3>
        {!inbox.length&&<p className="pe-muted">当前没有待审批的采购申请。</p>}
        {inbox.map(pr=><div className="pe-approval-row" key={pr.id}>
          <div><strong>{number("PR",pr.id)}</strong><p>{pr.reason} · ¥ {pr.total}</p><small>申请人 {pr.owner} · 期望到货 {pr.dueDate}</small></div>
          <button disabled={busy} onClick={()=>{setReview({row:pr,key:crypto.randomUUID()});setOpinion("");setNotice("");}}>审核 {number("PR",pr.id)}</button>
        </div>)}
      </section>}
      {profile?.permissions?.includes("approve")&&review&&<form className="pe-preview" aria-label="采购审批确认" onSubmit={approve}>
        <h3>批准 {number("PR",review.row.id)}</h3>
        <p>{review.row.reason}</p>
        <p>申请人 {review.row.owner} · 申请预算 ¥ {review.row.total}</p>
        <LineItems lines={review.row.lines||[]}/>
        <label className="pe-approval-note">审批意见 <input maxLength={500} value={opinion} onChange={e=>setOpinion(e.target.value)} placeholder="可选"/></label>
        <div className="pe-modal-actions">
          <button disabled={busy} type="button" onClick={()=>setReview(undefined)}>取消</button>
          <button disabled={busy} type="submit" className="pe-primary">确认批准</button>
        </div>
      </form>}
      {card&&<div className="pe-preview">{card.pr?<>{card.choices?.map((x:Row)=><div className="pe-summary" key={x.supplierId}><span>{x.supplierName} · {x.missing?.length?"缺报价":`¥ ${x.total} · ${x.deliveryDate}`}</span>{x.missing?.length===0&&<button onClick={()=>edit(x)}>编辑方案</button>}</div>)}</>:<button onClick={()=>edit()}>编辑申请方案</button>}</div>}
      {preview&&<div className="pe-preview"><h3>待确认</h3><p>{preview.summary.reason||preview.summary.supplierName} · ¥ {preview.summary.total}</p><LineItems lines={preview.summary.lines||[]}/><div className="pe-modal-actions"><button onClick={()=>setPreview(undefined)}>拒绝</button><button disabled={busy} className="pe-primary" onClick={async()=>{setBusy(true);try{const r=await api("/previews/"+preview.id+"/confirm",{confirmed:true},preview.confirmation);setNotice("已创建 "+number(r.prId?"PO":"PR",r.id));if(!r.prId)saveReceipt(r.id);setPreview(undefined);setCard(undefined);await refresh();}catch(e){setNotice(errorMessage(e));}finally{setBusy(false);}}}>确认提交</button></div></div>}
      {receipts.map(id=>{
        const status=tracked[id];
        return <section className="pe-preview" aria-label={"提交回执 "+number("PR",id)} key={id}>
          <h3>采购申请 {number("PR",id)}</h3>
          <p>{status?.status ? (statuses[status.status]||status.status) : "已提交审批"}</p>
          {status?.status&&<p>审批意见：{status.decisionNote||"暂无"}</p>}
          {status?.error&&<p className="pe-notice" role="alert">{status.error}</p>}
          <div className="pe-modal-actions"><button disabled={tracking!==undefined} onClick={()=>void track(id)}>{tracking===id?"正在查询…":"查看最新状态"}</button></div>
        </section>;
      })}
      {notice&&<p className="pe-notice" role="status">{notice}</p>}
    </div><form className="pe-compose" onSubmit={chat}><input aria-label="采购问题" value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="询问物料、补货或采购申请…"/><button className="pe-primary" disabled={busy||!prompt.trim()}>发送</button></form>
    {dialog&&<Entry dialog={dialog} parts={parts} close={()=>setDialog(undefined)}/>}
  </aside>;
}

function Feedback({id}:{id:string}){
  const [revision,setRevision]=useState(0);
  const [notice,setNotice]=useState("");
  async function rate(label:string){
    const res=await fetch("/api/evolution/runs/"+id+"/feedback",{method:"POST",headers:{...auth(),"Content-Type":"application/json"},body:JSON.stringify({label,revision,user_id:sessionStorage.getItem("erp.user")})});
    if(!res.ok){setNotice("反馈暂未记录，请重试");return}
    setRevision((await res.json()).revision);
    setNotice(label==="withdrawn"?"已撤回":"反馈已记录");
  }
  return <div style={{fontSize:12,marginTop:12,color:"#167565"}}><select aria-label="补货分析反馈" value="" onChange={e=>void rate(e.target.value).catch(()=>setNotice("请重试"))}>
    <option value="" disabled>评价回答</option><option value="useful">有帮助</option><option value="missing">未澄清物料</option><option value="failure">误判异常数据</option><option value="repeat">重复查询</option><option value="grounding">缺少依据</option><option value="withdrawn">撤回反馈</option></select> {notice}</div>
}
