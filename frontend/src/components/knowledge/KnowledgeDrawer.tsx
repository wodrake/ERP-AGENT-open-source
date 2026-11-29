"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  X,
  Upload,
  Trash2,
  Search,
  FileText,
  Layers,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Eye,
  RefreshCw,
} from "lucide-react";
import {
  KnowledgeChunk,
  KnowledgeDoc,
  KnowledgeSearchResponse,
  KnowledgeStats,
} from "@/lib/types";
import {
  deleteKnowledgeDoc,
  getKnowledgeChunks,
  getKnowledgeDocs,
  getKnowledgeStats,
  searchKnowledge,
  uploadKnowledgeDoc,
} from "@/lib/api";

const CATEGORY_LABELS: Record<string, string> = {
  policy: "采购制度",
  sop: "标准流程 SOP",
  contract: "供应商合同",
  spec: "技术规格/质检",
  manual: "选型/操作手册",
  general: "通用文档",
};

interface Props {
  open: boolean;
  onClose: () => void;
}

export default function KnowledgeDrawer({ open, onClose }: Props) {
  const [tab, setTab] = useState<"docs" | "search">("docs");
  const [stats, setStats] = useState<KnowledgeStats | null>(null);
  const [docs, setDocs] = useState<KnowledgeDoc[]>([]);
  const [filterCategory, setFilterCategory] = useState<string>("");
  const [loading, setLoading] = useState(false);

  // 上传表单状态
  const [uploadCategory, setUploadCategory] = useState("policy");
  const [uploadScope, setUploadScope] = useState<"shared" | "private">("shared");
  const [overwrite, setOverwrite] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // 切片预览状态
  const [previewDoc, setPreviewDoc] = useState<KnowledgeDoc | null>(null);
  const [previewChunks, setPreviewChunks] = useState<KnowledgeChunk[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  // 检索调试状态
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCategory, setSearchCategory] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<KnowledgeSearchResponse | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [s, list] = await Promise.all([
        getKnowledgeStats(),
        getKnowledgeDocs(filterCategory || undefined),
      ]);
      setStats(s);
      setDocs(list);
    } catch (err) {
      setNotice({
        type: "err",
        text: err instanceof Error ? err.message : "加载知识库失败，请确认后端已启动",
      });
    } finally {
      setLoading(false);
    }
  }, [filterCategory]);

  useEffect(() => {
    if (open) {
      refresh();
    }
  }, [open, refresh]);

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setNotice(null);
    let created = 0;
    let duplicated = 0;
    let replaced = 0;
    const errors: string[] = [];

    for (const file of Array.from(fileList)) {
      try {
        const res = await uploadKnowledgeDoc(file, {
          category: uploadCategory,
          scope: uploadScope,
          overwrite,
        });
        if (res.status === "created") created += 1;
        else if (res.status === "duplicate") duplicated += 1;
        else if (res.status === "replaced") replaced += 1;
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : "上传失败"}`);
      }
    }

    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = "";

    if (errors.length > 0) {
      setNotice({ type: "err", text: errors.join("；") });
    } else {
      const parts = [];
      if (created) parts.push(`新增 ${created} 份`);
      if (replaced) parts.push(`覆盖更新 ${replaced} 份`);
      if (duplicated) parts.push(`跳过重复 ${duplicated} 份`);
      setNotice({ type: "ok", text: `入库完成：${parts.join("，")}` });
    }
    await refresh();
  };

  const handleDelete = async (doc: KnowledgeDoc) => {
    if (!confirm(`确定删除文档「${doc.filename}」及其 ${doc.chunk_count} 条索引切片？`)) {
      return;
    }
    try {
      await deleteKnowledgeDoc(doc.doc_id);
      if (previewDoc?.doc_id === doc.doc_id) {
        setPreviewDoc(null);
        setPreviewChunks([]);
      }
      setNotice({ type: "ok", text: `已删除「${doc.filename}」` });
      await refresh();
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "删除失败" });
    }
  };

  const handlePreviewChunks = async (doc: KnowledgeDoc) => {
    if (previewDoc?.doc_id === doc.doc_id) {
      setPreviewDoc(null);
      setPreviewChunks([]);
      return;
    }
    setPreviewDoc(doc);
    setLoadingChunks(true);
    try {
      const data = await getKnowledgeChunks(doc.doc_id);
      setPreviewChunks(data.chunks);
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "读取切片失败" });
    } finally {
      setLoadingChunks(false);
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearching(true);
    setNotice(null);
    try {
      const res = await searchKnowledge(searchQuery.trim(), {
        top_k: 5,
        category: searchCategory || undefined,
      });
      setSearchResult(res);
    } catch (err) {
      setNotice({ type: "err", text: err instanceof Error ? err.message : "检索失败" });
    } finally {
      setSearching(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl h-full bg-white shadow-2xl flex flex-col border-l border-gray-200">
        {/* 顶栏 */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 bg-[#F9FAFB]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center">
              <BookOpen size={17} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-gray-900">企业知识库（RAG）</h2>
              <p className="text-[11px] text-gray-500">
                {stats
                  ? `${stats.document_count} 份文档 · ${stats.chunk_count} 条切片 · ${stats.embedding_model} (${stats.store_backend})`
                  : "支持 Markdown / TXT / PDF / Word 混合检索"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={refresh}
              title="刷新"
              className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200/70 transition-colors"
            >
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              onClick={onClose}
              title="关闭"
              className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200/70 transition-colors"
            >
              <X size={17} />
            </button>
          </div>
        </div>

        {/* Tab 切换 */}
        <div className="flex border-b border-gray-200 px-5 bg-white">
          <button
            onClick={() => setTab("docs")}
            className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === "docs"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-500 hover:text-gray-800"
            }`}
          >
            <FileText size={14} /> 文档管理
          </button>
          <button
            onClick={() => setTab("search")}
            className={`px-4 py-2.5 text-xs font-medium border-b-2 transition-colors flex items-center gap-1.5 ${
              tab === "search"
                ? "border-blue-600 text-blue-600"
                : "border-transparent text-gray-500 hover:text-gray-800"
            }`}
          >
            <Search size={14} /> 混合检索调试
          </button>
        </div>

        {/* 通知栏 */}
        {notice && (
          <div
            className={`mx-5 mt-3 px-3 py-2 rounded-lg text-xs flex items-center gap-2 ${
              notice.type === "ok"
                ? "bg-green-50 text-green-700 border border-green-200"
                : "bg-red-50 text-red-700 border border-red-200"
            }`}
          >
            {notice.type === "ok" ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
            <span className="flex-1">{notice.text}</span>
            <button onClick={() => setNotice(null)} className="text-current opacity-60 hover:opacity-100">
              <X size={13} />
            </button>
          </div>
        )}

        {/* 内容区 */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === "docs" ? (
            <>
              {/* 上传区域 */}
              <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="text-gray-600 font-medium">分类:</label>
                  <select
                    value={uploadCategory}
                    onChange={(e) => setUploadCategory(e.target.value)}
                    className="px-2.5 py-1 rounded-md border border-gray-300 bg-white text-gray-800"
                  >
                    {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>

                  <label className="text-gray-600 font-medium ml-2">范围:</label>
                  <select
                    value={uploadScope}
                    onChange={(e) => setUploadScope(e.target.value as "shared" | "private")}
                    className="px-2.5 py-1 rounded-md border border-gray-300 bg-white text-gray-800"
                  >
                    <option value="shared">全员共享</option>
                    <option value="private">仅自己可见</option>
                  </select>

                  <label className="ml-auto inline-flex items-center gap-1.5 text-gray-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overwrite}
                      onChange={(e) => setOverwrite(e.target.checked)}
                      className="rounded border-gray-300"
                    />
                    覆盖重复文件
                  </label>
                </div>

                <div
                  onClick={() => !uploading && fileInputRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (!uploading) handleUploadFiles(e.dataTransfer.files);
                  }}
                  className="cursor-pointer rounded-lg bg-white border border-gray-200 hover:border-blue-400 hover:bg-blue-50/30 transition-colors p-5 text-center"
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".md,.markdown,.txt,.pdf,.docx"
                    className="hidden"
                    onChange={(e) => handleUploadFiles(e.target.files)}
                  />
                  {uploading ? (
                    <div className="flex flex-col items-center gap-2 text-blue-600">
                      <Loader2 size={22} className="animate-spin" />
                      <span className="text-xs font-medium">正在解析切分并建立混合索引...</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-1.5">
                      <Upload size={20} className="text-blue-600" />
                      <p className="text-xs font-medium text-gray-800">
                        点击或拖拽文档到此处上传入库
                      </p>
                      <p className="text-[11px] text-gray-400">
                        支持 .md / .txt / .pdf / .docx（采购制度、SOP、合同条款、零部件规格书）
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* 分类筛选 */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  onClick={() => setFilterCategory("")}
                  className={`px-2.5 py-1 rounded-full text-xs transition-colors ${
                    filterCategory === ""
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                  }`}
                >
                  全部
                </button>
                {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => setFilterCategory(k)}
                    className={`px-2.5 py-1 rounded-full text-xs transition-colors ${
                      filterCategory === k
                        ? "bg-blue-600 text-white"
                        : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* 文档列表 */}
              {loading && docs.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-400 flex items-center justify-center gap-2">
                  <Loader2 size={15} className="animate-spin" /> 加载文档列表中...
                </div>
              ) : docs.length === 0 ? (
                <div className="py-12 text-center text-xs text-gray-400 border border-gray-100 rounded-xl bg-gray-50/40">
                  暂无已入库文档，请先上传制度、合同或技术手册。
                </div>
              ) : (
                <div className="space-y-2.5">
                  {docs.map((doc) => (
                    <div
                      key={doc.doc_id}
                      className="rounded-xl border border-gray-200 bg-white overflow-hidden"
                    >
                      <div className="p-3.5 flex items-start gap-3">
                        <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                          <FileText size={17} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-gray-900 truncate">
                              {doc.filename}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-gray-100 text-[10px] text-gray-600 shrink-0">
                              {CATEGORY_LABELS[doc.category] || doc.category}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-[10px] text-blue-600 shrink-0">
                              {doc.scope === "shared" ? "共享" : "私有"}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-400">
                            <span className="inline-flex items-center gap-1">
                              <Layers size={11} /> {doc.chunk_count} 切片
                            </span>
                            <span>{(doc.file_size / 1024).toFixed(1)} KB</span>
                            <span>索引: {doc.embedding_mode}</span>
                            <span>{doc.updated_at}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => handlePreviewChunks(doc)}
                            title="预览切片"
                            className={`p-1.5 rounded-lg text-xs transition-colors ${
                              previewDoc?.doc_id === doc.doc_id
                                ? "bg-blue-100 text-blue-700"
                                : "text-gray-500 hover:bg-gray-100"
                            }`}
                          >
                            <Eye size={14} />
                          </button>
                          <button
                            onClick={() => handleDelete(doc)}
                            title="删除文档"
                            className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>

                      {/* 展开的切片预览 */}
                      {previewDoc?.doc_id === doc.doc_id && (
                        <div className="border-t border-gray-100 bg-gray-50/70 p-3 space-y-2 max-h-72 overflow-y-auto">
                          {loadingChunks ? (
                            <div className="text-xs text-gray-400 flex items-center gap-1.5">
                              <Loader2 size={13} className="animate-spin" /> 加载切片中...
                            </div>
                          ) : (
                            previewChunks.map((chunk) => (
                              <div
                                key={chunk.chunk_id}
                                className="p-2.5 rounded-lg bg-white border border-gray-200 text-xs"
                              >
                                <div className="flex items-center justify-between text-[11px] text-gray-500 mb-1">
                                  <span className="font-medium text-blue-700">
                                    Chunk #{chunk.chunk_index}
                                    {chunk.section_path ? ` · §${chunk.section_path}` : ""}
                                    {chunk.page ? ` · p.${chunk.page}` : ""}
                                  </span>
                                  <span>{chunk.char_count} 字</span>
                                </div>
                                <p className="text-gray-700 whitespace-pre-wrap leading-relaxed">
                                  {chunk.content}
                                </p>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            /* 检索调试 Tab */
            <div className="space-y-4">
              <form onSubmit={handleSearch} className="space-y-2.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="输入测试问题或零件型号，例如：超过 5 万元采购需要谁审批？"
                    className="flex-1 px-3 py-2 text-xs border border-gray-300 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                  <select
                    value={searchCategory}
                    onChange={(e) => setSearchCategory(e.target.value)}
                    className="px-2.5 py-2 text-xs border border-gray-300 rounded-lg bg-white"
                  >
                    <option value="">全部分类</option>
                    {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={searching || !searchQuery.trim()}
                    className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {searching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                    检索
                  </button>
                </div>
              </form>

              {searchResult && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 bg-gray-50 px-3 py-2 rounded-lg border border-gray-100">
                    <span>模式: <strong className="text-gray-800">{searchResult.meta.mode}</strong></span>
                    <span>·</span>
                    <span>命中: <strong className="text-gray-800">{searchResult.meta.hit_count}</strong> / {searchResult.meta.total_candidates} 切片</span>
                    <span>·</span>
                    <span>耗时: <strong className="text-gray-800">{searchResult.meta.latency_ms} ms</strong></span>
                  </div>

                  {searchResult.hits.length === 0 ? (
                    <div className="py-10 text-center text-xs text-gray-400">
                      未命中相关切片，请尝试调整关键词或先上传文档。
                    </div>
                  ) : (
                    searchResult.hits.map((hit) => (
                      <div
                        key={hit.chunk_id}
                        className="p-3.5 rounded-xl border border-gray-200 bg-white space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-blue-700">
                            {hit.citation}
                          </span>
                          <div className="flex items-center gap-1.5 text-[10px]">
                            <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                              RRF {hit.score.toFixed(4)}
                            </span>
                            {hit.vector_score != null && (
                              <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700">
                                Vec {hit.vector_score.toFixed(3)}
                              </span>
                            )}
                            {hit.bm25_score != null && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">
                                BM25 {hit.bm25_score.toFixed(2)}
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-xs text-gray-700 whitespace-pre-wrap leading-relaxed">
                          {hit.content}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
