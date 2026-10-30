const fs = require('fs');
const path = require('path');
const YAML = require('yaml');

/**
 * 导出仅包含 Antigravity 可用节点的 Clash 配置文件
 */
function exportClashConfig(passedNodes, outputPath) {
  if (!passedNodes || passedNodes.length === 0) {
    return null;
  }

  // 按延迟升序排序 (延迟低的排在最前)
  const sorted = [...passedNodes].sort((a, b) => a.delay - b.delay);
  const rawProxies = sorted.map(item => item.proxy);
  const proxyNames = rawProxies.map(p => p.name);

  const config = {
    port: 7890,
    'socks-port': 7891,
    'mixed-port': 7897,
    'allow-lan': false,
    mode: 'rule',
    'log-level': 'info',
    ipv6: false,
    dns: {
      enable: true,
      ipv6: false,
      'default-nameserver': [
        '223.5.5.5',
        '119.29.29.29'
      ],
      'enhanced-mode': 'fake-ip',
      'fake-ip-range': '198.18.0.1/16',
      nameserver: [
        '223.5.5.5',
        '119.29.29.29',
        '8.8.8.8',
        '1.1.1.1'
      ]
    },
    proxies: rawProxies,
    'proxy-groups': [
      {
        name: '🚀 Antigravity-Auto (自动优选)',
        type: 'url-test',
        url: 'https://www.google.com/generate_204',
        interval: 300,
        tolerance: 50,
        proxies: proxyNames
      },
      {
        name: '🎯 Antigravity-Select (手动切换)',
        type: 'select',
        proxies: ['🚀 Antigravity-Auto (自动优选)', ...proxyNames]
      },
      {
        name: 'GLOBAL',
        type: 'select',
        proxies: ['🚀 Antigravity-Auto (自动优选)', '🎯 Antigravity-Select (手动切换)', ...proxyNames]
      }
    ],
    rules: [
      // Antigravity & Google 核心 API 与认证分流
      'DOMAIN-SUFFIX,googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,google.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,gstatic.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,gemini.google.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,googleusercontent.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,cloudresourcemanager.googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,cloudaicompanion.googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,cloudcode-pa.googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,aicode.googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,generativelanguage.googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,aiplatform.googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-SUFFIX,play.googleapis.com,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-KEYWORD,antigravity,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-KEYWORD,gemini,🚀 Antigravity-Auto (自动优选)',
      'DOMAIN-KEYWORD,google,🚀 Antigravity-Auto (自动优选)',
      // 国内直连
      'GEOIP,CN,DIRECT',
      // 其余流量默认走 Antigravity 代理
      'MATCH,🚀 Antigravity-Auto (自动优选)'
    ]
  };

  const yamlString = `# ==============================================================================
# Antigravity 专属高可用节点配置
# 生成时间: ${new Date().toLocaleString()}
# 经过严格验证: Google 连通性 + Accounts 授权 + Gemini API 区域可用
# 有效节点总数: ${sorted.length} 个
# ==============================================================================

` + YAML.stringify(config);

  const targetPath = outputPath || path.join(__dirname, '..', 'antigravity-nodes.yaml');
  fs.writeFileSync(targetPath, yamlString, 'utf8');

  return {
    filePath: targetPath,
    nodeCount: sorted.length,
    fastest: sorted[0]
  };
}

module.exports = {
  exportClashConfig
};
