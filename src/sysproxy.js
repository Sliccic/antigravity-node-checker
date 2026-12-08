const { execSync, execFileSync } = require('child_process');

const MAC_BYPASS_DOMAINS = [
  '127.0.0.1',
  'localhost',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '*.local'
];

function getPlatformName(platform = process.platform) {
  if (platform === 'darwin') return 'macOS';
  if (platform === 'win32') return 'Windows';
  return 'Linux';
}

function runMacCmd(cmd, args = []) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  });
}

/**
 * 解析 `networksetup -listallnetworkservices` 输出
 */
function parseMacNetworkServices(output) {
  if (!output) return [];
  return output
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('An asterisk') && !line.startsWith('*'));
}

/**
 * 解析 `networksetup -listnetworkserviceorder` 输出，映射设备名 -> 服务名
 */
function parseMacServiceOrder(output) {
  if (!output) return [];
  const entries = [];
  const blocks = output.split(/\r?\n\r?\n+/);
  for (const block of blocks) {
    const serviceMatch = block.match(/^\(\d+\)\s+(.+)$/m);
    const deviceMatch = block.match(/Device:\s*([^),\s]+)/);
    if (serviceMatch && deviceMatch) {
      const service = serviceMatch[1].trim();
      const device = deviceMatch[1].trim();
      if (service && device) {
        entries.push({ service, device });
      }
    }
  }
  return entries;
}

/**
 * 解析 `networksetup -get*proxy` 输出
 */
function parseMacProxyInfo(output) {
  if (!output) return { enabled: false, server: '', port: 0 };
  const enabledMatch = output.match(/^Enabled:[ \t]*(Yes|No)\s*$/im);
  const serverMatch = output.match(/^Server:[ \t]*(.*)$/im);
  const portMatch = output.match(/^Port:[ \t]*(\d+)\s*$/im);
  return {
    enabled: Boolean(enabledMatch && enabledMatch[1].toLowerCase() === 'yes'),
    server: serverMatch ? serverMatch[1].trim() : '',
    port: portMatch ? parseInt(portMatch[1], 10) : 0
  };
}

/**
 * 解析 `networksetup -getproxybypassdomains` 输出
 */
function parseMacBypassDomains(output) {
  if (!output) return [];
  const lines = output
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length === 0 || /^There aren't any/i.test(lines[0])) {
    return [];
  }
  return lines;
}

/**
 * 自动识别 macOS 当前活跃的网络服务 (例如 Wi-Fi / USB LAN / Ethernet)
 */
function getMacTargetServices() {
  const orderOut = (() => {
    try {
      return runMacCmd('networksetup', ['-listnetworkserviceorder']);
    } catch (e) {
      return '';
    }
  })();

  const orderEntries = parseMacServiceOrder(orderOut);
  const deviceToService = new Map(orderEntries.map(e => [e.device, e.service]));

  // 1. 优先通过默认路由定位主网卡对应的网络服务
  try {
    const routeOut = runMacCmd('route', ['-n', 'get', 'default']);
    const ifaceMatch = routeOut.match(/interface:\s*(\S+)/);
    if (ifaceMatch && deviceToService.has(ifaceMatch[1])) {
      return [deviceToService.get(ifaceMatch[1])];
    }
  } catch (e) {}

  // 2. 尝试从 scutil --nwi 获取活跃网卡 (适配已开启 TUN/VPN 时的底层物理接口)
  try {
    const nwiOut = runMacCmd('scutil', ['--nwi']);
    const listMatch = nwiOut.match(/Network interfaces:\s*(.+)/);
    if (listMatch) {
      const matched = listMatch[1]
        .trim()
        .split(/\s+/)
        .map(dev => deviceToService.get(dev))
        .filter(Boolean);
      if (matched.length > 0) {
        return [...new Set(matched)];
      }
    }
  } catch (e) {}

  // 3. 回退到所有已启用的网络服务 (若存在 Wi-Fi / Ethernet，优先排除 Thunderbolt Bridge)
  try {
    const allOut = runMacCmd('networksetup', ['-listallnetworkservices']);
    const services = parseMacNetworkServices(allOut);
    const preferred = services.filter(s => !/Thunderbolt Bridge/i.test(s));
    return preferred.length > 0 ? preferred : services;
  } catch (e) {
    return [];
  }
}

