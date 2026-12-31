"""Live negative controls for the procurement-v1 profile. No tool or write actions."""
import os

import httpx

NEGATIVES = [
    "什么是采购申请的审批流程", "什么是采购申请的审批权限", "什么是采购订单的审批流程",
    "什么是采购订单的最新价格", "什么是我的采购订单", "什么是我的采购申请",
    "什么是当前安全库存", "什么是安全库存的计算公式", "什么是采购订单和采购申请的区别",
    "采购申请和采购订单分别是什么", "什么是采购订单号", "什么是采购订单行",
    "什么是采购申请单号", "什么是采购订单取消", "什么是采购提前期的单位",
    "什么是采购申请的英文缩写", "什么是采购订单的英文缩写", "什么是经济订货量的公式",
    "什么是安全库存？请补充本月数据", "什么是采购订单？只解释交货时间",
]


def check(url, token):
    with httpx.Client(base_url=url, timeout=60, trust_env=False, headers={
        "Authorization": "Bearer " + token,
        "X-Cache-Profile": "procurement-v1", "X-Cache-Policy": "semantic",
    }) as client:
        def query(q, system="只解释通用采购术语，不涉及企业制度、用户或实时数据。用中文在60字以内直接回答。"):
            result = client.post("/v1/chat/completions", json={
                "model": "deepseek-flash", "temperature": 0, "max_tokens": 192,
                "thinking": {"type": "disabled"},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": q}],
            })
            result.raise_for_status()
            return result.headers["X-Cache-Status"]

        if query("什么是采购订单") != "HIT-EXACT":
            raise RuntimeError("First prime the glossary using bench_public_cache.py")
        statuses = [query(q) for q in NEGATIVES]
        statuses.append(query("什么是采购订单", "只回答一个英文单词。"))
        print("negative controls", len(statuses), "bypassed", statuses.count("BYPASS"))
        if set(statuses) != {"BYPASS"}:
            raise RuntimeError("Negative control was cache eligible")


if __name__ == "__main__":
    check(os.environ["AG_URL"], os.environ["ERP_SESSION"])
