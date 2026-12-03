const { ProxyAgent, fetch } = require('undici');

// Google Gemini 与 Antigravity 明确不支持的国家/地区列表（暂时移除 HK 以便放行未触发 google.com.hk 重定向的香港节点试用）
const BLOCKED_COUNTRIES = ['CN', 'MO', 'RU', 'IR', 'KP', 'SY', 'CU'];

function getFlagEmoji(countryCode) {
  if (!countryCode || countryCode.length !== 2) return '🌐';
  const codePoints = countryCode
    .toUpperCase()
    .split('')
    .map(char => 127397 + char.charCodeAt(0));
  return String.fromCodePoint(...codePoints);
}

async function runWithConcurrency(items, limit, fn, shouldAbort) {
  const results = new Array(items.length);
  let index = 0;

  async function worker() {
    while (index < items.length) {
      if (shouldAbort && shouldAbort()) break;
      const i = index++;
      results[i] = await fn(items[i], i);
    }
  }

  const workers = [];
  for (let w = 0; w < Math.min(limit, items.length); w++) {
    workers.push(worker());
  }

  await Promise.all(workers);
  return results.filter(Boolean);
}

/**
 * 阶段一：批量快速测试节点对 Google 的基础连通性与延迟
 */
async function testGooglePings(instance, proxies, onProgress, options = {}) {
  const { ctlPort } = instance;
  const { shouldAbort } = options;

  const results = await runWithConcurrency(proxies, 8, async (proxy, idx) => {
    if (shouldAbort && shouldAbort()) return null;
    const encoded = encodeURIComponent(proxy.name);
    const testUrl = `http://127.0.0.1:${ctlPort}/proxies/${encoded}/delay?url=https://www.google.com/generate_204&timeout=3500`;

    let delay = -1;
    let status = 'TIMEOUT';

    try {
      const res = await fetch(testUrl, { signal: AbortSignal.timeout(4500) });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.delay === 'number') {
          delay = data.delay;
          status = 'OK';
        }
      }
    } catch (e) {
      status = 'ERROR';
    }

    const itemResult = {
      proxy,
      delay,
      alive: delay > 0 && delay < 3500
    };

    if (onProgress) {
      onProgress({
        type: 'ping',
        current: idx + 1,
        total: proxies.length,
        item: itemResult
      });
    }

    return itemResult;
  }, shouldAbort);

  return results;
}

async function checkGeo(agent) {
  try {
    const res = await fetch('https://api.ip.sb/geoip', {
      dispatcher: agent,
      headers: { 'Connection': 'close', 'User-Agent': 'curl/8.4.0' },
      signal: AbortSignal.timeout(4500)
    });
    if (res.ok) {
      const data = await res.json();
      return {
        ip: data.ip || '未知',
        countryCode: (data.country_code || 'UN').toUpperCase(),
        countryName: data.country || '未知',
        flag: getFlagEmoji(data.country_code)
      };
    }
  } catch (e) {}

  try {
    const cfRes = await fetch('https://speed.cloudflare.com/meta', {
      dispatcher: agent,
      headers: { 'Connection': 'close' },
      signal: AbortSignal.timeout(3500)
    });
    if (cfRes.ok) {
      const cfData = await cfRes.json();
      return {
        ip: cfData.clientIp || '未知',
        countryCode: (cfData.country || 'UN').toUpperCase(),
        countryName: cfData.region || cfData.country || '未知',
        flag: getFlagEmoji(cfData.country)
      };
    }
  } catch (e) {}

  return { ip: '未知', countryCode: 'UN', countryName: '未知', flag: '🌐' };
}

/**
 * 核心安全检查：检测 Google 内部 GeoIP 是否将节点识别并重定向到香港/大陆
 * 许多机场的台湾、新加坡、日本或美国节点实际通过香港网关出海，
 * 访问 Google 会被 302 重定向至 google.com.hk。
 * Google Cloud Code PA / Antigravity 后端会直接拒绝香港出海流量 (报错 400 Bad Request, Location not supported)
 */
