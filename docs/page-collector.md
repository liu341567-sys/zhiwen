# 百家号与今日头条文章页采集器

如果栖页提示找不到文章编辑器，先保留原来的任务。采集器能记录标题框、正文区、封面控件和发布按钮的结构。无需输入真实稿件，也无需点击发布。

## 在栖页里采集

1. 打开「发布 → 发布记录」，点击对应计划的「详情」，在出错的一行点「更多 → 采集页面」。也可以点「发布 → 页面采集器」，搜索并选择出错的百家号或头条号环境。
2. 栖页会用这个环境的登录状态单独打开一个新建文章页。等页面加载完成。如果遇到登录或验证，请关闭采集窗口，回「环境」完成登录或验证后再打开。
3. 只想看定位结果时，点右上角「生成报告」。想记录操作顺序时，点「开始记录」，依次点击标题框、正文区和「选择封面」入口，然后点「停止并预览」。面板挡住控件时可以点「收起」。某个控件找不到就跳过，页面仍能生成报告。
4. 核对预览，点「导出 JSON」或「复制报告」。可将 JSON 和你看到的报错一起发给排查人员，无需附上账号信息或原稿。退出采集窗口前请导出，关闭窗口或刷新会丢失本次手动记录。

**今日头条**　先点「生成报告」即可检查标题框、正文、单图和「引用 AI」等控件。排查封面时可记录从「添加封面」到「上传图片」的操作，保持上传区打开再导出。排查定时时可点「定时发布」，在页面底部选择日期、小时和分钟后直接导出。请勿提交。采集器会拦截「预览并发布」「预览并定时发布」和「确认发布」。0.3.57 起 `schedulePicker` 记录定时区位置、日期、小时、分钟、时间摘要与预览按钮的数量，不导出输入值。页面报告文件名前缀为 `qiye-toutiao-page-`，后台任务报告为 `qiye-toutiao-task-`。

**采集定时弹窗**　从 0.3.45 开始，点「开始记录」，再点编辑页的「定时发布」。弹窗打开后选择日期、小时和分钟，保持弹窗打开，点采集器的「停止并预览」导出 JSON。无需点弹窗里的确认按钮。若弹窗始终没有出现，也可直接导出当时的报告。

**不要在采集时试发。** 采集器不会创建发布任务。栖页采集窗口会拦截已知发布按钮和发布接口，但页面仍会连接平台，平台可能自动保存输入。不要在同一账号执行发布时编辑或修改草稿。「结果未知」不影响后续任务，栖页也不会自动重发。

## 失败任务的报告

定时任务出错时优先导出该条的「诊断」。从 0.3.44 起，步骤会区分查找定时入口、打开弹窗、选择时分、核对时间、点击定时提交和等待回执。如需补记定时结果，可参考百家号作品记录。不要为了采集而重新提交。

从 0.3.40 开始，后台发文脚本失败时会尽量保存当时的结构和已执行步骤。若该行有「诊断」，可直接导出这一份，**无需重试**。它与「采集页面」的前台结果互补。前者用于定位实际失败步骤，后者用于排查手动操作时页面是否发生变化。

从 0.3.47 开始，如果 `phase` 是 `navigation`，请先看 `navigation.outcome`。这表示任务停在新建文章页加载阶段，尚未填写或提交。旧版此时的 `missing-title` 可能来自加载过程中的临时页面。新版会等待主页面加载完成，并在确认标题框和正文区稳定后才开始检查稿件。重定向不会无限延长等待时间。

- `network`、`http`、`timeout` 分别表示连接失败、HTTP 状态异常和等待超时。部分短暂故障可在写入前另开窗口一次。加载中断时的网络错误码 `-3` 表示请求被取消，如果后续页面已正常就绪，不必单独处理这个错误码。
- `not-editor`、`login` 和 `loop` 分别表示未进入允许的新建页、需要登录或验证、页面反复跳转。请在对应环境检查账号状态。若为 `missing-fields`，页面已加载，仍未找到可用编辑区，可在原计划点「更多 → 采集页面」。
- `interruptedWhilePreparing` 表示准备稿件时发生跳转。此时不自动重发，建议检查平台是否已保存草稿。

