const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

// 常见机场信息/广告节点过滤规则
const INFO_NODE_REGEX = /(剩余流量|套餐到期|官网|官方|更新|通知|群|防失联|Traffic|Expire|Website|Channel|Notice|重置)/i;

/**
 * 解析单个 URI 为 Mihomo 兼容代理对象
 */
function parseProxyUri(uri) {
  try {
    uri = uri.trim();
    if (!uri) return null;

    if (uri.startsWith('vmess://')) {
      const b64 = uri.slice(8);
      const json = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
      const ps = decodeURIComponent(json.ps || 'VMess 节点');
      return {
        name: ps,
        type: 'vmess',
        server: json.add,
        port: parseInt(json.port, 10),
        uuid: json.id,
        alterId: parseInt(json.aid || 0, 10),
        cipher: 'auto',
        tls: json.tls === 'tls',
        'skip-cert-verify': true,
        network: json.net || 'tcp',
        servername: json.sni || json.host || undefined,
        'ws-opts': json.net === 'ws' ? {
          path: json.path || '/',
          headers: { Host: json.host || json.sni || json.add }
        } : undefined
      };
    }

    if (uri.startsWith('vless://')) {
      const u = new URL(uri);
      const sp = u.searchParams;
      const rawName = u.hash ? decodeURIComponent(u.hash.slice(1)) : 'VLESS 节点';
      const security = sp.get('security') || '';
      return {
        name: rawName,
        type: 'vless',
        server: u.hostname,
        port: parseInt(u.port || '443', 10),
        uuid: u.username,
        tls: security === 'tls' || security === 'reality',
        'skip-cert-verify': true,
        servername: sp.get('sni') || u.hostname,
        network: sp.get('type') || 'tcp',
        flow: sp.get('flow') || undefined,
        'client-fingerprint': sp.get('fp') || 'chrome',
        'reality-opts': security === 'reality' ? {
          'public-key': sp.get('pbk') || '',
          'short-id': sp.get('sid') || ''
        } : undefined,
        'ws-opts': sp.get('type') === 'ws' ? {
          path: sp.get('path') || '/',
          headers: { Host: sp.get('host') || sp.get('sni') || u.hostname }
        } : undefined
      };
    }

    if (uri.startsWith('trojan://')) {
      const u = new URL(uri);
      const sp = u.searchParams;
      const rawName = u.hash ? decodeURIComponent(u.hash.slice(1)) : 'Trojan 节点';
      return {
        name: rawName,
        type: 'trojan',
        server: u.hostname,
        port: parseInt(u.port || '443', 10),
        password: u.username,
        sni: sp.get('sni') || u.hostname,
        'skip-cert-verify': true,
        network: sp.get('type') || 'tcp'
      };
    }

    if (uri.startsWith('ss://')) {
      const raw = uri.slice(5);
      const [main, hash] = raw.split('#');
      const name = hash ? decodeURIComponent(hash) : 'SS 节点';
      if (main.includes('@')) {
        const [userinfo, hostport] = main.split('@');
        const [server, port] = hostport.split(':');
        let cipher, password;
        if (userinfo.includes(':')) {
          [cipher, password] = userinfo.split(':');
        } else {
          const decodedUser = Buffer.from(userinfo, 'base64').toString('utf8');
          [cipher, password] = decodedUser.split(':');
        }
        return {
          name,
          type: 'ss',
          server,
          port: parseInt(port, 10),
          cipher,
          password
        };
      }
    }

    if (uri.startsWith('hysteria2://') || uri.startsWith('hy2://')) {
      const u = new URL(uri.replace(/^hy2:\/\//, 'hysteria2://'));
      const sp = u.searchParams;
      const rawName = u.hash ? decodeURIComponent(u.hash.slice(1)) : 'Hysteria2 节点';
      return {
        name: rawName,
        type: 'hysteria2',
        server: u.hostname,
        port: parseInt(u.port || '443', 10),
        password: u.username,
        sni: sp.get('sni') || u.hostname,
        'skip-cert-verify': true
      };
    }
  } catch (e) {
    return null;
  }
  return null;
}

/**
 * 从原始文本解析所有代理节点
 */
function parseRawToProxies(rawContent) {
  // 1. 优先尝试解析 Clash YAML
  try {
    const doc = YAML.parse(rawContent);
    if (doc && Array.isArray(doc.proxies) && doc.proxies.length > 0) {
      return sanitizeProxies(doc.proxies);
    }
  } catch (e) {}

  // 2. 尝试 Base64 解码并按行解析 URI
  try {
    const trimmed = rawContent.trim();
    let textToParse = trimmed;
    try {
      const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
      if (decoded.includes('://')) {
        textToParse = decoded;
      }
    } catch (e) {}

    const lines = textToParse.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const parsedNodes = [];
    for (const line of lines) {
      const proxy = parseProxyUri(line);
      if (proxy) parsedNodes.push(proxy);
    }

    if (parsedNodes.length > 0) {
      return sanitizeProxies(parsedNodes);
    }
  } catch (e) {}

  return [];
}

/**
 * 校验、过滤与去重代理节点
 */
function sanitizeProxies(proxies) {
  const result = [];
  const seenNames = new Map();

  for (const p of proxies) {
    if (!p || !p.name || !p.server || !p.port || !p.type) continue;

    // 过滤流量提示节点
    if (INFO_NODE_REGEX.test(p.name)) continue;

    let cleanName = String(p.name).trim();
    if (seenNames.has(cleanName)) {
      const count = seenNames.get(cleanName) + 1;
      seenNames.set(cleanName, count);
      cleanName = `${cleanName} (${count})`;
    } else {
      seenNames.set(cleanName, 1);
    }

    result.push({
      ...p,
      name: cleanName,
      port: Number(p.port)
    });
  }

  return result;
}

/**
 * 拉取订阅链接或读取本地文件
 */
async function fetchSubscription(urlOrPath) {
  urlOrPath = urlOrPath.trim();

  // 如果是本地文件
  if (fs.existsSync(urlOrPath)) {
    const content = fs.readFileSync(urlOrPath, 'utf8');
    const nodes = parseRawToProxies(content);
    return {
      source: 'file',
      path: urlOrPath,
      nodes
    };
  }

  // 如果是远程 URL
  if (/^https?:\/\//i.test(urlOrPath)) {
    const headers = {
      'User-Agent': 'ClashMeta/v1.19.32 mihomo/1.19.32 Clash/1.0.0',
      'Accept': '*/*'
    };

    const res = await fetch(urlOrPath, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });

    if (!res.ok) {
      throw new Error(`订阅拉取失败！HTTP 状态码: ${res.status} ${res.statusText}`);
    }

    const content = await res.text();
    const nodes = parseRawToProxies(content);
    return {
      source: 'url',
      url: urlOrPath,
      nodes
    };
  }

  throw new Error(`输入的既不是有效的 HTTP(S) 订阅链接，也不是已存在的本地文件路径: "${urlOrPath}"`);
}

/**
 * 根据关键词或正则表达式过滤代理节点
 */
function filterProxies(proxies, keyword) {
  if (!keyword || !keyword.trim()) return proxies;
  keyword = keyword.trim();
  try {
    const reg = new RegExp(keyword, 'i');
    return proxies.filter(p => reg.test(p.name));
  } catch (e) {
    const lower = keyword.toLowerCase();
    return proxies.filter(p => p.name.toLowerCase().includes(lower));
  }
}

module.exports = {
  fetchSubscription,
  parseRawToProxies,
  sanitizeProxies,
  filterProxies
};
