# Koine-FDE 浏览器会议字幕实时同步扩展（Chrome / Edge Manifest V3）

> 零企业 API 审批、零录制 Bot 入会：直接读取网页会议自带的实时字幕与说话人真名，安全推送至你本机的 `Koine-FDE` 工作台（`http://127.0.0.1:4173`）。

## 支持平台
- Google Meet (`meet.google.com`)
- Microsoft Teams 网页版 (`teams.microsoft.com` / `teams.live.com`)
- Zoom 网页版 (`*.zoom.us`)
- 腾讯会议网页版 (`meeting.tencent.com`)
- 飞书 / Lark 会议网页版 (`vc.feishu.cn` / `meetings.feishu.cn` / `*.larksuite.com`)
- 钉钉会议网页版 (`meeting.dingtalk.com`)

## 10 秒加载步骤
1. 在 Chrome 或 Edge 地址栏打开 `chrome://extensions`（Edge 为 `edge://extensions`）；
2. 打开右上角 **「开发者模式」**；
3. 点击 **「加载已解压的扩展程序」**，选择本目录 `browser-extension`；
4. 进入网页会议并打开会议自带的实时字幕，点右上角扩展图标选定本地会议室并点击 **「开始同步字幕」** 即可。
