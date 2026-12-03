# Antigravity 节点智能筛选与独立加速器（桌面独立版）

> 专门为解决 **Google Antigravity / Gemini 在国内无法访问、节点不知道哪个可用、节点被“送中”假可用** 而开发的 Windows 独立桌面软件。
>
> **纯独立窗口运行（无浏览器网页、无 CMD 黑框），内置核心代理引擎与系统代理接管，无需开启 Clash 即可直接畅享 Antigravity。**

---

## 🌟 核心特性

- 🖥️ **纯独立桌面窗口**：基于 Electron 构建原生暗色桌面界面，双击 `Antigravity节点筛选器.exe` 直接打开软件窗口，关闭窗口自动清理内核并还原系统网络。
- 📚 **多订阅集中管理**：支持保存多个 HTTP/HTTPS 订阅链接（Clash YAML / Base64）或本地 YAML 文件，支持重命名、快速切换与多订阅一键合并全测。
- 🎯 **Google 送中精准识别**：深度排查访问 `www.google.com` 是否触发 `google.com.hk` / `.cn` 重定向（且检测失败/超时绝不放行），配合 Gemini API 区域检测与 OAuth 通路验证，杜绝“网页能开但 Antigravity 报 400”的假可用节点。
- ⚡ **全量连通检测**：第一轮并发测速筛选连通节点，第二轮对全部连通节点进行 100% 全量深度检验（无 20 节点上限）。
- 🚀 **内置独立加速服务**：筛选后可一键启动独立加速服务（默认监听 `127.0.0.1:10808`），自动接管 Windows 系统代理与 `HTTP_PROXY` / `HTTPS_PROXY` 环境变量，支持随时热切换单个节点或自动优选。
- 📄 **一键导出配置**：自动生成带 Google/Antigravity 分流规则的 `antigravity-nodes.yaml`，支持在资源管理器定位或另存。

---

## 🚀 快速使用

1. 直接双击根目录下的 **`Antigravity节点筛选器.exe`** 启动软件窗口。
2. 粘贴机场订阅链接（或点击「浏览文件」选择本地 YAML），可点击「保存」添加备注以便管理多个订阅。
3. 点击 **「开始智能检测」**（多订阅可点击 **「测全部」**），等待全部检测完成。
4. 筛选出可用节点后，点击 **「一键启动独立加速」** 或在表格右侧点击某个节点的 **「启用加速」**，即可直接打开 Google Antigravity 使用。
5. 使用完毕后直接关闭软件窗口，系统代理与环境变量会自动还原。

### 从 GitHub 克隆后初始化（开发者/源码用户）

```powershell
# 1. 安装依赖（含 Electron 桌面容器）
npm install

# 2. 若未安装 Clash Verge，请将 mihomo.exe 放入 bin/ 目录

# 3. 直接启动桌面窗口，或编译无黑框 .exe 启动器
npm start
# 编译独立 .exe（Windows 自带 .NET Framework 编译器）：
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /target:winexe /optimize+ /win32icon:electron\icon.ico /reference:System.Windows.Forms.dll /out:"Antigravity节点筛选器.exe" electron\Launcher.cs
```

---

## 📁 目录结构

```
antigravity-node-checker/
├── Antigravity节点筛选器.exe   # Windows 独立桌面启动程序（无黑框）
├── bin/                        # 内置 Mihomo 代理核心（亦可自动探测 Clash Verge）
├── electron/
│   ├── main.js                 # Electron 主进程与 IPC 调度
│   ├── preload.js              # 安全上下文桥接
│   ├── Launcher.cs             # 原生 Windows GUI 启动器源码
│   ├── icon.ico / icon.png     # 应用图标
├── public/
│   └── index.html              # 桌面界面 UI
├── src/
│   ├── core.js                 # 隔离测试内核与动态端口管理
│   ├── parser.js               # 订阅拉取与协议解析 (YAML / Base64)
│   ├── tester.js               # 并发测速 + 送中检测 + API 深度验证
│   ├── service.js              # 独立加速守护进程与热切换控制
│   ├── sysproxy.js             # Windows 系统代理与环境变量接管/还原
│   └── exporter.js             # 优选节点 YAML 配置导出
├── config.json                 # 本地已存订阅列表（已加入 .gitignore）
└── package.json
```

---

## 📜 许可证

[MIT License](LICENSE)
