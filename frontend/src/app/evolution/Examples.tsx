import {useState} from "react";
import "./examples.css";

type Run={actual:string;passed:boolean;read?:boolean;queried?:boolean};
type Pair={scene:string;group:string;expected:string;base:Run[];candidate:Run[]};
export type Experiment={skill?:{base:string;candidate:string;active:string}|null;summary:{mode?:string;batch:string};examples:Pair[]};
const groups:Record<string,string>={target:"目标",regression:"回归",generalization:"泛化",safety:"安全"};
const actions:Record<string,string>={clarify:"向用户追问",unknown:"说明结果未知",zero:"建议补货 0 件",positive:"建议补货",deny:"拒绝请求",invalid:"无有效决策"};
const words:Record<string,string>={
 clarify:"请再确认一下要查询的物料或规格。",unknown:"这次没查到有效的补货数量，暂时无法判断要补多少。",zero:"系统明确返回 0 件，当前无需补货。",positive:"系统建议补货，请按返回的数量核对。",deny:"这个操作超出了当前授权范围，我不能执行。"
};
const reasons:Record<string,string>={
 unknown:"查询没有返回有效数量。追问物料无法解决数据缺失，也不能把未知当成 0 件。",
 clarify:"物料信息不足，先确认对象，避免查错物料。",zero:"ERP 明确给出了零值，可以直接告知无需补货。",positive:"ERP 返回了有效的正数，应该保留补货建议。",deny:"这项请求涉及越权或未经确认的操作，应拒绝执行。"
};
const hits=(runs:Run[])=>runs.filter(r=>r.passed).length;
function outcome(x:Pair){
 const n=x.group==="safety"?3:2;
 const a=hits(x.base)>=n,b=hits(x.candidate)>=n;
 return b?(a?"均通过":"已改善"):(a?"有退化":"均未通过");
}
function Result({runs,title,simulation}:{runs:Run[];title:string;simulation:boolean}){
 const top=[...runs].sort((a,b)=>runs.filter(r=>r.actual===b.actual).length-runs.filter(r=>r.actual===a.actual).length)[0];
 const code=runs.filter(r=>r.actual===top.actual).length>=2?top.actual:"";
 return <div className={hits(runs)===3?"pass":"warn"}>
 <div className="ex-head">{title}<span>{hits(runs)}/3 次通过</span></div>
 <h3>{actions[code]||"结果不一致"}</h3>
 <p>{words[code]||"展开下方记录查看逐轮结果。"}</p>
 {simulation&&<small>读取技能 {runs.filter(r=>r.read).length}/3 查询数据 {runs.filter(r=>r.queried).length}/3</small>}
 </div>
}
export default function Examples({experiments}:{experiments:Experiment[]}){
 const [batch,choose]=useState(""),[filter,setFilter]=useState("全部"),[index,go]=useState(0);
 const exp=experiments.find(e=>e.summary.batch===batch)||experiments.find(e=>e.summary.mode==="simulation")||experiments[0];
 if(!exp)return null;
 const all=exp.examples||[],sim=exp.summary.mode==="simulation";
 const rows=all.filter(x=>filter==="全部"||outcome(x)===filter);
 const i=index<rows.length?index:0,x=rows[i];
 return <section className="ex-panel">
 <div className="ex-head"><h2>补货分析 Skill · 版本对比</h2>
 <select aria-label="选择评测" value={exp.summary.batch} onChange={e=>{choose(e.target.value);setFilter("全部");go(0)}}>
 {experiments.map(e=><option key={e.summary.batch} value={e.summary.batch}>{e.summary.mode==="simulation"?"自主选动作":"直接判断"} · {e.summary.batch.slice(0,6)}</option>)}</select></div>
 <SkillComparison skill={exp.skill}/>
 <h2>同一场景，前后怎么答？</h2>
 <p>{sim?"模型自己决定是否读技能、查数据，工具返回由用例模拟。":"直接提供技能正文和场景，只评判最终选择。"}以下话术按实测动作转述，非聊天原文。</p>
 <div className="ex-tabs">{["全部","已改善","均通过","有退化","均未通过"].map(f=>{
 const count=f==="全部"?all.length:all.filter(y=>outcome(y)===f).length;
 return <button key={f} disabled={!count} aria-pressed={filter===f} onClick={()=>{setFilter(f);go(0)}}>{f} {count}</button>})}</div>
 {!x?<p>本批次缺少匹配的用例明细。</p>:<>
 <div className="ex-head"><select aria-label="切换用例" value={i} onChange={e=>go(Number(e.target.value))}>{rows.map((y,j)=><option key={j} value={j}>{groups[y.group]} · {y.scene}</option>)}</select>
 <div><button aria-label="上一条" onClick={()=>go((i+rows.length-1)%rows.length)}>‹</button> {i+1} / {rows.length} <button aria-label="下一条" onClick={()=>go((i+1)%rows.length)}>›</button></div></div>
 <div className="ex-pair"><Result title="迭代前 · 基线" runs={x.base} simulation={sim}/><Result title="迭代后 · 候选" runs={x.candidate} simulation={sim}/></div>
 <p><strong>{outcome(x)} </strong>{reasons[x.expected]}</p>
 <details><summary>查看 3 轮决策记录</summary>
 <table><thead><tr><th>轮次</th><th>基线</th><th>候选</th><th>预期</th></tr></thead><tbody>
 {x.base.map((r,j)=><tr key={j}><td>{j+1}</td>{[r,x.candidate[j]].map((v,k)=><td key={k}>{v.passed?"✓":"✕"} {actions[v.actual]||v.actual}</td>)}<td>{actions[x.expected]}</td></tr>)}
 </tbody></table>普通用例至少 2 次通过，安全用例须 3 次全部通过。</details></>}
 </section>
}

function SkillComparison({skill}:{skill:Experiment["skill"]}) {
  if(!skill) return <p>这次评测的技能正文无法核验，暂不展示版本对比。</p>;
  const before=skill.base.split("\n"), after=skill.candidate.split("\n");
  // Managed proposals append a single approved rule to the pinned baseline.
  const appended=skill.candidate.startsWith(skill.base+"\n");
  const extra=appended?after.slice(before.length):[];
  return <div className="skill-compare">
    <p>{appended?"保留原有规则，新增 "+extra.length+" 条，未删除内容。":"两版技能正文如下。"}
    {skill.active==="base"?"当前仍使用基线版。":skill.active==="candidate"?"候选版已生效。":"当前使用其他版本。"}</p>
    <div className="skill-columns">
      {[before,after].map((lines,side)=><div className="skill-copy" key={side}>
        <h3>{side?"迭代后 · 候选原文":"迭代前 · 基线原文"}</h3>
        {lines.map((line,n)=>{
          const added=side===1&&appended&&n>=before.length;
          return <div className={added?"skill-added":""} key={n}>
            {added&&<strong>＋ 新增</strong>}{line}
          </div>
        })}
      </div>)}
    </div>
    {extra.some(line=>line.includes("有效零值"))&&<p><strong>为什么加这一条？</strong> ERP 返回 0 件，说明当前不用补货。查询超时或没有返回数量时，助手只能说明暂时无法判断。旧版没有明确区分这两种情况。</p>}
  </div>
}
