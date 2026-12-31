"""Only context-free glossary requests can leave the normal tool-enabled graph."""
import os
import re

import httpx

from . import gateway

PROMPT = "只解释通用采购术语，不涉及企业制度、用户或实时数据。用中文在60字以内直接回答。"
_TERM = r"(?:采购申请|采购订单|安全库存|再订货点|采购提前期|经济订货量)"
_DEFINITION = re.compile(rf"(?:请问)?(?:什么是{_TERM}|{_TERM}是什么)[？?]?")
_ABBR = re.compile(r"(?:采购申请|采购订单)的英文缩写是什么[？?]?")


def choose(text, *, first_turn):
    if first_turn:
        if _DEFINITION.fullmatch(text):
            return "semantic"
        if _ABBR.fullmatch(text):
            return "exact"
    return "bypass"


async def answer(text, *, agent, config):
    policy = choose(text, first_turn=True)
    if policy == "bypass" or not gateway.enabled() or os.getenv("AG_PUBLIC_FAQ", "1") == "0":
        return None
    state = await agent.aget_state(config)
    if state.values or state.next:
        return None
    from .config import LLM_MODEL

    body = {
        "model": LLM_MODEL, "temperature": 0, "max_tokens": 192,
        "thinking": {"type": "disabled"},
        "messages": [{"role": "system", "content": PROMPT}, {"role": "user", "content": text}],
    }
    async with httpx.AsyncClient(timeout=60, trust_env=False) as client:
        request = client.build_request("POST", os.environ["AG_URL"].rstrip("/") + "/v1/chat/completions",
                                       json=body)
        gateway.attach(request)
        # Only this isolated request may override the default bypass.
        if os.getenv("AG_FAQ_CACHE", "1") == "1":
            del request.headers["X-Cache-Control"]
        request.headers["X-Cache-Profile"] = "procurement-v1"
        request.headers["X-Cache-Policy"] = policy
        response = await client.send(request)
        response.raise_for_status()
        choice = response.json()["choices"][0]
        content = choice["message"]["content"]
        if choice["finish_reason"] != "stop" or not isinstance(content, str) or not content.strip():
            raise ValueError("Incomplete glossary response")
        return content, policy, response.headers.get("X-Cache-Status", "BYPASS")
