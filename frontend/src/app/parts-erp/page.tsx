"use client";

import Access from "@/components/Access";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Activity, ArrowDownToLine, ArrowUpFromLine, Boxes, ClipboardList, FileText, LayoutDashboard, MessageSquare, Package, Plus, RefreshCw, Truck, X } from "lucide-react";
import Permissions from "@/components/parts/Permissions";
import Assistant from "@/components/parts/Assistant";
import { Entry, LineItems } from "@/components/parts/Forms";
import { api, errorMessage, number, statuses, today, type Line, type Payload, type Dialog, type Field, type Row } from "@/components/parts/api";

const roleNames:Record<string,string>={warehouse:"仓库管理员",buyer:"采购员",supervisor:"采购主管",sysadmin:"系统管理员"};
const routes=[["dashboard","工作台",LayoutDashboard],["inventory","库存与补货",Boxes],["parts","物料档案",Package],["suppliers","供应商与报价",Truck],["requisitions","采购申请",ClipboardList],["orders","采购订单",FileText],["sales-issues","销售出库",ArrowUpFromLine]] as const;

export default function Page(){return <Access><Workspace/></Access>;}
function Workspace(){
  const [profile,setProfile]=useState<Row>();
  const [tab,setTab]=useState("dashboard");
  const [data,setData]=useState<{parts?:Row[];suppliers?:Row[];inventory?:Row[];orders?:Row[];quotes?:Row[];dashboard?:Record<string,number>;[key:string]:Row[]|Record<string,number>|undefined}>({});
  const [selected,setSelected]=useState<Row>();
  const [dialog,setDialog]=useState<Dialog>();
  const [notice,setNotice]=useState("");
  const [assistant,setAssistant]=useState(false);
  const [search,setSearch]=useState("");
  const [loading,setLoading]=useState(false);
  const role=profile?.role;
  const can=(key:string)=>!!profile?.permissions?.includes(key);
  const buyer=can("order"), warehouse=can("request"), supervisor=can("approve");
  const refresh=useCallback(async () => {
    setLoading(true);
    try {
      const p=await api("/profile");
      if(profile && JSON.stringify(p)!==JSON.stringify(profile)){location.reload();return;}
      if(!profile)setProfile(p);
      if(p.role==="sysadmin")return;
      const names=["dashboard","requisitions","orders",...p.permissions.filter((x:string)=>["catalog","inventory","issue","quotes"].includes(x))
        .flatMap((x:string)=>x==="catalog"?["parts"]:x==="issue"?["sales-issues"]:x==="quotes"?["suppliers","quotes"]:["inventory"])];
      const result=await Promise.all(names.map(async name=>[name,await api("/"+name)]));
      setData(Object.fromEntries(result));
    }catch(e){setNotice(errorMessage(e));}
    finally{setLoading(false);}
  },[profile]);
  useEffect(()=>{if(!profile)void refresh();},[profile,refresh]);
  useEffect(()=>{
    if(!profile)return;
    const sync=async()=>{
      try{
        const p=await api("/profile");
        if(JSON.stringify(p)!==JSON.stringify(profile))location.reload();
      }catch{/* API handles expired sessions */}
    };
    window.addEventListener("focus",sync);
    const timer=setInterval(sync,15000);
    return ()=>{window.removeEventListener("focus",sync);clearInterval(timer)};
  },[profile]);
  function open(name:string) {if(name==="inventory"&&!can("inventory")){setNotice("当前岗位没有库存查询权限");return;}setTab(name);setSelected(undefined);setSearch("");setNotice("");}
  const parts:Row[]=data.parts||[];
  const suppliers:Row[]=data.suppliers||[];
  const current=data[tab];
  const rows:Row[]=Array.isArray(current)?current:[];
  const chosen=selected && rows.find((x:Row)=>x.id===selected.id);
  const items:Row[]=rows.filter((x:Row)=>!search||JSON.stringify(x).toLowerCase().includes(search.toLowerCase()));
  const action=async(path:string,body:Payload,key?:string)=>{const result=await api(path,body,key);setNotice("已保存");await refresh();return result;};
  function fields(title:string,path:string,entries:Field[],fixed:Payload={},lineKind?:string,lines?:Line[]) {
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
      row?{version:row.version}:{submit},"price",row?.lines|| (part?[{partId:part.id,quantity:Math.max(1,part.suggestedQty??1),unitPrice:parts.find(x=>x.id===part.id)?.referencePrice||0}]:undefined));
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
  const [inspect,setInspect]=useState<{title:string;data:Row[]}>();
  function badge(status:string){return <span className={"pe-status "+status.toLowerCase()}>{statuses[status]||status}</span>;}
  function rowActions(row:Row):ReactNode{
    if(tab==="inventory") return <><button onClick={()=>details("库存流水","/inventory/"+row.id+"/ledger")}>流水</button>{warehouse&&row.partDetail && (row.suggestedQty??0)>0&&<button onClick={()=>prForm(undefined,{...row.partDetail!,suggestedQty:row.suggestedQty})}>申请补货</button>}</>;
    if(tab==="parts") return can("parts.edit")&&<button onClick={()=>createPart(row)}>编辑</button>;
    if(tab==="suppliers")return <>{can("quotes.edit")&&<button onClick={()=>createSupplier(row)}>编辑</button>}{can("quotes.edit")&&<button onClick={()=>fields("录入最新报价","/suppliers/"+row.id+"/quotes",[{name:"partId",label:"物料",choices:parts.map(p=>({value:p.id,label:p.name}))},f("unitPrice","含税单价",undefined,"money"),f("leadDays","交货天数",3,"number"),f("quotedOn","报价日期",today(),"date")])}>录入报价</button>}<button onClick={()=>setInspect({title:"当前报价",data:(data.quotes||[]).filter((q:Row)=>q.supplierId===row.id).map((q:Row)=>({...q,name:parts.find(p=>p.id===q.partId)?.name??q.name}))})}>报价</button></>;
    return <button onClick={()=>setSelected(row)}>详情</button>;
  }
  function detailActions(row:Row) {
    const url=(tab==="orders"?"/orders/":"/requisitions/")+row.id;
    if(tab==="requisitions") {
      const related=(data.orders||[]).find((x:Row)=>x.prId===row.id && x.status==="FROZEN");
      return <>
        {warehouse&&row.owner===profile?.user&&["DRAFT","WITHDRAWN","REJECTED"].includes(row.status??"")&&<><button onClick={()=>prForm(row)}>编辑</button><button onClick={()=>prForm(row,undefined,true)}>提交审批</button><button onClick={()=>quick("取消申请",url+"/cancel",row)}>取消申请</button></>}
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
      {can("receive")&&["CONFIRMED","PARTIAL"].includes(row.status??"")&&<button className="pe-primary" onClick={()=>fields("分批收货",url+"/receipts",[f("reference","送货凭据号")],{version:row.version},"quantity",(row.lines||[]).filter((x:Line)=>Number(x.quantity)-(x.received??0)-(x.closed??0)>0).map((x:Line)=>({...x,quantity:Number(x.quantity)-(x.received??0)-(x.closed??0)})))}>收货入库</button>}
      {buyer&&["READY","PLACED","CONFIRMED","PARTIAL"].includes(row.status??"")&&<button onClick={()=>quick("关闭未交付余量",url+"/close",row,[f("note","关闭原因"),...(row.status==="READY"?[]:[f("reference","外部取消依据")])])}>关闭</button>}
      <button onClick={()=>details("订单历史",url+"/history")}>历史</button>
    </>;
  }
  const allowed=routes.filter(([x])=>x==="suppliers"?can("quotes"):x==="sales-issues"?can("issue"):x==="inventory"?can("inventory"):x==="parts"?can("catalog"):true);
  if(role==="sysadmin")return <div className="pe-shell"><aside className="pe-nav"><div className="pe-brand"><Boxes size={22}/>PartsERP</div><nav><button className="active">业务权限</button></nav></aside><main className="pe-main"><section className="pe-body"><Permissions/></section></main></div>;
  return <div className="pe-shell">
    <aside className="pe-nav"><div className="pe-brand"><Boxes size={22}/><div>PartsERP<small>零部件采购与库存</small></div></div>
      <nav>{allowed.map(([id,label,Icon])=><button key={id} className={tab===id?"active":""} onClick={()=>open(id)}><Icon size={18}/>{label}</button>)}</nav>
      <div className="pe-navfoot"><span/>主仓 · 单仓运营</div>
    </aside>
    <main className="pe-main">
      <header className="pe-top"><span>采购运营工作台</span><div><button onClick={()=>void refresh()} aria-label="刷新"><RefreshCw size={16}/></button><button className="pe-primary" onClick={()=>setAssistant(x=>!x)}><MessageSquare size={16}/>采购助手</button></div></header>
      <section className="pe-body">
        <div className="pe-heading"><div><p>主仓 / {routes.find(x=>x[0]===tab)?.[1]}</p><h1>{routes.find(x=>x[0]===tab)?.[1]}</h1></div>
          {tab==="parts"&&can("parts.edit")&&<button className="pe-primary" onClick={()=>createPart()}><Plus size={16}/>新增物料</button>}
          {tab==="suppliers"&&can("quotes.edit")&&<button className="pe-primary" onClick={()=>createSupplier()}><Plus size={16}/>新增供应商</button>}
          {tab==="sales-issues"&&can("issue")&&<button className="pe-primary" onClick={()=>fields("登记销售出库","/sales-issues",[f("reference","销售参考号",undefined,undefined,true)],{},"quantity")}><ArrowDownToLine size={16}/>登记出库</button>}
          {tab==="requisitions"&&warehouse&&<button className="pe-primary" onClick={()=>prForm()}><Plus size={16}/>新建申请</button>}
        </div>
        {notice&&<div className="pe-notice" role="status">{notice}<button aria-label="关闭提示" onClick={()=>setNotice("")}><X size={16}/></button></div>}
        {tab==="dashboard"?
          <><div className="pe-hero"><div><span><Activity size={15}/> 主仓运营</span><h2>从补货需求到收货入库</h2><p>{profile?.role?roleNames[profile.role]+" · "+profile.user:"正在读取岗位权限"}</p></div><button onClick={()=>open("inventory")}>查看库存 →</button></div>
          <div className="pe-metrics">{[["warnings","库存预警","inventory"],["pending","待审批申请","requisitions"],["approved","待采购申请","requisitions"],["receiving","待收货订单","orders"]].filter(([, , path])=>path!=="inventory"||can("inventory")).map(([id,label,path])=><button key={id} onClick={()=>open(path)}><small>{label}</small><strong>{data.dashboard?.[id]??"–"}</strong></button>)}</div>
          {can("inventory")&&<div className="pe-panel"><h3>待处理库存</h3>{(data.inventory||[]).filter((x:Row)=>(x.currentQuantity??0)<(x.safetyStock??0)&&x.partDetail?.enabled).slice(0,6).map((x:Row)=><div className="pe-summary" key={x.id}><strong>{x.partDetail?.name}</strong><span>库存 {x.currentQuantity} · 待到货 {x.confirmedOpenQty} · 建议 {x.suggestedQty}</span><button onClick={()=>open("inventory")}>查看</button></div>)}
          {!loading&&!(data.inventory||[]).some((x:Row)=>(x.currentQuantity??0)<(x.safetyStock??0)&&x.partDetail?.enabled)&&<p className="pe-muted">当前没有低库存物料。</p>}</div>}</>:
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
      {inspect.title==="供应商比价"?<div>{inspect.data.map((x:Row)=><div className="pe-summary" key={x.supplierId}><strong>{x.supplierName}</strong><span>{x.missing?.length?"缺报价 "+x.missing.join("、"):`¥ ${x.total} · ${x.deliveryDate} · ${x.eligible?"符合交期":"超出交期"}`}</span>{chosen&&x.missing?.length===0&&<button onClick={()=>{setInspect(undefined);poForm(chosen,x,(data.orders||[]).find((p:Row)=>p.prId===chosen.id&&p.status==="FROZEN"));}}>采用报价</button>}</div>)}</div>:<Records rows={inspect.data}/>}
    </section></div>}
    {dialog&&<Entry key={dialog.title} dialog={dialog} parts={parts} close={()=>setDialog(undefined)}/>}
    {assistant&&<Assistant profile={profile} parts={parts} close={()=>setAssistant(false)} refresh={refresh}/>}
  </div>;
}

function Records({rows}:{rows:unknown}){
  const labels:Record<string,string>={name:"物料",unitPrice:"单价",leadDays:"交期（天）",quotedOn:"报价日期",action:"操作",actor:"操作人",source:"来源",happened_at:"时间",delta:"变动",before_qty:"原库存",after_qty:"新库存",source_id:"单据",partId:"物料 ID",currentQuantity:"实际库存",confirmedOpenQty:"确认待到货",suggestedQty:"建议量",quantity:"拟购量"};
  if(!Array.isArray(rows)||!rows.length)return <p className="pe-muted">暂无记录</p>;
  return <div className="pe-records">{rows.map((row:Row,i:number)=><div key={i}>{Object.entries(row).filter(([k,v])=>labels[k]&&typeof v!=="object").map(([k,v])=><span key={k}><small>{labels[k]}</small>{String(v)}</span>)}</div>)}</div>;
}
