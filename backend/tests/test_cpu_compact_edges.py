"""Negative paths for bounded CPU responses. No network requests."""

import asyncio
import json

import httpx
import pytest
from test_cpu_compact import ROOT, T, cfg, data, fake, sample

from app.errors import ApiError
from app.providers.chat_completions import ChatCompletionsProvider
from app.providers.plan import RealPlanProvider
from app.services.templates import FIELD_KEYS, load_templates


def test_body_facts_survive_and_ids_are_unique():
    text = data()
    items = ["主讲人：张三。", "报名费20元。", "电话13812345678。"]
    text["rawText"] = text["rawText"].split("正文：")[0] + "正文：" + "".join(items)
    outline = {"outline": [{"title": x[:-1], "body": x} for x in items]}

    def handler(req):
        schema = json.loads(req.content)["response_format"]["json_schema"]["schema"]
        assert schema["$defs"]["OutlinePage"]["properties"]["body"]["enum"] == items
        return fake(outline)

    client = RealPlanProvider(httpx.MockTransport(handler))
    result = asyncio.run(client.generate(text, cfg()))
    facts = result["plan"]["facts"]
    assert len(set(f["id"] for f in facts)) == len(facts)
    assert {("person", "张三"), ("amount", "20元"), ("contact", "13812345678")} <= {
        (f["kind"], f["value"]) for f in facts
    }
    assert [p["body"] for p in result["plan"]["pages"]] == items


@pytest.mark.parametrize(
    ("raw", "heading"),
    [
        ("介绍书目", "增加现场抽奖活动"),
        ("活动不向学生收费", "收费"),
        ("无需缴费", "缴费"),
        ("介绍书目", "园艺体验课"),
    ],
)
def test_claims_or_reversed_meaning_rejected(raw, heading):
    d = data()
    d["rawText"] = d["rawText"].replace("介绍书目", raw)
    ans = sample()
    ans["outline"][0] = {"title": heading, "body": raw + "。"}
    p = RealPlanProvider(httpx.MockTransport(lambda req: fake(ans)))
    with pytest.raises(ApiError) as e:
        asyncio.run(p.generate(d, cfg()))
    assert e.value.code == "PLAN_GENERATION_FAILED"


@pytest.mark.parametrize("field", ["title", "body"])
def test_vendor_ignoring_source_constraints_fails(field):
    docs = load_templates(ROOT / "templates")
    template = next(t for t in docs if t["id"] == T)
    task = {
        "rawText": data()["rawText"],
        "fields": dict.fromkeys(FIELD_KEYS, ""),
        "scenario": "poster",
        "style": "fresh",
        "userEditedFields": [],
    }

    def respond(req):
        o = json.loads(req.content)
        props = o["response_format"]["json_schema"]["schema"]["$defs"]["Fields"]["properties"]
        locked = {k: s["enum"][0] for k, s in props.items() if "enum" in s}
        assert field in locked
        fields = dict.fromkeys(FIELD_KEYS, "")
        fields.update(locked)
        fields[field] = "另一个主题" if field == "title" else "介绍书目。"
        return fake(
            {
                "intentType": "event",
                "summary": "阅读",
                "recommendedTemplateIds": [T],
                "fields": fields,
                "missingFields": [],
                "questions": [],
                "facts": [],
                "warnings": [],
            }
        )

    client = ChatCompletionsProvider(httpx.MockTransport(respond))
    with pytest.raises(ApiError) as exc:
        asyncio.run(client.analyze(task, docs, template, cfg()))
    assert exc.value.code == "MODEL_OUTPUT_INVALID"
