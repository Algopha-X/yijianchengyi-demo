"""Opt-in local 2B checks with isolated data; never run in default test suite."""

import hashlib
import json
import os
import re
import tempfile
import time
from pathlib import Path
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

BASE_SHA = "a2fd014ae436cf5c33e0e86118d49f77b6b9b469"
MODEL = "qwen3.5:2b-q4_K_M"
ROOT = Path(__file__).resolve().parents[1]
TRACKED = [
    "backend/app/providers/plan.py",
    "backend/app/providers/chat_completions.py",
    "scripts/verify_2b_real.py",
]


def metadata():
    return {
        "baseSha": BASE_SHA,
        "testedCommit": os.environ.get("YCY_TESTED_SHA", "未提供；以 sourceSha256 核对"),
        "sourceSha256": {
            path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in TRACKED
        },
        "model": MODEL,
        "fallback": False,
    }


COMPLETE = "标题：校园科学讲座。时间：2027年3月12日14:00。地点：图书馆报告厅。主办方：校园科学社。正文：介绍讲座背景，分享科学阅读方法，展示校园实践，讨论学习问题，邀请同学交流，说明参与方式并感谢大家。"
MISSING = COMPLETE.replace("时间：2027年3月12日14:00。", "")
FACTS = "标题：校园讲座。时间：2027年3月12日14:00。地点：图书馆报告厅。主办方：校园科学社。正文：主讲人：张三。报名费：20元。电话：13812345678。"
EXTRA = "标题：校园读书分享会。时间：2027年4月16日15:00。地点：图书馆二楼。主办方：阅读社。正文：说明活动背景，介绍推荐书目，分享阅读体会，讨论阅读方法，邀请同学交流，总结活动并感谢参与。"


def config(directory, url):
    return Settings(
        _env_file=None,
        app_env="test",
        llm_mode="real",
        llm_fallback_to_mock=False,
        llm_local_structured=True,
        llm_local_disable_thinking=True,
        llm_base_url=url,
        llm_api_key="ollama",
        llm_model=MODEL,
        llm_local_timeout_seconds=180,
        llm_max_retries=0,
        llm_plan_timeout_seconds=420,
        llm_plan_max_retries=0,
        llm_plan_max_tokens=2048,
        data_dir=directory / "data",
        database_path=directory / "app.db",
    )


def job_wait(client, job):
    deadline = time.monotonic() + 200
    while time.monotonic() < deadline:
        r = client.get("/api/jobs/" + job["id"])
        r.raise_for_status()
        job = r.json()
        if job["status"] not in ("queued", "running"):
            return job
        time.sleep(1)
    raise RuntimeError("分析任务等待超时")


def task_case(client, raw, template):
    r = client.post(
        "/api/tasks",
        json={"scenario": "poster", "style": "fresh", "rawText": raw, "assetIds": []},
    )
    r.raise_for_status()
    task = r.json()
    if template:
        r = client.patch(
            "/api/tasks/" + task["id"],
            json={"expectedRevision": task["revision"], "templateId": template},
        )
        r.raise_for_status()
        task = r.json()
    r = client.post(
        "/api/tasks/" + task["id"] + "/analyze",
        json={"expectedRevision": task["revision"]},
        headers={"Idempotency-Key": str(uuid4())},
    )
    r.raise_for_status()
    job = job_wait(client, r.json())
    final = client.get("/api/tasks/" + task["id"])
    final.raise_for_status()
    return {"job": job, "task": final.json()}


def plan_case(client, raw):
    r = client.post(
        "/api/v2/plans",
        json={"rawText": raw, "scenario": "poster", "style": "fresh", "pageCount": 6},
    )
    r.raise_for_status()
    plan = r.json()
    r = client.post(
        "/api/v2/plans/" + plan["id"] + "/generate",
        json={"expectedRevision": plan["revision"]},
    )
    return {"http": r.status_code, "response": r.json()}


def capacity_case(client):
    response = client.post(
        "/api/tasks",
        json={
            "scenario": "poster",
            "style": "fresh",
            "rawText": COMPLETE,
            "assetIds": [],
        },
    )
    response.raise_for_status()
    task = response.json()
    fields = {**task["fields"], "body": "测" * 161}
    response = client.patch(
        "/api/tasks/" + task["id"],
        json={
            "expectedRevision": task["revision"],
            "templateId": "poster-fresh-v1",
            "fields": fields,
        },
    )
    response.raise_for_status()
    task = response.json()
    response = client.post(
        "/api/tasks/" + task["id"] + "/analyze",
        json={"expectedRevision": task["revision"]},
        headers={"Idempotency-Key": str(uuid4())},
    )
    response.raise_for_status()
    job = job_wait(client, response.json())
    final = client.get("/api/tasks/" + task["id"])
    final.raise_for_status()
    return {"job": job, "task": final.json()}