function getMacSystemProxy() {
  const targetServices = getMacTargetServices();
  const services = [];

  for (const service of targetServices) {
    try {
      const web = parseMacProxyInfo(runMacCmd('networksetup', ['-getwebproxy', service]));
      const secureWeb = parseMacProxyInfo(runMacCmd('networksetup', ['-getsecurewebproxy', service]));
      const socks = parseMacProxyInfo(runMacCmd('networksetup', ['-getsocksfirewallproxy', service]));
      const bypassDomains = parseMacBypassDomains(runMacCmd('networksetup', ['-getproxybypassdomains', service]));
      services.push({ service, web, secureWeb, socks, bypassDomains });
    } catch (e) {}
  }

  return {
    platform: 'darwin',
    services
  };
}

function enableMacSystemProxy(port = 10808) {
  const targetServices = getMacTargetServices();
  if (targetServices.length === 0) return false;

  const portStr = String(port);
  let anySuccess = false;

  for (const service of targetServices) {
    try {
      runMacCmd('networksetup', ['-setwebproxy', service, '127.0.0.1', portStr]);
      runMacCmd('networksetup', ['-setsecurewebproxy', service, '127.0.0.1', portStr]);
      runMacCmd('networksetup', ['-setsocksfirewallproxy', service, '127.0.0.1', portStr]);
      runMacCmd('networksetup', ['-setwebproxystate', service, 'on']);
      runMacCmd('networksetup', ['-setsecurewebproxystate', service, 'on']);
      runMacCmd('networksetup', ['-setsocksfirewallproxystate', service, 'on']);
      runMacCmd('networksetup', ['-setproxybypassdomains', service, ...MAC_BYPASS_DOMAINS]);
      anySuccess = true;
    } catch (e) {}
  }

  if (anySuccess) {
    const server = `127.0.0.1:${port}`;
    process.env.HTTP_PROXY = `http://${server}`;
    process.env.HTTPS_PROXY = `http://${server}`;
    process.env.ALL_PROXY = `socks5://${server}`;
  }

  return anySuccess;
}

function restoreSingleMacProxy(service, setCmd, stateCmd, state) {
  if (state && state.enabled && state.server && state.port > 0) {
    runMacCmd('networksetup', [setCmd, service, state.server, String(state.port)]);
    runMacCmd('networksetup', [stateCmd, service, 'on']);
  } else {
    runMacCmd('networksetup', [stateCmd, service, 'off']);
  }
}

function disableMacSystemProxy(savedState = null) {
  delete process.env.HTTP_PROXY;
  delete process.env.HTTPS_PROXY;
  delete process.env.ALL_PROXY;

  const savedServices = savedState && Array.isArray(savedState.services) ? savedState.services : [];

  if (savedServices.length > 0) {
    let anySuccess = false;
    for (const item of savedServices) {
      try {
        restoreSingleMacProxy(item.service, '-setwebproxy', '-setwebproxystate', item.web);
        restoreSingleMacProxy(item.service, '-setsecurewebproxy', '-setsecurewebproxystate', item.secureWeb);
        restoreSingleMacProxy(item.service, '-setsocksfirewallproxy', '-setsocksfirewallproxystate', item.socks);
        if (item.bypassDomains && item.bypassDomains.length > 0) {
          runMacCmd('networksetup', ['-setproxybypassdomains', item.service, ...item.bypassDomains]);
        } else {
          runMacCmd('networksetup', ['-setproxybypassdomains', item.service, 'Empty']);
        }
        anySuccess = true;
      } catch (e) {}
    }
    return anySuccess;
  }

  const targetServices = getMacTargetServices();
  let anySuccess = false;
  for (const service of targetServices) {
    try {
      runMacCmd('networksetup', ['-setwebproxystate', service, 'off']);
      runMacCmd('networksetup', ['-setsecurewebproxystate', service, 'off']);
      runMacCmd('networksetup', ['-setsocksfirewallproxystate', service, 'off']);
      anySuccess = true;
    } catch (e) {}
  }
  return anySuccess;
}

/**
 * 读取当前系统代理状态 (支持 Windows 与 macOS)
 */
