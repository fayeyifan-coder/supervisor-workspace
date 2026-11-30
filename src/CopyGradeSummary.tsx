import {useState} from "react";
import type {WorkspaceApi} from "./contracts";

export function CopyGradeSummary({api,text}:{api:WorkspaceApi;text:string}){
  const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
  async function copy(){
    if(!text||busy)return;
    setBusy(true);setNotice("");
    try{
      const reply=await api.copyTeachingSummary(text);
      setNotice(reply.ok?"已复制当前年级和学科的摘要。":reply.message);
    }catch{setNotice("无法复制，请重试。");}
    finally{setBusy(false);}
  }
  return <div className="schedule-buttons">
    <button type="button" className="secondary" disabled={!text||busy} onClick={()=>void copy()}>复制年级教学任务摘要</button>
    {notice&&<span role="status">{notice}</span>}
  </div>;
}
