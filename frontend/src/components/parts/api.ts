// JSON records follow the PartsERP API and are projected by each view.
export type Row = Record<string, any>;
export type Field = {name:string; label:string; value?:string|number; type?:string; choices?:{value:string|number;label:string}[]; optional?:boolean};
export type Dialog = {title:string; fields:Field[]; lineKind?:string; lines?:Row[]; submit:(x:Row)=>Promise<void>};
export const statuses:Record<string,string>={DRAFT:"草稿",PENDING:"待审批",APPROVED:"已批准",REJECTED:"已驳回",WITHDRAWN:"已退回",CONVERTED:"已转单",CANCELLED:"已取消",READY:"待下单",PLACED:"待供应商确认",CONFIRMED:"待收货",PARTIAL:"部分收货",COMPLETED:"已完成",FROZEN:"待重审",CLOSED:"已关闭"};
export const number=(prefix:string,id:number)=>prefix+"-"+String(id).padStart(5,"0");
export const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Shanghai"}).format(new Date());
export const auth=()=>({Authorization:"Bearer "+(sessionStorage.getItem("erp.bearer")||"")});
export const errorMessage=(e:unknown)=>e instanceof Error?e.message:"操作未完成";
export async function api(path:string,body?:Row,key?:string) {
  const headers:Record<string,string>=auth();
  if(body) {headers["Content-Type"]="application/json";headers["Idempotency-Key"]=key||crypto.randomUUID();}
  const response=await fetch("/erp-api/v1"+path,{cache:"no-store",method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined});
  if(response.status===401)window.dispatchEvent(new Event("erp-invalid"));
  const data=await response.json().catch(()=>null);
  if(!response.ok)throw new Error(data?.message||("服务请求失败 ("+response.status+")"));
  return data;
}
