# 连续牌局 Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development. Independent files have explicit owners; root integrates the room state machine.

**Goal:** 自动运行牌局，可靠处理进退和补分，保存每日成绩并提供桌面/手机界面。

**Architecture:** server.js 管理房间和参与者快照；engine.js 处理纯牌型和分池；scores.js 管理按北京时间分日的余额、成绩和历史。前端仅渲染服务端状态。

**Tech Stack:** Node.js、ws、node:test、原生 HTML/CSS/JS。

## 1. 建立规则与流程回归

- [x] 在 test/engine.test.js 用确定牌面断言牌型等级、踢脚、小顺子和分层边池；旧代码需先出现预期失败。
- [x] 在 test/helpers.js 提供临时 DATA_DIR、动态端口、就绪判据、WS 超时与进程清理。
- [x] 在 test/flow.test.js 覆盖无需 ready/next 的连续两局、中途加入/离开、全下退出、补分与同日余额恢复。
- [x] 将 test/smoke.js 改为安全的隔离测试入口，不删除真实战绩。

运行：`node --test test/engine.test.js test/flow.test.js`。网络测试需要允许本机回环连接。

## 2. 每日成绩模块

- [x] 先编写 test/scores.test.js，在临时目录和可注入时钟下验证午夜重置、归档、补分不计净赢、重启、幂等和迁移。
- [x] 实现 scores.js 的 createScoreStore、dayKey、getBalance、recordHand、rebuy、getSummary；旧日结算只更新旧日余额。
- [x] 原子保存 scores.json；损坏数据报错，不能静默覆盖。

调用契约示例：
```js
const scores = createScoreStore({ dataDir: DATA_DIR, names: ALLOWED_NAMES, startChips: 1000, legacyHistory: history });
const balance = scores.getBalance(name, dayKey());
scores.recordHand({ id: crypto.randomUUID(), day: handDay, time: new Date().toISOString(), handNo, board, pot, winners, entries });
```

运行：`node --test test/scores.test.js`，预期所有测试通过。

## 3. 服务端流程

- [x] 根据规则红测试提取 engine.js 并固定 scoreNum 比较长度。
- [x] 用 handParticipants 保存本局独立快照，removePlayer 保留已下注贡献和全下结算资格。
- [x] 自动首局/续局计时，人数不足等待；加入、退出、重连、补分更新条件。
- [x] 每局记录开始日，下一局前同步每日余额；成绩和补分写入 scores。
- [x] 增加 /api/scores 和客户端倒计时/每日成绩字段，保留原协议兼容。
- [x] 校验合法动作后才取消行动计时，支持队列重连，拒绝同连接重复身份。

运行：`node --check server.js` 和完整流程测试。

## 4. 前端与布局

- [x] 先用 test/ui.test.js 覆盖关键状态渲染和重连。
- [x] 改造 index.html、app.js、style.css：桌面/移动牌桌、独立手牌、自动续局、补分、每日汇总和历史日期明细。
- [x] 自动重连、可见错误提示、防重复动作；不在客户端裁决规则。
- [x] 在真实浏览器检验 320、360、390、768、1440 宽度及横屏，记录遮挡和溢出并修复。

## 5. 集成与交付

- [x] 审查需求覆盖，再审查状态、计时和持久化可靠性。
- [x] 运行完整单元/流程/冒烟和浏览器验证；新失败先定位后修复。
- [x] 更新 HANDOVER.md 中流程、协议、测试和成绩说明，给出本地预览和实际验证结果。

无 Git 仓库，不创建提交；不触发线上发布。

## 6. 手机分页与交互音效（追加需求）

- [x] 手机拆为牌局、成绩、动态三页，左右循环切换，默认牌局；普通状态保持当前页，新本人回合自动返回牌局。
- [x] 牌桌/手牌内部滚动区与行动/补分固定区分离；桌面继续两列显示全部信息。
- [x] Web Audio 合成七种轻量音效，首次用户手势解锁，静音偏好持久化；重复包、恢复会话及历史旧事件不重播。
- [x] UI 与音频测试先失败后通过，最终整套77/77、连续两局冒烟及六视口真实浏览器验证通过。
- [x] 检查原云项目发布入口；当前 WorkBuddy 发布工具不可用，现有 Sites 账户无该项目。用户允许不能发布时交付本地，未创建新站点或执行云写入。

## 7. 加大音效、暗牌保密、赢家最佳牌及发牌动画（追加需求）

- [x] 音频先红后绿，固定总输出增益由 0.1 提升到 0.4。
- [x] 引擎先红后绿，返回稳定的实际最佳五张与清晰牌型，保持旧评分 API 兼容。
- [x] 服务端先红后绿，弃牌获胜不披露底牌或牌型；状态、日志、新归档与历史接口统一处理。
- [x] 真摊牌按玩家聚合主池/边池收益与最佳牌，确定牌面验证主池并列、两种边池赢家和离桌全下。
- [x] UI 先红后绿，赢家面板、最佳五张、公共牌高亮与逐张发牌动画，稳定 DOM 和动画去重，支持减少动态效果。
- [x] 补齐矮屏结算首屏验证与内部滚动修复，重复状态保留用户滚动，新局恢复牌桌。320×568、844×390、390×844 真实首屏验收通过。
- [x] 完整回归 95/95、连续两局冒烟、真实浏览器暗牌/赢家/动画验收通过；隐藏信息页跨续局归顶边界先红后绿并在横屏实测通过。交接与最新上传包已更新，包内 10 个运行文件逐一校验与本地源码相同，未包含真实成绩数据。

## 8. 五倍音效、刘海安全区与行动时手牌可见性（v1.0.2）

- [x] 音频先红后绿，总增益 0.4→2，统一峰值压缩总线，静音和恢复保留正确增益。
- [x] 手牌与操作控件移出独立牌桌滚动区；四边安全区、visualViewport 可视高度/顶部偏移、缩放保护与字号适配。
- [x] UI 先红后绿，覆盖操作区、视口变化、动画不重播及页面保持；独立复审复现窄横屏加注裁切和极矮公共牌窗口问题。
- [x] 极矮横屏合并顶部工具栏/分页并优化两行44px行动区；新增回归先43绿/2红后45绿，真实浏览器十场景先红后绿，公共牌整行、手牌与全部操作可见。
- [x] 完整102/102、连续两局冒烟、六种综合布局、三种赢家首屏、暗牌保密、跨续局滚动、四尺寸版本标识与独立复审通过；Safari实机未接入，模拟与实机边界写入交接。
- [x] 更新 v1.0.2 运行包并逐一校验10个运行文件SHA256与本地源码一致，排除真实成绩数据。