从 0.3.41 开始，任务报告可标出触发保护的字段。旧报告不会补写这些字段。请先读 `actions` 的最后一步，`page.match` 为 `ready` 只说明标题框和正文区都找到了。

- `existing-draft` 表示页面存在其他内容或不能确定为空。0.3.46 起，发布时使用独立临时窗口。写入前发现其他内容会自动另开一个临时窗口，最多一次。若两个窗口仍有旧内容，请先保留原稿。可先导出诊断，再在百家号保存草稿并退出编辑后重试。写入后发现冲突时会停止。
- `isolatedEditor` 为 `true` 表示使用了临时发布窗口。`draft.coverIndicators` 只说明检测到了图片、加载中的图片或背景图，不能据此确定是平台恢复的封面，报告不包含图片地址。
- `cover-required` 表示该页面要求封面。若标题和正文都为 `empty` 且 `draft.cover` 为 `false`，编辑页在检查时已是空白。到「发布记录 → 详情」点「补封面」，选图并确认，即可继续原任务。0.3.41 已保存相应诊断的未提交任务也支持补图。批次已暂停时还需点「继续执行」。
- 今日头条的 `upload-cover` 表示开始选择文件。`file-input` 表示未能确定本地控件或未能交付文件。下一步的 `method` 区分浏览器选择器与常驻文件框。`check-cover-confirm` 表示正在核对上传结果与单图操作，`select-cover` 表示尝试点选明确未选中的单张新图，`confirm-cover` 表示点击了封面确认，和文章的 `confirm-publish` 是两个步骤。若确认后未关闭弹窗或未显示单张封面，0.3.56 起记录 `check-cover-result`。
- 在 0.3.56 及以后的报告中查看上述封面步骤的 `reason`。弹窗仍打开时，`page.coverUpload` 可显示识别到的确认控件数量、选图计数类型、可用状态、缩略图和已加载数量、处理状态及错误分类。没有缩略图记录并不能证明平台未接收文件。报告不包含图片、文件名、地址或弹窗原文。
- `check-headings` 表示编辑器中的正文或标题层级与本次稿件不一致。先检查「核对任务 → 看全文」中的层级和平台实际支持的标题格式，核对平台作品记录后再处理。
- 从 0.3.55 起，头条带小标题的稿件核对失败时查看 `check-headings`，普通正文查看 `check-body`。`reason` 区分段数、文字、小标题缺失、多余或层级异常、结构异常及意外媒体。`block` 从 1 开始，跳过空段。能解析段落时会记录原稿和编辑器各自的非空段数、小标题数，能定位到单段时还会记录该段的期望级别和实际级别（0 代表普通段落）。这些字段不含稿件原文，旧报告无法回填。
- `set-ai-declaration` 和 `verify-ai-declaration` 分别表示设置和核对百家号的「采用 AI 生成内容」或今日头条的「引用 AI」。如果此处出错，可以在采集器中定位「创作声明」，开始记录后操作这一个复选框，停止记录并导出报告，无需发布。内置采集器从 0.3.53 起用 `ai-declaration` 标记识别到的控件，不导出复选框的值或周围文案。
- `click-publish` 或 `confirm-publish` 表示脚本已进入提交阶段。回执不明时，请先核实平台的作品记录。
- 从 0.3.52 起，即使提交后已离开编辑页，报告也尽量保留提交前的步骤。此时请同时查看 `phase` 与 `submission`，不要根据最后一条准备步骤或 `not-editor` 判断是否已提交。

升级后未完成批次保持暂停。确认稿件未提交并处理问题后，才对「未提交」任务选择「重试」。批次已暂停时还需要点「继续执行」，这会恢复本批其他可执行任务。

## 百家号独立脚本

