const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const path = require('path');

const { fetchSubscription, filterProxies, sanitizeProxies } = require('../src/parser');
const { startMihomoInstance, findMihomoExecutable, resolveCorePath, getCoreInstallHint } = require('../src/core');
const { testGooglePings, testAntigravityCompatibility } = require('../src/tester');
const { exportClashConfig } = require('../src/exporter');
const { launchServiceDaemon } = require('../src/service');
const { getPlatformName } = require('../src/sysproxy');

const ROOT_DIR = path.join(__dirname, '..');
const CONFIG_FILE = path.join(ROOT_DIR, 'config.json');
const EXPORT_FILE = path.join(ROOT_DIR, 'antigravity-nodes.yaml');
const UI_HTML = path.join(ROOT_DIR, 'public', 'index.html');
const ICON_PATH = path.join(__dirname, 'icon.ico');
const ICON_PNG = path.join(__dirname, 'icon.png');

if (process.platform === 'win32') {
  app.setAppUserModelId('com.antigravity.nodechecker');
}

// 单实例锁：避免重复打开多个软件窗口
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;

function deriveSubName(urlOrPath) {
  const raw = String(urlOrPath || '').trim();
  if (!raw) return '未命名订阅';
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      return u.hostname.replace(/^www\./, '');
    } catch (e) {
      return '网络订阅';
    }
  }
  return path.basename(raw, path.extname(raw)) || '本地配置';
}

function loadConfig() {
  let cfg = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch (e) {}

  if (!Array.isArray(cfg.subscriptions)) {
    cfg.subscriptions = [];
    if (cfg.lastSub && String(cfg.lastSub).trim()) {
      cfg.subscriptions.push({
        id: 'sub_' + Date.now(),
        name: deriveSubName(cfg.lastSub),
        url: String(cfg.lastSub).trim(),
        updatedAt: new Date().toISOString()
      });
      saveConfigRaw(cfg);
    }
  }
  return cfg;
}

function saveConfigRaw(fullCfg) {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(fullCfg, null, 2), 'utf8');
  } catch (e) {}
}

function saveConfig(patch) {
  const next = { ...loadConfig(), ...patch };
  saveConfigRaw(next);
  return next;
}

function upsertSubscription({ id, name, url }) {
  const cleanUrl = String(url || '').trim();
  if (!cleanUrl) throw new Error('订阅链接或路径不能为空');
  const cleanName = String(name || '').trim();
  const cfg = loadConfig();
  const list = [...cfg.subscriptions];
  const now = new Date().toISOString();

  let target = id ? list.find(s => s.id === id) : null;
  if (!target) {
    target = list.find(s => s.url === cleanUrl) || null;
  }

  if (target) {
    target.url = cleanUrl;
    if (cleanName) target.name = cleanName;
    target.updatedAt = now;
  } else {
    target = {
      id: 'sub_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: cleanName || deriveSubName(cleanUrl),
      url: cleanUrl,
      updatedAt: now
    };
    list.unshift(target);
  }

  saveConfigRaw({ ...cfg, lastSub: cleanUrl, subscriptions: list });
  return { lastSub: cleanUrl, subscriptions: list, saved: target };
}

function deleteSubscriptionById(id) {
  const cfg = loadConfig();
  const list = cfg.subscriptions.filter(s => s.id !== id);
  const nextLastSub = (cfg.subscriptions.find(s => s.id === id)?.url === cfg.lastSub)
    ? (list[0]?.url || '')
    : cfg.lastSub;
  saveConfigRaw({ ...cfg, lastSub: nextLastSub, subscriptions: list });
  return { lastSub: nextLastSub, subscriptions: list };
}

function normalizeNodeRow(detail) {
  const p = detail.proxy || {};
  return {
    name: p.name || 'Unknown',
    type: (p.type || 'unknown').toUpperCase(),
    server: p.server || '',
    port: p.port || '',
    delay: detail.delay ?? -1,
    alive: detail.alive ?? (detail.delay > 0),
    ip: detail.ip || '-',
    countryCode: detail.countryCode || 'UN',
    countryName: detail.countryName || '未知',
    flag: detail.flag || '🌐',
    webOk: Boolean(detail.webOk),
    accountsOk: Boolean(detail.accountsOk),
    cloudCodeOk: Boolean(detail.cloudCodeOk),
    geminiOk: Boolean(detail.geminiOk),
    geminiMsg: detail.geminiMsg || '',
    googleCheckOk: Boolean(detail.googleCheckOk),
    googleStatus: detail.googleStatus || 0,
    isGoogleHk: Boolean(detail.isGoogleHk),
    blockReason: detail.blockReason || '',
    verdict: detail.verdict || 'TIMEOUT',
    proxy: p
  };
}

