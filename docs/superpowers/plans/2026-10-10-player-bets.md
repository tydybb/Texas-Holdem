# 每家下注与加注明细 Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development. raise_details owns server.js and flow.test.js; table_ui owns app.js/style.css/index.html/ui.test.js; root owns version/docs/browser QA/package. No Git repository exists; do not create commits.

**Goal:** 每个玩家座位直接展示其动作和加注量，牌局与历史提供完整公开下注明细。

**Architecture:** 服务端在合法动作后保存完整 actions；玩家摘要按轮清空、全局最近加注保持兼容。前端读取公开数据，原生 details 在独立牌局滚动区内展开，不变动手牌/操作固定区。

**Tech Stack:** 原生 HTML/CSS/JS、Node test、HTTP/WebSocket、Chrome/Playwright。

## 1. 服务端公开明细

- [x] 在 `poker/test/flow.test.js` 增加并运行失败回归：盲注/多人加注按 seq 排序；paid/增量/to 不混淆；跟注保留本人最近加注；非法请求不入账（七项新测试缺 actions 的失败基线确认）。
- [x] 在 `poker/server.js` 增加 actions 与每人 lastAction/lastRaise；在 postBlind、合法 applyAction、超时及有效离桌弃牌记录；clearBets 清摘要，startHand 清完整本手；publicStateFor 公开，recordHistory 随成绩归档。
- [x] 验证短全下与跟注转换、街道/新手、自动行动、离桌一次性、观战/重连隐私，以及两份历史 API 与成绩重启留存（flow 28/28、calendar/scores 19/19，独立重点九项复验通过）。

## 2. 每家展示与明细查看

- [x] 在 `poker/test/ui.test.js` 补先失败回归：各座动作/个人加注不同、金额安全转义、不同轮无旧摘要、筛选/重复包保持、新手一次关闭、旧历史没有虚构动作（十项新增先失败后通过，包含waiting及历史焦点回归）。
- [x] `poker/public/app.js` 读取摘要并生成动作文本；`index.html` 在 winner-panel 后加入 #bet-details/#bet-summary/#bet-player/#bet-list；`style.css` 使座位摘要在最小格内不裁切、面板控件≥44px（桌面间距收紧后全部按钮与最近加注初屏可见）。
- [x] 历史每手 `details.hand-actions` 保存角色过滤后的动作行，旧记录兼容；保持稳定牌节点、暗牌保密及声音去重。

## 3. 验证与交付

- [x] Chrome 用真实 HTTP/WS 多人连续加注检查所有座位，并用五玩家、四位金额固定渲染场景检查 1440/768/390/320/568/844 尺寸及刘海横屏，检查文本边界、座位间/牌面重叠、过滤、重复状态和新局清理（十三布局通过，历史API与键盘原生操作通过）。
- [x] 运行 `npm test` 135/135、`npm run smoke` 连续两局、JS语法检查；综合六布局、赢家三布局、暗牌、刘海十场景、牌面六尺寸和结果/最近加注十三场景均通过，独立只读复审通过。
- [x] `npm run version:bump` 一次至 1.0.4；四尺寸启动后登录版号和静态资源验证通过，更新 HANDOVER。
- [x] 保留 v1.0.3 旧包，生成 v1.0.4 与最新包；24个运行文件逐 SHA256 对照源码一致，14项人物素材/许可证完整，排除真实 data/node_modules/test/docs，真实data文件数仍为0。

原云发布工具仍不可用；完成授权的本地代码与运行包，不创建新域名。全部测试使用独立 DATA_DIR。