使用其他 Chromium 浏览器时，可[下载独立脚本 Qiye-Baijiahao-Collector.user.js](https://raw.githubusercontent.com/liu341567-sys/zhiwen/v0.3.45/userscripts/0.3.45/Qiye-Baijiahao-Collector.user.js)。在支持用户脚本的管理器（例如 Tampermonkey）中导入此文件，或新建脚本后用该文件全文替换模板并保存。打开或刷新[百家号文章编辑页](https://baijiahao.baidu.com/builder/rc/edit?type=news)，按上文第 3、4 步操作。结束后可停用脚本。

独立版使用当前浏览器的登录状态，不会导入栖页的会话。它只在记录期间尝试拦截已识别的提交操作，无法提供栖页采集窗口的网络拦截。排查栖页内的失败时请优先使用内置入口。

## 报告里有什么

| 字段 | 用途 |
| --- | --- |
| `platform` | `baijiahao` 为百家号，`toutiao` 为今日头条。头条请使用内置采集器。 |
| `source` | `worker` 是失败时的后台记录，`window` 是栖页手动采集，`userscript` 是独立脚本 |
| `page.match` | `ready` 仅表示已定位标题和正文。`missing-title` 和 `missing-body` 表示对应控件缺失。`ambiguous-*` 表示候选过多。`inaccessible-frame` 表示正文框架不可访问。`login` 表示需要登录或验证 |
| `page.scheduleEntries`、`page.scheduleControls`、`page.scheduleMenus` | 定时入口、弹窗控件、当前可见的日期或时间下拉菜单。只记录结构，方便核对脚本定位 |
| `page.controls`、`page.frames` | 控件类别、受限 CSS 定位符、是否可编辑、框架可访问性、封面模式等。不能安全提取的定位符留空 |
| `actions` | 后台执行步骤，或手动记录的点击、聚焦、输入及更改类型和相对时间。手动记录最多 2 分钟或 100 步 |
| `actions[].field`、`attempt`、`reason` | 0.3.49 起，后台定时操作可记录控件名称、选择次数和预设失败原因。日期为 `date`，小时为 `hour`，分钟为 `minute`，组合输入框为 `time` 或 `combined`。提交前核对时不计次数。不会记录具体排期或菜单原文。 |
| `actions[].menu` | 0.3.50 起，定时选择失败时可记录下拉菜单数量 `count`、控件展开标记 `expanded`、当前读取的选项数 `options` 和关联状态 `relation`。其中 `linked` 为直接关联，`recovered` 为重新识别的菜单，`new` 为新出现的菜单，`absent` 为未出现，`unmatched` 为无法关联，`foreign` 为关联到其他控件，`ambiguous` 为多个候选，`hidden` 为尚不可见。未确认菜单时选项数为 0。不记录关联标识或选项文字。 |
| `actions[].scan` | 0.3.52 起，查找虚拟列表选项失败时可记录已读到的不同时分数值个数 `distinct`、滚动次数 `scrolls` 和方向键次数 `keys`。不包含选项内容。 |
| `submission` | 0.3.52 起，提交阶段异常时记录是否定时 `timed`、是否跳转 `redirected`、表单时间核对结果 `form` 和接口状态 `api`。`form` 为 `matched`、`different` 或 `unknown`。`api` 的 `no-time` 表示收到业务成功响应但未确认排期，`conflict` 表示状态或时间冲突，`rejected` 表示业务未成功。其他未完成状态不代表平台未接收。 |
| `draft`、`suppliedCover` | 后台检查时的标题、正文、已有封面状态，以及本次任务是否配图。`matches` 表示与核对稿相符。其他状态包括空白、空白字符、提示、文字、媒体或链接 |
| `editorAttempt` | 0.3.42 起，1 为首次新建，2 为另开的独立窗口。0.3.47 起，`reopenReason` 区分首次加载失败（`load`）和发现旧稿（`existing-draft`）。`elapsedMs` 和 `actions` 对应最后一次打开的页面 |
| `navigation`、`previousNavigation` | 本次及首次窗口的主页面记录。包括跳转次数 `redirects`、刷新次数 `reloads`、HTTP 状态 `httpStatus`、最近的网络错误码 `lastNetError`。从窗口启动到页面加载和编辑器就绪的耗时分别为 `loadMs` 和 `editorReadyMs`，单位为毫秒，未完成时对应字段可为空。 |
| `page.fields`、`page.coverConfirmations` | 快照中的控件内容类型和封面确认按钮类别。手动记录中的 `cover-confirm` 表示一次封面确认操作，不代表文章已经发布 |
| `page.scheduleCount`、`page.scheduleControls` | 识别到的定时入口数量、定时弹窗内的控件结构。仅在出现弹窗时记录对应控件，不含输入框的值 |
| `initial`、`page` | 手动记录开始和结束时的结构，可对比页面延迟加载或控件变化 |

报告保存在本机，不会自动上传。不记录输入值、按键、稿件、文件名、账号名、Cookie、网址参数、网络报文、截图或完整网页。手动记录只监听文章页和可访问的已识别正文框架。跨域框架不会被读取。请勿附送浏览器数据目录或登录凭证。

## 开发说明

- 使用 [@medv/finder 4.0.2](https://github.com/antonmedv/finder) 生成 CSS 定位符，内置 [MIT 许可](../src/publishing/vendor/finder.LICENSE.txt)。仅允许已知的标签和控件标识，生成后复核唯一性。记录面板、过滤规则和栖页任务对接在本仓库维护。
- 对照 [MatrixMedia](https://github.com/hanliang97/MatrixMedia/blob/0dcf3991046365e90f7f5b7610e5c860f0fcc274/src/main/services/upLoad/bjhArticle.js)、[cose](https://github.com/doocs/cose/blob/5d8992476aaac06ee0da2c9cf94468e5403cf017/packages/core/src/platforms/baijiahao.js) 和 [QianFan-Sync](https://github.com/DevilJie/QianFan-Sync/blob/cec7d48af2fdd4e93451f500a9e7dfb3e6a55768/backend/impl/baijiahao/platform.py) 公开的页面结构线索。百家号可能按账号提供不同界面。
- 今日头条文章控件与正式提交标志参考 [PostBot](https://github.com/gitcoffee-os/postbot/blob/4796ca9ab5f58036a2870b01b2f1fa36a7153900/src/media/publisher/platform/article/toutiao.publisher.ts)、[公开编辑页测试样例](https://github.com/LiChangZheng10086/doyin_ai_video/blob/5be2f1a3b048fe6325ef17541b623f453aa7ab7b/src/lib/fixtures/toutiao-publish-page.html) 和 [media-publisher](https://github.com/xdh5/media-publisher/blob/132ac855b3eb28d2cc38908a355070b9f42a3b05/src/main/services/upLoad/ttApiResponses.js) 的页面与回执信息。栖页只操作平台页面，未接入外部发布服务。
- 头条封面弹窗结构参考 [MatrixMedia](https://github.com/hanliang97/MatrixMedia/blob/8bac64538b2f58e2ceec2a137864844eb199cb0f/src/main/services/upLoad/wordControls.js#L247-L329) 和 [ai-ops-auto](https://github.com/PeterGuy326/ai-ops-auto/blob/0dcb36ffaaa04a3213977d50a6a17a0a6768ad61/src/ai_ops/publishers/toutiao.py#L52-L58) 的公开页面观察。
- 运行 `npm run export:collector` 可在 `dist` 生成包含本地依赖及许可的独立脚本。`npm run test:studio` 使用模拟页面和临时环境测试发文、失败诊断、导出和脱敏。
- 头条底部定时区、三项下拉菜单和预览流程参考 [QianFan-Sync 文章定时实现](https://github.com/DevilJie/QianFan-Sync/blob/cec7d48af2fdd4e93451f500a9e7dfb3e6a55768/backend/impl/toutiao/platform.py#L3052-L3209)。页面结构和账号权限以实际版本为准。
