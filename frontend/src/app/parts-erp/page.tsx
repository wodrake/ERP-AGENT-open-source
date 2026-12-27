"use client";

import Access from "@/components/Access";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Activity, ArrowDownToLine, ArrowUpFromLine, Boxes, ClipboardList, FileText, LayoutDashboard, MessageSquare, Package, Plus, RefreshCw, Truck, X } from "lucide-react";
import "./workspace.css";

// JSON records follow the PartsERP API and are projected by each view.
type Row = Record<string, any>;
type Field = {name:string; label:string; value?:string|number; type?:string; choices?:{value:string|number;label:string}[]; optional?:boolean};
type Dialog = {title:string; fields:Field[]; lineKind?:string; lines?:Row[]; submit:(x:Row)=>Promise<void>};
const statuses:Record<string,string>={DRAFT:"草稿",PENDING:"待审批",APPROVED:"已批准",REJECTED:"已驳回",WITHDRAWN:"已退回",CONVERTED:"已转单",CANCELLED:"已取消",READY:"待下单",PLACED:"待供应商确认",CONFIRMED:"待收货",PARTIAL:"部分收货",COMPLETED:"已完成",FROZEN:"待重审",CLOSED:"已关闭"};
const roleNames:Record<string,string>={warehouse:"仓库管理员",buyer:"采购员",supervisor:"采购主管",sysadmin:"系统管理员"};
const routes=[["dashboard","工作台",LayoutDashboard],["inventory","库存与补货",Boxes],["parts","物料档案",Package],["suppliers","供应商与报价",Truck],["requisitions","采购申请",ClipboardList],["orders","采购订单",FileText],["sales-issues","销售出库",ArrowUpFromLine]] as const;
const number=(prefix:string,id:number)=>prefix+"-"+String(id).padStart(5,"0");
const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date());
const auth=()=>({Authorization:"Bearer "+(sessionStorage.getItem("erp.bearer")||"")});
const errorMessage=(e:unknown)=>e instanceof Error?e.message:"操作未完成";
async function api(path:string,body?:Row,key?:string) {
  const headers:Record<string,string>=auth();
  if(body) {headers["Content-Type"]="application/json";headers["Idempotency-Key"]=key||crypto.randomUUID();}
  const response=await fetch("/erp-api/v1"+path,{cache:"no-store",method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined});
  if(response.status===401)window.dispatchEvent(new Event("erp-invalid"));
  const data=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(data?.message||("服务请求失败 ("+response.status+")"));
  return data;
}

