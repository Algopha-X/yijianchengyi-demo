# CPU2 交付候选版复验

2026-12-19，Windows 本地，基于 `integration/cpu2-step7-review` 的 `d1abbcc`。以下结论只覆盖本地候选源码。默认启动仍为 Mock。没有变更公网服务、模型权重、接口契约或 60 秒回退上限。

## 本次变更

- 原来单页分析中显示的 10% 是处理阶段。分析成功且未选模板时，任务进入 `needs_input`，旧预览区回到空白。现在显示等待秒数，完成后保留结果来源、推荐数量和「去选模板」入口。无匹配时引导手选。选定后继续检查信息，渲染仍显示服务端进度。
- 网络故障时只对状态读取做有限重试。连续三次 503 或任务详情读取 404 后停止转圈，保留原文，点「继续查看任务」查原任务。通过浏览器拦截读取请求验证只有一次分析提交。实际任务已删除时无法恢复其内容。
- 之前 CPU2 开启时有 4 个多页测试失败。用例为精简协议提供了完整响应。修正测试输入，保留完整协议断言，并新增 4 项精简模式正例和 1 项不匹配拒绝测试。未修改生产模型解析或放宽校验。

## 复验步骤与结果

1. 在干净副本按 README 启动 Mock，打开 `/create`，不选模板，输入下方活动文案。点「分析需求并推荐模板」，然后「去选模板」，选择「清新校园活动海报」，点「前往检查按钮」和「处理内容并检查信息」。逐项核实标题、时间、地点、主办方，确认后生成并下载 PNG。
2. 在 `/wizard` 用同类资料增加六段观察内容，选择六页，生成大纲，确认事实，生成全部页面并下载 PPTX。验收时核对每页内容与原文，导出的图片式 PPTX 不支持逐个修改图中文字。
3. 本机 Ollama 使用 `qwen3.5:2b-q4_K_M`，模型摘要前缀 `1e2d21a4f03a`。启用 `LLM_MODE=real`、`LLM_LOCAL_STRUCTURED=true`、`LLM_LOCAL_DISABLE_THINKING=true`、`LLM_CPU_COMPACT=true`、`LLM_FALLBACK_TO_MOCK=true` 和 60 秒上限。图片模式为 Mock，成品由服务端实际排版渲染。模型与应用仅监听本机回环地址。
4. 最后一轮浏览器实测，未选模板推荐 3 款用时 20.11 秒，选定模板后分析 11.62 秒，六页大纲生成 11.56 秒。三次业务结果均为 `real`，均未回退。已校验 PNG 为 1080×1440，PPTX 中 6 张幻灯片均含图片。时间不含后续渲染下载。首轮临时目录隔离导致服务端找不到 Chromium，恢复浏览器所在的用户目录后复跑成功。单机样例无法推断云服务器延迟和并发能力。
5. 验证每次任务的 `analysisMode` 和警告，不能只检查健康接口。单页和多页模拟上游 HTTP 503，确认回退提示并导出。未对现网重新执行 60 秒超时及压测。

> 标题：校园植物观察课。时间：2027年4月15日15:00。地点：校园植物园。主办方：自然观察社。正文：辨认校园常见树种，观察叶序和花形，学习记录物候变化。

## 自动化记录

- 前端在 `frontend` 运行 `npm run build`、`npm run lint`、`npm run test:unit -- --run`，构建和静态检查通过，13 个文件共 97 项通过。
- 后端在 `backend` 运行 `python -m pytest -q tests`。首次 Windows 单进程在 Pydantic 生成 JSON Schema 时发生访问冲突，35 个测试文件分 6 批运行共 574 项通过。再次在单一进程设 `PYTHONHASHSEED=0` 完整运行，574 项通过、1 条警告。首次异常未稳定复现，根因尚未确认。
- 以下 6 个文件分别设置 `LLM_CPU_COMPACT=false` 和 `true` 各运行一次，每种配置 135 项通过。专项用例与全量有重叠，不能相加。
- 本地 Mock 服务启动后，在仓库根目录、装有 Playwright 与项目测试依赖的环境，执行第二条命令。此次浏览器回归共 11 项通过。使用隔离数据，默认站点为本机 8000 端口，其他端口请设 `DEMO_BASE_URL`。

```sh
# backend 目录
python -m pytest -q tests/test_cpu_compact.py tests/test_cpu_compact_edges.py tests/test_handoff_previews.py tests/test_templates.py tests/test_analysis_provider.py tests/test_plan_provider.py
# 仓库根目录
python -m pytest -q tests/e2e/test_demo_browser.py tests/e2e/test_model_fallback_browser.py tests/e2e/test_wizard_browser.py
```

以上均为研发复验。正式验收、甲乙方确认和实际发布记录另行登记。
