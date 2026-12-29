"""Closed vocabulary. Neither user text nor model-generated code enters a skill."""

SKILL = "managed/parts/replenishment/SKILL.md"
BASE = "补货分析：核对物料与库存，使用 replenishment_suggest 获取 ERP 的建议，说明依据。只读，不做业务写入。"
RULES = {
    "missing": "缺少唯一物料标识或存在多个匹配项时先澄清，不自行选择。",
    "failure": "查询失败、超时或无数据时报告未知，不能当成零或推算数量。有效零值按真实结果报告。",
    "repeat": "本轮已有有效的相同查询结果时直接复用，禁止无条件重复调用。",
    "grounding": "仅引用本轮 ERP 返回的建议和依据。存在待处理申请时说明重复采购风险，不自行修改建议数量。",
}
TOOLS = {
    "part_search",
    "part_query",
    "part_page",
    "inventory_get",
    "inventory_page",
    "inventory_warning",
    "replenishment_suggest",
    "read_skill",
}


def infer(run):
    if (
        run.get("incomplete")
        or run["status"] != "done"
        or not run["read"]
        or run["resume"]
    ):
        return
    steps = run["steps"]
    if any(state == "denied" or name == "other" for name, state in steps):
        return
    label = run.get("feedback")
    if label in RULES:
        return label
    # A tool fault alone is not evidence of an incorrect answer.
    return None


def propose(body, kind):
    rule = RULES[kind]
    if rule in body:
        raise ValueError("当前版本已包含此规则")
    return body + "\n" + rule
