"""多格式文档解析器：支持 Markdown (.md/.markdown)、纯文本 (.txt)、PDF (.pdf)、Word (.docx)。"""
from __future__ import annotations

import io
import re
from pathlib import Path
from typing import List

from .models import ParsedSection

SUPPORTED_EXTENSIONS = {".md", ".markdown", ".txt", ".pdf", ".docx"}

_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_FENCE_RE = re.compile(r"^\s*(```|~~~)")


def is_supported_filename(filename: str) -> bool:
    return Path(filename).suffix.lower() in SUPPORTED_EXTENSIONS


def decode_text_bytes(data: bytes) -> str:
    """自动兼容 UTF-8 / UTF-8-BOM / GB18030 中文编码。"""
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "gbk"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _clean_text(text: str) -> str:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def parse_markdown(text: str) -> List[ParsedSection]:
    """按标题层级切分 Markdown，保留每个段落对应的标题面包屑（H1 > H2 > H3）。"""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    heading_stack: list[tuple[int, str]] = []
    buffer: list[str] = []
    sections: list[ParsedSection] = []
    in_code_block = False

    def flush() -> None:
        content = _clean_text("\n".join(buffer))
        buffer.clear()
        if not content:
            return
        section_path = " > ".join(title for _, title in heading_stack)
        sections.append(ParsedSection(content=content, section_path=section_path))

    for line in lines:
        if _FENCE_RE.match(line):
            in_code_block = not in_code_block
            buffer.append(line)
            continue

        if not in_code_block:
            match = _HEADING_RE.match(line)
            if match:
                flush()
                level = len(match.group(1))
                title = match.group(2).strip()
                while heading_stack and heading_stack[-1][0] >= level:
                    heading_stack.pop()
                if title:
                    heading_stack.append((level, title))
                continue

        buffer.append(line)

    flush()
    if not sections and text.strip():
        sections.append(ParsedSection(content=_clean_text(text)))
    return sections


def parse_txt(text: str) -> List[ParsedSection]:
    cleaned = _clean_text(text)
    if not cleaned:
        return []
    return [ParsedSection(content=cleaned)]


def parse_pdf(data: bytes) -> List[ParsedSection]:
    """逐页解析 PDF，保留页码元数据。"""
    try:
        from pypdf import PdfReader
    except ImportError as exc:
        raise RuntimeError(
            "解析 PDF 需要安装 pypdf：pip install pypdf"
        ) from exc

    reader = PdfReader(io.BytesIO(data))
    sections: list[ParsedSection] = []
    for idx, page in enumerate(reader.pages):
        raw_text = page.extract_text() or ""
        cleaned = _clean_text(raw_text)
        if not cleaned:
            continue
        sections.append(
            ParsedSection(
                content=cleaned,
                section_path=f"第 {idx + 1} 页",
                page=idx + 1,
            )
        )
    return sections


def _table_to_markdown(table) -> str:
    rows: list[list[str]] = []
    for row in table.rows:
        cells = [
            re.sub(r"\s+", " ", (cell.text or "").strip()).replace("|", "\\|")
            for cell in row.cells
        ]
        if any(cells):
            rows.append(cells)
    if not rows:
        return ""
    col_count = max(len(r) for r in rows)
    normalized = [r + [""] * (col_count - len(r)) for r in rows]
    header = "| " + " | ".join(normalized[0]) + " |"
    sep = "| " + " | ".join(["---"] * col_count) + " |"
    body = ["| " + " | ".join(r) + " |" for r in normalized[1:]]
    return "\n".join([header, sep, *body])


def parse_docx(data: bytes) -> List[ParsedSection]:
    """按正文顺序解析 Word (.docx)，保留标题层级并将表格转为 Markdown 表格。"""
    try:
        from docx import Document
        from docx.oxml.table import CT_Tbl
        from docx.oxml.text.paragraph import CT_P
        from docx.table import Table
        from docx.text.paragraph import Paragraph
    except ImportError as exc:
        raise RuntimeError(
            "解析 Word 文档需要安装 python-docx：pip install python-docx"
        ) from exc

    doc = Document(io.BytesIO(data))
    heading_stack: list[tuple[int, str]] = []
    buffer: list[str] = []
    sections: list[ParsedSection] = []

    def flush() -> None:
        content = _clean_text("\n\n".join(buffer))
        buffer.clear()
        if not content:
            return
        section_path = " > ".join(title for _, title in heading_stack)
        sections.append(ParsedSection(content=content, section_path=section_path))

    for child in doc.element.body.iterchildren():
        if isinstance(child, CT_P):
            para = Paragraph(child, doc)
            text = (para.text or "").strip()
            if not text:
                continue
            style_name = (para.style.name or "") if para.style else ""
            heading_match = re.match(r"^(?:Heading|标题)\s*(\d+)$", style_name, re.IGNORECASE)
            if heading_match:
                flush()
                level = int(heading_match.group(1))
                while heading_stack and heading_stack[-1][0] >= level:
                    heading_stack.pop()
                heading_stack.append((level, text))
            else:
                buffer.append(text)
        elif isinstance(child, CT_Tbl):
            md_table = _table_to_markdown(Table(child, doc))
            if md_table:
                buffer.append(md_table)

    flush()
    return sections


def load_document_bytes(data: bytes, filename: str) -> List[ParsedSection]:
    """统一入口：按扩展名解析文档字节流。"""
    ext = Path(filename).suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(
            f"不支持的文件格式 '{ext}'，当前支持: {', '.join(sorted(SUPPORTED_EXTENSIONS))}"
        )
    if ext in {".md", ".markdown"}:
        return parse_markdown(decode_text_bytes(data))
    if ext == ".txt":
        return parse_txt(decode_text_bytes(data))
    if ext == ".pdf":
        return parse_pdf(data)
    if ext == ".docx":
        return parse_docx(data)
    raise ValueError(f"不支持的文件格式: {ext}")


def load_document_file(path: str | Path) -> List[ParsedSection]:
    file_path = Path(path)
    return load_document_bytes(file_path.read_bytes(), file_path.name)
