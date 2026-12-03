# Canvas Helper

面向上海交通大学学生的 Android、网页和 Windows 客户端。首页汇总交大 Canvas 控制面板待办与今日日程，底部可以切换课程、本周日程和成绩。支持 Android 8.0 及以上版本，建议使用已更新的 Android System WebView。

[Windows 最新版](https://github.com/serendipitylin0731/Canvas_helper_for_SJTU/releases/latest) · [Android APK](https://github.com/serendipitylin0731/Canvas_helper_for_SJTU/releases/download/v1.5.15/Canvas-Helper-1.5.15.apk) · [交大 Canvas](https://oc.sjtu.edu.cn/) · [教学信息服务网](https://i.sjtu.edu.cn/)

## 选择平台

| 平台 | 打开方式 | 教务与提醒 |
| --- | --- | --- |
| Android 8.0 及以上 | 安装发布页的签名 APK，可直接覆盖更新 | 使用 jAccount，Canvas 和教务使用同一应用登录窗口；支持系统后台截止提醒 |
| 网页 | 从发布页下载 Web ZIP 后在本机运行 | 网页顶部可直接下载 Android APK 和 Windows x64 客户端。桌面浏览器提供侧栏、并排首页、课程网格和周日程。截止提醒需授权通知并保持网页打开 |
| Windows 10/11 x64 | 双击 Windows x64 EXE，使用系统的 Microsoft Edge WebView2 运行时 | 复用本应用 WebView2 配置中的 jAccount 会话；需要验证时打开学校窗口。Windows DPAPI 保护可选的 AI 密钥和已验证的教务会话。截止提醒需保持应用运行并允许通知 |

Windows 本机网页版包内自带运行程序。双击「启动本机网页版.cmd」会在默认浏览器打开 `http://127.0.0.1:13333/`。登录、课程和教务请求由本机直接发往学校，关闭本机服务窗口即可退出。

从源码启动网页使用 Python 3.10 或以上版本的标准库。在仓库根目录或 Web ZIP 的解压目录执行：

```sh
python3 -m web.server
```

Windows 也可使用 `py -3 -m web.server`。默认地址为 `http://127.0.0.1:8765/`。运行 `python3 -m web.server --port 13333` 可改用 `http://127.0.0.1:13333/`。课程对话和已导入的教务数据按账号保存在浏览器本地。

**本机网页登录**　在 Windows x64 或带 Windows 互操作的 WSL 中，点击「用 jAccount 登录」会把学校官方认证窗口置于浏览器前方。再次点击登录会唤起已打开的认证窗口。完成认证后，窗口会隐藏，原网页显示「正在登录」，并在 Canvas 与教务连接后进入工作台。浏览器无需安装扩展。等待认证时可以切回学校窗口或取消登录。Windows 可直接运行 `Canvas-Helper-1.5.15-Windows-x64.exe --serve-web --port 13333`。配置了 GTK/WebKit 的 Linux 图形桌面也可以使用学校窗口。

**线上下载页**　服务器以 `--public-origin https://站点地址 --downloads-only` 运行。首页分五页介绍工作台、日程与待办、课程资料和课程 AI。访问 `/index.html#download` 可直达 Windows x64 和 Android APK 下载以及开发者联系方式。校园网 HTTP 入口使用 Nginx 的 80 端口，直接提供下载页和 `/srv/canvas-helper-downloads/v版本号/` 中的安装包。配置此入口时，请用下载页配置替换原有的 HTTPS 跳转规则。[Nginx 配置](deploy/nginx/downloads-http.conf) · [GitHub HTTPS 下载页](https://github.com/serendipitylin0731/Canvas_helper_for_SJTU/releases/latest)

## 课程 AI 助教

进入课程、作业或资料预览后，点「问 AI」打开可调整大小的浮窗。Enter 发送，Ctrl+Enter 换行。发送后可继续起草下一条问题，回答边生成边显示，支持 Markdown 表格、列表、代码和数学公式。

- 电脑可用 Ctrl+V 粘贴截图、上传图片或框选页面。手机可上传图片、拍照或截取课程页面。一条消息最多附六张图，发送前可以逐张移除。
- 带图问题自动使用 Qwen。纯文字通常使用 DeepSeek 对话模型，证明或推导类问题使用推理模型。[交大模型 API 文档](https://claw.sjtu.edu.cn/guide/sjtu-api/)
- **使用自己的密钥**　在设置或对话窗口中的「连接」配置交大个人 AI 密钥。安卓直接连接学校，网页和桌面由其配套服务转发。AI 密钥仅用于模型调用。
- **使用服务端密钥**　在运行网页服务的目录中创建 `.env`，设置 `API_BASE_URL=https://models.sjtu.edu.cn/api/v1` 和 `API_key=你的学校模型密钥`，再启动服务。Windows 独立版可读取 EXE 同目录的 `.env`。密钥不随代码、安装包或网页资源发布。
- 网关对同一密钥执行每 60 秒最多 20 次请求的限制，并显示服务器的限流反馈。安卓直连、不同主机或其他客户端使用同一密钥时，合计次数以校方接口为准。一次提问只调用选中的一个模型。

若让手机使用自己的网页服务，可在服务器配置 HTTPS 反向代理并保留外部 `Host`，以 `python3 -m web.server --public-origin https://你的服务域名` 启动。运行 `python3 -m web.server --show-pair-code` 可在自己的终端查看配对码。安卓选择「自建 Canvas Helper 服务」并填写 HTTPS 地址及配对码。此配对码仅用于安卓调用自建 AI 服务。学生打开网页版可直接登录自己的 Canvas 账号。

## 首次使用

1. 打开应用时先检查当前登录环境。已登录且授权有效时直接进入首页；未登录时，安卓和桌面版打开学校官方 jAccount 窗口，网页版点击「用 jAccount 登录」即打开学校认证，完成后回到应用。完成一次统一认证后，Canvas 和教学信息服务网分别建立自己的会话。启动时会在后台连接教务，首次未成功会自动再试一次，两轮期间首页仍可使用。密码和二次验证始终在学校页面完成。安卓使用本 App 的学校登录窗口，Windows 使用本应用的 WebView2 配置。手机上其他 App 或桌面其他浏览器里的登录资料由系统隔离。主动退出后，下一次启动会等待你再次选择登录。[交大统一认证](https://developer.sjtu.edu.cn/auth/jaccount.html)
2. 如需作业提醒，登录后在设置中打开「截止提醒」，并允许系统通知。App 在截止前 24 小时和 1 小时两个时段检查未提交作业，同一截止时间的同一时段只提醒一次。Android 大约每 30 分钟安排一次联网检查，省电模式和网络状态会影响送达时间。
3. 在首页或日程页点「刷新」，即可核对教务排课、交我办日程和 Canvas 数据。已有登录可直接同步；登录过期时会打开学校的 jAccount 页面。可通过学校网页或交我办完成登录。如果首次连接中断或 20 秒内未显示登录内容，App 会切换到教务登录页。也可以随时点「改用教务登录页」，在学校页面选择「通过 jAccount 登录」。返回后，客户端在刚登录的学校网页中查询课表或成绩，确认成功后自动返回。查询失败时可看到具体接口和错误，也可点「检查登录」。各学期排课按日期合并，正式成绩可在「成绩」页单独同步。

## 日常操作

- **待办** 显示课程、作业标题和截止时间。72 小时以外显示日期和时刻，超过 24 小时至 72 小时按天和小时显示，例如「剩 2 天 5 小时」，24 小时以内按小时和分钟显示，例如「剩 3 小时 5 分钟」。已截止且未提交的作业显示红色提醒。点击可查看作业说明、附件和提交记录。
- **课程** 可切换进行中和全部课程。每门课程将作业分为已评分、已提交、已截止、进行中和未设截止日期。数值评分低于满分的 60% 时显示红色，达到 60% 且低于 75% 时显示黄色。列表预取标题与得分，打开作业后读取说明。缺少截止时间时使用可用期的结束时间。课程另提供按 Canvas 原有文件夹层级组织的资料、课程视频文件，以及新版课堂视频中开放的逐节录播。
- **课程文件** 打开课程的「文件」标签，逐级浏览老师发布的文件夹。带编号的文件夹和文件按自然顺序显示，例如「第 2 讲」排在「第 10 讲」前。登录后会在后台优先读取进行中课程的目录和文件名称，切换文件夹可直接使用本次会话的清单。打开文件时才加载该文件的内容。点击路径中的目录名可返回该层，点击文件可预览或下载原件。
- **Windows 窗口** 点击左上角标志可回到首页。顶部空白处可以拖动或双击最大化。左侧栏底部依次为「刷新」「收起侧栏」和「设置」。收起后仍可点击刷新和各页图标。在设置中可启用开机自动启动、记住学校登录状态，并选择关闭时询问、留在系统托盘或完全退出。默认关闭时会弹出居中对话框，可选择最小化到系统托盘、完全退出或取消。点托盘图标可恢复窗口。学校会话到期后会再次要求 jAccount 验证。
- **Windows 本地课程文件**　在「课程 → 文件 → 本地课程文件」点「添加文件」可多选。程序把原件复制到 EXE 同目录下的 `课程资料/<Canvas 用户编号>/<课程编号>/`。同名同内容的文件会跳过，同名不同内容的文件会保留两份。点击列表中的文件可在应用内预览，在预览中点「问 AI」发送问题时会附上当前预览片段或画面。
- **文件预览** PowerPoint（PPT、PPTX）以幻灯片画面显示文字、图形和内嵌图片，可按张查看。PDF 可连续上下滚动。Word、Excel 及 OpenDocument 在设备上排版，支持图片、表格及工作表。演示动画、宏和特殊字体的效果以原件为准。
- **其他常用格式** 图片支持缩放，GIF 保留动画。CSV/TSV 显示为表格，文本和代码可读取 UTF-8、UTF-16 和 GB18030 中文，ZIP/JAR 可浏览目录。音频和视频可直接播放，具体编码由手机系统解码。工具栏可下载原件，或选择「保存并用其他应用打开」。
- **课堂录播** 新版课堂录播在 App 的原生播放器播放，下载按钮随平台授权显示。双视角默认以大小窗叠放，可拖动小窗或轻触交换主副画面；也可切至单画面。两路共用进度和播放控制，只输出一路声音。已核对的课堂录播中，视角 1 拍摄讲台与黑板，视角 5 录制讲台电脑屏幕。每节课可用的视角由平台决定。
- **作业提交** 在开放文件提交的作业里选择一个或多个文件，也可以从图库、文件管理器或支持系统分享的微信、QQ 版本分享给 Canvas Helper。选择课程和作业，核对文件后确认提交。聊天应用若仅提供内部转发，可先保存到文件库。
- **今日日程** 首页保留 06:00–23:00 的时间轴。课程按节次换算到时段，时间冲突的安排并排显示，全天和轴外事项单独列出。自建日程可以编辑、删除，按账号保存在本机。桌面宽度下，侧栏顶部可收起导航，收起后点击主工具栏的「展开侧栏」即可恢复。[学校上课时间表](https://sais.sjtu.edu.cn/bksrcpy/523.html)
- **交我办** 使用 jAccount 登录的 Android、Windows 和本机登录窗口网页版会在打开首页、切周和刷新时自动同步交我办日程，页面停留在前台时也会定期更新。日历要求再次认证时，点「刷新」即可继续登录。连接中断时保留上次成功同步的安排。纯浏览器模式可在刷新结果里点「导入文件」，选择从学校页面导出的教务或交我办日程文件。「思源码」和「扫一扫」是 Android 客户端专属入口，并排显示在「今日概览」下方。「思源码」打开交我办。「扫一扫」直接打开交我办的扫码页。旧版交我办未提供入口时会打开交我办首页。[交大日历](https://calendar.sjtu.edu.cn/ui/calendar) · [思源码接口说明](https://developer.sjtu.edu.cn/api/unicode.html)
- **批量添加个人日程**　在首页或日程页打开「添加日程」，用「再添加一条」录入不同安排，或用「复制」复用已有草稿后调整日期、时间或地点。一次保存后，每条日程都可单独编辑或删除。
- **本周日程** 七天共用 06:00–23:00 时间轴，按实际起止时间显示教务课程、Canvas 课程日历、交我办日程和个人日程。已有对应学期的教务课表时，交我办的课程订阅以教务排课为准。课程使用交大红，会议、讲座、预约和个人日程使用蓝色，同一时段的安排并排显示。全天、时间待定和轴外事项列在对应日期上方。可横向滑动查看整周，点日期查看当天，点日程查看时间、地点等详情。用上一周、下一周或日期选择器可跨学期浏览。
- **成绩** 底部「成绩」按学期显示本科教务网的个人选课、正式成绩和每门课的学分、绩点。修读总学分包含未评分课程，未评分的绩点显示为「-」。学期 GPA 按已公布绩点的课程学分加权计算，通过制课程单独显示。课程内的「课程评分」显示该课程的 Canvas 当前评分、课程总评及各项作业得分。作业详情和课程评分列表均按「得分/满分」展示，例如 96/100。
- **外观与账户** 设置提供跟随系统、浅色和深色三种模式。浅色模式使用近白底色和白色卡片，深色模式使用近黑底色和炭灰卡片。书本图标、主要按钮和选中项使用交大校徽标准红（#C8161E），深色模式中的红色小字和线条适度提亮。Android、网页版和 Windows 版共享一层缓慢移动的浅灰色光影，退至后台时暂停。启用系统「减少动态效果」后，光影保持静止。退出会清除本机账号、教务缓存和网页登录状态。[上海交通大学色彩规范](https://vi.sjtu.edu.cn/index.php/articles/base/3)

刷新按钮会保留当前内容，在后台核对本页的数据。首页和日程页读取 Canvas 与所选日期对应的教务排课，使用共享学校登录的账号也会刷新所选周的交我办日程，成绩页读取各学期的教务成绩，课程和作业页读取 Canvas。内容变化时提示「更新完成」，相同时提示「已经是最新版」。如需补齐多个学期的课表，在「教学校历与学期起点」页点「刷新」。

## 课表日期

应用优先使用教务返回的第一周日期，并内置 2024–2025、2025–2026 学年和 2026–2027 秋季学期的校历起点。教务仅返回周次且缺少起点的学期，可在「教学校历与学期起点」补录第一周周一。2026 年校级放假和调课安排已纳入常规本科课表。个别课程临时调课及独立校区安排以学院通知为准。[交大历年校历](https://jwc.sjtu.edu.cn/jxxl/lnxl.htm) · [2026 年放假及调课通知](https://www.sjtu.edu.cn/tg/20251126/217243.html)

## 数据与权限

安卓通过 jAccount 建立 Canvas 会话，个人 AI 密钥由 Android Keystore 加密保存在设备上。应用直接请求学校和学校返回的文件存储地址。学生在学校网页内完成教务认证。设备只在选择文件和保存下载时使用系统授予的文件访问权限。构建过程无需学生密钥。仓库忽略本地 `.env`、签名密钥和构建产物。

## 构建与测试

使用 JDK 17、Android SDK Platform 35 和项目自带的 Gradle Wrapper。为降低 WSL 的内存峰值，项目默认使用一个 Gradle worker，JVM 堆上限为 768 MiB，构建完成后释放 Gradle 进程。日常验证运行以下构建和 Node 测试。

```sh
./gradlew :app:assembleDebug :app:lintDebug
node --test --test-concurrency=1 tests/*.test.js
python3 -m unittest discover -s tests -p 'test_*.py'
```

调试 APK 位于 `app/build/outputs/apk/debug/app-debug.apk`。GitHub Actions 在推送和拉取请求时执行上述检查并保存 APK。

需要验证 Android 系统交互时，可在独立的安卓真机上运行以下测试。测试 APK 验证系统提醒任务注册，并使用本地模拟响应覆盖分页、multipart 上传、跨域鉴权、201 和 303 确认、提交回执、扩展名检查和 Word 文档识别。

```sh
./gradlew :app:assembleDebugAndroidTest
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell am instrument -w cn.sjtu.canvashelper.test/cn.sjtu.canvashelper.ContractChecks
# 从独立测试 App 分享一份文本附件，验证接收和选作业页面
adb shell am start -n cn.sjtu.canvashelper.test/cn.sjtu.canvashelper.ShareFixture
```

[Canvas 文件上传协议](https://developerdocs.instructure.com/services/canvas/basics/file.file_uploads) · [作业提交 API](https://developerdocs.instructure.com/services/canvas/resources/submissions)

## 其他平台打包

先在 Windows x64 上安装 `desktop/requirements.txt`，运行 `py -3 desktop/build_windows.py` 生成自带 Python 的桌面 EXE。再运行 `python3 scripts/package_web.py`，会将已构建的 EXE 随网页版 ZIP 分发，并生成单独的浏览器扩展 ZIP。三个平台的分发产物均放在 Git 忽略的 `release/<版本号>/` 目录。