def issues_for(name, data):
    issues = []
    if name.startswith("single_"):
        job, task = data["job"], data["task"]
        if job["status"] != "succeeded" or task.get("analysisMode") != "real":
            return ["真实分析未成功"]
        analysis = task["analysis"]
        if "回顾" in analysis.get("summary", "") and "回顾" not in task["rawText"]:
            issues.append("摘要无依据地称为回顾")
        if name == "single_missing":
            if "time" not in analysis["missingFields"]:
                issues.append("缺少时间追问")
        else:
            for field, value in {
                "time": "2027年3月12日14:00",
                "location": "图书馆报告厅",
                "organizer": "校园科学社",
            }.items():
                if task["fields"][field] != value:
                    issues.append(field + "未准确保留")
        if name == "single_complete_selected" and task.get("templateId") != "poster-fresh-v1":
            issues.append("指定模板不一致")
        if name == "single_facts":
            shown = json.dumps(
                {"fields": task["fields"], "facts": analysis["facts"]},
                ensure_ascii=False,
            )
            for fact in ("张三", "20元", "13812345678"):
                if fact not in shown:
                    issues.append("关键事实遗漏：" + fact)
    else:
        response = data["response"]
        if data["http"] != 200 or response.get("analysisMode") != "real":
            return ["真实规划未成功"]
        if len(response["plan"]["pages"]) != 6:
            issues.append("页数不为6")
        pages = response["plan"]["pages"]
        if len({page["templateId"] for page in pages}) != 1:
            issues.append("整套模板不一致")
        fact_values = {fact["value"] for fact in response["plan"]["facts"]}
        expected_facts = (
            ("图书馆二楼", "阅读社")
            if name == "plan_complete_extra"
            else ("图书馆报告厅", "校园科学社")
        )
        for value in expected_facts:
            if value not in fact_values:
                issues.append("关键事实遗漏：" + value)
        if name == "plan_complete_6" and "2027年3月12日14:00" not in fact_values:
            issues.append("关键事实遗漏：时间")
        if name == "plan_complete_extra" and "2027年4月16日15:00" not in fact_values:
            issues.append("关键事实遗漏：时间")
        source_body = response["rawText"].split("正文：", 1)[-1]
        fragments = [
            part.strip() for part in re.split(r"[，,。；;！？!?\n]+", source_body) if part.strip()
        ]
        for fragment in fragments:
            if not any(fragment in page["body"] for page in pages):
                issues.append("正文遗漏原文片段：" + fragment)
        content_bodies = [
            p["body"].strip() for p in response["plan"]["pages"] if p["kind"] == "content"
        ]
        if len(content_bodies) > 1 and len(set(content_bodies)) == 1:
            issues.append("正文页面内容完全重复")
        if any(
            question["field"] not in response.get("missing", [])
            for question in response.get("questions", [])
        ):
            issues.append("追问与缺失字段不一致")
        if name in ("plan_complete_6", "plan_complete_extra") and response.get("missing"):
            issues.append("完整资料被错误标为缺失")
        if name == "plan_missing_6" and response.get("missing") != ["time"]:
            issues.append("缺失项不是仅时间")
    return issues


