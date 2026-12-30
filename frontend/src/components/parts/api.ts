// JSON records follow the PartsERP API and are projected by each view.
export type Payload = Record<string, unknown>;
export type Line = {
  partId:number|string; quantity:number|string; unitPrice?:number|string;
  name?:string; partCode?:string; unit?:string; received?:number; closed?:number;
};
export type Row = Payload & {
  id:number; name:string; role?:string; user?:string; permissions?:string[]; version?:number;
  status?:string; lines?:Line[]; partCode?:string; referencePrice?:number;
  suggestedQty?:number; confirmedOpenQty?:number; currentQuantity?:number; safetyStock?:number;
  supplierId?:number; supplierName?:string; partDetail?:Row; missing?:string[];
  prId?:number; unit?:string; spec?:string; category?:string; enabled?:boolean;
  code?:string; contact?:string; warning?:number; target?:number; reason?:string;
  dueDate?:string; deliveryDate?:string; total?:number; owner?:string; reference?:string;
  decisionNote?:string; liveDifference?:boolean; error?:string;
};
export type Field = {name:string; label:string; value?:string|number; type?:string; choices?:{value:string|number;label:string}[]; optional?:boolean};
export type Dialog = {title:string; fields:Field[]; lineKind?:string; lines?:Line[]; submit:(x:Payload)=>Promise<void>};
export const statuses:Record<string,string>={DRAFT:"草稿",PENDING:"待审批",APPROVED:"已批准",REJECTED:"已驳回",WITHDRAWN:"已退回",CONVERTED:"已转单",CANCELLED:"已取消",READY:"待下单",PLACED:"待供应商确认",CONFIRMED:"待收货",PARTIAL:"部分收货",COMPLETED:"已完成",FROZEN:"待重审",CLOSED:"已关闭"};
export const number=(prefix:string,id:number)=>prefix+"-"+String(id).padStart(5,"0");
export const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date());
export const auth=()=>({"X-ERP-Binding":(sessionStorage.getItem("erp.binding")||"")});
export const errorMessage=(e:unknown)=>e instanceof Error?e.message:"操作未完成";
export async function api(path:string,body?:Payload,key?:string) {
  const headers:Record<string,string>=auth();
  if(body) {headers["Content-Type"]="application/json";headers["Idempotency-Key"]=key||crypto.randomUUID();}
  const response=await fetch("/erp-api/v1"+path,{cache:"no-store",method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined});
  if(response.status===401)window.dispatchEvent(new Event("erp-invalid"));
  const data=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(data?.message||("服务请求失败 ("+response.status+")"));
  return data;
}

export async function assistantTool(name:string,args:Payload={}){
  const response=await fetch("/erp-api/mcp",{method:"POST",cache:"no-store",
    headers:{...auth(),"Content-Type":"application/json"},body:JSON.stringify({name,args})});
  if(response.status===401)window.dispatchEvent(new Event("erp-invalid"));
  const result=await response.json();
  if(!response.ok)throw new Error(result.message||"工具调用失败");
  return result;
}
