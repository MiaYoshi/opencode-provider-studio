// Translate display strings only. Keep persisted test evidence and field provenance stable.
const messages = new Map(
  Object.entries({
    "当前供应商不支持账号管理。": "Account management is unavailable for this provider.",
    "账号列表已变化，请刷新后重试。": "Accounts changed. Refresh and try again.",
    "请通过 OpenCode 管理此账号。": "Manage this account in OpenCode.",
    "账号名称已存在。": "This account name is already in use.",
    "账号已更新。": "Account updated.",
    "无法确认本机 OpenCode 服务，请从本机 OpenCode 重新打开面板。":
      "Cannot verify the local OpenCode service. Reopen the panel from local OpenCode.",
    "新账号已创建，旧账号的移除状态未确认。请刷新并核对账号列表，勿重复提交。":
      "New account created. Removal of the previous account is unconfirmed. Refresh and check the list before retrying.",
    "配置已保存。": "Configuration saved.",
    "已提交原生认证，请刷新状态。": "Credentials submitted to OpenCode. Refresh to check the connection.",
    已保存: "Saved",
    "快捷键已更新，请刷新后重试。": "Shortcuts changed. Refresh and try again.",
    "同步基线已更新。": "Baseline updated.",
    已取消: "Cancelled",
    请求超时: "Request timed out",
    连接异常或响应格式不匹配: "Connection failed or the response format did not match.",
    收到文本增量事件: "Received streamed text",
    未收到有效流式事件: "No valid streaming events received",
    收到文本: "Text received",
    "收到指定工具调用，未执行": "Requested tool call received. No tool was executed.",
    正确识别测试色块: "Correct test color identified",
    收到推理事件或用量: "Received reasoning events or usage",
    未观测到对应能力的证据: "No evidence of this capability in the response",
    通过: "Passed",
    失败: "Failed",
    未确认: "Inconclusive",
    "编辑已过期，请刷新后重试。": "This edit expired. Refresh and try again.",
    "请检查 ID、名称、环境变量、参数及地址（HTTPS 或本机 HTTP）。":
      "Check IDs, names, environment variables, parameters and URLs (HTTPS or local HTTP).",
    "配置已变化，请刷新后重试。": "Configuration changed. Refresh and try again.",
    "配置已是最新。": "Configuration is already up to date.",
    "配置已变化，请刷新后再导出。": "Configuration changed. Refresh before exporting.",
    "配置来源已变化，请重新加载。": "Configuration source changed. Reload the file.",
    "管理资料未能保存。": "Could not save Studio data.",
    "列表已变化，请刷新后重新排序。": "The list changed. Refresh and try reordering again.",
    "管理资料已变化，请刷新后重试。": "Studio data changed. Refresh and try again.",
    "管理资料已变化，请刷新。": "Studio data changed. Refresh first.",
    "请先启用目录。": "Enable this catalog first.",
    "目录为空，已保留上次成功记录。": "Empty catalog. The last successful snapshot was kept.",
    "账号、配置或清单已变化。": "Account, configuration or list changed.",
    "账号、配置或清单已变化，请重新获取。": "Account, configuration or list changed. Fetch again.",
    "请先保存供应商并刷新，确认同 ID 没有跨范围覆盖。":
      "Save and refresh the provider. Check for duplicate IDs across scopes.",
    "请检查密钥与认证方式。": "Check the key and authentication method.",
    "请先保存模型。": "Save the model first.",
    "请先添加模型。": "Add a model first.",
    "请先在 OpenCode /connect 认证或设置环境变量。":
      "Use /connect in OpenCode or set an environment variable first.",
    "当前只支持 API Key 或环境变量。": "Only API keys and environment variables are supported.",
    "生效地址或集成与当前配置不一致，请检查覆盖项或等待加载。":
      "The active URL or integration differs. Check overrides or wait for OpenCode to reload.",
    "准备删除的条目有外部修改，请重新加载后检查。":
      "An entry selected for deletion changed externally. Reload and review it.",
    "上级条目已删除，请重新加载。": "The parent entry was removed. Reload the file.",
    "供应商 ID 已被占用，请刷新后重新选择。": "Provider ID taken. Refresh and choose another.",
    "模型 ID 已被占用，请刷新后重新选择。": "Model ID taken. Refresh and choose another.",
    "此 ID 已有关联账号。请使用新的供应商 ID。":
      "An account already uses this ID. Choose another provider ID.",
    "跨源变更需要新建独立供应商并重新认证。":
      "A new origin requires a separate provider and fresh authentication.",
    "无法完整写入更改，请检查字段或刷新后重试。":
      "Could not reproduce all changes. Check fields or refresh and try again.",
    "操作失败，请检查文件权限、配置和 OpenCode 加载状态。":
      "Check file permissions, configuration and OpenCode status.",
    "连接已失效，请通过 /providers web 重新打开。": "Connection expired. Reopen with /providers web.",
    "模型列表地址必须同源。": "The list must use the same origin.",
    "连接失败、发生重定向或请求超时，请检查地址。":
      "Connection failed, redirected or timed out. Check the URL.",
    "列表格式不支持或分页不完整，可手动添加模型。":
      "Unsupported or incomplete list. You can add models manually.",
    "列表包含重复 ID，无法确定完整清单。": "Duplicate IDs. Cannot verify the list.",
    "远端模型 ID 无效。": "Invalid remote model ID.",
    "未收到预期的文本响应，请核对协议。": "Unexpected text response. Check the protocol.",
    "配置包版本不支持。": "Unsupported bundle version.",
    "缺少 providers。": "Missing providers.",
    "包含无法识别的供应商或高级字段，已取消导入。":
      "Import stopped due to unsupported providers or advanced fields.",
    "配置包的模板无效。": "Invalid templates in bundle.",
    "模板已更新，请刷新后重试。": "Templates changed. Refresh and try again.",
    "引用已变化或来自只读范围，请刷新。": "Reference changed or belongs to a read-only scope. Refresh.",
    "替代模型不可用。": "Replacement model unavailable.",
    "无法确认替代变体可用，请先保存模型或改用默认档位。":
      "Cannot verify the variant. Save the model first or use the default.",
    "存在多个同范围配置文件，无法安全选择写入目标。":
      "Multiple files in the same scope. Cannot choose a safe write target.",
    "暂不写入符号链接。": "Writing through symbolic links is unsupported.",
    "配置包含重复或不支持的键。": "Duplicate or unsupported keys.",
    配置字段结构异常: "Invalid configuration structure.",
    "存档已移除，请刷新后重试。": "Backup removed. Refresh and try again.",
    "存档已变化，请刷新后重试。": "Backups changed. Refresh and try again.",
    "存档名称已存在。": "A backup with this name already exists.",
    "当前配置已有存档，可直接重命名。": "This configuration is already backed up. You can rename it.",
    "切换会移除无法备份的手写字段，请先检查供应商和模型配置。":
      "Switching would remove custom fields that cannot be backed up. Check provider and model settings first.",
    "文件已变化，请刷新后重试。": "File changed. Refresh and try again.",
    精确匹配: "Exact match",
    前后缀匹配: "Prefix or suffix",
    模糊匹配: "Fuzzy match",
    中转站声明: "Gateway",
    插件推荐: "Recommended",
    内置: "Built-in",
    自定义: "Custom",
    文本对话: "Text chat",
    多模态工具调用: "Multimodal tools",
    "Responses 推理": "Responses reasoning",
  }),
)
export function english(text: string) {
  return (
    messages.get(text) ??
    text
      .replace(
        /^同一项已在其他地方修改，未保存。请核对后重试：/,
        "Not saved. This setting changed elsewhere. Check it and try again: ",
      )
      .replace(/^已读取 (\d+) 条模型资料。$/, "Loaded $1 models.")
      .replace(
        /^已写入(全局|项目)配置。管理资料未完全保存，请核对后重试未保存的资料。$/,
        (_, scope) =>
          `${scope === "全局" ? "Global" : "Project"} configuration saved. Studio data was only partially saved. Review and retry.`,
      )
      .replace(/^配置无法解析，错误位置 /, "Invalid configuration at offset ")
      .replace(/^认证或权限不足 /, "Authentication or permission denied ")
      .replace(/^上游返回 HTTP /, "Upstream HTTP ")
      .replace(/ · 请检查权限和协议$/, " · Check permissions and protocol")
      .replace(/ · 文本调用成功$/, " · Text test passed")
      .replace(/^只读范围存在模型引用：/, "Read-only reference: ")
      .replace(/^存在模型引用：/, "Reference: ")
      .replace(/。请先替换引用。$/, ". Replace it first.")
      .replace(
        / 有其他配置来源或特殊设置，当前只读。$/,
        " is read-only due to another source or custom settings.",
      )
      .replace(/^(.+) 的 (\w+) 含有手写高级参数，已保护。$/, "$1: $2 contains protected custom settings.")
      .replace(/ 将恢复原生推理档位$/, " will revert to the native reasoning level")
      .replace(
        / · 移除 (.+) 覆盖，继承结果请在加载后核对$/,
        " · Removing $1 override. Verify inherited settings after reload.",
      )
      .replace(/^模板 · /, "Template · ")
      .replace(/^测试 · /, "Test · ")
  )
}
