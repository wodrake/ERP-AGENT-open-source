"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Sidebar from "@/components/sidebar/Sidebar";
import ChatArea from "@/components/chat/ChatArea";
import KnowledgeDrawer from "@/components/knowledge/KnowledgeDrawer";
import { useChat } from "@/hooks/useChat";
import { useHistory } from "@/hooks/useHistory";
import { getMessages } from "@/lib/api";
import { ChatMessage } from "@/lib/types";

import Access from "@/components/Access";
import PartsAssistant from "@/components/parts/Assistant";
import { api, errorMessage, type Row } from "@/components/parts/api";

const partsEnabled = process.env.NEXT_PUBLIC_PARTS_ERP_ENABLED === "1";

export default function Home() {
  return <Access>{partsEnabled ? <ChatHome /> : <Workspace />}</Access>;
}

function ChatHome() {
  const [view,setView]=useState<"parts"|"general">();
  useEffect(()=>{
    setView(new URLSearchParams(window.location.search).get("view")==="general"?"general":"parts");
  },[]);
  if(!view)return null;
  if(view==="general")return <Workspace />;
  return <PartsChatPage />;
}

function PartsChatPage() {
  const [profile,setProfile]=useState<Row>();
  const [parts,setParts]=useState<Row[]>([]);
  const [error,setError]=useState("");
  const refresh=useCallback(async ()=>{
    try {
      const current=await api("/profile");
      const catalog=!current.permissions.includes("catalog")?[]:await api("/parts");
      setProfile(current);setParts(catalog);setError("");
    }catch(e){setError(errorMessage(e));}
  },[]);
  useEffect(()=>{void refresh();},[refresh]);
  useEffect(()=>{
    if(!profile)return;
    const sync=async()=>{
      try{
        const p=await api("/profile");
        if(JSON.stringify(p)!==JSON.stringify(profile))location.reload();
      }catch{/* the API notifies Access of expired sessions */}
    };
    window.addEventListener("focus",sync);
    const timer=setInterval(sync,15000);
    return ()=>{window.removeEventListener("focus",sync);clearInterval(timer)};
  },[profile]);
  return <main className="pe-standalone pe-shell">
    <header className="pe-top">
      <span>PartsERP 智能采购助手</span>
      <nav aria-label="助手入口">
        <a href="/parts-erp">采购工作台</a>
        <a href="/?view=general">通用助手与知识库</a>
      </nav>
    </header>
    {error&&<div className="pe-notice" role="alert">{error}<button onClick={()=>void refresh()}>重试</button></div>}
    {profile&&profile.role!=="sysadmin"&&<PartsAssistant key={profile.user} profile={profile} parts={parts} refresh={refresh}/>}
    {profile?.role==="sysadmin"&&<div className="pe-notice">请使用仓管、采购员或主管账号处理采购业务。</div>}
  </main>;
}

function Workspace() {
  const chat = useChat();
  const history = useHistory();
  const wasStreaming = useRef(false);
  const [kbOpen, setKbOpen] = useState(false);

  // 聊天结束后自动刷新历史列表
  useEffect(() => {
    if (wasStreaming.current && !chat.streaming) {
      // 延迟 500ms 等待后端保存完成
      const timer = setTimeout(() => history.refresh(), 500);
      return () => clearTimeout(timer);
    }
    wasStreaming.current = chat.streaming;
  }, [chat.streaming, history]);

  const handleSelectThread = useCallback(
    async (threadId: string) => {
      try {
        const data = await getMessages(threadId);
        const msgs: ChatMessage[] = (data.messages || data || []).map(
          (m: Record<string, unknown>, idx: number) => ({
            id: (m.id as string) || `msg-${idx}`,
            role: (m.role as "user" | "assistant") || "assistant",
            content: (m.content as string) || "",
            source: m.source as string | undefined,
            toolCalls: m.toolCalls as ChatMessage["toolCalls"],
            timestamp: (m.timestamp as number) || Date.now(),
          })
        );
        chat.loadThread(threadId, msgs);
      } catch {
        // 加载失败静默处理
      }
    },
    [chat]
  );

  const handleDeleteThread = useCallback(
    (threadId: string) => {
      history.remove(threadId);
      if (threadId === chat.threadId) {
        chat.newChat();
      }
    },
    [history, chat]
  );

  const handleSupplement = useCallback(
    (text: string) => {
      chat.resumeWith({ supplement: text });
    },
    [chat]
  );

  const handleResume = useCallback(
    (resume: Record<string, unknown>) => {
      chat.resumeWith(resume);
    },
    [chat]
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar
        conversations={history.conversations}
        activeThreadId={chat.threadId}
        searchQuery={history.searchQuery}
        onSearchChange={history.setSearchQuery}
        onNewChat={chat.newChat}
        onOpenKnowledge={() => setKbOpen(true)}
        onSelectThread={handleSelectThread}
        onDeleteThread={handleDeleteThread}
      />
      <ChatArea
        messages={chat.messages}
        streaming={chat.streaming}
        thinking={chat.thinking}
        interrupted={chat.interrupted}
        interruptData={chat.interruptData}
        todoItems={chat.todoItems}
        todoVisible={chat.todoVisible}
        pendingQueue={chat.pendingQueue}
        phase={chat.phase}
        phaseLabel={chat.phaseLabel}
        onSend={chat.sendMessage}
        onSupplement={handleSupplement}
        onResume={handleResume}
      />
      {partsEnabled&&<a href="/" className="fixed right-4 top-2 z-30 rounded bg-white px-3 py-1 text-xs text-teal-700 shadow-sm">返回采购助手</a>}
      <KnowledgeDrawer open={kbOpen} onClose={() => setKbOpen(false)} />
    </div>
  );
}
