# Clapperboard @VERSION@ · Mac 版 DSH 安装包

**开发预览。先确认 DSH 里已选好能对话的模型。** 带你安装的是 DSH 里的 AI，没有模型它回不了话。还没有的话，照下面「自己动手装」。装好以后，拼样片、用照片做短片都不需要模型。

把原 ZIP 发给运行在个人 Mac 上的 DeepSeek Harness，写 **「帮我安装」**。如果装过 0.7.0-pre.2、0.7.0-pre.1、0.6.0-pre.1、0.5.0-pre.6、0.5.0-pre.5、0.5.0-pre.3、0.4.3、0.4.2、0.4.0-beta.2、0.4.0-beta.3 或 0.4.0-beta.3.1，写 **「帮我升级」**。升级前先把没发的话发掉，备份片库和工作区。

**自己动手装（不需要模型）**

先看这台 Mac 有没有这三样，缺了插件也能装上，但第一次试拍会失败：FFmpeg（拼样片、做短片都要）、Google Chrome 和 Node 22 以上（用照片做短片要）。装了 Homebrew 的，在终端运行 `brew install ffmpeg node`，Chrome 从官网装。装完这些工具要重开一次 DSH。

1. 双击解开 ZIP，把里面的 `dsh-clapperboard-@VERSION@.tgz` 放进一个不会清理的文件夹。在访达里选中它，按 ⌥⌘C 复制路径。
2. 打开 DSH 的「插件」→「添加插件」，把路径粘进去。要填这个 tgz，填 ZIP 会提示不是有效的插件包。
3. 装好后点 **「立即启用」**。左栏出现「Clapperboard」就好了，一般不用重启。

升级也是这三步。弹窗里写着「其他插件请先卸载再安装新版」，那是 DSH 给所有插件的提示。Clapperboard 直接装在旧版上面就行，不用先卸载，旧片会留着。

**第一次可以这样试：** 左栏 Clapperboard → 新片 → 起个名字，按回车 →「从几版里挑着拼」→「用《纸飞机》样片试试」。每段点你喜欢的那张画面，再点「用作这部片」。整个过程在这台电脑上完成，需要支持 `fd` 的 FFmpeg 和 ffprobe。

**可选：拆参考 → 跟口播拍。** 每镜选自己的口播、主画面和可选特写，按实际说话时间配字幕、声音或图片提示。这条本地路线不需要密钥，只支持 Apple Silicon Mac。需另备 FFmpeg、uv、Python 的 MLX Whisper 和 Pillow，以及本地 MLX 模型目录（默认 `~/models/whisper-large-v3-turbo`，也可用 `CB_WHISPER_MODEL` 指定）。安装、升级和试拍不自动下载大模型，也不验证这条路线。想用时见内层包 `docs/INSTALL.md`，另行确认依赖下载；缺这些可选组件仍可做无声试拍。

