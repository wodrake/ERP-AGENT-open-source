"""结构感知文本切分器（兼顾中英文段落、表格与句子边界）。"""
from __future__ import annotations

import re
from typing import List, Sequence

from .models import ChunkRecord, ParsedSection

_SENTENCE_SPLIT_RE = re.compile(r"(?<=[。！？；!?\.])\s+|\n+")


class StructureAwareChunker:
    """将解析后的逻辑章节切分为带滑窗重叠的 ChunkRecord。"""

    def __init__(
        self,
        chunk_size: int = 600,
        chunk_overlap: int = 100,
        min_chunk_size: int = 20,
    ):
        self.chunk_size = max(100, int(chunk_size))
        self.chunk_overlap = max(0, min(int(chunk_overlap), self.chunk_size // 2))
        self.min_chunk_size = max(1, int(min_chunk_size))

    def split_text(self, text: str) -> List[str]:
        cleaned = (text or "").strip()
        if not cleaned:
            return []
        if len(cleaned) <= self.chunk_size:
            return [cleaned]

        paragraphs = [p.strip() for p in re.split(r"\n{2,}", cleaned) if p.strip()]
        units: list[str] = []
        for para in paragraphs:
            if len(para) <= self.chunk_size:
                units.append(para)
            else:
                units.extend(self._split_large_paragraph(para))

        chunks: list[str] = []
        current = ""

        for unit in units:
            sep = "\n\n" if current else ""
            if current and len(current) + len(sep) + len(unit) > self.chunk_size:
                chunks.append(current.strip())
                overlap_text = self._extract_overlap(current)
                if overlap_text and len(overlap_text) + 1 + len(unit) <= self.chunk_size:
                    current = f"{overlap_text}\n{unit}"
                else:
                    current = unit
            else:
                current = f"{current}{sep}{unit}" if current else unit

        if current.strip():
            chunks.append(current.strip())

        # 若最后一块过短且有前一块，合并避免碎片
        if len(chunks) >= 2 and len(chunks[-1]) < self.min_chunk_size:
            if len(chunks[-2]) + 2 + len(chunks[-1]) <= int(self.chunk_size * 1.3):
                chunks[-2] = f"{chunks[-2]}\n\n{chunks[-1]}"
                chunks.pop()

        return chunks

    def _split_large_paragraph(self, para: str) -> List[str]:
        parts = [s.strip() for s in _SENTENCE_SPLIT_RE.split(para) if s.strip()]
        if len(parts) <= 1:
            return self._hard_slice(para)

        out: list[str] = []
        buf = ""
        for part in parts:
            if len(part) > self.chunk_size:
                if buf:
                    out.append(buf)
                    buf = ""
                out.extend(self._hard_slice(part))
                continue
            sep = "\n" if buf else ""
            if buf and len(buf) + len(sep) + len(part) > self.chunk_size:
                out.append(buf)
                buf = part
            else:
                buf = f"{buf}{sep}{part}" if buf else part
        if buf:
            out.append(buf)
        return out

    def _hard_slice(self, text: str) -> List[str]:
        step = max(1, self.chunk_size - self.chunk_overlap)
        slices: list[str] = []
        start = 0
        n = len(text)
        while start < n:
            end = min(n, start + self.chunk_size)
            piece = text[start:end].strip()
            if piece:
                slices.append(piece)
            if end >= n:
                break
            start += step
        return slices

    def _extract_overlap(self, text: str) -> str:
        if self.chunk_overlap <= 0 or not text:
            return ""
        tail = text[-self.chunk_overlap :].strip()
        return tail

    def chunk_sections(
        self,
        sections: Sequence[ParsedSection],
        *,
        doc_id: str,
        filename: str,
        category: str = "general",
        scope: str = "shared",
        owner_id: str = "default_user",
    ) -> List[ChunkRecord]:
        records: list[ChunkRecord] = []
        chunk_index = 0

        for section in sections:
            pieces = self.split_text(section.content)
            for piece in pieces:
                records.append(
                    ChunkRecord(
                        chunk_id=f"{doc_id}::chunk_{chunk_index:04d}",
                        doc_id=doc_id,
                        chunk_index=chunk_index,
                        content=piece,
                        filename=filename,
                        section_path=section.section_path,
                        page=section.page,
                        category=category,
                        scope=scope,
                        owner_id=owner_id,
                        char_count=len(piece),
                        metadata=dict(section.metadata),
                    )
                )
                chunk_index += 1

        return records