export default function Page(){return <Access><Workspace/></Access>;}
function Workspace(){
  const [profile,setProfile]=useState<Row>();
  const [tab,setTab]=useState("dashboard");
  const [data,setData]=useState<Record<string,any>>({});
  const [selected,setSelected]=useState<Row>();
  const [dialog,setDialog]=useState<Dialog>();
  const [notice,setNotice]=useState("");
  const [assistant,setAssistant]=useState(false);
  const [search,setSearch]=useState("");
  const [loading,setLoading]=useState(false);
  const role=profile?.role;
  const buyer=role==="buyer", warehouse=role==="warehouse", supervisor=role==="supervisor";
  async function refresh() {
    setLoading(true);
    try {
      const p=await api("/profile");setProfile(p);
      if(p.role==="sysadmin")return;
      const names=["dashboard","inventory","parts","requisitions","orders",
        ...(p.role==="warehouse"?["sales-issues"]:["suppliers","quotes"])];
      const result=await Promise.all(names.map(async name=>[name,await api("/"+name)]));
      setData(Object.fromEntries(result));
    }catch(e){setNotice(errorMessage(e));}
    finally{setLoading(false);}
  }
  useEffect(()=>{void refresh();},[]);
  function open(name:string) {setTab(name);setSelected(undefined);setSearch("");setNotice("");}
  const parts:Row[]=data.parts||[];
  const suppliers:Row[]=data.suppliers||[];
  const chosen=selected && (data[tab]||[]).find((x:Row)=>x.id===selected.id);
  const items:Row[]=(Array.isArray(data[tab])?data[tab]:[]).filter((x:Row)=>!search||JSON.stringify(x).toLowerCase().includes(search.toLowerCase()));
  const action=async(path:string,body:Row,key?:string)=>{const result=await api(path,body,key);setNotice("已保存");await refresh();return result;};
  function fields(title:string,path:string,entries:Field[],fixed:Row={},lineKind?:string,lines?:Row[]) {
    const key=crypto.randomUUID();
    setDialog({title,fields:entries,lineKind,lines,submit:async x=>{await action(path,{...fixed,...x},key);}});
  }
  const f=(name:string,label:string,value?:string|number,type?:string,optional=false):Field=>({name,label,value,type,optional});
  function createPart(row?:Row){
    fields(row?"编辑物料":"新增物料","/parts"+(row?"/"+row.id:""),[
      f("partCode","物料编码",row?.partCode),f("name","名称",row?.name),f("category","分类",row?.category,undefined,true),
      f("spec","规格",row?.spec,undefined,true),f("unit","单位",row?.unit||"件"),
      f("referencePrice","预算参考价",row?.referencePrice||0,"money"),f("warning","预警线",row?.warning??10,"number"),
      f("target","目标库存",row?.target??30,"number"),...(row?[]:[f("initial","期初数量",0,"number")]),
      {name:"enabled",label:"状态",value:row?.enabled===false?"false":"true",choices:[{value:"true",label:"启用"},{value:"false",label:"停用"}]}
    ],row?{version:row.version}:{});
  }
  function createSupplier(row?:Row) {
    fields(row?"编辑供应商":"新增供应商","/suppliers"+(row?"/"+row.id:""),[
      f("code","编码",row?.code),f("name","名称",row?.name),f("contact","联系人",row?.contact,undefined,true),
      {name:"enabled",label:"状态",value:row?.enabled===false?"false":"true",choices:[{value:"true",label:"合作中"},{value:"false",label:"停用"}]}
    ],row?{version:row.version}:{});
  }
  function prForm(row?:Row,part?:Row,submit=false){
    fields(submit?"提交采购申请":row?"修改采购申请":"新建采购申请",
      row?"/requisitions/"+row.id+(submit?"/submit":""):"/requisitions",
      [f("reason","采购原因",row?.reason|| (part?"库存补货":"")),f("dueDate","期望到货日",row?.dueDate||today(),"date")],
      row?{version:row.version}:{submit},"price",row?.lines|| (part?[{partId:part.id,quantity:Math.max(1,part.suggestedQty),unitPrice:parts.find(x=>x.id===part.id)?.referencePrice||0}]:undefined));
  }
  function poForm(pr:Row,comparison?:Row,po?:Row){
    fields(po?"修订原订单":"创建采购订单",po?"/orders/"+po.id+"/revise":"/requisitions/"+pr.id+"/order",[
      {name:"supplierId",label:"供应商",value:comparison?.supplierId||po?.supplierId,choices:suppliers.filter(x=>x.enabled).map(x=>({value:x.id,label:x.name}))},
      f("deliveryDate","成交交期",comparison?.deliveryDate||po?.deliveryDate||pr.dueDate,"date")
    ],po?{version:po.version,prVersion:pr.version}:{version:pr.version},"price",comparison?.lines||pr.lines);
  }
  function quick(title:string,path:string,row:Row,entries:Field[]=[]){fields(title,path,entries,{version:row.version});}
  async function details(title:string,path:string) {
    try{const result=await api(path);setInspect({title,data:result});}catch(e){setNotice(errorMessage(e));}
  }
  const [inspect,setInspect]=useState<{title:string;data:any}>();
  function badge(status:string){return <span className={"pe-status "+status.toLowerCase()}>{statuses[status]||status}</span>;}
  function rowActions(row:Row):ReactNode{
    if(tab==="inventory") return <><button onClick={()=>details("库存流水","/inventory/"+row.id+"/ledger")}>流水</button>{warehouse&&row.suggestedQty>0&&<button onClick={()=>prForm(undefined,{...row.partDetail,suggestedQty:row.suggestedQty})}>申请补货</button>}</>;
    if(tab==="parts") return warehouse&&<button onClick={()=>createPart(row)}>编辑</button>;
    if(tab==="suppliers")return <>{buyer&&<button onClick={()=>createSupplier(row)}>编辑</button>}{buyer&&<button onClick={()=>fields("录入最新报价","/suppliers/"+row.id+"/quotes",[{name:"partId",label:"物料",choices:parts.map(p=>({value:p.id,label:p.name}))},f("unitPrice","含税单价",undefined,"money"),f("leadDays","交货天数",3,"number"),f("quotedOn","报价日期",today(),"date")])}>录入报价</button>}<button onClick={()=>setInspect({title:"当前报价",data:(data.quotes||[]).filter((q:Row)=>q.supplierId===row.id).map((q:Row)=>({...q,name:parts.find(p=>p.id===q.partId)?.name}))})}>报价</button></>;
    return <button onClick={()=>setSelected(row)}>详情</button>;
  }
  function detailActions(row:Row) {
    const url=(tab==="orders"?"/orders/":"/requisitions/")+row.id;
    if(tab==="requisitions") {
      const related=(data.orders||[]).find((x:Row)=>x.prId===row.id && x.status==="FROZEN");
      return <>
        {warehouse&&row.owner===profile?.user&&["DRAFT","WITHDRAWN","REJECTED"].includes(row.status)&&<><button onClick={()=>prForm(row)}>编辑</button><button onClick={()=>prForm(row,undefined,true)}>提交审批</button><button onClick={()=>quick("取消申请",url+"/cancel",row)}>取消申请</button></>}
        {warehouse&&row.owner===profile?.user&&row.status==="PENDING"&&<button onClick={()=>quick("撤回申请",url+"/withdraw",row)}>撤回</button>}
        {supervisor&&row.status==="PENDING"&&<><button className="pe-primary" onClick={()=>quick("批准申请",url+"/approve",row,[f("note","审批意见",undefined,undefined,true)])}>批准</button><button onClick={()=>quick("驳回申请",url+"/reject",row,[f("note","驳回原因")])}>驳回</button></>}
        {buyer&&row.status==="APPROVED"&&<><button className="pe-primary" onClick={async()=>{try{setInspect({title:"供应商比价",data:await api(url+"/comparison")});}catch(e){setNotice(errorMessage(e));}}}>比价</button><button onClick={()=>poForm(row,undefined,related)}>手工建单 / 修订</button><button onClick={()=>quick("退回申请修改",url+"/return",row,[f("note","退回原因")])}>退回</button></>}
        <button onClick={()=>details("申请历史",url+"/history")}>历史</button>
      </>;
    }
    return <>
      {buyer&&row.status==="READY"&&<><button className="pe-primary" onClick={async()=>{
        try{const live=await api(url+"/recheck");setInspect({title:"最新缺口",data:live.lines});
          fields("下单前复核",url+"/recheck",[f("note","高于最新缺口时填写保留原因",undefined,undefined,true)],{version:row.version},"price",row.lines);
        }catch(e){setNotice(errorMessage(e));}
      }}>下单复核</button>{row.recheck&&<button onClick={()=>quick("登记已对外下单",url+"/place",row,[f("reference","供应商订单参考号")])}>登记下单</button>}
      <button onClick={()=>quick("退回重审",url+"/return-for-approval",row,[f("note","重审原因")])}>超限重审</button></>}
      {buyer&&row.status==="PLACED"&&<button className="pe-primary" onClick={()=>quick("登记供应商确认",url+"/supplier-confirm",row,[f("promisedDate","承诺到货日",row.deliveryDate,"date")])}>确认供货</button>}
      {warehouse&&["CONFIRMED","PARTIAL"].includes(row.status)&&<button className="pe-primary" onClick={()=>fields("分批收货",url+"/receipts",[f("reference","送货凭据号")],{version:row.version},"quantity",row.lines.filter((x:Row)=>x.quantity-x.received-x.closed>0).map((x:Row)=>({...x,quantity:x.quantity-x.received-x.closed})))}>收货入库</button>}
      {buyer&&["READY","PLACED","CONFIRMED","PARTIAL"].includes(row.status)&&<button onClick={()=>quick("关闭未交付余量",url+"/close",row,[f("note","关闭原因"),...(row.status==="READY"?[]:[f("reference","外部取消依据")])])}>关闭</button>}
      <button onClick={()=>details("订单历史",url+"/history")}>历史</button>
    </>;
  }
  const allowed=routes.filter(([x])=>!(x==="suppliers"&&warehouse)&&!(x==="sales-issues"&&!warehouse));
  return <div className="pe-shell">
    <aside className="pe-nav"><div className="pe-brand"><Boxes size={22}/><div>PartsERP<small>零部件采购与库存</small></div></div>
      <nav>{allowed.map(([id,label,Icon])=><button key={id} className={tab===id?"active":""} onClick={()=>open(id)}><Icon size={18}/>{label}</button>)}</nav>
      <div className="pe-navfoot"><span/>主仓 · 单仓运营</div>
    </aside>
    <main className="pe-main">
      <header className="pe-top"><span>采购运营工作台</span><div><button onClick={()=>void refresh()} aria-label="刷新"><RefreshCw size={16}/></button><button className="pe-primary" onClick={()=>setAssistant(x=>!x)}><MessageSquare size={16}/>采购助手</button></div></header>
      <section className="pe-body">
        <div className="pe-heading"><div><p>主仓 / {routes.find(x=>x[0]===tab)?.[1]}</p><h1>{routes.find(x=>x[0]===tab)?.[1]}</h1></div>
          {tab==="parts"&&warehouse&&<button className="pe-primary" onClick={()=>createPart()}><Plus size={16}/>新增物料</button>}
          {tab==="suppliers"&&buyer&&<button className="pe-primary" onClick={()=>createSupplier()}><Plus size={16}/>新增供应商</button>}
          {tab==="sales-issues"&&warehouse&&<button className="pe-primary" onClick={()=>fields("登记销售出库","/sales-issues",[f("reference","销售参考号",undefined,undefined,true)],{},"quantity")}><ArrowDownToLine size={16}/>登记出库</button>}
          {tab==="requisitions"&&warehouse&&<button className="pe-primary" onClick={()=>prForm()}><Plus size={16}/>新建申请</button>}
        </div>
        {notice&&<div className="pe-notice" role="status">{notice}<button aria-label="关闭提示" onClick={()=>setNotice("")}><X size={16}/></button></div>}
        {role==="sysadmin"?<div className="pe-panel">账号和角色请在 AgentGate 控制台管理。</div>:tab==="dashboard"?
          <><div className="pe-hero"><div><span><Activity size={15}/> 主仓运营</span><h2>从补货需求到收货入库</h2><p>{profile?roleNames[profile.role]+" · "+profile.user:"正在读取岗位权限"}</p></div><button onClick={()=>open("inventory")}>查看库存 →</button></div>
          <div className="pe-metrics">{[["warnings","库存预警","inventory"],["pending","待审批申请","requisitions"],["approved","待采购申请","requisitions"],["receiving","待收货订单","orders"]].map(([id,label,path])=><button key={id} onClick={()=>open(path)}><small>{label}</small><strong>{data.dashboard?.[id]??"–"}</strong></button>)}</div>
          <div className="pe-panel"><h3>待处理库存</h3>{(data.inventory||[]).filter((x:Row)=>x.currentQuantity<x.safetyStock&&x.partDetail.enabled).slice(0,6).map((x:Row)=><div className="pe-summary" key={x.id}><strong>{x.partDetail.name}</strong><span>库存 {x.currentQuantity} · 待到货 {x.confirmedOpenQty} · 建议 {x.suggestedQty}</span><button onClick={()=>open("inventory")}>查看</button></div>)}
          {!loading&&!(data.inventory||[]).some((x:Row)=>x.currentQuantity<x.safetyStock&&x.partDetail.enabled)&&<p className="pe-muted">当前没有低库存物料。</p>}</div></>:
          <div className="pe-panel"><div className="pe-tablebar"><input type="search" placeholder="搜索当前列表" value={search} onChange={e=>setSearch(e.target.value)}/><span>{items.length} 条记录</span></div>
            <div className="pe-scroll"><table><thead><tr><th>名称 / 单号</th><th>状态 / 当前量</th><th>摘要</th><th>操作</th></tr></thead>
              <tbody>{items.map(row=><tr key={row.id}>
                <td><strong>{row.name||row.partDetail?.name||number(tab==="orders"?"PO":tab==="requisitions"?"PR":"SO",row.id)}</strong><small>{row.partCode||row.partDetail?.partCode||row.code||row.reference||""}</small></td>
                <td>{row.status?badge(row.status):row.currentQuantity!==undefined?<strong>{row.currentQuantity}</strong>:row.enabled===undefined?"已登记":row.enabled?"启用":"停用"}</td>
                <td>{tab==="inventory"?`确认待到货 ${row.confirmedOpenQty} · 其他在办 ${row.pendingDemandQty} · 建议补 ${row.suggestedQty}`:row.total!==undefined?"¥ "+row.total:row.lines?`${row.lines.length} 项物料`:row.spec||row.contact||"—"}</td>
                <td className="pe-actions">{rowActions(row)}</td>
              </tr>)}</tbody></table>{!items.length&&<p className="pe-empty">{loading?"正在加载…":"暂无记录"}</p>}</div>
          </div>}
      </section>
    </main>
    {chosen&&<div className="pe-overlay" onClick={()=>setSelected(undefined)}><section className="pe-modal" onClick={e=>e.stopPropagation()}><header><h2>{number(tab==="orders"?"PO":tab==="requisitions"?"PR":"SO",chosen.id)}</h2><button aria-label="关闭详情" onClick={()=>setSelected(undefined)}><X size={20}/></button></header>
      <p>{chosen.status&&badge(chosen.status)} {chosen.reason||chosen.supplierName||chosen.reference} {chosen.total!==undefined&&" · ¥ "+chosen.total}</p>
      {chosen.decisionNote&&<p>{chosen.decisionNote}</p>}
      {chosen.liveDifference&&<p className="pe-notice">复核后库存有变化，已按外部下单事实登记。</p>}
      <LineItems lines={chosen.lines||[]}/><div className="pe-actions pe-modal-actions">{detailActions(chosen)}</div></section></div>}
    {inspect&&<div className="pe-overlay pe-layer2" onClick={()=>setInspect(undefined)}><section className="pe-modal" onClick={e=>e.stopPropagation()}><header><h2>{inspect.title}</h2><button aria-label="关闭" onClick={()=>setInspect(undefined)}><X size={20}/></button></header>
      {inspect.title==="供应商比价"?<div>{inspect.data.map((x:Row)=><div className="pe-summary" key={x.supplierId}><strong>{x.supplierName}</strong><span>{x.missing.length?"缺报价 "+x.missing.join("、"):`¥ ${x.total} · ${x.deliveryDate} · ${x.eligible?"符合交期":"超出交期"}`}</span>{!x.missing.length&&<button onClick={()=>{setInspect(undefined);poForm(chosen,x,(data.orders||[]).find((p:Row)=>p.prId===chosen.id&&p.status==="FROZEN"));}}>采用报价</button>}</div>)}</div>:<Records rows={inspect.data}/>}
    </section></div>}
    {dialog&&<Entry key={dialog.title} dialog={dialog} parts={parts} close={()=>setDialog(undefined)}/>}
    {assistant&&<Assistant profile={profile} parts={parts} close={()=>setAssistant(false)} refresh={refresh}/>}
  </div>;
}

