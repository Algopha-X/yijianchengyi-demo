"""Synthetic checks only. Do not connect to Ollama during pytest."""

import asyncio
import copy
import json
from pathlib import Path

import httpx
import pytest

from app.config import Settings
from app.errors import ApiError
from app.providers.chat_completions import ChatCompletionsProvider
from app.providers.plan import (
    PlanInput,
    RealPlanProvider,
    _outline_source,
)
from app.services.templates import FIELD_KEYS, load_templates

ROOT = Path(__file__).resolve().parents[2]
MODEL = "qwen3.5:2b-q4_K_M"
T = "poster-fresh-v2"


def cfg(enabled=True):
    return Settings(
        _env_file=None,
        app_env="test",
        llm_mode="real",
        llm_api_key="local",
        llm_model=MODEL,
        llm_cpu_compact=enabled,
        llm_local_structured=True,
        llm_base_url="http://127.0.0.1:11434/v1",
        llm_max_retries=0,
    )


def data():
    return {
        "rawText": "标题：阅读沙龙。时间：2027年3月12日14:00。地点：图书馆。主办方：阅读社。正文：介绍书目。交流体会。分享收获。",
        "scenario": "poster",
        "style": "fresh",
        "pageCount": 3,
        "candidateTemplates": [
            {
                "id": T,
                "scenario": "poster",
                "style": "fresh",
                "titleMaxChars": 50,
                "bodyMaxChars": 150,
            }
        ],
        "outline": [],
    }


def sample():
    return {
        "outline": [
            {"title": word, "body": word + "。"} for word in ["介绍书目", "交流体会", "分享收获"]
        ]
    }


def fake(payload):
    return httpx.Response(
        200,
        json={
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": {"content": json.dumps(payload, ensure_ascii=False)},
                }
            ]
        },
    )


def test_compact_model_must_return_all_pages_in_source_order():
    sample_data = data()
    before = copy.deepcopy(sample_data)
    calls = []

    def handler(r):
        obj = json.loads(r.content)
        calls.append(obj["response_format"]["json_schema"]["name"])
        assert obj["reasoning_effort"] == "none"
        return fake(sample())

    p = RealPlanProvider(httpx.MockTransport(handler))
    value = asyncio.run(p.generate(sample_data, cfg()))
    assert sample_data == before and calls == ["outline"]
    assert not value["missing"] and value["plan"]["title"] == "阅读沙龙"
    assert {x["value"] for x in value["plan"]["facts"]} >= {
        "2027年3月12日14:00",
        "图书馆",
        "阅读社",
    }
    assert all(x["templateId"] == T for x in value["plan"]["pages"])
    assert [x["kind"] for x in value["plan"]["pages"]] == ["cover", "content", "closing"]
    assert "逐页大纲" in value["plan"]["warnings"][0]


@pytest.mark.parametrize(
    "edit", ["wrong_order", "omitted", "extra_key", "changed", "html", "added_money", "blank"]
)
def test_reject_untrusted_output(edit):
    a = sample()
    items = a["outline"]
    if edit == "wrong_order":
        items.reverse()
    if edit == "omitted":
        items.pop()
    if edit == "extra_key":
        items[0]["extra"] = "oops"
    if edit == "changed":
        items[0]["body"] = "介绍其他内容"
    if edit == "html":
        items[0]["title"] = "<script>"
    if edit == "added_money":
        items[0]["title"] = "报名费100元"
    if edit == "blank":
        items[0]["title"] = " "
    provider = RealPlanProvider(httpx.MockTransport(lambda r: fake(a)))
    with pytest.raises(ApiError) as e:
        asyncio.run(provider.generate(data(), cfg()))
    assert e.value.code == "PLAN_GENERATION_FAILED"


@pytest.mark.parametrize(
    "change", ["count", "templates", "manual", "conflict", "raw", "length", "title"]
)
def test_other_inputs_still_require_the_original_provider(change):
    d = data()
    if change == "count":
        d["pageCount"] = 4
    if change == "templates":
        d["candidateTemplates"].append(dict(d["candidateTemplates"][0], id="other"))
    if change == "manual":
        d["outline"] = [{"title": "甲", "body": ""}] * 3
    if change == "conflict":
        d["rawText"] = "地点：教学楼。" + d["rawText"]
    if change == "raw":
        d["rawText"] = "其他非标签要求。" + d["rawText"]
    if change == "length":
        d["rawText"] += "甲" * 155
    if change == "title":
        d["rawText"] = d["rawText"].replace("标题：阅读沙龙。", "")
    assert _outline_source(PlanInput.model_validate(d, strict=True)) is None


def test_no_default_opt_in(monkeypatch):
    monkeypatch.delenv("LLM_CPU_COMPACT", raising=False)
    assert not Settings(_env_file=None).llm_cpu_compact
    calls = []

    def handler(r):
        calls.append(json.loads(r.content)["response_format"]["json_schema"]["name"])
        return fake(sample())

    with pytest.raises(ApiError):
        asyncio.run(RealPlanProvider(httpx.MockTransport(handler)).generate(data(), cfg(False)))
    assert calls == ["plan_result"]


def test_compaction_is_restricted_and_checks_original_fields():
    raw = data()["rawText"]
    templates = load_templates(ROOT / "templates")
    selected = next(x for x in templates if x["id"] == T)
    task = {
        "rawText": raw,
        "fields": dict.fromkeys(FIELD_KEYS, ""),
        "scenario": "poster",
        "style": "fresh",
        "userEditedFields": [],
    }
    calls = []

    def handler(req):
        obj = json.loads(req.content)
        calls.append(json.loads(obj["messages"][1]["content"]))
        return fake(
            {
                "intentType": "event",
                "summary": "阅读",
                "recommendedTemplateIds": [T],
                "fields": {
                    "title": "阅读沙龙",
                    "subtitle": "",
                    "body": "介绍书目。交流体会。分享收获。",
                    "time": "2028年3月12日14:00",
                    "location": "图书馆",
                    "organizer": "阅读社",
                },
                "missingFields": [],
                "questions": [],
                "facts": [],
                "warnings": [],
            }
        )

    provider = ChatCompletionsProvider(httpx.MockTransport(handler))
    for settings, edited in [
        (cfg(), []),
        (cfg(False), []),
        (cfg(), ["body"]),
        (cfg().model_copy(update={"llm_model": "other"}), []),
    ]:
        with pytest.raises(ApiError):
            asyncio.run(
                provider.analyze(dict(task, userEditedFields=edited), templates, selected, settings)
            )
    assert all(c["rawText"] == raw for c in calls)
    assert calls[0]["selectedTemplate"] == {"id": T}
    assert all("fields" in c["selectedTemplate"] for c in calls[1:])
    assert calls[0]["fields"]["time"] == "2027年3月12日14:00"
    assert len(json.dumps(calls[0])) < len(json.dumps(calls[1])) * 0.65