async function checkGoogleInternalRegion(agent) {
  let lastError = '未知错误';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch('https://www.google.com', {
        dispatcher: agent,
        redirect: 'manual',
        signal: AbortSignal.timeout(7500)
      });
      const loc = res.headers.get('location') || '';
      const cookie = res.headers.get('set-cookie') || '';
      const isHkCn = loc.includes('google.com.hk') || loc.includes('google.cn') || cookie.includes('.google.com.hk') || cookie.includes('.google.cn');
      return {
        ok: true,
        status: res.status,
        isGoogleHk: isHkCn,
        location: loc
      };
    } catch (e) {
      lastError = e.message;
    }
  }
  return {
    ok: false,
    status: 0,
    isGoogleHk: false,
    location: lastError
  };
}

// 检查网页版 Gemini (gemini.google.com)
async function checkWebGemini(agent) {
  try {
    const res = await fetch('https://gemini.google.com', {
      dispatcher: agent,
      headers: {
        'Connection': 'close',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(4500)
    });
    if (res.status === 200 || res.status === 301 || res.status === 302) {
      const loc = res.headers.get('location') || '';
      if (loc.includes('blocked') || loc.includes('unsupported') || loc.includes('error')) {
        return false;
      }
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

// 检查 Google Accounts 认证服务 (OAuth 通路)
async function checkAccounts(agent) {
  try {
    const res = await fetch('https://accounts.google.com', {
      dispatcher: agent,
      headers: { 'Connection': 'close' },
      redirect: 'manual',
      signal: AbortSignal.timeout(4000)
    });
    return res.status >= 200 && res.status < 400;
  } catch (e) {
    return false;
  }
}

// 检查 Antigravity / Gemini 核心开发者与模型 API (generativelanguage.googleapis.com)
async function checkGeminiApi(agent) {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?key=AIzaSyAntigravityCheckKeyPlaceholder', {
      dispatcher: agent,
      headers: { 'Connection': 'close' },
      signal: AbortSignal.timeout(5000)
    });

    const bodyText = await res.text();

    if (bodyText.includes('User location is not supported') || bodyText.includes('FAILED_PRECONDITION')) {
      return { ok: false, msg: '地区受限 (Location not supported)', status: 'REGION_BLOCKED' };
    } else if (bodyText.includes('API key not valid') || bodyText.includes('API_KEY_INVALID') || bodyText.includes('PERMISSION_DENIED')) {
      return { ok: true, msg: '支持访问 (通过区域检验)', status: 'OK' };
    } else if (res.status === 200) {
      return { ok: true, msg: '支持访问 (正常)', status: 'OK' };
    } else {
      return { ok: false, msg: `响应异常 (${res.status})`, status: 'FAIL' };
    }
  } catch (e) {
    return { ok: false, msg: '连接超时或被阻断', status: 'FAIL' };
  }
}

// 检查 Antigravity 后端服务与 Cloud Code PA 接口
async function checkCloudCodePa(agent) {
  try {
    const res = await fetch('https://cloudcode-pa.googleapis.com', {
      dispatcher: agent,
      headers: { 'Connection': 'close' },
      signal: AbortSignal.timeout(4000)
    });
    return res.status > 0;
  } catch (e) {
    return false;
  }
}

/**
 * 阶段二：对存活节点进行 Antigravity / Gemini 专属可用性与出口地理信息检测
 */
async function testAntigravityCompatibility(instance, aliveNodes, onProgress, options = {}) {
  const { ctlPort, mixedPort, groupName } = instance;
  const { allowHk = true, shouldAbort } = options;
  const activeBlockedCountries = allowHk
    ? BLOCKED_COUNTRIES
    : Array.from(new Set(['HK', ...BLOCKED_COUNTRIES]));
  const detailedResults = [];

  for (let i = 0; i < aliveNodes.length; i++) {
    if (shouldAbort && shouldAbort()) break;
    const { proxy, delay } = aliveNodes[i];

    // 1. 切换测试分组至当前节点
    try {
      await fetch(`http://127.0.0.1:${ctlPort}/proxies/${encodeURIComponent(groupName)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: proxy.name }),
        signal: AbortSignal.timeout(3000)
      });
      // 2. 清除 Mihomo 内部已存在的长连接，确保请求严格走当前节点
      await fetch(`http://127.0.0.1:${ctlPort}/connections`, { method: 'DELETE', signal: AbortSignal.timeout(1000) });
    } catch (e) {}

    // 创建隔离的短连接 ProxyAgent
    const agent = new ProxyAgent({
      uri: `http://127.0.0.1:${mixedPort}`,
      keepAliveTimeout: 1,
      pipelining: 0
    });

    let geo, googleRegion, webOk, accountsOk, geminiApi, cloudCodeOk;
    try {
      // 并行请求：GeoIP、Google内部重定向检测、Gemini网页版、Google Accounts、Gemini API、CloudCode PA
      [geo, googleRegion, webOk, accountsOk, geminiApi, cloudCodeOk] = await Promise.all([
        checkGeo(agent),
        checkGoogleInternalRegion(agent),
        checkWebGemini(agent),
        checkAccounts(agent),
        checkGeminiApi(agent),
        checkCloudCodePa(agent)
      ]);
    } finally {
      try { await agent.destroy(); } catch (e) {}
    }

    const apiReady = geminiApi.ok && accountsOk && cloudCodeOk;
    const isExportHkCn = activeBlockedCountries.includes(geo.countryCode);
    const googleCheckOk = Boolean(googleRegion && googleRegion.ok);
    const isGoogleHkRedirect = Boolean(googleRegion && googleRegion.isGoogleHk);

    // 严谨判定逻辑（Fail-Closed：送中检测失败/超时绝不放行）：
    // 1. 如果出口物理IP归属为黑名单不支持区域 -> 地区受限 (REGION_BLOCKED)
    // 2. 如果 Google 搜索判定将流量重定向至 google.com.hk -> 地区受限 (REGION_BLOCKED)
    // 3. 如果 Gemini API 返回 User location is not supported -> 地区受限 (REGION_BLOCKED)
    // 4. 如果送中检测本身超时/连接失败 -> 无法确认是否送中，判为 FAIL
    // 5. 如果核心 API、Accounts、CloudCode 全通且确认无 HK 重定向 -> 完美支持 Antigravity (PASS)
    let verdict = 'FAIL';
    let blockReason = '';

    if (isExportHkCn) {
      verdict = 'REGION_BLOCKED';
      blockReason = `出口物理国家为 ${geo.countryCode} (Antigravity 不支持该地区)`;
    } else if (isGoogleHkRedirect) {
      verdict = 'REGION_BLOCKED';
      blockReason = 'Google判定重定向至 HK (Antigravity 报 400 Bad Request)';
    } else if (geminiApi.status === 'REGION_BLOCKED') {
      verdict = 'REGION_BLOCKED';
      blockReason = 'Gemini API 明确提示地区受限';
    } else if (!googleCheckOk) {
      verdict = 'FAIL';
      blockReason = `Google 送中检测失败 (${googleRegion ? googleRegion.location : '超时'})`;
    } else if (apiReady) {
      verdict = 'PASS';
    } else if (webOk && !apiReady) {
      verdict = 'WEB_ONLY';
      blockReason = '仅网页可用 (API 连接失败或受限)';
    } else {
      verdict = 'FAIL';
      blockReason = '连接超时或被阻断';
    }

    const nodeDetail = {
      proxy,
      delay,
      ip: geo.ip,
      countryCode: geo.countryCode,
      countryName: geo.countryName,
      flag: geo.flag,
      webOk,
      accountsOk,
      cloudCodeOk,
      apiReady,
      geminiOk: geminiApi.ok,
      geminiMsg: geminiApi.msg,
      googleCheckOk,
      googleStatus: googleRegion ? googleRegion.status : 0,
      isGoogleHk: isGoogleHkRedirect,
      blockReason,
      verdict
    };

    detailedResults.push(nodeDetail);

    if (onProgress) {
      onProgress({
        type: 'antigravity',
        current: i + 1,
        total: aliveNodes.length,
        item: nodeDetail
      });
    }
  }

  return detailedResults;
}

module.exports = {
  testGooglePings,
  testAntigravityCompatibility,
  getFlagEmoji,
  BLOCKED_COUNTRIES
};
