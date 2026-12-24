# 百家号文章页采集器

如果栖页提示找不到文章编辑器，先保留原来的任务。采集器能记录标题框、正文区、封面控件和发布按钮的结构。无需输入真实稿件，也无需点击发布。

## 在栖页里采集

1. 打开「发布 → 发布记录」，在出错的一行点「采集页面」。也可以点「发布 → 页面采集器」，搜索并选择出错的百家号环境。
2. 栖页会用这个环境的登录状态单独打开一个新建文章页。等页面加载完成。如果遇到登录或验证，请关闭采集窗口，回「环境」完成登录或验证后再打开。
3. 只想看定位结果时，点右上角「生成报告」。想记录操作顺序时，点「开始记录」，依次点击标题框、正文区和「选择封面」入口，然后点「停止并预览」。面板挡住控件时可以点「收起」。某个控件找不到就跳过，页面仍能生成报告。
4. 核对预览，点「导出 JSON」或「复制报告」。可将 JSON 和你看到的报错一起发给排查人员，无需附上账号信息或原稿。退出采集窗口前请导出，关闭窗口或刷新会丢失本次手动记录。

**不要在采集时试发。** 采集器不会创建发布任务。栖页采集窗口会拦截已知发布按钮和发布接口，但页面仍会连接百家号，平台可能自动保存输入。不要在同一账号执行发布时编辑或修改草稿。遇到「待核实」先看百家号作品记录，避免重复发送。

## 失败任务的报告

从 0.3.40 开始，后台发文脚本失败时会尽量保存当时的结构和已执行步骤。若该行有「查看诊断报告」，可直接导出这一份，**无需重试**。它与「采集页面」的前台结果互补。前者用于定位实际失败步骤，后者用于排查手动操作时页面是否发生变化。

旧版本没有保留当时的网页，只能重新打开页面采集。升级后未完成批次保持暂停。确认稿件未提交并处理问题后，才对「待处理」任务选择「重试」。批次已暂停时还需要点「继续执行」，这会恢复本批其他可执行任务。

## 独立脚本

使用其他 Chromium 浏览器时，可[下载独立脚本 Qiye-Baijiahao-Collector.user.js](https://raw.githubusercontent.com/liu341567-sys/zhiwen/main/userscripts/0.3.40/Qiye-Baijiahao-Collector.user.js)。在支持用户脚本的管理器（例如 Tampermonkey）中导入此文件，或新建脚本后用该文件全文替换模板并保存。打开或刷新[百家号文章编辑页](https://baijiahao.baidu.com/builder/rc/edit?type=news)，按上文第 3、4 步操作。结束后可停用脚本。

独立版使用当前浏览器的登录状态，不会导入栖页的会话。它只在记录期间尝试拦截已识别的提交操作，无法提供栖页采集窗口的网络拦截。排查栖页内的失败时请优先使用内置入口。

## 报告里有什么

| 字段 | 用途 |
| --- | --- |
| `source` | `worker` 是失败时的后台记录，`window` 是栖页手动采集，`userscript` 是独立脚本 |
| `page.match` | `ready` 仅表示已定位标题和正文。`missing-title` 和 `missing-body` 表示对应控件缺失。`ambiguous-*` 表示候选过多。`inaccessible-frame` 表示正文框架不可访问。`login` 表示需要登录或验证 |
| `page.controls`、`page.frames` | 控件类别、受限 CSS 定位符、是否可编辑、框架可访问性、封面模式等。不能安全提取的定位符留空 |
| `actions` | 后台执行步骤，或手动记录的点击、聚焦、输入及更改类型和相对时间。手动记录最多 2 分钟或 100 步 |
| `initial`、`page` | 手动记录开始和结束时的结构，可对比页面延迟加载或控件变化 |

报告保存在本机，不会自动上传。不记录输入值、按键、稿件、文件名、账号名、Cookie、网址参数、网络报文、截图或完整网页。手动记录只监听文章页和可访问的已识别正文框架。跨域框架不会被读取。请勿附送浏览器数据目录或登录凭证。

## 开发说明

- 使用 [@medv/finder 4.0.2](https://github.com/antonmedv/finder) 生成 CSS 定位符，内置 [MIT 许可](../src/publishing/vendor/finder.LICENSE.txt)。仅允许已知的标签和控件标识，生成后复核唯一性。记录面板、过滤规则和栖页任务对接在本仓库维护。
- 对照 [MatrixMedia](https://github.com/hanliang97/MatrixMedia/blob/0dcf3991046365e90f7f5b7610e5c860f0fcc274/src/main/services/upLoad/bjhArticle.js)、[cose](https://github.com/doocs/cose/blob/5d8992476aaac06ee0da2c9cf94468e5403cf017/packages/core/src/platforms/baijiahao.js) 和 [QianFan-Sync](https://github.com/DevilJie/QianFan-Sync/blob/cec7d48af2fdd4e93451f500a9e7dfb3e6a55768/backend/impl/baijiahao/platform.py) 公开的页面结构线索。百家号可能按账号提供不同界面。
- 运行 `npm run export:collector` 可在 `dist` 生成包含本地依赖及许可的独立脚本。`npm run test:studio` 使用模拟页面和临时环境测试发文、失败诊断、导出和脱敏。