function getSystemProxy(platform = process.platform) {
  if (platform === 'darwin') {
    return getMacSystemProxy();
  }

  if (platform !== 'win32') {
    return { platform };
  }

  try {
    const out = execSync('reg.exe query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"', { encoding: 'utf8' });
    const enableMatch = out.match(/ProxyEnable\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/);
    const serverMatch = out.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/);
    const overrideMatch = out.match(/ProxyOverride\s+REG_SZ\s+([^\r\n]+)/);

    return {
      platform: 'win32',
      ProxyEnable: enableMatch ? parseInt(enableMatch[1], 16) || parseInt(enableMatch[1], 10) : 0,
      ProxyServer: serverMatch ? serverMatch[1].trim() : '',
      ProxyOverride: overrideMatch ? overrideMatch[1].trim() : ''
    };
  } catch (e) {
    return { platform: 'win32', ProxyEnable: 0, ProxyServer: '', ProxyOverride: '' };
  }
}

/**
 * 启用系统代理并设置环境变量 (支持 Windows reg.exe 与 macOS networksetup)
 */
function enableSystemProxy(port = 10808, platform = process.platform) {
  if (platform === 'darwin') {
    return enableMacSystemProxy(port);
  }

  if (platform !== 'win32') {
    const server = `127.0.0.1:${port}`;
    process.env.HTTP_PROXY = `http://${server}`;
    process.env.HTTPS_PROXY = `http://${server}`;
    process.env.ALL_PROXY = `socks5://${server}`;
    return false;
  }

  const regKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';
  const server = `127.0.0.1:${port}`;
  const override = 'localhost;127.*;10.*;192.168.*;172.16.*;172.17.*;172.18.*;172.19.*;172.20.*;172.21.*;172.22.*;172.23.*;172.24.*;172.25.*;172.26.*;172.27.*;172.28.*;172.29.*;172.30.*;172.31.*;<local>';

  try {
    execSync(`reg.exe add "${regKey}" /v ProxyEnable /t REG_DWORD /d 1 /f`, { stdio: 'ignore' });
    execSync(`reg.exe add "${regKey}" /v ProxyServer /t REG_SZ /d "${server}" /f`, { stdio: 'ignore' });
    execSync(`reg.exe add "${regKey}" /v ProxyOverride /t REG_SZ /d "${override}" /f`, { stdio: 'ignore' });

    // 设置临时环境变量，确保当前进程及其子进程立即生效
    process.env.HTTP_PROXY = `http://${server}`;
    process.env.HTTPS_PROXY = `http://${server}`;
    process.env.ALL_PROXY = `socks5://${server}`;

    // 通过简单的 powershell 更新用户级环境变量 (非阻塞)
    try {
      execSync(`powershell -NoProfile -Command "[Environment]::SetEnvironmentVariable('HTTP_PROXY', 'http://${server}', 'User'); [Environment]::SetEnvironmentVariable('HTTPS_PROXY', 'http://${server}', 'User')"`, { stdio: 'ignore', timeout: 3000 });
    } catch (e) {}

    return true;
  } catch (e) {
    return false;
  }
}

/**
 * 关闭或还原系统代理
 */
function disableSystemProxy(savedState = null, platform = process.platform) {
  if (platform === 'darwin') {
    return disableMacSystemProxy(savedState);
  }

  if (platform !== 'win32') {
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.ALL_PROXY;
    return true;
  }

  const regKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

  try {
    if (savedState && savedState.ProxyServer) {
      execSync(`reg.exe add "${regKey}" /v ProxyEnable /t REG_DWORD /d ${savedState.ProxyEnable || 0} /f`, { stdio: 'ignore' });
      execSync(`reg.exe add "${regKey}" /v ProxyServer /t REG_SZ /d "${savedState.ProxyServer}" /f`, { stdio: 'ignore' });
      if (savedState.ProxyOverride) {
        execSync(`reg.exe add "${regKey}" /v ProxyOverride /t REG_SZ /d "${savedState.ProxyOverride}" /f`, { stdio: 'ignore' });
      }
    } else {
      execSync(`reg.exe add "${regKey}" /v ProxyEnable /t REG_DWORD /d 0 /f`, { stdio: 'ignore' });
    }

    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.ALL_PROXY;

    try {
      execSync(`powershell -NoProfile -Command "[Environment]::SetEnvironmentVariable('HTTP_PROXY', $null, 'User'); [Environment]::SetEnvironmentVariable('HTTPS_PROXY', $null, 'User')"`, { stdio: 'ignore', timeout: 3000 });
    } catch (e) {}

    return true;
  } catch (e) {
    return false;
  }
}

module.exports = {
  getPlatformName,
  parseMacNetworkServices,
  parseMacServiceOrder,
  parseMacProxyInfo,
  parseMacBypassDomains,
  getMacTargetServices,
  getSystemProxy,
  enableSystemProxy,
  disableSystemProxy
};
