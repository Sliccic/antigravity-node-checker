const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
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

// 展开路径中的 ~ (macOS / Linux)
function expandHomePath(inputPath, homeDir = os.homedir()) {
  if (!inputPath) return inputPath;
  if (inputPath === '~') return homeDir;
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(homeDir, inputPath.slice(2));
  }
  return inputPath;
}

// 校验目标路径是否为可执行文件
function isExecutableFile(filePath, platform = process.platform) {
  if (!filePath) return false;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (platform !== 'win32') {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch (e) {
    return false;
  }
}

// 获取当前平台下常见的 Mihomo (Clash.Meta) 内核候选路径
function getCandidatePaths(
  platform = process.platform,
  env = process.env,
  homeDir = os.homedir(),
  baseDir = path.join(__dirname, '..')
) {
  const rawPaths = [];

  if (platform === 'win32') {
    rawPaths.push(
      path.join(baseDir, 'bin', 'mihomo.exe'),
      path.join(baseDir, 'bin', 'verge-mihomo.exe'),
      path.join(baseDir, 'mihomo.exe'),
      'C:\\Program Files\\Clash Verge\\verge-mihomo.exe',
      'C:\\Program Files\\Clash Verge\\verge-mihomo-alpha.exe',
      'C:\\Program Files (x86)\\Clash Verge\\verge-mihomo.exe',
      'D:\\Program Files\\Clash Verge\\verge-mihomo.exe',
      'D:\\Program Files\\Clash Verge\\verge-mihomo-alpha.exe'
    );
    if (env.PROGRAMFILES) {
      rawPaths.push(
        path.join(env.PROGRAMFILES, 'Clash Verge', 'verge-mihomo.exe'),
        path.join(env.PROGRAMFILES, 'Clash Verge', 'verge-mihomo-alpha.exe')
      );
    }
    if (env.LOCALAPPDATA) {
      rawPaths.push(
        path.join(env.LOCALAPPDATA, 'Programs', 'Clash Verge', 'verge-mihomo.exe'),
        path.join(env.LOCALAPPDATA, 'io.github.clash-verge-rev.clash-verge-rev', 'verge-mihomo.exe')
      );
    }
  } else if (platform === 'darwin') {
    // 项目内置 bin/ 目录优先
    rawPaths.push(
      path.join(baseDir, 'bin', 'mihomo'),
      path.join(baseDir, 'bin', 'verge-mihomo'),
      path.join(baseDir, 'bin', 'clash-meta'),
      path.join(baseDir, 'mihomo'),
      path.join(baseDir, 'verge-mihomo')
    );

    // 常见 macOS 代理客户端内置内核 (/Applications 及 ~/Applications)
    const appRoots = ['/Applications'];
    if (homeDir) {
      appRoots.push(path.join(homeDir, 'Applications'));
    }

    const appRelativePaths = [
      path.join('Clash Verge.app', 'Contents', 'MacOS', 'verge-mihomo'),
      path.join('Clash Verge.app', 'Contents', 'MacOS', 'verge-mihomo-alpha'),
      path.join('Mihomo Party.app', 'Contents', 'Resources', 'sidecar', 'mihomo'),
      path.join('Mihomo Party.app', 'Contents', 'Resources', 'sidecar', 'mihomo-alpha'),
      path.join('Clash Party.app', 'Contents', 'Resources', 'sidecar', 'mihomo'),
      path.join('Clash Party.app', 'Contents', 'Resources', 'sidecar', 'mihomo-alpha'),
      path.join('Sparkle.app', 'Contents', 'Resources', 'sidecar', 'mihomo'),
      path.join('Clash Nyanpasu.app', 'Contents', 'MacOS', 'mihomo'),
      path.join('Clash Nyanpasu.app', 'Contents', 'MacOS', 'mihomo-alpha'),
      path.join('FlClash.app', 'Contents', 'MacOS', 'FlClashCore'),
      path.join('ClashX Meta.app', 'Contents', 'Resources', 'clash'),
      path.join('ClashX.Meta.app', 'Contents', 'Resources', 'clash')
    ];

    for (const root of appRoots) {
      for (const rel of appRelativePaths) {
        rawPaths.push(path.join(root, rel));
      }
    }

    // Homebrew 与常见系统路径
    rawPaths.push(
      '/opt/homebrew/bin/mihomo',
      '/usr/local/bin/mihomo',
      '/opt/homebrew/bin/verge-mihomo',
      '/usr/local/bin/verge-mihomo',
      '/opt/homebrew/bin/clash-meta',
      '/usr/local/bin/clash-meta'
    );
  } else {
    // Linux 及其他类 Unix 平台
    rawPaths.push(
      path.join(baseDir, 'bin', 'mihomo'),
      path.join(baseDir, 'bin', 'verge-mihomo'),
      path.join(baseDir, 'bin', 'clash-meta'),
      path.join(baseDir, 'mihomo'),
      path.join(baseDir, 'verge-mihomo'),
      '/usr/bin/verge-mihomo',
      '/usr/bin/verge-mihomo-alpha',
      '/usr/bin/mihomo',
      '/usr/local/bin/mihomo',
      '/usr/local/bin/verge-mihomo',
      '/opt/clash-verge/verge-mihomo',
      '/opt/clash-verge-rev/verge-mihomo',
      '/opt/mihomo-party/resources/sidecar/mihomo'
    );
    if (homeDir) {
      rawPaths.push(path.join(homeDir, '.local', 'bin', 'mihomo'));
    }
  }

  return [...new Set(rawPaths.filter(Boolean))];
}

function getPathLookupNames(platform = process.platform) {
  if (platform === 'win32') {
    return ['verge-mihomo.exe', 'verge-mihomo-alpha.exe', 'mihomo.exe', 'clash-meta.exe'];
  }
  return ['verge-mihomo', 'verge-mihomo-alpha', 'mihomo', 'clash-meta'];
}

// 如果用户在 macOS 上直接传入了 .app 目录，自动尝试定位其内部内核文件
function resolveMacAppBundleCore(appDir) {
  const candidates = [
    path.join(appDir, 'Contents', 'MacOS', 'verge-mihomo'),
    path.join(appDir, 'Contents', 'MacOS', 'verge-mihomo-alpha'),
    path.join(appDir, 'Contents', 'Resources', 'sidecar', 'mihomo'),
    path.join(appDir, 'Contents', 'Resources', 'sidecar', 'mihomo-alpha'),
    path.join(appDir, 'Contents', 'MacOS', 'mihomo'),
    path.join(appDir, 'Contents', 'MacOS', 'FlClashCore'),
    path.join(appDir, 'Contents', 'Resources', 'clash')
  ];
  for (const candidate of candidates) {
    if (isExecutableFile(candidate, 'darwin')) {
      return candidate;
    }
  }
  return null;
}

// 校验并解析用户指定的内核路径，或自动探测系统中的 Mihomo 内核
function resolveCorePath(customPath, platform = process.platform) {
  if (customPath) {
    const expanded = expandHomePath(customPath.trim());
    if (!fs.existsSync(expanded)) {
      throw new Error(`指定的 Mihomo 内核文件不存在: ${expanded}`);
    }

    const stat = fs.statSync(expanded);
    if (stat.isDirectory()) {
      if (platform === 'darwin' && expanded.endsWith('.app')) {
        const innerCore = resolveMacAppBundleCore(expanded);
        if (innerCore) return innerCore;
      }
      throw new Error(`指定的内核路径是目录而非可执行文件: ${expanded}`);
    }

    if (platform !== 'win32' && !isExecutableFile(expanded, platform)) {
      throw new Error(`指定的内核文件缺少可执行权限: ${expanded}（可执行 chmod +x "${expanded}" 授权）`);
    }

    return expanded;
  }

  return findMihomoExecutable(platform);
}

// 自动探测系统中的 Mihomo (Clash.Meta) 内核路径
function findMihomoExecutable(platform = process.platform) {
  const possiblePaths = getCandidatePaths(platform);

  for (const p of possiblePaths) {
    if (isExecutableFile(p, platform)) {
      return p;
    }
  }

  // 尝试在系统 PATH 中查找 (使用 execFileSync 避免 shell 重定向残留文件)
  const lookupCmd = platform === 'win32' ? 'where.exe' : 'which';
  const names = getPathLookupNames(platform);
  for (const name of names) {
    try {
      const out = execFileSync(lookupCmd, [name], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim();
      const first = out.split(/\r?\n/)[0];
      if (first && isExecutableFile(first, platform)) {
        return first;
      }
    } catch (e) {}
  }

  return null;
}

// 获取当前平台的内核缺失提示信息
function getCoreInstallHint(platform = process.platform) {
  if (platform === 'darwin') {
    return [
      '请确保已安装 Clash Verge / Mihomo Party / ClashX Meta，或将 mihomo 放入 bin/ 目录，',
      '或通过 --core 参数指定内核路径，例如：',
      '  npm start -- --core "/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo"'
    ].join('\n');
  }
  if (platform === 'win32') {
    return '请确保已安装 Clash Verge，或将 mihomo.exe 放入 bin/ 目录，或通过 --core 参数指定 verge-mihomo.exe 路径。';
  }
  return '请确保已安装 Clash Verge / mihomo，或将 mihomo 放入 bin/ 目录，或通过 --core 参数指定内核路径。';
}

// 启动用于测试的临时 Mihomo 后台实例
async function startMihomoInstance(proxies, options = {}) {
  const mihomoPath = resolveCorePath(options.executablePath);
  if (!mihomoPath) {
    throw new Error(`未检测到 Mihomo/Clash.Meta 内核！${getCoreInstallHint()}`);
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

  // 等待 external-controller 启动就绪
  let ready = false;
  const startTime = Date.now();
  while (Date.now() - startTime < 8000) {
    if (spawnError) {
      try { fs.unlinkSync(configPath); } catch (e) {}
      throw new Error(`启动 Mihomo 内核失败 (${mihomoPath}): ${spawnError.message}`);
    }
    if (earlyExitCode !== null) {
      try { fs.unlinkSync(configPath); } catch (e) {}
      throw new Error(`Mihomo 测试内核启动后立即退出 (退出码: ${earlyExitCode})，请检查内核文件或配置。`);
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
  expandHomePath,
  isExecutableFile,
  getCandidatePaths,
  getPathLookupNames,
  resolveCorePath,
  findMihomoExecutable,
  getCoreInstallHint,
  startMihomoInstance
};
