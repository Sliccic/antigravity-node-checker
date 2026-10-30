const { execSync } = require('child_process');

/**
 * 读取当前系统代理状态
 */
function getSystemProxy() {
  try {
    const out = execSync('reg.exe query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"', { encoding: 'utf8' });
    const enableMatch = out.match(/ProxyEnable\s+REG_DWORD\s+(0x[0-9a-fA-F]+|\d+)/);
    const serverMatch = out.match(/ProxyServer\s+REG_SZ\s+([^\r\n]+)/);
    const overrideMatch = out.match(/ProxyOverride\s+REG_SZ\s+([^\r\n]+)/);

    return {
      ProxyEnable: enableMatch ? parseInt(enableMatch[1], 16) || parseInt(enableMatch[1], 10) : 0,
      ProxyServer: serverMatch ? serverMatch[1].trim() : '',
      ProxyOverride: overrideMatch ? overrideMatch[1].trim() : ''
    };
  } catch (e) {
    return { ProxyEnable: 0, ProxyServer: '', ProxyOverride: '' };
  }
}

/**
 * 启用系统代理并设置环境变量 (秒级完成，纯 reg.exe，无外部依赖)
 */
function enableSystemProxy(port = 10808) {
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
function disableSystemProxy(savedState = null) {
  const regKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings';

  try {
    if (savedState && savedState.ProxyServer) {
      execSync(`reg.exe add "${regKey}" /v ProxyEnable /t REG_DWORD /d ${savedState.ProxyEnable || 0} /f`, { stdio: 'ignore' });
      execSync(`reg.exe add "${regKey}" /v ProxyServer /t REG_SZ /d "${savedState.ProxyServer}" /f`, { stdio: 'ignore' });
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
  getSystemProxy,
  enableSystemProxy,
  disableSystemProxy
};
