# 结算确认与下注可读性 Implementation Plan

**Goal:** 全员确认后续局，清晰呈现各家下注。
**Architecture:** 权威服务端确认门槛；客户端稳定结算按钮与公开进度；响应式座位大字与独立滚动牌桌。
**Tech Stack:** 原生JS/CSS/HTML、Node test、真实WS、Chrome Playwright。

- [x] 在 flow.test.js / ui.test.js 写缺一人、旧手、重复、离桌、断线、按钮与进度失败回归，确认失败后实现通过；追加跨下一手恢复断线清理回归先失败再通过。
- [x] server.js 用 tryNextHand 与每家 nextConfirmed 代替续局计时，修改 next 协议、finishHand/removePlayer/断线生命周期；取消结算自动踢出。
- [x] app.js/index.html 结算确认按钮、名单与待确认文案，保留断线重连与零分补分；style.css 放大行动/加注、本轮金额并保证布局。
- [x] 同批追加梭哈外框/头像高亮、ALL IN 标签与三次柔和光晕；减少动态效果静态降级，生命周期测试先失败后通过。
- [x] 改现有连续两局测试为显式确认（helpers/smoke/flow），141/141全部通过，确认续局的两手隔离冒烟及五份运行JS语法通过。
- [x] 浏览器真实五人确认与14结算布局、19下注/五家梭哈布局、真实梭哈及减少动态效果、13赢家/加注、6综合布局、10安全区模拟、暗牌历史通过。真实iPhone Safari未运行。
- [x] 同批仅升版一次1.0.5，四尺寸登录及资源版本通过；HANDOVER更新，v1.0.5与20261011运行包24文件逐SHA256一致，14素材/许可证完整；保留旧版和真实data，包内无真实成绩。

在当前会话按顺序执行；目录没有Git，不创建提交。
