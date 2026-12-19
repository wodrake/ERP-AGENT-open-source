import {
  Conversation,
  ChatRequest,
  ResumeRequest,
  KnowledgeDoc,
  KnowledgeChunk,
  KnowledgeStats,
  KnowledgeSearchResponse,
  KnowledgeUploadResponse,
} from "./types";

const BASE_URL = "/api";

// ===== 对话 API =====
export async function streamChat(
  request: ChatRequest,
  onChunk: (chunk: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await apiFetch(`${BASE_URL}/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    throw new Error(`Stream failed: ${response.status}`);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("No response body");

  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(decoder.decode(value, { stream: true }));
  }
}

export async function resumeChat(
  request: ResumeRequest,
  onChunk: (chunk: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await apiFetch(
    `${BASE_URL}/chat/${request.thread_id}/resume`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal,
    }
  );

  if (!response.ok) {
    throw new Error(`Resume failed: ${response.status}`);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error("No response body");

  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(decoder.decode(value, { stream: true }));
  }
}

export async function getChatState(threadId: string) {
  const res = await apiFetch(`${BASE_URL}/chat/${threadId}/state`);
  if (!res.ok) throw new Error(`State failed: ${res.status}`);
  return res.json();
}

// ===== 历史 API =====
export const USER_ID = typeof window === "undefined" ? "user-001" :
  sessionStorage.getItem("erp.user") || "user-001";

function apiFetch(url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const token = sessionStorage.getItem("erp.bearer");
  if (token) headers.set("Authorization", "Bearer " + token);
  return fetch(url, { ...init, headers, redirect: "error" }).then(response => {
    if (response.status === 401) window.dispatchEvent(new Event("erp-invalid"));
    return response;
  });
}

export async function getConversations(): Promise<Conversation[]> {
  const res = await apiFetch(`${BASE_URL}/history?user_id=${USER_ID}`);
  if (!res.ok) throw new Error(`History failed: ${res.status}`);
  const data = await res.json();
  return data.conversations ?? [];
}

export async function getMessages(threadId: string) {
  const res = await apiFetch(`${BASE_URL}/history/${threadId}/messages`);
  if (!res.ok) throw new Error(`Messages failed: ${res.status}`);
  const data = await res.json();
  return data.messages ?? [];
}

export async function deleteConversation(threadId: string): Promise<void> {
  const res = await apiFetch(`${BASE_URL}/history/${threadId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
}

// ===== 企业知识库 (RAG) API =====
export async function getKnowledgeStats(): Promise<KnowledgeStats> {
  const res = await apiFetch(`${BASE_URL}/knowledge/stats?user_id=${USER_ID}`);
  if (!res.ok) throw new Error(`Stats failed: ${res.status}`);
  return res.json();
}

export async function getKnowledgeDocs(category?: string): Promise<KnowledgeDoc[]> {
  const params = new URLSearchParams({ user_id: USER_ID });
  if (category) params.set("category", category);
  const res = await apiFetch(`${BASE_URL}/knowledge/docs?${params.toString()}`);
  if (!res.ok) throw new Error(`List docs failed: ${res.status}`);
  const data = await res.json();
  return data.documents ?? [];
}

export async function uploadKnowledgeDoc(
  file: File,
  options: {
    category?: string;
    scope?: "shared" | "private";
    description?: string;
    overwrite?: boolean;
  } = {}
): Promise<KnowledgeUploadResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("category", options.category || "general");
  form.append("scope", options.scope || "shared");
  form.append("user_id", USER_ID);
  form.append("description", options.description || "");
  form.append("overwrite", String(Boolean(options.overwrite)));

  const res = await apiFetch(`${BASE_URL}/knowledge/upload`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    let detail = `Upload failed: ${res.status}`;
    try {
      const err = await res.json();
      if (err?.detail) detail = err.detail;
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }
  return res.json();
}

export async function getKnowledgeChunks(
  docId: string
): Promise<{ document: KnowledgeDoc; chunks: KnowledgeChunk[]; total: number }> {
  const res = await apiFetch(
    `${BASE_URL}/knowledge/docs/${docId}/chunks?user_id=${USER_ID}`
  );
  if (!res.ok) throw new Error(`Chunks failed: ${res.status}`);
  return res.json();
}

export async function deleteKnowledgeDoc(docId: string): Promise<void> {
  const res = await apiFetch(
    `${BASE_URL}/knowledge/docs/${docId}?user_id=${USER_ID}`,
    { method: "DELETE" }
  );
  if (!res.ok) throw new Error(`Delete doc failed: ${res.status}`);
}

export async function searchKnowledge(
  query: string,
  options: { top_k?: number; category?: string; doc_id?: string } = {}
): Promise<KnowledgeSearchResponse> {
  const res = await apiFetch(`${BASE_URL}/knowledge/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      top_k: options.top_k ?? 5,
      category: options.category || null,
      doc_id: options.doc_id || null,
      user_id: USER_ID,
    }),
  });
  if (!res.ok) throw new Error(`Search failed: ${res.status}`);
  return res.json();
}
