# OpenCode Provider Studio

在终端或浏览器里为 OpenCode V2 接入第三方模型，管理供应商和账号，无需手写 JSON。

## 本地安装

安装 OpenCode V2 和 Node.js 22.13+，在项目根目录运行：

```sh
npm ci
npm run build
node dist/cli.js install --local
```

按提示确认安装。OpenCode 会从当前目录加载插件，请保留该目录。

## 添加第一个模型

在 OpenCode 中输入 `/providers web` 打开网页，或输入 `/providers` 打开终端面板。

1. 点击「添加供应商」，填写 ID、服务地址，选择协议并保存。
2. 在网页中点击「连接账号」，填入 API Key。
3. 点击「获取模型」，勾选并添加。回到 OpenCode，输入 `/models` 选择模型。