function parseCustomCoreArg(argv = process.argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--core' || argv[i] === '-c') {
      return argv[i + 1] || '';
    }
    if (argv[i].startsWith('--core=')) {
      return argv[i].slice('--core='.length);
    }
  }
  return process.env.MIHOMO_CORE || '';
}

function detectInitialCorePath() {
  const customCore = parseCustomCoreArg();
  if (customCore) {
    try {
      return resolveCorePath(customCore);
    } catch (e) {
      return '';
    }
  }
  return findMihomoExecutable() || '';
}

const corePath = detectInitialCorePath();

const state = {
  scan: {
    running: false,
    cancelled: false,
    phase: 'idle',
    totalParsed: 0,
    totalTarget: 0,
    pingDone: 0,
    aliveCount: 0,
    deepTotal: 0,
    deepDone: 0,
    allowHk: true,
    keyword: '',
    error: '',
    results: []
  },
  runner: null,
  daemon: null,
  serviceStatus: {
    running: false,
    port: 10808,
    mode: 'auto',
    selected: '',
    actualNode: '',
    nodeCount: 0
  }
};

function sendToUi(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function pushLog(level, text) {
  sendToUi('scan:log', {
    time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    level,
    text
  });
}

async function refreshServiceStatus() {
  if (!state.daemon) {
    state.serviceStatus = {
      running: false,
      port: 10808,
      mode: 'auto',
      selected: '',
      actualNode: '',
      nodeCount: 0
    };
    return state.serviceStatus;
  }
  state.serviceStatus = await state.daemon.getStatus();
  return state.serviceStatus;
}

async function getPublicSnapshot() {
  const cfg = loadConfig();
  await refreshServiceStatus();
  return {
    lastSub: cfg.lastSub || '',
    subscriptions: cfg.subscriptions || [],
    corePath: corePath || '',
    coreReady: Boolean(corePath),
    hasExport: fs.existsSync(EXPORT_FILE),
    exportPath: EXPORT_FILE,
    scan: {
      ...state.scan,
      results: state.scan.results.map(({ proxy, ...rest }) => rest)
    },
    service: state.serviceStatus
  };
}

async function runScanTask({ sub, subName, testAllSaved, keyword, allowHk, limit }) {
  if (!corePath) {
    throw new Error(`未检测到 Mihomo 内核！${getCoreInstallHint()}`);
  }

  const cfg = loadConfig();
  let targets = [];
  if (testAllSaved) {
    targets = cfg.subscriptions || [];
    if (targets.length === 0) {
      throw new Error('当前没有已保存的订阅可供合并测试');
    }
  } else {
    if (!sub || !sub.trim()) {
      throw new Error('请输入有效的订阅链接或本地 YAML 文件路径');
    }
    const { saved } = upsertSubscription({ name: subName, url: sub.trim() });
    targets = [saved];
  }

  state.scan = {
    running: true,
    cancelled: false,
    phase: 'fetch',
    totalParsed: 0,
    totalTarget: 0,
    pingDone: 0,
    aliveCount: 0,
    deepTotal: 0,
    deepDone: 0,
    allowHk: Boolean(allowHk),
    keyword: (keyword || '').trim(),
    error: '',
    results: []
  };

  sendToUi('scan:start', { phase: 'fetch', allowHk: state.scan.allowHk, subscriptions: loadConfig().subscriptions });

  try {
    let proxies = [];
    for (const item of targets) {
      if (state.scan.cancelled) throw new Error('检测已手动取消');
      pushLog('info', `正在拉取订阅 [${item.name}]: ${item.url.slice(0, 75)}${item.url.length > 75 ? '...' : ''}`);
      try {
        const subResult = await fetchSubscription(item.url);
        const nodes = subResult.nodes || [];
        pushLog('success', `[${item.name}] 成功解析出 ${nodes.length} 个代理节点`);
        if (targets.length > 1) {
          nodes.forEach(n => {
            n.name = `[${item.name}] ${n.name}`;
          });
        }
        proxies.push(...nodes);
      } catch (fetchErr) {
        if (targets.length === 1) throw fetchErr;
        pushLog('warn', `[${item.name}] 拉取失败已跳过: ${fetchErr.message}`);
      }
    }

    proxies = sanitizeProxies(proxies);
    if (proxies.length === 0) {
      throw new Error('未从订阅中解析出任何有效代理节点');
    }

    state.scan.totalParsed = proxies.length;
    if (targets.length > 1) {
      pushLog('success', `合并 ${targets.length} 个订阅共 ${proxies.length} 个节点`);
    }

    if (state.scan.keyword) {
      const filtered = filterProxies(proxies, state.scan.keyword);
      if (filtered.length === 0) {
        throw new Error(`未找到匹配关键词 "${state.scan.keyword}" 的节点`);
      }
      proxies = filtered;
      pushLog('info', `关键词 "${state.scan.keyword}" 命中 ${proxies.length} 个节点`);
    }

    state.scan.totalTarget = proxies.length;
    sendToUi('scan:phase', {
      phase: 'ping',
      totalParsed: state.scan.totalParsed,
      totalTarget: state.scan.totalTarget
    });

    if (state.scan.cancelled) throw new Error('检测已手动取消');

    pushLog('info', '正在启动临时隔离测试内核...');
    state.runner = await startMihomoInstance(proxies, { executablePath: corePath });
    pushLog('info', `隔离内核就绪 (端口 ${state.runner.mixedPort})，开始第一轮并发测速...`);

    const shouldAbort = () => state.scan.cancelled;

    const pingResults = await testGooglePings(state.runner, proxies, (evt) => {
      state.scan.pingDone = Math.min(state.scan.pingDone + 1, proxies.length);
      if (evt.item.alive) state.scan.aliveCount++;
      sendToUi('scan:ping', {
        current: state.scan.pingDone,
        total: proxies.length,
        aliveCount: state.scan.aliveCount
      });
    }, { shouldAbort });

    if (state.scan.cancelled) throw new Error('检测已手动取消');

    const aliveNodes = pingResults.filter(r => r.alive).sort((a, b) => a.delay - b.delay);
    const deadNodes = pingResults.filter(r => !r.alive);
    state.scan.aliveCount = aliveNodes.length;

    pushLog('success', `第一轮测速完成：${aliveNodes.length} / ${proxies.length} 个节点可连通 Google`);

    if (aliveNodes.length === 0) {
      state.scan.results = deadNodes.map(d => normalizeNodeRow({
        proxy: d.proxy,
        delay: -1,
        alive: false,
        verdict: 'TIMEOUT',
        blockReason: 'Google 204 连通超时'
      }));
      state.scan.phase = 'done';
      state.scan.running = false;
      sendToUi('scan:done', await getPublicSnapshot());
      return;
    }

    const maxLimit = Number(limit) > 0 ? Number(limit) : 0;
    const candidates = maxLimit > 0 && maxLimit < aliveNodes.length
      ? aliveNodes.slice(0, maxLimit)
      : aliveNodes;

    state.scan.phase = 'deep';
    state.scan.deepTotal = candidates.length;
    sendToUi('scan:phase', {
      phase: 'deep',
      aliveCount: aliveNodes.length,
      deepTotal: candidates.length
    });

    pushLog('info', `开始第二轮深度检验 (共 ${candidates.length} 个连通节点，含 Google 送中与 API 检验)...`);

    const deepResults = await testAntigravityCompatibility(
      state.runner,
      candidates,
      (evt) => {
        state.scan.deepDone = evt.current;
        const row = normalizeNodeRow(evt.item);
        state.scan.results.push(row);

        const { proxy, ...publicRow } = row;
        sendToUi('scan:antigravity', {
          current: evt.current,
          total: candidates.length,
          item: publicRow
        });

        const tag = row.verdict === 'PASS'
          ? '✔ 完美可用'
          : row.verdict === 'REGION_BLOCKED'
            ? `▲ ${row.blockReason}`
            : row.verdict === 'WEB_ONLY'
              ? '▲ 仅网页可用'
              : `✖ ${row.blockReason}`;
        pushLog(row.verdict === 'PASS' ? 'success' : 'warn', `[${evt.current}/${candidates.length}] ${row.name} (${row.delay}ms) -> ${tag}`);
      },
      { allowHk: state.scan.allowHk, shouldAbort }
    );

    if (state.scan.cancelled) throw new Error('检测已手动取消');

    const timeoutRows = deadNodes.map(d => normalizeNodeRow({
      proxy: d.proxy,
      delay: -1,
      alive: false,
      verdict: 'TIMEOUT',
      blockReason: '第一轮测速超时'
    }));
    state.scan.results = [...deepResults.map(normalizeNodeRow), ...timeoutRows];

    const passed = deepResults.filter(r => r.verdict === 'PASS');
    if (passed.length > 0) {
      exportClashConfig(passed, EXPORT_FILE);
      pushLog('success', `检测完成！共筛选出 ${passed.length} 个完美可用节点，已导出到 antigravity-nodes.yaml`);
    } else {
      pushLog('warn', '检测完成，当前条件下暂无完全合格的节点。');
    }

    state.scan.phase = 'done';
    state.scan.running = false;
    sendToUi('scan:done', await getPublicSnapshot());
  } catch (err) {
    state.scan.phase = state.scan.cancelled ? 'idle' : 'error';
    state.scan.running = false;
    state.scan.error = err.message;
    pushLog('error', err.message);
    sendToUi('scan:error', { error: err.message, cancelled: state.scan.cancelled });
  } finally {
    if (state.runner) {
      try { state.runner.stop(); } catch (e) {}
      state.runner = null;
    }
  }
}

function cleanupAll() {
  state.scan.cancelled = true;
  if (state.runner) {
    try { state.runner.stop(); } catch (e) {}
    state.runner = null;
  }
  if (state.daemon) {
    try { state.daemon.stop(); } catch (e) {}
    state.daemon = null;
  }
}

function createWindow() {
  const isMac = process.platform === 'darwin';

  if (isMac) {
    // macOS 需要保留基础应用与编辑菜单，否则 Cmd+C / Cmd+V / Cmd+A / Cmd+Q 等原生快捷键将失效
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' }
    ]));
    if (app.dock && fs.existsSync(ICON_PNG)) {
      app.dock.setIcon(ICON_PNG);
    }
  } else {
    Menu.setApplicationMenu(null);
  }

  const windowIcon = process.platform === 'win32'
    ? (fs.existsSync(ICON_PATH) ? ICON_PATH : (fs.existsSync(ICON_PNG) ? ICON_PNG : undefined))
    : (fs.existsSync(ICON_PNG) ? ICON_PNG : undefined);

  mainWindow = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 960,
    minHeight: 660,
    backgroundColor: '#080c16',
    title: 'Antigravity 节点智能筛选与独立加速器',
    icon: windowIcon,
    ...(isMac
      ? {
          titleBarStyle: 'hiddenInset',
          trafficLightPosition: { x: 14, y: 12 }
        }
      : {
          titleBarStyle: 'hidden',
          titleBarOverlay: {
            color: '#0b1120',
            symbolColor: '#94a3b8',
            height: 40
          }
        }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(UI_HTML);

  if (process.argv.includes('--self-test')) {
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        await new Promise(r => setTimeout(r, 400));
        const info = await mainWindow.webContents.executeJavaScript(`({
          title: document.title,
          coreText: document.getElementById('coreText').textContent,
          serviceText: document.getElementById('serviceText').textContent,
          hasApi: Boolean(window.antigravityApi),
          subValue: document.getElementById('subInput').value
        })`);
        const report = {
          visible: mainWindow.isVisible(),
          bounds: mainWindow.getBounds(),
          ...info
        };
        fs.writeFileSync(path.join(__dirname, 'self-test.json'), JSON.stringify(report, null, 2), 'utf8');
      } finally {
        app.quit();
      }
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC 注册
ipcMain.handle('app:get-state', async () => getPublicSnapshot());

ipcMain.handle('sub:save', async (_event, item) => {
  return upsertSubscription(item || {});
});

ipcMain.handle('sub:delete', async (_event, id) => {
  return deleteSubscriptionById(id);
});

ipcMain.handle('sub:select', async (_event, id) => {
  const cfg = loadConfig();
  const found = cfg.subscriptions.find(s => s.id === id);
  if (!found) throw new Error('订阅不存在');
  saveConfig({ lastSub: found.url });
  return { lastSub: found.url, subscriptions: cfg.subscriptions, selected: found };
});

ipcMain.handle('app:pick-file', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择本地订阅 / YAML 配置文件',
    properties: ['openFile'],
    filters: [
      { name: '配置文件 (YAML / TXT)', extensions: ['yaml', 'yml', 'txt', 'conf'] },
      { name: '所有文件', extensions: ['*'] }
    ]
  });
  if (res.canceled || !res.filePaths.length) return '';
  return res.filePaths[0];
});

