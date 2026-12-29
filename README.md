# Context Garden

把自己在 Codex、ChatGPT 和手记里说过的话整理成一份可以带走的个人记忆。用它回顾自己如何改变想法，也可以挑几条记录，让下一个 AI 助手接着做。

A macOS app for keeping personal context in Markdown and sharing selected memories across AI tools.

**源码公开，仅限非商业使用。未经著作权人事先书面许可，禁止商用。** [查看许可条款](LICENSE)

[快速开始](#快速开始) · [使用指南](docs/usage.md) · [开发与测试](DEVELOPMENT.md) · [商用授权](#版权与商用授权)

![Context Garden 的个人侧写界面。六片花瓣显示不同类型的记忆，下方按时间对照同一主题。](docs/portrait.png)

*图中是虚构的「老街声音地图」项目。*

## 从一段访谈开始

上个月你写下「每场访谈只带三个问题」，今天你又写了「先请对方画一张小时候上学的路线图」。下一次准备访谈时，可以这样用这两条记录。

- **回看变化**　在「我的侧写」点「访谈」，对照最早和最近的记录，打开原话核对当时的想法。
- **整理记忆**　在「记忆库」修正文字，把过时的做法标成「仅回看」。它们会保留在本地，以后给 AI 的背景会排除这些内容。
- **交给下一个助手**　在「给 AI」写下任务，勾选相关记录，预览后复制 Markdown 或导出 JSON。支持本地 MCP 的助手也可以只读访问你授权的记忆。

## 快速开始

需要 Apple Silicon Mac、macOS 13 或更高版本，以及 Xcode Command Line Tools 提供的 Swift、Git 和 Python 3.9 或更高版本。

```sh
git clone https://github.com/ring2236/context-garden.git
cd context-garden
./build.sh
open "build/Context Garden.app"
```

应用使用本机签名，未做 Apple 公证。首次使用无需 API Key。可以先点右上角「记录」，写一条手记，再到「记忆库」查看。

## 哪些内容会进入记忆

| 来源 | 何时开始 | 如何控制 |
| --- | --- | --- |
| Codex | 默认跟踪启用后在本机新建的普通对话，首次发现后等 5 分钟 | 在首条消息开头写 `#不采集`，或到「来源」排除。旧对话可按标题搜索后添加 |
| ChatGPT 网页 | 在 Chrome 扩展里逐个开启 | 点「测试连接」只发测试标记。可选择包含已加载发言或只跟踪之后的发言 |
| 其他资料 | 主动选择并预览 | 支持 ChatGPT 导出、飞书文档、Markdown 和文本文件 |

对话来源仅整理本人发言。应用运行时约每 25 秒检查一次。关闭主窗口后，菜单栏仍在运行。可在「来源」暂停，或按 ⌘ Q 退出。Chrome 的安装步骤和排查方法见[使用指南](docs/usage.md)。

## 数据放在哪里

- **个人仓库**　默认在 `~/Documents/Codex/Context Garden`，与这份源码分开。记忆以明文 Markdown 存储，本地 Git 保护历史版本。应用不会自动推送到 GitHub。请勿将个人仓库上传到公开项目。
- **整理方式**　没有配置密钥时只用文本规则，无需本地模型。在「设置 → 编辑配置」填入 DeepSeek API Key 后，符合条件的发言和导入内容会发送到 DeepSeek，可能产生费用。设为 `mode = rules` 可只使用规则。
- **配置与授权**　密钥与 Chrome 待处理队列保存在 `~/Library/Application Support/Context Garden/`。分享问题时请勿附上真实配置、会话文件、个人仓库或截图中的隐私信息。

## 版权与商用授权

Copyright © 2026 [ring2236](https://github.com/ring2236)

本项目采用 [Context Garden 非商业许可证 1.0](LICENSE)。可在许可范围内免费使用、研究、修改和再分发。再分发时请保留版权和许可声明，并标明修改。

**未经著作权人事先书面许可，禁止商用。** 这包括销售、收费托管、集成到商业产品以及为营利性业务的内部运营部署。需要授权时，可通过 [GitHub Issues](https://github.com/ring2236/context-garden/issues/new?title=Commercial%20license%20request) 简要说明用途。Issue 公开可见，请勿提交商业秘密或个人联系方式。

Commercial use requires prior written permission from the copyright holder. See the [bilingual license](LICENSE).

Lucide 和 Feather 图标沿用[各自的原许可](Web/LUCIDE-LICENSE.txt)。用户自己的笔记、对话和导出内容不受本项目许可约束。
