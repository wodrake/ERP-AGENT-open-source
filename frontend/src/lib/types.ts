// ===== SSE 事件类型 =====
export interface SSETokenEvent {
  type: "token";
  content: string;
  source: "main" | "analyst" | "order";
}

export interface SSEToolStartEvent {
  type: "tool_start";
  name: string;
  id: string;
}

export interface SSEToolArgsEvent {
  type: "tool_args";
  args: string;
}

export interface SSEToolResultEvent {
  type: "tool_result";
  name: string;
  content: string;
}

export interface SSEToolEndEvent {
  type: "tool_end";
  id: string;
}

export interface SSEInterruptEvent {
  type: "interrupt";
  interrupt_type: "hitl_approval" | "order_info_supplement";
  data: InterruptData;
}

export interface SSEDoneEvent {
  type: "done";
  thread_id: string;
  interrupted: boolean;
}

export interface SSEThinkingEvent {
  type: "thinking";
  status: "start" | "end";
}

export interface SSETodoUpdateEvent {
  type: "todo_update";
  phase?: string;
  todos?: { id: string; content: string; status: string }[];
  status_change?: string;
  // legacy fields
  tool?: string;
  args?: string;
  result?: string;
}

export interface SSEPhaseEvent {
  type: "phase";
  phase: "thinking" | "planning" | "executing" | "reviewing" | "done";
  label: string;
}

export type SSEEvent =
  | SSETokenEvent
  | SSEToolStartEvent
  | SSEToolArgsEvent
  | SSEToolResultEvent
  | SSEToolEndEvent
  | SSEInterruptEvent
  | SSEDoneEvent
  | SSEThinkingEvent
  | SSETodoUpdateEvent
  | SSEPhaseEvent;

// ===== 中断数据 =====
export interface InterruptData {
  interrupt_type: string;
  // order_info_supplement
  extracted_data?: Record<string, unknown>;
  missing_fields?: string[];
  message?: string;
  // hitl_approval
  order_data?: Record<string, unknown> | unknown[];
  tool_name?: string;
  tool_args?: Record<string, unknown> | unknown[];
  approval_id?: string;
  risk_level?: string;
  risk_label?: string;
  allowed_decisions?: string[];
  business_view?: {
    writesErp?: boolean;
    writes_erp?: boolean;
    hint?: string;
    actions: Array<{
      toolName?: string;
      tool_name?: string;
      approvalId?: string;
      approval_id?: string;
      riskLevel?: string;
      risk_level?: string;
      riskLabel?: string;
      risk_label?: string;
      supplier?: string;
      totalAmount?: number | null;
      total_amount?: number | null;
      lines?: Array<Record<string, unknown>>;
      fields?: Array<{ label: string; value: string }>;
      allowedDecisions?: string[];
      allowed_decisions?: string[];
      args?: Record<string, unknown>;
    }>;
  };
  writes_erp?: boolean;
}

// ===== 消息类型 =====
export interface ToolCallInfo {
  id: string;
  name: string;
  args: string;
  result?: string;
  status: "running" | "done" | "error";
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  source?: string;
  toolCalls?: ToolCallInfo[];
  timestamp: number;
}

// ===== TODO 任务列表 =====
export interface TodoItem {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "complete" | "cancelled";
}

export interface TodoState {
  items: TodoItem[];
  visible: boolean;
}

// ===== 会话历史 =====
export interface Conversation {
  thread_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

// ===== 请求/响应 =====
export interface ChatRequest {
  message: string;
  thread_id: string;
  user_id: string;
  username: string;
}

export interface ResumeRequest {
  thread_id: string;
  resume_data: Record<string, unknown>;
}

// ===== 功能卡片 =====
export interface CapabilityCard {
  icon: string;
  title: string;
  description: string;
  prompt: string;
}

// ===== 企业知识库 (RAG) =====
export interface KnowledgeDoc {
  doc_id: string;
  filename: string;
  file_ext: string;
  file_hash: string;
  file_size: number;
  category: string;
  scope: string;
  owner_id: string;
  chunk_count: number;
  status: string;
  embedding_model: string;
  embedding_mode: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeChunk {
  chunk_id: string;
  doc_id: string;
  chunk_index: number;
  content: string;
  filename: string;
  section_path: string;
  page?: number | null;
  category: string;
  char_count: number;
}

export interface KnowledgeStats {
  enabled: boolean;
  store_backend: string;
  embedding_provider: string;
  embedding_model: string;
  document_count: number;
  chunk_count: number;
  categories: Record<string, number>;
  supported_extensions: string[];
  supported_categories: string[];
}

export interface KnowledgeSearchHit {
  rank: number;
  citation: string;
  score: number;
  vector_score?: number | null;
  bm25_score?: number | null;
  doc_id: string;
  chunk_id: string;
  chunk_index: number;
  filename: string;
  category: string;
  section_path: string;
  page?: number | null;
  content: string;
}

export interface KnowledgeSearchResponse {
  query: string;
  hits: KnowledgeSearchHit[];
  meta: {
    mode: string;
    embedding_model?: string;
    total_candidates: number;
    hit_count: number;
    top_score: number;
    latency_ms: number;
  };
}

export interface KnowledgeUploadResponse {
  status: "created" | "duplicate" | "replaced";
  chunks_indexed: number;
  embedding_mode: string;
  document: KnowledgeDoc;
}
