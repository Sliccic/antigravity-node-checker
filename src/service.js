const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');
const YAML = require('yaml');
const { enableSystemProxy, disableSystemProxy, getSystemProxy } = require('./sysproxy');
const { c } = require('./reporter');

/**
 * 启动独立的 Antigravity 加速服务
 */
async function startStandaloneService(passedNodes, options = {}) {
  const port = options.port || 10808;
  const ctlPort = options.ctlPort || 10809;
  const corePath = options.executablePath || path.join(__dirname, '..', 'bin', 'mihomo.exe');

  if (!fs.existsSync(corePath)) {
    throw new Error(`未找到内置代理核心：${corePath}`);
  }

  const workDir = path.join(__dirname, '..', '.active_service');
  if (!fs.existsSync(workDir)) {
    fs.mkdirSync(workDir, { recursive: true });
  }

  // 排序节点 (延迟低排在前面)
  const sorted = [...passedNodes].sort((a, b) => a.delay - b.delay);
  const rawProxies = sorted.map(item => item.proxy);
  const proxyNames = rawProxies.map(p => p.name);

  // 构建独立加速配置
  const serviceConfig = {
    'mixed-port': port,
    'external-controller': `127.0.0.1:${ctlPort}`,
    mode: 'rule',
    'log-level': 'info',
    'allow-lan': false,
    ipv6: false,
    dns: {
      enable: true,
      ipv6: false,
      'default-nameserver': ['223.5.5.5', '119.29.29.29'],
      'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      nameserver: ['223.5.5.5', '119.29.29.29', '8.8.8.8', '1.1.1.1']
    },
    proxies: rawProxies,
    'proxy-groups': [
      {
        name: '🚀 Antigravity-Auto',
        type: 'url-test',
        url: 'https://www.google.com/generate_204',
        interval: 120,
        tolerance: 50,
        proxies: proxyNames
      },
      {
        name: '🎯 Antigravity-Manual',
        type: 'select',
        proxies: ['🚀 Antigravity-Auto', ...proxyNames]
      }
    ],
    rules: [
      // Antigravity & Google 核心 API 与认证
      'DOMAIN-SUFFIX,googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,google.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,gstatic.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,gemini.google.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,googleusercontent.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,cloudresourcemanager.googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,cloudaicompanion.googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,cloudcode-pa.googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,aicode.googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,generativelanguage.googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,aiplatform.googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-SUFFIX,play.googleapis.com,🚀 Antigravity-Auto',
      'DOMAIN-KEYWORD,antigravity,🚀 Antigravity-Auto',
      'DOMAIN-KEYWORD,gemini,🚀 Antigravity-Auto',
      'DOMAIN-KEYWORD,google,🚀 Antigravity-Auto',
      // 国内直连
      'GEOIP,CN,DIRECT',
      // 其余走自动代理
      'MATCH,🚀 Antigravity-Auto'
    ]
  };

  const configPath = path.join(workDir, 'service-config.yaml');
  fs.writeFileSync(configPath, YAML.stringify(serviceConfig), 'utf8');

  // 记录启动前的代理配置，退出时原样还原
  const savedProxyState = getSystemProxy();

  // 启动后台进程
  const proc = spawn(corePath, ['-d', workDir, '-f', configPath], {
    stdio: 'ignore',
    windowsHide: true
  });

  // 等待就绪
  let ready = false;
  const startTime = Date.now();
  while (Date.now() - startTime < 8000) {
    try {
      const res = await fetch(`http://127.0.0.1:${ctlPort}/version`, { signal: AbortSignal.timeout(1000) });
      if (res.ok) {
        ready = true;
        break;
      }
    } catch (e) {
      await new Promise(r => setTimeout(r, 200));
    }
  }

  if (!ready) {
    proc.kill();
    throw new Error('独立加速服务启动失败，端口可能冲突！');
  }

  // 开启系统代理与环境变量
  enableSystemProxy(port);

  // 打印运行状态面板
  console.log(`
${c.green}${c.bold}========================================================================${c.reset}
${c.green}${c.bold}     🎉 Antigravity 独立加速服务已成功启动！(无需开启任何额外软件)       ${c.reset}
${c.green}${c.bold}========================================================================${c.reset}
  🔌 本地监听地址:    ${c.bold}127.0.0.1:${port}${c.reset} (同时支持 HTTP 与 SOCKS5)
  🌐 Windows 系统代理: ${c.green}${c.bold}[ 已自动开启 ✔ ]${c.reset}
  🛠️  环境变量注入:    ${c.green}${c.bold}[ HTTP_PROXY / HTTPS_PROXY 已生效 ✔ ]${c.reset}
  ⚡ 当前主选节点:    ${c.yellow}${sorted[0].proxy.name}${c.reset} (${sorted[0].delay}ms, ${sorted[0].flag} ${sorted[0].countryName})
  🛡️  高可用节点池:    已加载 ${c.bold}${sorted.length}${c.reset} 个可用节点 (支持自动测速与无缝故障切换)

${c.cyan}${c.bold}💡 现在你可以直接在 Windows 打开 Antigravity 开始顺畅对话和编码！${c.reset}
${c.gray}提示: 输入 'q' 或按 Ctrl+C 可停止加速并自动恢复原有网络设置。${c.reset}
========================================================================
`);

  // 优雅退出处理
  let isClosing = false;
  const stopService = () => {
    if (isClosing) return;
    isClosing = true;
    console.log(`\n${c.yellow}正在停止独立加速服务并还原系统网络...${c.reset}`);
    try {
      proc.kill();
    } catch (e) {}
    disableSystemProxy(savedProxyState);
    console.log(`${c.green}✔ 系统网络已还原，加速服务已安全退出。${c.reset}\n`);
    process.exit(0);
  };

  process.on('SIGINT', stopService);
  process.on('SIGTERM', stopService);

  // 监听控制台交互指令
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  rl.on('line', async (line) => {
    const input = line.trim().toLowerCase();
    if (input === 'q' || input === 'exit' || input === 'quit') {
      stopService();
    } else if (input === 's' || input === 'status') {
      try {
        const res = await fetch(`http://127.0.0.1:${ctlPort}/proxies/%F0%9F%9A%80%20Antigravity-Auto`);
        const data = await res.json();
        console.log(`\n  [状态查询] 当前自动优选节点: ${c.yellow}${data.now}${c.reset}`);
      } catch (e) {
        console.log('  查询状态失败');
      }
    }
  });

  return {
    proc,
    stopService
  };
}

module.exports = {
  startStandaloneService
};
