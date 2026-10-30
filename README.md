# 🚀 Antigravity 专属节点智能筛选与独立加速器

> 专门为解决 **Google Antigravity / Gemini 在国内无法访问、节点不知道哪个可用、节点被“送中”假可用** 而开发的专属检测、筛选与**独立加速程序**。
>
> **支持 100% 独立运行**，内置核心代理引擎与自动化系统接管，**无需安装或打开 Clash，单程序即可直接畅享 Antigravity！**

---

## 🧐 为什么有些节点能用网页 Gemini，但无法使用 Antigravity？

很多人使用机场节点时会发现：**浏览器能正常打开 Gemini 网页，但 Antigravity 一对话就报错 `HTTP 400 Bad Request: User location is not supported`**。

主要有以下三大核心原因：

1. **节点被 Google“送中”（最常见假可用原因）**：
   - 许多机场虽然节点名字标注为“台湾”、“新加坡”、“美国”，且第三方 IP 库（如 ip.sb）也显示当地机房，但其回程路由或由于大量国内用户行为画像，已被 Google 内部 GeoIP 标记为中国香港/中国大陆。
   - 访问 `google.com` 时会被强制 **302 重定向到 `google.com.hk`**。
   - Antigravity 背后调用的是 Google Cloud Code Personal Agent（`cloudcode-pa.googleapis.com`），严格遵循 Google 内部区域风控，只要被“送中”便会直接返回 400 地区受限。
2. **接口限制与权限不同**：
   - 网页版（`gemini.google.com`）是面向公众的 Web 应用，机场通常做了单独解锁；而 Antigravity 走的是 **Google Cloud 开发者级模型 API**，对区域与真实出口管控极其严格（香港/大陆 IP 彻底不支持）。
3. **原生进程不读系统代理**：
   - Antigravity 核心语言模型服务是独立后台原生进程，默认不读取 Windows 网页系统代理。如果不开启全局/TUN 虚拟网卡接管系统流量，流量将直接直连导致网络阻断。

---

## 🌟 核心特性

- 🎯 **Google 送中精准识别（杜绝假可用）**：深度比对 Google 内部区域重定向，凡是将流量导向 `google.com.hk` 或出口在不支持区域的节点一律拦截标记。
- ⚡ **无上限全量连通检测**：第一轮快速并发连通测速，所有连通的存活节点 100% 无遗漏进入第二轮深度认证检验。
- 🚀 **100% 独立运行（无需开启 Clash）**：内置独立代理内核，一键启动本地加速服务（监听 10808 端口），自动毫秒级接管与还原 Windows 系统代理与环境变量。
- 🔗 **全格式订阅解析**：支持 Clash YAML 订阅、Base64 订阅链接（VMess / VLESS / Trojan / Shadowsocks），支持本地文件。
- 📄 **自动配置导出**：自动筛选合格节点生成带分流与自动优选的 `antigravity-nodes.yaml`，亦可导入 Clash Verge / Clash for Windows 搭配使用。
- 🖱️ **Windows 一键运行**：提供现成的 `.bat` 批处理脚本，双击即可运行。

---

## 🚀 快速使用指南

### 前置准备
- 安装 [Node.js](https://nodejs.org/) (v18 及以上推荐)
- 安装了 [Clash Verge](https://github.com/clash-verge-rev/clash-verge-rev) 或在 `bin/` 目录下放置 `mihomo.exe` 内核文件

### 方式一：双击一键运行（推荐）

1. 双击运行 **`双击运行-Antigravity节点筛选.bat`**。
2. 粘贴你的机场订阅链接，按回车（下次运行直接回车即可复用上次配置）。
3. 程序自动并发测速并全量深度检验所有连通节点。
4. 检验完成后，提示是否立即启动独立加速服务：输入 `Y` 回车。
5. **打开 Google Antigravity，即可顺畅进行 AI 辅助编程！**
6. 使用完毕后在窗口中按 `Ctrl+C` 或输入 `q` 即可退出并自动还原系统网络。

### 方式二：命令行运行

```bash
# 安装依赖
npm install

# 1. 运行筛选并全量检测所有连通节点
node index.js --sub "https://你的机场订阅链接.com/..."

# 2. 筛选完成后直接常驻启动独立加速服务 (默认端口 10808)
node index.js --sub "https://你的机场订阅链接.com/..." --start

# 3. 指定关键词筛选待测节点 (例如仅测试包含美国或日本的节点)
node index.js --keyword "美国|日本"
```

---

## 📁 项目结构

```
antigravity-node-checker/
├── index.js                  # CLI 入口与全量检测调度器
├── 双击运行-Antigravity节点筛选.bat # Windows 一键运行入口
├── 启动加速器.bat             # 一键启动独立加速服务
├── bin/                      # 可放置独立 mihomo.exe 内核
├── src/
│   ├── core.js               # 测试实例管理与动态端口隔离
│   ├── parser.js             # 订阅链接拉取与协议解析 (YAML / Base64)
│   ├── tester.js             # Google Ping & 送中检测 & Gemini API 深度检验
│   ├── service.js            # 独立加速服务常驻运行与进程管理
│   ├── sysproxy.js           # Windows 系统代理与环境变量自动接管/还原
│   ├── exporter.js           # 自动构建并导出优选配置文件
│   └── reporter.js           # 终端高亮表格排版输出
├── config.example.json       # 配置文件模板
└── package.json
```

---

## 📜 许可证

[MIT License](LICENSE)
