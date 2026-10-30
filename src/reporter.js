const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
  blue: '\x1b[34m',
  gray: '\x1b[90m'
};

function stringWidth(str) {
  let width = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.codePointAt(i);
    if (code > 0x7f) {
      width += 2;
      if (code > 0xffff) i++;
    } else {
      width += 1;
    }
  }
  return width;
}

function padRight(str, targetWidth) {
  const currentWidth = stringWidth(str);
  if (currentWidth >= targetWidth) return str;
  return str + ' '.repeat(targetWidth - currentWidth);
}

function truncateString(str, maxWidth) {
  if (stringWidth(str) <= maxWidth) return str;
  let cur = '';
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (stringWidth(cur + char + '…') > maxWidth) {
      return cur + '…';
    }
    cur += char;
  }
  return cur;
}

function printBanner() {
  console.log(`
${c.cyan}${c.bold}========================================================================${c.reset}
${c.cyan}${c.bold}       🚀 Antigravity 专属节点智能筛选器 (Google AI Proxy Checker)        ${c.reset}
${c.cyan}${c.bold}========================================================================${c.reset}
${c.gray}特性：精准区分【Gemini 网页端】与【Antigravity 核心开发级 API】，杜绝假可用${c.reset}
`);
}

function printSection(title) {
  console.log(`\n${c.cyan}${c.bold}▶ ${title}${c.reset}`);
}

function printTable(results) {
  const colName = 24;
  const colRegion = 12;
  const colLatency = 9;
  const colWeb = 13;
  const colApi = 15;
  const colVerdict = 16;

  const header = `| ${padRight('节点名称', colName)} | ${padRight('地区', colRegion)} | ${padRight('延迟', colLatency)} | ${padRight('Gemini网页', colWeb)} | ${padRight('Antigravity API', colApi)} | ${padRight('综合判定', colVerdict)} |`;
  const sep = `+${'-'.repeat(colName + 2)}+${'-'.repeat(colRegion + 2)}+${'-'.repeat(colLatency + 2)}+${'-'.repeat(colWeb + 2)}+${'-'.repeat(colApi + 2)}+${'-'.repeat(colVerdict + 2)}+`;

  console.log(sep);
  console.log(header);
  console.log(sep);

  for (const r of results) {
    const rawName = r.proxy ? r.proxy.name : 'Unknown';
    const nameStr = truncateString(rawName, colName);
    const regionStr = `${r.flag} ${r.countryCode || 'UN'}`;
    const latencyStr = r.delay > 0 ? `${r.delay}ms` : '超时';
    
    // Gemini 网页端
    const webStr = r.webOk ? `${c.green}✔ 可用${c.reset}` : `${c.red}✖ 失败${c.reset}`;

    // Antigravity API
    let apiStr = '';
    if (r.verdict === 'PASS') {
      apiStr = `${c.green}✔ 完美支持${c.reset}`;
    } else if (r.verdict === 'REGION_BLOCKED') {
      apiStr = `${c.yellow}▲ 地区受限${c.reset}`;
    } else if (r.verdict === 'WEB_ONLY') {
      apiStr = `${c.yellow}▲ 仅网页能用${c.reset}`;
    } else {
      apiStr = `${c.red}✖ 连接阻断${c.reset}`;
    }

    // 综合判定
    let verdictStr = '';
    if (r.verdict === 'PASS') {
      verdictStr = `${c.green}${c.bold}🟢 完美可用${c.reset}`;
    } else if (r.verdict === 'WEB_ONLY') {
      verdictStr = `${c.yellow}🟡 仅网页${c.reset}`;
    } else if (r.verdict === 'REGION_BLOCKED') {
      if (r.isGoogleHk) {
        verdictStr = `${c.yellow}🟡 Google重定向HK${c.reset}`;
      } else {
        verdictStr = `${c.yellow}🟡 地区受限(${r.countryCode || 'HK'})${c.reset}`;
      }
    } else {
      verdictStr = `${c.red}🔴 无法使用${c.reset}`;
    }

    const row = `| ${padRight(nameStr, colName)} | ${padRight(regionStr, colRegion)} | ${padRight(latencyStr, colLatency)} | ${padRight(webStr, colWeb + 9)} | ${padRight(apiStr, colApi + 9)} | ${padRight(verdictStr, colVerdict + 13)} |`;
    console.log(row);
  }

  console.log(sep);
}

function printSummary(total, alive, passed, exportResult) {
  console.log(`\n${c.cyan}${c.bold}======================== 筛选与检测结果汇总 ========================${c.reset}`);
  console.log(`  📦 订阅拉取节点总数:      ${c.bold}${total}${c.reset} 个`);
  console.log(`  ⚡ Google 连通存活数:     ${c.bold}${alive}${c.reset} 个`);
  console.log(`  🎉 Antigravity 双端可用:  ${c.green}${c.bold}${passed}${c.reset} 个 (可在 Antigravity IDE 中稳定运行)`);

  if (exportResult && exportResult.nodeCount > 0) {
    console.log(`\n  ${c.green}${c.bold}✨ 已成功自动导出专属配置文件：${c.reset}`);
    console.log(`  📄 路径: ${c.cyan}${exportResult.filePath}${c.reset}`);
    if (exportResult.fastest) {
      console.log(`  ⚡ 推荐最快节点: ${c.yellow}${exportResult.fastest.proxy.name}${c.reset} (${exportResult.fastest.delay}ms, ${exportResult.fastest.flag} ${exportResult.fastest.countryName})`);
    }
    console.log(`\n  ${c.bold}核心提醒（为什么网页能用但 Antigravity 不能用？）：${c.reset}`);
    console.log(`  1. ${c.yellow}请务必在 Clash Verge 中开启【TUN 模式】！${c.reset}`);
    console.log(`     Antigravity 的后台进程不读取 Windows 网页系统代理，必须开启 TUN 虚拟网卡接管系统全部流量。`);
    console.log(`  2. 导入生成的 ${c.cyan}antigravity-nodes.yaml${c.reset} 并激活，选择 ${c.green}🚀 Antigravity-Auto${c.reset} 即可！`);
  } else {
    console.log(`\n  ${c.yellow}⚠️ 未筛选出符合 Antigravity 要求的节点。${c.reset}`);
    console.log(`  建议：避免使用香港 (HK) 节点；请尝试使用订阅中的 🇺🇸 美国、🇯🇵 日本、🇸🇬 新加坡、🇹🇼 台湾 等地区节点。`);
  }
  console.log(`${c.cyan}${c.bold}========================================================================${c.reset}\n`);
}

module.exports = {
  c,
  printBanner,
  printSection,
  printTable,
  printSummary
};