def run():
    output = Path(os.environ["YCY_2B_OUTPUT_DIR"])
    output.mkdir(parents=True, exist_ok=True)
    if (output / "results.json").exists():
        raise SystemExit("结果文件已存在，请使用新的 YCY_2B_OUTPUT_DIR")
    run_dir = Path(tempfile.mkdtemp(prefix="ycy-2b-", dir=output))
    records = []
    with TestClient(
        create_app(
            config(run_dir, os.environ.get("YCY_OLLAMA_BASE_URL", "http://127.0.0.1:11434/v1"))
        )
    ) as client:
        client.post("/api/session").raise_for_status()
        cases = [
            ("single_complete_default", lambda: task_case(client, COMPLETE, None)),
            (
                "single_complete_selected",
                lambda: task_case(client, COMPLETE, "poster-fresh-v1"),
            ),
            ("single_missing", lambda: task_case(client, MISSING, "poster-fresh-v1")),
            ("single_facts", lambda: task_case(client, FACTS, "poster-fresh-v1")),
            ("plan_complete_6", lambda: plan_case(client, COMPLETE)),
            ("plan_missing_6", lambda: plan_case(client, MISSING)),
            ("plan_complete_extra", lambda: plan_case(client, EXTRA)),
        ]
        for name, func in cases:
            start = time.monotonic()
            try:
                data = func()
                record = {
                    "case": name,
                    "seconds": round(time.monotonic() - start, 2),
                    "data": data,
                    "issues": issues_for(name, data),
                }
            except (httpx.HTTPError, RuntimeError, ValueError, KeyError) as exc:
                record = {
                    "case": name,
                    "seconds": round(time.monotonic() - start, 2),
                    "exception": type(exc).__name__,
                    "message": str(exc),
                }
            records.append(record)
            (output / "results.json").write_text(
                json.dumps(
                    {
                        **metadata(),
                        "records": records,
                    },
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf8",
            )
            print(
                json.dumps(
                    {
                        "case": name,
                        "seconds": record["seconds"],
                        "jobStatus": record.get("data", {}).get("job", {}).get("status"),
                        "http": record.get("data", {}).get("http"),
                        "exception": record.get("exception"),
                    },
                    ensure_ascii=False,
                ),
                flush=True,
            )
        r = client.post(
            "/api/tasks",
            json={
                "scenario": "poster",
                "style": "fresh",
                "rawText": "字" * 10001,
                "assetIds": [],
            },
        )
        records.append(
            {
                "case": "overlong_input",
                "http": r.status_code,
                "response": r.json(),
                "issues": [] if r.status_code == 422 else ["超长原文未拒绝"],
            }
        )
        overflow = capacity_case(client)
        code = (overflow["job"].get("error") or {}).get("code")
        records.append(
            {
                "case": "template_capacity",
                "data": overflow,
                "issues": []
                if code == "TEXT_OVERFLOW" and overflow["task"]["fields"]["body"] == "测" * 161
                else ["超长未明确拒绝或原文丢失"],
            }
        )
        (output / "results.json").write_text(
            json.dumps(
                {
                    **metadata(),
                    "records": records,
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf8",
        )
    failure_dir = Path(tempfile.mkdtemp(prefix="ycy-2b-failure-", dir=output))
    with TestClient(create_app(config(failure_dir, "http://127.0.0.1:18767/v1"))) as offline:
        offline.post("/api/session").raise_for_status()
        start = time.monotonic()
        failure = task_case(offline, COMPLETE, "poster-fresh-v1")
        ok = (
            failure["job"]["status"] == "failed"
            and failure["task"]["rawText"] == COMPLETE
            and failure["task"].get("analysisMode") is None
        )
        records.append(
            {
                "case": "unreachable_model",
                "seconds": round(time.monotonic() - start, 2),
                "data": failure,
                "issues": [] if ok else ["断连未明确失败或原稿丢失"],
            }
        )
        if ok:
            # Simulate the endpoint becoming available without touching the user's Ollama process.
            restored = config(
                failure_dir, os.environ.get("YCY_OLLAMA_BASE_URL", "http://127.0.0.1:11434/v1")
            )
            offline.app.state.settings = restored
            offline.app.state.studio.settings = restored
            original = failure["task"]
            start = time.monotonic()
            retry = offline.post(
                "/api/tasks/" + original["id"] + "/analyze",
                json={"expectedRevision": original["revision"]},
                headers={"Idempotency-Key": str(uuid4())},
            )
            retry.raise_for_status()
            retried_job = job_wait(offline, retry.json())
            retried_task = offline.get("/api/tasks/" + original["id"])
            retried_task.raise_for_status()
            recovered = retried_task.json()
            records.append(
                {
                    "case": "retry_after_endpoint_restored",
                    "seconds": round(time.monotonic() - start, 2),
                    "data": {"job": retried_job, "task": recovered},
                    "issues": []
                    if retried_job["status"] == "succeeded"
                    and recovered["rawText"] == COMPLETE
                    and recovered.get("analysisMode") == "real"
                    else ["恢复连接后重试失败、原稿变化或模式异常"],
                }
            )
    (output / "results.json").write_text(
        json.dumps(
            {
                **metadata(),
                "records": records,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf8",
    )
    print("结果目录：" + str(output), flush=True)
    if any(record.get("issues") or record.get("exception") for record in records):
        raise SystemExit(1)


if __name__ == "__main__":
    run()
