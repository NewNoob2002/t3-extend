// Sidebar footer status chips (apps/web/src/fork/): subscription limits, resources, ports, power,
// and the background service switch.
export default {
  "Sidebar status": "侧边栏状态",
  "Subscription limits": "订阅额度",
  "Show how much of each provider's subscription window is left.":
    "显示各 provider 订阅窗口还剩多少。",
  "Usage details": "用量详情",
  "Usage details & history": "用量详情与历史",
  "{used}% used": "已用 {used}%",
  "{percent}% of window left": "窗口剩余 {percent}%",
  "Not used yet": "尚未使用",
  "Click to show remaining": "点击切换为剩余比例",
  "Click to show used": "点击切换为已用比例",
  "Other saved accounts ({count})": "其他已保存账号（{count}）",
  "Codex uses a custom endpoint, so subscription limits are hidden by default. Enable reading to fetch your signed-in ChatGPT account's limits through Codex CLI.":
    "Codex 当前使用自定义端点，默认不读取订阅额度。开启后会通过 Codex CLI 官方接口读取已登录 ChatGPT 账号的订阅额度。",
  "Enable subscription limits": "开启订阅额度读取",
  "Display mode": "显示方式",
  "Display style": "展示样式",
  "Ring view": "圆环视图",
  "Bar view": "进度条视图",
  Used: "已用",
  "Subscription providers": "订阅 provider",
  "Switch environment": "切换环境",
  "Expand all": "全部展开",
  "Collapse all": "全部收起",
  "Resettable {count} time(s)": "可重置 {count} 次",
  "No reading yet": "暂无读数",
  "may be out of date": "可能已过时",
  "Will run out early": "会提前用完",
  "At this pace, runs out around {time}; ~{gap} wait until reset":
    "照这个速度约 {time} 用完，离刷新空窗约 {gap}",
  "At this pace, ~{remaining}% left at reset": "按当前速度，刷新时预计剩 {remaining}%",
  "At this pace, lasts until reset": "按当前速度可撑到刷新",
  "~{percent}%/day left": "日均可用 {percent}%",
  Forecast: "消耗预测",
  "Daily budget": "日均可用",
  "No provider on this environment reports subscription limits.":
    "当前环境没有 provider 报告订阅额度。",
  "Click a ring to switch left / used": "点击圆环切换剩余 / 已用",
  "Click a bar to switch left / used": "点击进度条切换剩余 / 已用",
  "Could not update Codex settings": "无法更新 Codex 设置",
  "Resource usage": "资源占用",
  Power: "电源",
  "Show the CPU and memory T3 uses on the shown computer.":
    "显示 T3 在当前所示电脑上占用的 CPU 和内存。",
  "Show the local servers that threads of the shown projects started.":
    "显示所示项目的对话启动的本地服务。",
  "Open in preview": "在预览中打开",
  "Keep computer awake while agents work": "Agent 工作时保持电脑唤醒",
  "Keeps this computer from sleeping on idle while a thread on it is running. The screen can still turn off. Whether closing the lid puts it to sleep is up to macOS, and this switch cannot change that.":
    "本机有对话在运行时，不让电脑因闲置而睡眠，屏幕仍可以熄灭。合上盖子后睡不睡仍由 macOS 决定，这个开关管不到。",
  "Background running": "后台运行",
  "Keep running in the background": "在后台保持运行",
  "Keeps T3 Extend running after you quit the app, so your phone stays connected and notifications keep arriving. The app stops it while the app is open and starts it again when you quit.":
    "退出 App 后让 T3 Extend 继续运行，手机保持连接，推送不中断。App 打开时由 App 自己的服务器接管，后台服务会先停下，退出后再自动启动。",
  "Off. Quitting the app also stops T3 Extend.": "已关闭。退出 App 后 T3 Extend 也会停止。",
  "On. T3 Extend keeps running after you quit the app.": "已开启。退出 App 后 T3 Extend 继续运行。",
  "The app this runs from was moved or deleted. Turn this off, then on again from the app's current location.":
    "后台服务所在的 App 被移动或删除了。先关闭，再从 App 现在所在的位置重新开启。",
  "Set up by another version of the app. Repair it so it runs this version.":
    "后台服务是由另一个版本的 App 设置的。修复后会改为运行当前版本。",
  "A background service for another data folder is already installed on this computer. Remove it from a terminal first.":
    "这台电脑上已经安装了另一个数据目录的后台服务。请先在终端里移除它。",
  "Could not read the background service's state.": "无法读取后台服务的状态。",
  "Could not change it: {error}": "没能完成：{error}",
  Repair: "修复",
  Retry: "重试",
  "The background service did not start when you last quit: {reason}":
    "上次退出时后台服务没能启动：{reason}",
  "The background service did not start": "后台服务没能启动",
  "It could not start when you last quit, so T3 Extend stopped with the app. Open Settings, General to retry. {reason}":
    "上次退出时它没能启动，T3 Extend 随 App 一起停了。请打开设置，通用，点重试。{reason}",
  "The background service did not stop": "后台服务没能停下",
  "T3 Extend's background service is still running, so the app cannot start its own server on the same data folder.\n\n{reason}\n\nRun `{command} service uninstall` in a terminal to remove the background service, then open T3 Extend again.":
    "T3 Extend 的后台服务还在运行，App 没法在同一个数据目录上再起自己的服务器。\n\n{reason}\n\n请在终端里运行 `{command} service uninstall` 移除后台服务，然后重新打开 T3 Extend。",
};