function Records({rows}:{rows:any}){
  const labels:Record<string,string>={name:"物料",unitPrice:"单价",leadDays:"交期（天）",quotedOn:"报价日期",action:"操作",actor:"操作人",source:"来源",happened_at:"时间",delta:"变动",before_qty:"原库存",after_qty:"新库存",source_id:"单据",partId:"物料 ID",currentQuantity:"实际库存",confirmedOpenQty:"确认待到货",suggestedQty:"建议量",quantity:"拟购量"};
  if(!Array.isArray(rows)||!rows.length)return <p className="pe-muted">暂无记录</p>;
  return <div className="pe-records">{rows.map((row:Row,i:number)=><div key={i}>{Object.entries(row).filter(([k,v])=>labels[k]&&typeof v!=="object").map(([k,v])=><span key={k}><small>{labels[k]}</small>{String(v)}</span>)}</div>)}</div>;
}
function LineItems({lines}:{lines:Row[]}){
  return <div className="pe-scroll"><table><thead><tr><th>物料</th><th>数量</th><th>单价 / 收货</th></tr></thead><tbody>{lines.map(x=><tr key={x.partId}><td>{x.name} <small>{x.partCode}</small></td><td>{x.quantity} {x.unit}</td><td>{x.unitPrice!==undefined&&"¥ "+x.unitPrice}{x.received!==undefined&&" · 已收 "+x.received}</td></tr>)}</tbody></table></div>;
}
function Entry({dialog,parts,close}:{dialog:Dialog;parts:Row[];close:()=>void}){
  const [lines,setLines]=useState<Row[]>(dialog.lines||[{partId:parts[0]?.id||"",quantity:1,unitPrice:parts[0]?.referencePrice||0}]);
  const [error,setError]=useState("");const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setBusy(true);setError("");
    const result:Row=Object.fromEntries(new FormData(event.currentTarget));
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
async function streamMessage(thread:string,message:string,onToken:(text:string)=>void){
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
      if(frame.startsWith("event: token")){answer+=event.content||"";onToken(answer);}
    }
  }
  return answer;
}
function Assistant({profile,parts,close,refresh}:{profile?:Row;parts:Row[];close:()=>void;refresh:()=>Promise<void>}){
  const [thread]=useState(()=>crypto.randomUUID().replaceAll("-",""));
  const [messages,setMessages]=useState<{role:string;text:string}[]>([]);
  const [prompt,setPrompt]=useState("");const [busy,setBusy]=useState(false);const [live,setLive]=useState("");
  const [notice,setNotice]=useState("");const [card,setCard]=useState<Row>(); const [preview,setPreview]=useState<Row>();
  const [dialog,setDialog]=useState<Dialog>();
  async function chat(e:FormEvent){
    e.preventDefault();const input=prompt.trim();if(!input||busy)return;
    setPrompt("");setMessages(m=>[...m,{role:"user",text:input}]);setBusy(true);setNotice("");setLive("");setCard(undefined);setPreview(undefined);
    try{
      const instruction='你正在 PartsERP 中工作。数据只能通过只读工具查询，禁止自行执行写操作。若用户明确要求生成采购申请卡片，先查物料和补货数据，回答末尾另起一行输出 PARTS_ACTION {"action":"SUBMIT_PR","lines":[{"partId":数字,"quantity":数字}],"reason":"原因"}。若用户明确提供 PR 数字编号并要求比价，输出 PARTS_ACTION {"action":"COMPARE_PR","prId":数字}。其它情况不要输出动作。\n用户问题：';
      const answer=await streamMessage(thread,instruction+input,v=>setLive(v.replace(/PARTS_ACTION[\s\S]*/,"")));
      setMessages(m=>[...m,{role:"assistant",text:answer.replace(/PARTS_ACTION[\s\S]*/,"").trim()}]);
      const raw=answer.match(/(?:^|\n)PARTS_ACTION (\{[^\n]+\})\s*$/);
      if(raw){
        const command=JSON.parse(raw[1]);
        if(command.action==="SUBMIT_PR"&&profile?.role==="warehouse"&&Array.isArray(command.lines)&&command.lines.length&&command.lines.every((x:Row)=>parts.some(p=>p.id===x.partId)&&Number.isSafeInteger(x.quantity)&&x.quantity>0)){setCard(command);}
        if(command.action==="COMPARE_PR"&&profile?.role==="buyer"&&Number.isSafeInteger(command.prId)){
          const prs:Row[]=await api("/requisitions"), pr=prs.find(x=>x.id===command.prId);
          if(pr?.status==="APPROVED")setCard({...command,pr,choices:await api("/requisitions/"+pr.id+"/comparison")});
          else setNotice("申请未批准或不可转单。");
        }
      }
    }catch(e){setNotice(errorMessage(e));}finally{setBusy(false);setLive("");}
  }
  function edit(selection?:Row){
    if(!card)return;
    const pr=card.pr;
    const key=crypto.randomUUID();
    setDialog({title:pr?"确认前编辑订单":"确认前编辑申请",lineKind:"price",
      lines:pr?selection?.lines:card.lines.map((x:Row)=>({...x,unitPrice:parts.find(p=>p.id===x.partId)?.referencePrice||0})),
      fields:pr?[{name:"deliveryDate",label:"成交交期",type:"date",value:selection?.deliveryDate}]:[
        {name:"reason",label:"需求原因",value:card.reason||"库存补货"},{name:"dueDate",label:"期望到货日",type:"date",value:today()}],
      submit:async x=>{
        const payload=pr?{...x,prId:pr.id,version:pr.version,supplierId:selection?.supplierId}:x;
        const result=await api("/previews",{action:pr?"CREATE_PO":"SUBMIT_PR",payload},key);
        setPreview({...result,confirmation:crypto.randomUUID()});setNotice("");
      }});
  }
  return <aside className="pe-assistant"><header><div><MessageSquare size={18}/><h2>采购助手</h2></div><button aria-label="关闭助手" onClick={close}><X size={20}/></button></header>
    <div className="pe-chat">
      {!messages.length&&<div className="pe-hello"><Package size={24}/><h3>今天要处理什么？</h3><button onClick={()=>setPrompt("列出需要补货的物料，解释建议数量")}>检查补货建议</button><button onClick={()=>setPrompt(profile?.role==="buyer"?"为 PR 申请编号 ":"查一下刹车片并生成采购申请卡片")}>{profile?.role==="buyer"?"为申请比价":"生成采购申请"}</button></div>}
      {messages.map((x,i)=><div className={"pe-message "+x.role} key={i}>{x.text}</div>)}{busy&&<div className="pe-message assistant">{live||"正在查询…"}</div>}
      {card&&<div className="pe-preview">{card.pr?<>{card.choices.map((x:Row)=><div className="pe-summary" key={x.supplierId}><span>{x.supplierName} · {x.missing.length?"缺报价":`¥ ${x.total} · ${x.deliveryDate}`}</span>{!x.missing.length&&<button onClick={()=>edit(x)}>编辑方案</button>}</div>)}</>:<button onClick={()=>edit()}>编辑申请方案</button>}</div>}
      {preview&&<div className="pe-preview"><h3>待确认</h3><p>{preview.summary.reason||preview.summary.supplierName} · ¥ {preview.summary.total}</p><LineItems lines={preview.summary.lines}/><div className="pe-modal-actions"><button onClick={()=>setPreview(undefined)}>拒绝</button><button disabled={busy} className="pe-primary" onClick={async()=>{setBusy(true);try{const r=await api("/previews/"+preview.id+"/confirm",{},preview.confirmation);setNotice("已创建 "+number(r.prId?"PO":"PR",r.id));setPreview(undefined);setCard(undefined);await refresh();}catch(e){setNotice(errorMessage(e));}finally{setBusy(false);}}}>确认提交</button></div></div>}
      {notice&&<p className="pe-notice">{notice}</p>}
    </div><form className="pe-compose" onSubmit={chat}><input aria-label="采购问题" value={prompt} onChange={e=>setPrompt(e.target.value)} placeholder="询问物料、补货或采购申请…"/><button className="pe-primary" disabled={busy||!prompt.trim()}>发送</button></form>
    {dialog&&<Entry dialog={dialog} parts={parts} close={()=>setDialog(undefined)}/>}
  </aside>;
}
