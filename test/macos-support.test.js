const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  expandHomePath,
  isExecutableFile,
  getCandidatePaths,
  getPathLookupNames,
  resolveCorePath,
  getCoreInstallHint
} = require('../src/core');

const {
  getPlatformName,
  parseMacNetworkServices,
  parseMacServiceOrder,
  parseMacProxyInfo,
  parseMacBypassDomains
} = require('../src/sysproxy');

test('expandHomePath expands ~ and ~/ paths', () => {
  assert.equal(expandHomePath('~', '/Users/alice'), '/Users/alice');
  assert.equal(
    expandHomePath('~/Applications/Clash Verge.app', '/Users/alice'),
    path.join('/Users/alice', 'Applications/Clash Verge.app')
  );
  assert.equal(expandHomePath('/Applications/Clash Verge.app', '/Users/alice'), '/Applications/Clash Verge.app');
});

test('getCandidatePaths returns macOS Clash Verge and common client paths on darwin', () => {
  const paths = getCandidatePaths('darwin', {}, '/Users/alice', '/repo');
  assert.ok(paths.includes(path.join('/repo', 'bin', 'mihomo')));
  assert.ok(paths.includes('/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo'));
  assert.ok(paths.includes('/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo-alpha'));
  assert.ok(paths.includes('/Users/alice/Applications/Clash Verge.app/Contents/MacOS/verge-mihomo'));
  assert.ok(paths.includes('/Applications/Mihomo Party.app/Contents/Resources/sidecar/mihomo'));
  assert.ok(paths.includes('/Applications/ClashX Meta.app/Contents/Resources/clash'));
  assert.ok(paths.includes('/opt/homebrew/bin/mihomo'));
  assert.ok(!paths.some(p => p.endsWith('.exe')));
});

test('getCandidatePaths returns Windows paths on win32 without duplicates', () => {
  const paths = getCandidatePaths('win32', { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' }, 'C:\\Users\\Alice', 'C:\\repo');
  assert.ok(paths.includes(path.join('C:\\repo', 'bin', 'mihomo.exe')));
  assert.ok(paths.includes('C:\\Program Files\\Clash Verge\\verge-mihomo.exe'));
  assert.equal(paths.length, new Set(paths).size);
});

test('getCandidatePaths returns Linux paths on linux', () => {
  const paths = getCandidatePaths('linux', {}, '/home/alice', '/repo');
  assert.ok(paths.includes(path.join('/repo', 'bin', 'mihomo')));
  assert.ok(paths.includes('/usr/bin/verge-mihomo'));
  assert.ok(paths.includes('/home/alice/.local/bin/mihomo'));
});

test('getPathLookupNames matches platform executable naming', () => {
  assert.ok(getPathLookupNames('win32').includes('verge-mihomo.exe'));
  assert.ok(getPathLookupNames('darwin').includes('verge-mihomo'));
  assert.ok(!getPathLookupNames('darwin').some(n => n.endsWith('.exe')));
});

test('resolveCorePath validates custom path and resolves macOS .app bundle', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-checker-test-'));
  try {
    const appBundle = path.join(tmpDir, 'Clash Verge.app');
    const coreBin = path.join(appBundle, 'Contents', 'MacOS', 'verge-mihomo');
    fs.mkdirSync(path.dirname(coreBin), { recursive: true });
    fs.writeFileSync(coreBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });

    assert.equal(isExecutableFile(coreBin, 'darwin'), true);
    assert.equal(resolveCorePath(coreBin, 'darwin'), coreBin);
    assert.equal(resolveCorePath(appBundle, 'darwin'), coreBin);

    const nonExec = path.join(tmpDir, 'not-exec');
    fs.writeFileSync(nonExec, 'data', { mode: 0o644 });
    if (process.platform !== 'win32') {
      assert.equal(isExecutableFile(nonExec, 'darwin'), false);
      assert.throws(() => resolveCorePath(nonExec, 'darwin'), /缺少可执行权限/);
    }

    assert.throws(() => resolveCorePath(path.join(tmpDir, 'missing'), 'darwin'), /不存在/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getCoreInstallHint includes macOS Clash Verge example on darwin', () => {
  assert.match(getCoreInstallHint('darwin'), /Clash Verge\.app\/Contents\/MacOS\/verge-mihomo/);
  assert.match(getCoreInstallHint('win32'), /verge-mihomo\.exe/);
});

test('sysproxy macOS output parsers handle real networksetup outputs', () => {
  const servicesOut = [
    'An asterisk (*) denotes that a network service is disabled.',
    '*Bluetooth PAN',
    'Thunderbolt Bridge',
    'Wi-Fi',
    'USB 10/100/1000 LAN'
  ].join('\n');
  assert.deepEqual(parseMacNetworkServices(servicesOut), [
    'Thunderbolt Bridge',
    'Wi-Fi',
    'USB 10/100/1000 LAN'
  ]);

  const orderOut = [
    'An asterisk (*) denotes that a network service is disabled.',
    '(1) Thunderbolt Bridge',
    '(Hardware Port: Thunderbolt Bridge, Device: bridge0)',
    '',
    '(2) Wi-Fi',
    '(Hardware Port: Wi-Fi, Device: en0)',
    '',
    '(*) Disabled VPN',
    '(Hardware Port: VPN, Device: utun1)'
  ].join('\n');
  assert.deepEqual(parseMacServiceOrder(orderOut), [
    { service: 'Thunderbolt Bridge', device: 'bridge0' },
    { service: 'Wi-Fi', device: 'en0' }
  ]);

  const enabledProxyOut = [
    'Enabled: Yes',
    'Server: 127.0.0.1',
    'Port: 7897',
    'Authenticated Proxy Enabled: 0'
  ].join('\n');
  assert.deepEqual(parseMacProxyInfo(enabledProxyOut), {
    enabled: true,
    server: '127.0.0.1',
    port: 7897
  });

  const disabledProxyOut = [
    'Enabled: No',
    'Server: ',
    'Port: 0',
    'Authenticated Proxy Enabled: 0'
  ].join('\n');
  assert.deepEqual(parseMacProxyInfo(disabledProxyOut), {
    enabled: false,
    server: '',
    port: 0
  });

  assert.deepEqual(
    parseMacBypassDomains("There aren't any bypass domains set on Wi-Fi.\n"),
    []
  );
  assert.deepEqual(
    parseMacBypassDomains('127.0.0.1\nlocalhost\n*.local\n'),
    ['127.0.0.1', 'localhost', '*.local']
  );

  assert.equal(getPlatformName('darwin'), 'macOS');
  assert.equal(getPlatformName('win32'), 'Windows');
  assert.equal(getPlatformName('linux'), 'Linux');
});
