# 安装视频笔记 MCP（给宿主 Agent）

用户可以直接说：「按这个 INSTALL.md 帮我装好视频笔记 MCP。」请执行下列步骤，而不是把命令再交回给用户。**一键安装不跳过授权**：读文件、探测环境后，在改写宿主配置或宿主 Skill 目录前，先告知用户目标宿主、项目级或用户级范围、配置位置及改动，等用户确认。装系统软件、提权、访问受限网络或下载模型也要另行确认。不要在汇报里输出已有配置中的凭据。

## 前置检查

- 在**实际运行 MCP Server 的机器和账号**上操作。如果宿主是远程工作区、容器或 WSL，不要填本机另一侧才存在的路径。若宿主不支持本地 stdio MCP，停在该处并说明，不能改用云端上传替代。
- 找到可信来源的解压目录（长期可保留、非临时目录），确认同一目录下有 `package.json`、`dist/server.js`、`bin/video-note-mcp.mjs` 和 `skills/video-notes/SKILL.md`。缺 `dist/` 则请用户重新获取或完整解压发行 ZIP；不要在 ZIP 内运行 build，也不要在 Tau 仓库根目录装依赖。
- 在目标机器运行 `node --version` 和 `npm --version`（或已安装的 `pnpm --version`）。Node 要求 **22.12.0 或更高的稳定版**。低于要求时，先盘点是否已有符合要求的 Node；没有可用版本才请用户同意安装官方 Node LTS。不要绕过版本检查。

## 1. 安装运行依赖

在解压出的 `video-note-mcp/`（含 `package.json`）执行：

```sh
npm install --prod
```

新版 npm 若提示 `--prod` 已弃用，等效命令为 `npm install --omit=dev`。只有 pnpm 时，可用 `pnpm install --prod --ignore-workspace`。**不要加 `--omit=optional`**：`sharp` 的平台二进制依赖需要在目标机器上安装。不要从其他系统复制 `node_modules`，不要把锁文件或依赖写入上层工作区。ZIP 已预编译，安装不需要 TypeScript、Vitest 或构建命令。

安装失败：核对当前目录、Node 版本、系统架构、磁盘与写权限；网络失败时检查已授权的 npm registry / 代理，不擅自换不可信镜像或关闭 TLS 校验。若 `sharp` 加载失败，检查可选依赖有没有被全局配置禁用，修正后重装目标平台依赖。仍失败就报告实际错误，不继续写入不可运行的 MCP 配置。

## 2. 查出本机真实路径

1. 用 `node -p "process.execPath"` 取得可执行文件的**绝对路径**，再用这个路径运行 `--version`，不要使用 npm shim 或把 `node` 作为最终 `command`。把解压目录下 `bin/video-note-mcp.mjs` 也解析为绝对路径。用参数数组传路径；有空格时不把 shell 引号写入参数值。
2. **先查 PATH 中的 FFmpeg**：PowerShell 用 `Get-Command ffmpeg -CommandType Application`，macOS/Linux 用 `command -v ffmpeg`。找不到再检查有限的常见位置：Windows 的 `%LOCALAPPDATA%\Microsoft\WinGet\Links`、`%ProgramData%\chocolatey\bin`、Scoop 或已知手动解压目录的 `bin`；macOS 的 `/opt/homebrew/bin`、`/usr/local/bin`；Linux 的 `/usr/bin`、`/usr/local/bin`。已有 `FFMPEG_PATH` 时也可核对其值。用候选可执行文件的绝对路径执行 `-version`，确认是真实可运行的 FFmpeg，再写入 `env.FFMPEG_PATH`，避免宿主 PATH 和终端不同。没找到就省略，不填猜测路径，不为此中断基础安装。
3. 只在已有转录组件、且路径已核实时设置 `ASR_WHISPER_PATH` 和 `ASR_WHISPER_MODEL_PATH`；前者是能运行 `--help` 的 `whisper-cli` 程序，后者是可读的兼容 ggml 权重**文件**，不是目录。当前步骤不下载模型。

**禁止照抄文档中的示例路径或占位符。** 如果只能访问本机而实际宿主在另一台机器，请用户切到目标环境，再做探测与配置。

## 3. 定位并合并宿主 MCP 配置

先确认本次实际使用的客户端、工作区与配置作用域，不要因为某个目录存在就猜测正在使用哪个宿主。优先使用宿主原生 MCP 设置界面或 CLI 来确认配置位置和现有服务。常见入口：

