const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const YAML = require('yaml');
const { resolveCorePath, getCoreInstallHint } = require('./core');
const { enableSystemProxy, disableSystemProxy, getSystemProxy } = require('./sysproxy');

const MAIN_GROUP = '🎯 Antigravity-Select';
const AUTO_GROUP = '🚀 Antigravity-Auto';

/**
 * 启动独立加速核心守护进程
 */
async function launchServiceDaemon(passedNodes, options = {}) {
  if (!passedNodes || passedNodes.length === 0) {
    throw new Error('没有可用的加速节点');
  }

  const port = options.port || 10808;
  const ctlPort = options.ctlPort || 10809;
  const corePath = resolveCorePath(options.executablePath);

  if (!corePath) {
    throw new Error(`未找到可用的代理核心！${getCoreInstallHint()}`);
  }

  const workDir = path.join(__dirname, '..', '.active_service');
  if (!fs.existsSync(workDir)) {
    fs.mkdirSync(workDir, { recursive: true });
  }

  // 排序节点 (延迟低排在前面)
  const sorted = [...passedNodes].sort((a, b) => (a.delay || 9999) - (b.delay || 9999));
  const rawProxies = sorted.map(item => item.proxy);
  const proxyNames = rawProxies.map(p => p.name);

  // 如果指定了首选节点，把主选组默认指向它，否则走自动优选
  const preferredNode = options.selectedNode && proxyNames.includes(options.selectedNode)
    ? options.selectedNode
    : null;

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
        name: MAIN_GROUP,
        type: 'select',
        proxies: [AUTO_GROUP, ...proxyNames]
      },
      {
        name: AUTO_GROUP,
        type: 'url-test',
        url: 'https://www.google.com/generate_204',
        interval: 120,
        tolerance: 50,
        proxies: proxyNames
      }
    ],
    rules: [
      // Antigravity & Google 核心 API 与认证
      `DOMAIN-SUFFIX,googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,google.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,gstatic.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,gemini.google.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,googleusercontent.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,cloudresourcemanager.googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,cloudaicompanion.googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,cloudcode-pa.googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,aicode.googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,generativelanguage.googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,aiplatform.googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-SUFFIX,play.googleapis.com,${MAIN_GROUP}`,
      `DOMAIN-KEYWORD,antigravity,${MAIN_GROUP}`,
      `DOMAIN-KEYWORD,gemini,${MAIN_GROUP}`,
      `DOMAIN-KEYWORD,google,${MAIN_GROUP}`,
      // 国内直连
      'GEOIP,CN,DIRECT',
      // 其余走主选代理
      `MATCH,${MAIN_GROUP}`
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

  let spawnError = null;
  let earlyExitCode = null;
  proc.on('error', (err) => {
    spawnError = err;
  });
  proc.on('exit', (code) => {
    if (!ready) {
      earlyExitCode = code;
    }
  });

  // 等待就绪
  let ready = false;
  const startTime = Date.now();
  while (Date.now() - startTime < 8000) {
    if (spawnError) {
      throw new Error(`启动独立加速内核失败 (${corePath}): ${spawnError.message}`);
    }
    if (earlyExitCode !== null) {
      throw new Error(`独立加速内核启动后立即退出 (退出码: ${earlyExitCode})，端口 ${port}/${ctlPort} 可能冲突！`);
    }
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
    try { proc.kill(); } catch (e) {}
    throw new Error(`独立加速服务启动失败，端口 ${port}/${ctlPort} 可能冲突！`);
  }

  const switchNode = async (targetName) => {
    const target = targetName || AUTO_GROUP;
    const res = await fetch(`http://127.0.0.1:${ctlPort}/proxies/${encodeURIComponent(MAIN_GROUP)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: target }),
      signal: AbortSignal.timeout(3000)
    });
    if (!res.ok) {
      throw new Error(`切换节点失败: HTTP ${res.status}`);
    }
    try {
      await fetch(`http://127.0.0.1:${ctlPort}/connections`, { method: 'DELETE', signal: AbortSignal.timeout(1000) });
    } catch (e) {}
    return target;
  };

  const getStatus = async () => {
    try {
      const [mainRes, autoRes] = await Promise.all([
        fetch(`http://127.0.0.1:${ctlPort}/proxies/${encodeURIComponent(MAIN_GROUP)}`, { signal: AbortSignal.timeout(1500) }).then(r => r.json()),
        fetch(`http://127.0.0.1:${ctlPort}/proxies/${encodeURIComponent(AUTO_GROUP)}`, { signal: AbortSignal.timeout(1500) }).then(r => r.json())
      ]);
      const selected = mainRes.now || AUTO_GROUP;
      const actualNode = selected === AUTO_GROUP ? (autoRes.now || sorted[0].proxy.name) : selected;
      return {
        running: true,
        port,
        ctlPort,
        mode: selected === AUTO_GROUP ? 'auto' : 'manual',
        selected,
        actualNode,
        nodeCount: sorted.length
      };
    } catch (e) {
      return {
        running: false,
        port,
        ctlPort,
        mode: 'auto',
        selected: '',
        actualNode: '',
        nodeCount: 0
      };
    }
  };

  if (preferredNode) {
    await switchNode(preferredNode);
  }

  // 开启系统代理与环境变量
  const proxyEnabled = enableSystemProxy(port);

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    try { proc.kill(); } catch (e) {}
    disableSystemProxy(savedProxyState);
  };

  return {
    proc,
    port,
    ctlPort,
    proxyEnabled,
    sorted,
    switchNode,
    getStatus,
    stop
  };
}

module.exports = {
  launchServiceDaemon,
  MAIN_GROUP,
  AUTO_GROUP
};
