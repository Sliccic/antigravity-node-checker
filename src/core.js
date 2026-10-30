const fs = require('fs');
const path = require('path');
const { spawn, execSync } = require('child_process');
const net = require('net');
const YAML = require('yaml');

// 探测未被占用的端口
function getFreePort(startPort = 39000) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', () => {
      resolve(getFreePort(startPort + 1));
    });
    server.listen(startPort, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

// 自动探测系统中的 Mihomo (Clash.Meta) 内核路径
function findMihomoExecutable() {
  const possiblePaths = [
    path.join(__dirname, '..', 'bin', 'mihomo.exe'),
    'D:\\Program Files\\Clash Verge\\verge-mihomo.exe',
    'D:\\Program Files\\Clash Verge\\verge-mihomo-alpha.exe',
    'C:\\Program Files\\Clash Verge\\verge-mihomo.exe',
    'C:\\Program Files (x86)\\Clash Verge\\verge-mihomo.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Clash Verge', 'verge-mihomo.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'io.github.clash-verge-rev.clash-verge-rev', 'verge-mihomo.exe'),
    path.join(__dirname, '..', 'bin', 'mihomo.exe'),
    path.join(__dirname, '..', 'mihomo.exe'),
  ];

  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }

  // 尝试在系统 PATH 中查找
  const names = ['verge-mihomo.exe', 'mihomo.exe', 'clash-meta.exe'];
  for (const name of names) {
    try {
      const out = execSync(`where.exe ${name} 2>nul`, { encoding: 'utf8' }).trim();
      const first = out.split(/\r?\n/)[0];
      if (first && fs.existsSync(first)) {
        return first;
      }
    } catch (e) {}
  }

  return null;
}

// 启动用于测试的临时 Mihomo 后台实例
async function startMihomoInstance(proxies, options = {}) {
  const mihomoPath = options.executablePath || findMihomoExecutable();
  if (!mihomoPath) {
    throw new Error('未检测到 Mihomo/Clash.Meta 内核！请确认是否安装了 Clash Verge 或在配置文件中指定 mihomo.exe 路径。');
  }

  const mixedPort = await getFreePort(39100);
  const ctlPort = await getFreePort(mixedPort + 1);
  const workDir = path.join(__dirname, '..', '.temp_runner');

  if (!fs.existsSync(workDir)) {
    fs.mkdirSync(workDir, { recursive: true });
  }

  const proxyNames = proxies.map(p => p.name);

  // 构建专门用于测试的最小化 Mihomo 配置
  const tempConfig = {
    'mixed-port': mixedPort,
    'external-controller': `127.0.0.1:${ctlPort}`,
    mode: 'rule',
    'log-level': 'silent',
    'allow-lan': false,
    ipv6: false,
    dns: {
      enable: true,
      ipv6: false,
      'default-nameserver': ['223.5.5.5', '119.29.29.29', '114.114.114.114'],
      'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      nameserver: ['223.5.5.5', '119.29.29.29', '8.8.8.8']
    },
    proxies: proxies,
    'proxy-groups': [
      {
        name: 'ANTIGRAVITY_TEST_GROUP',
        type: 'select',
        proxies: proxyNames
      }
    ],
    rules: [
      'MATCH,ANTIGRAVITY_TEST_GROUP'
    ]
  };

  const configPath = path.join(workDir, `config-${Date.now()}.yaml`);
  fs.writeFileSync(configPath, YAML.stringify(tempConfig), 'utf8');

  // 启动后台进程
  const proc = spawn(mihomoPath, ['-d', workDir, '-f', configPath], {
    stdio: 'ignore',
    windowsHide: true
  });

  // 等待 external-controller 启动就绪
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
    try { fs.unlinkSync(configPath); } catch (e) {}
    throw new Error(`Mihomo 测试内核在端口 ${ctlPort} 启动超时！`);
  }

  const stop = () => {
    try {
      proc.kill();
    } catch (e) {}
    try {
      if (fs.existsSync(configPath)) fs.unlinkSync(configPath);
    } catch (e) {}
  };

  return {
    proc,
    executablePath: mihomoPath,
    mixedPort,
    ctlPort,
    groupName: 'ANTIGRAVITY_TEST_GROUP',
    stop
  };
}

module.exports = {
  findMihomoExecutable,
  startMihomoInstance
};