| 宿主 | 配置入口与定位方式 |
| --- | --- |
| Claude Code | `claude mcp list` / `claude mcp get video-note` 可核对；共享项目级配置在项目根 `.mcp.json`。个人用户级/本地作用域由 `~/.claude.json` 管理，优先使用 `claude mcp add --scope user` 或 `--scope local`，不要手写内部结构。 |
| Claude Desktop | 从设置的开发者入口打开配置，常见为 Windows `%APPDATA%\Claude\claude_desktop_config.json`，或 macOS `~/Library/Application Support/Claude/claude_desktop_config.json`。必须从当前客户端确认；不要误用 Claude Code 的文件。 |
| Codex | 用当前宿主的 MCP 设置或 `codex mcp list` 查证；常见用户级配置是 `~/.codex/config.toml`（若设置 `CODEX_HOME`，用实际目录）。使用 TOML 的 `mcp_servers` 表或宿主注册命令，不把 JSON 塞进 TOML。 |
| VS Code | 用 `MCP: Open User Configuration` 定位实际用户配置，或用工作区 `.vscode/mcp.json`。文件使用 `servers`，stdio 条目可显式写 `"type": "stdio"`，不是 `mcpServers`。 |
| 其他宿主 | 找该宿主的本地 stdio 注册入口或文档。如果找不到生效配置、宿主没有文件权限或需要人工审批，报告并请用户操作该步骤，不改其他宿主。 |

获得用户确认后：

1. **先备份，再改。** 若配置文件存在，在同一受保护目录保存带时间戳的原文件备份，保留原内容和访问权限；找不到实际配置位置或无权备份就停止。若原本没有配置文件，记录这是新建配置，不要去覆盖别处同名文件。若宿主管理配置且不允许访问文件，先用其导出/备份功能；无法备份时不覆盖现有配置。
2. 只把 `video-note` 的条目**合并**到目标配置，保留其他条目、根字段和原格式（如 JSONC/TOML 的注释）。下例仅展示使用 `mcpServers` 的宿主的结构：

   ```json
   {
     "mcpServers": {
       "video-note": {
         "command": "<步骤 2 实测的 Node 绝对路径>",
         "args": ["<步骤 2 实测的 bin/video-note-mcp.mjs 绝对路径>"]
       }
     }
   }
   ```

   可选的 `env` 放在 `video-note` 条目内，仅添加已验证的变量。有现成的同名条目且配置相同就不重写；不同时，说明差异并由用户决定更新或使用另一个名字。不要把 Windows 反斜杠直接拼进 JSON 字符串；使用序列化器或宿主 CLI 正确处理。写入前后检查能被宿主解析；若是本次更新破坏配置，从备份恢复并报告。不要把带凭据的配置或备份粘贴到聊天，也不要把用户级绝对路径写进会被共享的项目配置，除非用户明确同意。

## 4. 安装 Skill

按已确认的宿主和作用域，复制整个 [`skills/video-notes/`](skills/video-notes/SKILL.md) 到宿主识别的 Skill 目录，**保留 `references/`**；确认最终路径形如 `<skills目录>/video-notes/SKILL.md`，不要多套一层目录。Claude Code 项目级常用 `.claude/skills/`，用户级常用 `~/.claude/skills/`；其他客户端按其设置或文档确定，不照抄 Claude 的位置。已有同名 Skill 时先备份并取得替换同意。没有文件型 Skill 支持时，可将 Skill 和引用交给 Agent 作为当前会话的工作流；明确说明「MCP 可用、Skill 未安装」，不要报告完整安装成功。

## 5. 重载并验证

1. 让宿主重连 MCP 或重新打开会话，完成必要的项目/扩展信任提示；需要用户点确认时说明要点哪里，并等用户完成。不使用绕过授权的参数。
2. **从实际宿主调用 `check_environment({})`**，不是只在终端运行 Node。成功时服务在线，能看到 7 个工具（`check_environment`、`extract_courseware`、`format_notes`、`parse_transcript`、`plan_chunks`、`sample_video_frames`、`transcribe_audio`），返回可读的结构化能力报告，其中 `canParseCourseware: true`。核对 Skill 在宿主中也可发现或展开。`ffmpeg.available: false`、`canSampleFrames: false`、`canTranscribe: false` **不算基础安装失败**；如需再验证工作流，可用一小段合成 SRT 调用 `parse_transcript`，不要擅自使用用户的真实媒体。
3. 若连接失败，检查宿主日志、配置作用域、目标路径和运行依赖；独立 stdio 握手只能证明 Server 能启动，**不等于宿主已经连通**。没有真实工具调用结果或 Skill 未加载，就按实际情况报告：哪一步成功、哪一步失败、如何继续。不要假装成功。

## 可选增强：按用户的任务安装

- **已有字幕**：不装 FFmpeg、Whisper 或模型，也能走字幕 + PDF/PPTX 课件路线。没有多模态宿主时可略过视觉分析。
- **需要视频关键帧**：经同意后按[环境配置](skills/video-notes/references/environment-setup.md)安装 FFmpeg，再探测它的实际路径。
- **没有字幕、需要本地转录**：需要 FFmpeg、`whisper-cli` 和兼容权重。先用[模型目录](skills/video-notes/references/model-catalog.md)向用户说明档位、体积和取舍，等用户选定并确认后才下载对应的一个模型文件；禁止擅自下载包括 GB 级在内的模型。下载失败说明原因，提供换可信镜像、手动放置或提供 SRT/VTT 等替代办法。更新配置后重复第 5 步；`canTranscribe: true` 只表示依赖可用，真实转录要另用短样本验证。