ipcMain.handle('app:open-export-folder', async () => {
  if (fs.existsSync(EXPORT_FILE)) {
    shell.showItemInFolder(EXPORT_FILE);
    return true;
  }
  return false;
});

ipcMain.handle('app:save-export-as', async () => {
  if (!fs.existsSync(EXPORT_FILE)) {
    throw new Error('尚未生成导出配置文件，请先完成检测');
  }
  const res = await dialog.showSaveDialog(mainWindow, {
    title: '另存为 Clash 配置文件',
    defaultPath: 'antigravity-nodes.yaml',
    filters: [{ name: 'YAML 配置', extensions: ['yaml', 'yml'] }]
  });
  if (res.canceled || !res.filePath) return '';
  fs.copyFileSync(EXPORT_FILE, res.filePath);
  return res.filePath;
});

ipcMain.handle('scan:start', async (_event, params) => {
  if (state.scan.running) {
    throw new Error('已有检测任务正在运行中');
  }
  runScanTask(params || {});
  return { ok: true };
});

ipcMain.handle('scan:stop', async () => {
  if (state.scan.running) {
    state.scan.cancelled = true;
    if (state.runner) {
      try { state.runner.stop(); } catch (e) {}
      state.runner = null;
    }
    pushLog('warn', '正在停止当前检测任务...');
  }
  return { ok: true };
});

