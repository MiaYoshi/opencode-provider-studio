# 数据模型与配置映射

本文描述 [OpenCode Provider Studio](design.md) 的逻辑数据结构。OpenCode 的原生字段按 V2 书写；管理字段和键名是实现建议，独立于原生配置。概念定义见[术语表](../GLOSSARY.md)。

## 身份与关系

| 对象 | 唯一标识或关联 | 规则 |
| --- | --- | --- |
| 配置文档 | 范围、服务端确认的文件标识、版本 | 同一供应商可出现在多个文档中；编辑来源与最终生效值分别展示。 |
| 供应商 | 文档中的 `providers[providerID]` | ID 区分大小写，不能含 `/` 或 `#`。显示名称可改。账号关联还要检查实际集成 ID。 |
| 模型 | 供应商 ID + 本地模型 ID | `models[localID].modelID` 是远端 ID，省略时使用本地 ID。允许 `/`，禁止 `#`。同一远端 ID 可以对应多条本地记录。 |
| 变体 | 模型 + `variants[].id` | 指定设置、请求头或请求体。自动推理档位上可以叠加同名变体。删除覆盖时预览继承结果。 |
| 模型引用 | 来源文档、字段位置、供应商 ID、本地 ID、可选变体 | 识别 `provider/model#variant` 和对象写法。按第一个 `/` 拆分；保留原有表示方式。根默认模型不依赖变体。 |
| 账号 | OpenCode 集成与账号标识 | 仅保存必要的关联和状态。不把账号 ID 当作目标地址的授权凭据。 |

## 协议和列表格式

| 调用协议 | 原生 `package` |
| --- | --- |
| OpenAI Chat Completions | `@opencode/ai/providers/openai-compatible` |
| OpenAI Responses | `@opencode/ai/providers/openai-compatible/responses` |
| Anthropic Messages | `@opencode/ai/providers/anthropic-compatible` |
| Gemini GenerateContent | `@opencode/ai/providers/google` |

供应商设置默认 `package` 和 `settings.baseURL`。模型可以分别覆盖，两项均需参与预览。`discovery.format` 属于供应商，原生支持 `openai`、`openrouter`、`litellm`。自定义 `path` 以同源根路径为起点。无法使用原生列表格式时允许手动添加；不要根据调用协议自动声明列表兼容性。

新建手动管理供应商时不写 `discovery`，仅写选中的模型。已开启自动发现的供应商切回手动时，先预览将保留的模型和移除的发现设置。若发现设置来自上层只读来源，明确提示实际效果，不能仅删掉当前层字段就宣称已关闭。

### 示例：同一远端模型，两种调用协议

下方配置仅示意字段映射，使用保留域名和环境变量名称，不包含可用凭据。`modelID`、`package`、`limit` 是运行配置；模板和测试记录不写入此文件。

```json
{
  "$schema": "https://opencode.ai/config.json",
  "providers": {
    "work-gateway": {
      "name": "工作中转站",
      "env": ["WORK_GATEWAY_KEY"],
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": { "baseURL": "https://gateway.example.com/v1" },
      "models": {
        "coder-chat": {
          "name": "Coder (Chat)",
          "modelID": "coder",
          "limit": { "context": 65536, "output": 8192 }
        },
        "coder-responses": {
          "name": "Coder (Responses)",
          "modelID": "coder",
          "package": "@opencode/ai/providers/openai-compatible/responses"
        }
      }
    }
  }
}
```

## 插件管理数据

Plugin Storage 存放版本化 JSON。按全局或项目标识分区，使用结构化组合键，避免模型 ID 中的 `/` 造成冲突。以下名称表示逻辑记录，不要求逐条建表。

| 记录 | 主要内容 | 失效或更新规则 |
| --- | --- | --- |
| 用户偏好 | 语言、主题、导航折叠状态 | 支持手动切换语言，界面偏好不改变模型运行参数。 |
| 目录来源 | 来源 ID、展示名、地址、启用状态、最近成功时间 | 禁用后停止读取；失效时保留来源标记，不修改现有模型。 |
| 模板 | 模板版本、可复制字段 | 排除地址和凭据。应用时保留未选中的字段。 |
| 字段来源 | 配置目标、字段路径、最近应用的非敏感值、来源和模板版本 | 文件值与记录不同时按用户修改处理。缺失字段和 `false`、`0`、空集合分开表示。 |
| 同步基线 | 项目、供应商、有效来源、账号标识、列表格式与路径、完整远端清单、成功时间 | 仅完整成功后推进。换账号、来源或格式时重新建基线，不把两套列表相减。 |
| 测试结果 | 模型、协议、目标与账号标识、项目、时间、状态、耗时、脱敏原因 | 目标、协议、凭据或相关参数改变时标为过期；不保存原始响应、请求头或密钥。 |
| 存档 | ID、名称、时间、可编辑供应商和模型、参数来源、账号绑定摘要 | 按目标配置文件隔离，存放在仓库外本地目录。列表只返回名称、ID、时间、数量及当前使用状态。 |

### 取值与证据

展示每个字段的候选来源和最终值。用户明确设置优先，其次是确认应用的模板值、中转站声明、OpenCode 参考目录、插件推荐、默认值。自定义资料以其来源供用户选择，冲突时不无声覆盖已有值。测试结果独立记录为未测试、通过、失败或未确认；“应用结果”才会生成配置修改。已设置 `tools: false` 的模型不得被较低优先级的 `true` 覆盖。

## 临时数据与迁移包

- **草稿**：编辑范围、各来源版本、字段增删改、冲突选择。用户应用前只在当前编辑会话中保留。认证及测试有独立状态，不能因放弃草稿而假装外部操作已撤销。
- **预览**：关联草稿、目标版本、最终地址、变更清单、引用和警告。任何编辑或外部版本变化都使旧预览失效。
- **配置包**：包含 `studio`、`providers` 和 `library.templates`。导入前进行版本、字段和目标检查；未知版本拒绝写入。只输出允许分享的非敏感字段，排除账号、存档、测试结果和凭据。原生片段仅导入供应商部分。
