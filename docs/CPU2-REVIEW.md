# CPU2 候选版复验与调试交接

本分支基于 `d14a627`，同步 R1 向导、模板缩略图、事实校验修复和 CPU2 本地模型适配。默认仍为 Mock。CPU2 需在本地结构化模式使用 `qwen3.5:2b-q4_K_M`，另设后端环境变量 `LLM_CPU_COMPACT=true`。复验环境开启 `LLM_FALLBACK_TO_MOCK=true`，上限 60 秒。请保持模型地址仅内网可用。此分支不包含部署包、权重和运行数据。

## 单页实测

2026-12-17 在独立测试站通过 HTTP 新建会话，使用以下文案，不选风格和模板。

> 标题：校园植物观察课。时间：2027年4月15日15:00。地点：校园植物园。主办方：自然观察社。正文：辨认校园常见树种，观察叶序和花形，学习记录物候变化。

发起后约 1.17 秒进入 classifying（10%），48.17 秒轮询到 succeeded（100%）。analysisMode 为 real，推荐 3 款，标题、时间、地点和主办方一致。phase 为 needs_input，仍需手动选模板。这次没有导出，用户原任务的模型来源未知。此处是单次结果，不代表稳定性。换一份文案复验，避免缓存影响结论。

## 回归现状

本次前端两组向导测试 21 项通过，类型检查通过。后端在默认环境跑以下 6 个文件，130 项通过。全局开启 CPU2 开关时同组 126 项通过，4 项失败，集中在 test_plan_provider.py 中重分页、歧义标题、原文分组、缺项追问。请在独立环境复现，暂不作为正式发布版本。

```sh
cd backend
python -m pytest -q tests/test_cpu_compact.py tests/test_cpu_compact_edges.py tests/test_handoff_previews.py tests/test_templates.py tests/test_analysis_provider.py tests/test_plan_provider.py
```

## 给接手智能体的提示词

请接手一键成艺 CPU2 调试，仓库 https://github.com/zmxcv294/yijianchengyi-demo ，基于 integration/cpu2-step7-review 最新提交新建修复分支。先读 docs/CPU2-REVIEW.md，记录基线 SHA。不要从旧 main 覆盖候选代码。

1. 复现 /create 单页默认流程。用全新会话，竖版海报，不选风格和模板，贴一段含标题、时间、地点、主办方和正文的虚构校园活动文案，点「分析需求并推荐模板」。对照先点「清新校园活动海报」卡片再点「处理内容并检查信息」。检查 useCreator.ts、CreatePage.vue、services/studio.py、providers/fallback.py 和 chat_completions.py。
2. 修复用户把 10% 转圈结束误认为退出的问题。分析中显示真实阶段和已等秒数，不编造进度。完成后在原位置明确显示真实模型或 Mock、推荐数量和「去选模板」。无匹配时指引手选，选定后引导检查信息。回退原因保持可见。查任务断网时允许继续查原任务，禁止重复 POST 或丢失草稿。保留事实确认和版本保护。
3. 核查默认六模板输入的耗时，分别测新文案、重复文案、预选模板、60 秒超时和模型不可达。逐次记录耗时、任务状态、analysisMode、回退原因，不能只看 health。另查全局 LLM_CPU_COMPACT=true 时多页规划 4 个测试失败，区分测试夹具和真实缺陷。不要关回退、延长上限、删断言或把 Mock 计作真实成功。
4. 做最小修复，增加针对性测试，跑前端类型检查、单测、后端相关回归和浏览器流程，真实环境不可用时标记未实测。检查选模板、事实确认到 PNG 下载，确保六页 PPTX 不回归。更新源码校验清单，提交到 GitHub 独立分支并开 PR，给我链接、SHA、测试证据和剩余问题。不要直接合并、动公网、提交密钥或用户数据。