Clapperboard 自有代码采用 MIT。安装时插件管理器从 npm 单独获取 [Popost 4.6.31](https://www.npmjs.com/package/popost/v/4.6.31) 和依赖，ZIP 和内层 tgz 都不包含它们。Popost（© 2026 CLIPCAT AI LTD）不受本项目 MIT 许可覆盖，使用前请阅读其许可；对外托管、商业再分发等须按其条款另行取得所需授权。详见内层包的 NOTICE。

## DSH 可以怎样帮忙

这是一份安装说明，不是授权。只有本人要求安装或升级才进入引导；如果只是发了附件，先问「要我检查这台 Mac，带你装 Clapperboard 吗？」。只问内容就只解释。遵循当前 DSH 的安全策略及 dsh-doc。来源不可信、不是个人 Mac、是共享服务器时先停下说明。不修改主程序、其他 profile、模型配置或用户片库。

### 1 · 先看，再问一次

先只读查看清单：ZIP 只有 README.md、setup.mjs 和 dsh-clapperboard-@VERSION@.tgz。使用系统 unzip 的 -p 仅读指定成员；检查无重复、路径、非普通文件或异常大小。用 shasum -a 256 核对下列摘要，审阅脚本和插件清单。摘要仅校验损坏，不替代发件人身份验证。

    setup.mjs   @SETUP_HASH@
    tgz         @PACKAGE_HASH@

在用户已请求安装并允许检查的前提下，创建私有临时目录，按固定文件名把这两个已核验成员写进去（不用全量解压，不执行归档脚本）。以下是给 AI 的操作，不是让用户打命令。用 DSH 自带 Node，Mac 无须预装 Node 即可检查：

    ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" "$DIR/setup.mjs" plan

`DIR` 是本次目录的绝对路径，每次调用都要传实值。plan 仅读工具位置、版本与本包摘要，不联网、不读凭据。若系统或 DSH 不兼容，不跳过保护。按返回的 `action` 处理：

- `check-enabled`：同版已装，不重装，转第 3 步。`stop-existing`：其他版本不覆盖、不降级，停下说明。
- `ask-to-upgrade`：仅限上面列出的版本。等所有任务结束，确认已保存草稿、备份片库和工作区，说明当前版本、目标版本、npm 下载和影响范围，另获本人升级许可。保留旧安装源、配置和工程；不补装系统工具，不先卸载。第 2 步只执行 `stage --approved-upgrade` 和插件管理器安装、状态检查。若管理器拒绝更新就停。生效后刷新所有打开的板子。
- `ask-to-install`：按下面的首次安装流程询问。

用一两句话报实际缺项，不要转贴本说明。示例：「这台 Mac 已有 Chrome。做视频还差 FFmpeg；DSH 还会从 npm 下载 Popost 和依赖，安装的插件会在当前配置的所有会话里运行。可以帮你装好，再用测试图拍一条 5 秒无声样片吗？」可选：装好并试拍、只装插件、先不装。说明会保留一份安装源，可能需重启。明确说明涉及的**实际**系统工具、来源、磁盘与作用，不把跳过或模糊答复当同意。

### 2 · 得到同意再做

- `tools` 只接受刚获准且缺失的名字。沿用上述命令前缀，换最后的 `plan` 为 `tools --approved ffmpeg node uv chrome` 的相应子集。通过 Homebrew 装 FFmpeg（含 ffprobe，读写视频）、Node ≥22（渲染）、uv（Python 脚本）、Google Chrome（排版）。仅插件模式跳过系统下载。包管理器会下载依赖，可能需要数百 MB 或更多；不强制更新、覆盖、切换源。旧工具冲突先停，报告该项。
- 如果缺 Homebrew，先说明这是系统级安装，单独确认。Apple Silicon 上可在获准后用 `brew-package --approved` 从 Homebrew 官方发行页取签名 pkg，校验通过才把该文件交给本人确认 macOS 安装。系统提示、管理员验证、Apple 命令行工具由本人处理，不能收密码、代点或绕过公司限制。其他情况交给 IT：https://docs.brew.sh/Installation 。回来重跑 plan，只补还缺且获准的项目。
- 新装用 `stage --approved`，升级只用 `stage --approved-upgrade`。这一步仅把 tgz 保存到 `~/.clapperboard-packages/` 并返回绝对路径。调用 DSH 内置 `plugin_manager`：`action=install_bundle`，`target` 填这个绝对路径，不要填 ZIP 或解开的目录。会启用 Host 和界面，影响当前 profile 全部会话。无该工具则把已备好的 tgz 路径交给用户在「插件 → 添加插件」使用，提醒装好后点「立即启用」，升级时不用理会弹窗里「先卸载」的提示。不要手改配置、用 sudo、越过版本限制或擅自批准依赖构建。若要求构建许可，报出具体包另问；拒绝就停。
- 看 `application`、`warnings`、`nextStep`，死链或禁用不能算通过。需要重启就提示「保存工作，重开 DSH，回这里发『继续验收』」。不代关。重新进入时从附件恢复同一脚本、plan 查状态，不要重复安装。

### 3 · 不让用户当测试员

确认新版本生效后，用运行时检查或插件管理器确认当前配置里 dsh-clapperboard 已启用。获准试拍后运行 `verify --approved`。它从**已安装目录**加载渲染器，用自制色块做 5 秒竖片、两页图文，再从片中抽帧。临时目录自动清理，不碰用户素材、片库或收费服务。失败报实际缺项并在原授权内修复一次，不反复重装。未获准试拍就只报告装到哪一步。

只报结果和一个下一步：「本地试拍通过。左栏 Clapperboard → 新片 → 起名，按回车 → 一张图做短片。」想用导演则沿用 DSH 自己的对话模型；要生图/视频，引导本人在「模型」填服务权限；要读公开链接，在「拆参考 → 链接设置」填 TikHub。密钥只在相应设置中填，不在聊天、脚本或日志传递。不自动试调用、不替用户付费。首次使用部分脚本或换角度可能另下载 Python 依赖、约 94 MB 模型。区别已测本地功能和未验的外部服务。
