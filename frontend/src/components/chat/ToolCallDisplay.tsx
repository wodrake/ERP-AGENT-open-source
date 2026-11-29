"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Wrench,
  BookOpen,
  CheckCircle,
  Loader2,
} from "lucide-react";
import { ToolCallInfo } from "@/lib/types";

const RAG_TOOL_LABELS: Record<string, string> = {
  search_knowledge_base: "检索企业知识库",
  list_knowledge_docs: "查看知识库文档清单",
  get_chunk_context: "扩展知识切片上下文",
};

interface Props {
  toolCall: ToolCallInfo;
}

export default function ToolCallDisplay({ toolCall }: Props) {
  const [expanded, setExpanded] = useState(false);
  const isRagTool = toolCall.name in RAG_TOOL_LABELS;
  const citations = isRagTool && toolCall.result ? extractCitations(toolCall.result) : [];

  const statusIcon =
    toolCall.status === "running" ? (
      <Loader2 size={13} className="text-blue-500 animate-spin" />
    ) : (
      <CheckCircle size={13} className="text-green-500" />
    );

  return (
    <div
      className={`my-1.5 border rounded-lg overflow-hidden text-xs ${
        isRagTool ? "border-blue-200 bg-blue-50/30" : "border-gray-200"
      }`}
    >
      <button
        onClick={() => setExpanded(!expanded)}
        className={`w-full flex items-center gap-2 px-3 py-2 transition-colors ${
          isRagTool ? "bg-blue-50/70 hover:bg-blue-100/70" : "bg-gray-50 hover:bg-gray-100"
        }`}
      >
        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        {isRagTool ? (
          <BookOpen size={13} className="text-blue-600" />
        ) : (
          <Wrench size={13} className="text-gray-500" />
        )}
        <span className={`font-medium ${isRagTool ? "text-blue-800" : "text-gray-700"}`}>
          {RAG_TOOL_LABELS[toolCall.name] || toolCall.name}
        </span>
        {citations.length > 0 && (
          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 text-[10px]">
            命中 {citations.length} 条引用
          </span>
        )}
        <span className="ml-auto">{statusIcon}</span>
      </button>
      {!expanded && citations.length > 0 && (
        <div className="px-3 py-1.5 border-t border-blue-100 flex flex-wrap gap-1.5 bg-white">
          {citations.map((cit, idx) => (
            <span
              key={idx}
              className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-100 text-[10px]"
            >
              {cit}
            </span>
          ))}
        </div>
      )}
      {expanded && (
        <div className="px-3 py-2 space-y-2 border-t border-gray-100">
          {toolCall.args && (
            <div>
              <span className="text-gray-400 font-medium">参数:</span>
              <pre className="mt-1 p-2 bg-gray-900 text-gray-100 rounded text-[11px] overflow-x-auto whitespace-pre-wrap">
                {formatJSON(toolCall.args)}
              </pre>
            </div>
          )}
          {toolCall.result && (
            <div>
              <span className="text-gray-400 font-medium">结果:</span>
              <pre className="mt-1 p-2 bg-gray-900 text-gray-100 rounded text-[11px] overflow-x-auto whitespace-pre-wrap max-h-40 overflow-y-auto">
                {formatJSON(toolCall.result)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function formatJSON(str: string): string {
  try {
    return JSON.stringify(JSON.parse(str), null, 2);
  } catch {
    return str;
  }
}

function extractCitations(result: string): string[] {
  const matches = result.match(/\[KB-\d+\]\s+[^\n(]+(?:\([^)\n]+\))?/g) || [];
  return Array.from(new Set(matches.map((m) => m.trim()))).slice(0, 6);
}