ipcMain.handle('service:start', async (_event, params = {}) => {
  const passed = state.scan.results.filter(r => r.verdict === 'PASS');
  let pool = [...passed];

  if (params.selectedNode) {
    const picked = state.scan.results.find(r => r.name === params.selectedNode);
    if (picked && picked.proxy && !pool.some(n => n.name === picked.name)) {
      pool.unshift(picked);
    }
  }

  if (pool.length === 0) {
    throw new Error('当前没有可用节点可供启动，请先运行检测或选择特定节点');
  }

  if (state.daemon) {
    state.daemon.stop();
    state.daemon = null;
  }

  state.daemon = await launchServiceDaemon(pool, {
    port: Number(params.port) || 10808,
    executablePath: corePath,
    selectedNode: params.selectedNode || ''
  });
  const status = await refreshServiceStatus();
  sendToUi('service:update', status);
  pushLog('success', `独立加速已开启 (127.0.0.1:${status.port})，当前出口: ${status.actualNode}`);
  return { ok: true, service: status };
});

ipcMain.handle('service:switch', async (_event, name) => {
  if (!state.daemon) {
    throw new Error('独立加速服务尚未启动');
  }
  await state.daemon.switchNode(name || '');
  const status = await refreshServiceStatus();
  sendToUi('service:update', status);
  pushLog('info', `已切换加速出口为: ${status.actualNode}`);
  return { ok: true, service: status };
});

ipcMain.handle('service:stop', async () => {
  if (state.daemon) {
    state.daemon.stop();
    state.daemon = null;
  }
  const status = await refreshServiceStatus();
  sendToUi('service:update', status);
  pushLog('info', `已停止独立加速服务并还原 ${getPlatformName()} 系统网络设置`);
  return { ok: true, service: status };
});

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(createWindow);

process.on('SIGINT', () => {
  cleanupAll();
  app.quit();
});

process.on('SIGTERM', () => {
  cleanupAll();
  app.quit();
});

app.on('before-quit', () => {
  cleanupAll();
});

app.on('window-all-closed', () => {
  cleanupAll();
  app.quit();
});
