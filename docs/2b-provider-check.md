# 2B 模型 Provider 验证

测试模型：`qwen3.5:2b-q4_K_M`，通过 Ollama 的 OpenAI 兼容接口调用。自动测试默认使用 Mock；以下真实测试显式关闭 Mock 回退，使用独立临时数据目录。

## 后端配置示例

由部署负责人在服务端环境中配置；模型仅监听本机，不对公网开放。

```dotenv
LLM_MODE=real
LLM_FALLBACK_TO_MOCK=false
LLM_BASE_URL=http://127.0.0.1:11434/v1
LLM_API_KEY=ollama
LLM_MODEL=qwen3.5:2b-q4_K_M
LLM_LOCAL_STRUCTURED=true
LLM_LOCAL_DISABLE_THINKING=true
LLM_LOCAL_TIMEOUT_SECONDS=180
LLM_PLAN_TIMEOUT_SECONDS=420
LLM_PLAN_MAX_RETRIES=0
LLM_PLAN_MAX_TOKENS=2048
```

以上超时仅为本次测试配置，服务器 CPU 实际耗时需复测；不同网络命名空间的 `127.0.0.1` 互不等同。真实调用失败会报错，不应切回 Mock 并声称成功。

## 复现

在仓库根目录执行，Python 3.12，Ollama 已运行且模型已安装：

```bash
cd backend
uv sync --frozen
cd ..
PYTHONPATH=backend YCY_TESTED_SHA="$(git rev-parse HEAD)" \
  YCY_2B_OUTPUT_DIR="$(mktemp -d)/ycy-2b" \
  backend/.venv/bin/python scripts/verify_2b_real.py
```

脚本会输出结果目录，其中 `results.json` 记录合成测试资料、结果、耗时、模式和源码哈希。可通过 `YCY_OLLAMA_BASE_URL` 指定后端可访问的本机兼容接口，默认 `http://127.0.0.1:11434/v1`。脚本同时测试不可达地址 `127.0.0.1:18767`，运行前确保该端口未被其他服务占用。需人工复核 `YCY_TESTED_SHA` 对应工作区没有未提交改动；文件哈希用于进一步核对实际代码。

用例覆盖单页完整/缺失资料、默认/指定模板、关键事实、六页完整/缺失资料、输入超长、模板容量、模型断连和恢复连接后对同一原稿重试。恢复测试在隔离后端中切换不可达/可达地址，不会停止本机 Ollama。退出码 0 表示脚本检查通过；非零时查看各用例的 `issues` 或异常。结果仅证明所执行样例，需检查页面质量、事实及原文覆盖情况。

2B 可能把各页正文重复或遗漏资料，也可能产生原文中没有的文字。对于无用户大纲、正文被明确标注且模型页面标题或正文能唯一对应原文片段的情况，后端会在容量允许时按原文重新分配正文并提示核对；无法可靠分配而仍检测到重复或遗漏时，提示补充正文。需人工核对警告和内容。服务器 CPU 性能、实际停启模型和网页全流程需要在各自环境继续验证。
