# OpenCode Provider Studio

在终端或浏览器里为 OpenCode V2 接入第三方模型，管理供应商和账号，无需手写 JSON。

## 安装

在终端任选一种方式全局安装。

**使用 OpenCode V2：**

```sh
opencode plugin add opencode-provider-studio
```

**使用 npx（需 Node.js 22.13+）：**

```sh
npx opencode-provider-studio@latest install
```

安装后，如果 OpenCode 已打开，输入 `/reload` 重新加载。

## 添加第一个模型

在 OpenCode 中输入 `/providers web` 打开网页，或输入 `/providers` 打开终端面板。

1. 点击「添加供应商」，填写 ID、服务地址，选择协议并保存。
2. 在网页中点击「连接账号」，填入 API Key。
3. 点击「获取模型」，勾选并添加。回到 OpenCode，输入 `/models` 选择模型。

## 许可

[MIT](LICENSE) · Geist 和 Geist Mono 字体遵循 SIL OFL 1.1。
