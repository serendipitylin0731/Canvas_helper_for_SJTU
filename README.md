# Canvas Helper

上海交通大学学生使用的 Android 客户端。首页汇总交大 Canvas 控制面板待办与当天排课，底部可以切换课程、周课表和成绩。支持 Android 8.0 及以上版本，建议使用已更新的 Android System WebView。

[下载安装包](https://github.com/serendipitylin0731/Canvas_helper_for_SJTU/releases/latest) · [交大 Canvas](https://oc.sjtu.edu.cn/) · [教学信息服务网](https://i.sjtu.edu.cn/)

## 首次使用

1. 在交大 Canvas 的「账户 → 设置」生成个人访问密钥，打开 App 后粘贴并连接。之后启动时，App 会自动验证已保存的 Canvas 密钥，并独立尝试恢复本机的教务登录。成功的服务直接显示数据；需要重新认证时仍可使用主界面。
2. 如需作业提醒，保留登录页的提醒选项，并允许系统通知。App 在截止前 24 小时和 1 小时两个时段检查未提交作业，同一截止时间的同一时段只提醒一次。Android 大约每 30 分钟安排一次联网检查，省电模式和网络状态会影响送达时间。
3. 在「课表 → 同步教务课表」连接教学信息服务网。已有登录可直接同步；登录过期时会打开学校的 jAccount 页面。可通过学校网页或交我办完成登录。如果首次连接中断或 20 秒内未显示登录内容，App 会切换到教务登录页。也可以随时点「改用教务登录页」，在学校页面选择「通过 jAccount 登录」。返回后会检查教务登录状态，也可点「检查登录」。各学期排课按日期合并，正式成绩可在「成绩」页单独同步。

## 日常操作

- **待办** 显示课程、作业标题和截止时间。72 小时以外显示日期和时刻，24 至 72 小时显示剩余小时，24 小时以内显示剩余分钟。点击可查看作业说明、附件和提交记录。
- **课程** 可切换进行中和全部课程。每门课程列出有日期和无日期的作业、可访问的文件、课程视频文件，以及新版课堂视频中开放的逐节录播。
- **文件预览** PowerPoint（PPT、PPTX）以幻灯片画面显示文字、图形和内嵌图片，可按张查看。PDF 可连续上下滚动。Word、Excel 及 OpenDocument 在设备上排版，支持图片、表格及工作表。演示动画、宏和特殊字体的效果以原件为准。
- **其他常用格式** 图片支持缩放，GIF 保留动画。CSV/TSV 显示为表格，文本和代码可读取 UTF-8、UTF-16 和 GB18030 中文，ZIP/JAR 可浏览目录。音频和视频可直接播放，具体编码由手机系统解码。工具栏可下载原件，或选择「保存并用其他应用打开」。
- **课堂录播** 新版课堂录播在 App 的原生播放器播放，下载按钮随平台授权显示。双视角默认以大小窗叠放，可拖动小窗或轻触交换主副画面；也可切至单画面。两路共用进度和播放控制，只输出一路声音。已核对的课堂录播中，视角 1 拍摄讲台与黑板，视角 5 录制讲台电脑屏幕。每节课可用的视角由平台决定。
- **作业提交** 在开放文件提交的作业里选择一个或多个文件，也可以从图库、文件管理器或支持系统分享的微信、QQ 版本分享给 Canvas Helper。选择课程和作业，核对文件后确认提交。聊天应用若仅提供内部转发，可先保存到文件库。
- **课表** 用上一周、下一周或日期选择器跨学期浏览。轻触某一天可单独查看，轻触课程可查看教师、地点、教学班和节次。尚未同步教务时，页面仍可显示教师发布的 Canvas 课程日历事件。
- **成绩** 底部「成绩」按学期显示本科教务网已发布的正式成绩及学分。课程内的「课程评分」显示该课程的 Canvas 当前评分、课程总评及各项作业得分。作业详情和课程评分列表均按「得分/满分」展示，例如 96/100。
- **外观与账户** 设置提供跟随系统、浅色和深色三种模式。浅色模式使用近白底色和白色卡片，深色模式使用近黑底色和炭灰卡片。书本图标、主要按钮和选中项使用交大校徽标准红（#C8161E），深色模式中的红色小字和线条适度提亮。背景有缓慢移动的灰色光影，退至后台时暂停，并遵循减少动态效果设置。退出会清除本机账号、教务缓存和网页登录状态。[上海交通大学色彩规范](https://vi.sjtu.edu.cn/index.php/articles/base/3)

## 课表日期

应用优先使用教务返回的第一周日期，并内置 2024–2025、2025–2026 学年和 2026–2027 秋季学期的校历起点。教务仅返回周次且缺少起点的学期，可在「教学校历与学期起点」补录第一周周一。2026 年校级放假和调课安排已纳入常规本科课表。个别课程临时调课及独立校区安排以学院通知为准。[交大历年校历](https://jwc.sjtu.edu.cn/jxxl/lnxl.htm) · [2026 年放假及调课通知](https://www.sjtu.edu.cn/tg/20251126/217243.html)

## 数据与权限

Canvas 密钥经 Android Keystore 加密后保存在设备上。应用直接请求学校和学校返回的文件存储地址，存储服务收不到 Canvas 密钥。学生在学校网页内完成教务认证。设备只在选择文件和保存下载时使用系统授予的文件访问权限。构建过程无需学生密钥。仓库忽略本地 `.env`、签名密钥和构建产物。

## 构建与测试

使用 JDK 17、Android SDK Platform 35 和项目自带的 Gradle Wrapper。为降低 WSL 的内存峰值，项目默认使用一个 Gradle worker，JVM 堆上限为 768 MiB，构建完成后释放 Gradle 进程。日常验证运行以下构建和 Node 测试。

```sh
./gradlew :app:assembleDebug :app:lintDebug
node --test --test-concurrency=1 tests/*.test.js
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
