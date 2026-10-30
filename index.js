const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { fetchSubscription, filterProxies } = require('./src/parser');
const { startMihomoInstance, findMihomoExecutable } = require('./src/core');
const { testGooglePings, testAntigravityCompatibility } = require('./src/tester');
const { exportClashConfig } = require('./src/exporter');
const { startStandaloneService } = require('./src/service');
const { printBanner, printSection, printTable, printSummary, c } = require('./src/reporter');

const CONFIG_FILE = path.join(__dirname, 'config.json');

function loadSavedConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    }
  } catch (e) {}
  return {};
}

function saveConfig(data) {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {}
}

function askQuestion(query) {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  return new Promise(resolve => {
    rl.question(query, answer => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function parseCliArgs() {
  const args = process.argv.slice(2);
  // 默认：全测所有第一轮连通的节点 (limit: 0 表示不限制数量)
  const options = { limit: 0, all: true };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--sub' || args[i] === '-s' || args[i] === '--url' || args[i] === '-u') {
      options.sub = args[++i];
    } else if (args[i] === '--file' || args[i] === '-f') {
      options.file = args[++i];
    } else if (args[i] === '--core' || args[i] === '-c') {
      options.core = args[++i];
    } else if (args[i] === '--out' || args[i] === '-o') {
      options.out = args[++i];
    } else if (args[i] === '--limit' || args[i] === '-n') {
      options.limit = parseInt(args[++i], 10);
      options.all = false;
    } else if (args[i] === '--all' || args[i] === '-a') {
      options.all = true;
      options.limit = 0;
    } else if (args[i] === '--keyword' || args[i] === '-k' || args[i] === '--filter') {
      options.keyword = args[++i];
    } else if (args[i] === '--start' || args[i] === '-r') {
      options.start = true;
    } else if (args[i] === '--port' || args[i] === '-p') {
      options.port = parseInt(args[++i], 10);
    } else if (args[i] === '--help' || args[i] === '-h') {
      options.help = true;
    }
  }
  return options;
}

async function main() {
  printBanner();

  const cliOptions = parseCliArgs();
  if (cliOptions.help) {
    console.log(`
使用方式:
  node index.js [选项]

选项:
  -s, --sub <url>       指定订阅链接 (Clash 格式或 Base64 订阅)
  -f, --file <path>     指定本地配置文件路径 (YAML / TXT)
  -k, --keyword <word>  按节点名称过滤关键词 (可选)
  -c, --core <path>     指定 Mihomo 内核路径 (默认自动探测 Clash Verge)
  -o, --out <path>      指定导出过滤后配置的文件路径
  -n, --limit <num>     限制第二轮检测的节点数量 (默认全测所有连通节点)
  -a, --all             全量检测所有连通节点 (默认已开启)
  -r, --start           筛选后直接启动独立加速服务 (无需打开 Clash)
  -p, --port <port>     指定独立加速本地端口 (默认 10808)
  -h, --help            显示帮助信息
    `);
    process.exit(0);
  }

  const savedConfig = loadSavedConfig();
  let subInput = cliOptions.sub || cliOptions.file;

  if (!subInput) {
    const defaultHint = savedConfig.lastSub ? ` [直接回车使用上次: ${savedConfig.lastSub.slice(0, 40)}...]` : '';
    console.log(`${c.yellow}请输入您的节点订阅链接 (支持 Clash 订阅、Base64 订阅或本地 YAML 文件路径)：${c.reset}`);
    subInput = await askQuestion(`订阅链接${defaultHint}: `);

    if (!subInput && savedConfig.lastSub) {
      subInput = savedConfig.lastSub;
    }
  }

  if (!subInput) {
    console.log(`${c.red}✖ 错误: 未提供有效的订阅链接或文件路径！${c.reset}`);
    process.exit(1);
  }

  // 保存本次使用的订阅
  saveConfig({ ...savedConfig, lastSub: subInput });

  // 1. 查找 Mihomo 内核
  printSection('1. 探测代理测试内核');
  const corePath = cliOptions.core || findMihomoExecutable();
  if (!corePath) {
    console.log(`${c.red}✖ 未能在本机检测到 Mihomo / Clash Verge 内核！${c.reset}`);
    console.log(`请确保已安装 Clash Verge，或使用 --core 参数指定 verge-mihomo.exe 路径。`);
    process.exit(1);
  }
  console.log(`  ${c.green}✔ 已就绪:${c.reset} ${corePath}`);

  // 2. 拉取与解析订阅
  printSection('2. 拉取与解析订阅节点');
  console.log(`  正在拉取: ${c.cyan}${subInput.length > 80 ? subInput.substring(0, 77) + '...' : subInput}${c.reset}`);

  let subResult;
  try {
    subResult = await fetchSubscription(subInput);
  } catch (err) {
    console.log(`  ${c.red}✖ 拉取订阅失败: ${err.message}${c.reset}`);
    process.exit(1);
  }

  let allProxies = subResult.nodes;
  if (!allProxies || allProxies.length === 0) {
    console.log(`  ${c.red}✖ 未能从订阅中解析出任何有效代理节点！请检查订阅链接是否正常。${c.reset}`);
    process.exit(1);
  }
  console.log(`  ${c.green}✔ 成功拉取并解析出 ${allProxies.length} 个代理节点！${c.reset}`);

  // 可选过滤
  if (cliOptions.keyword) {
    const filtered = filterProxies(allProxies, cliOptions.keyword);
    if (filtered.length > 0) {
      console.log(`  ${c.green}✔ 命中关键词 "${cliOptions.keyword}": 共 ${filtered.length} 个待测节点${c.reset}`);
      allProxies = filtered;
    }
  }

  // 3. 启动隔离测试实例
  printSection('3. 启动临时测试服务 (端口隔离，不影响正常翻墙)');
  let runner;
  try {
    runner = await startMihomoInstance(allProxies, { executablePath: corePath });
    console.log(`  ${c.green}✔ 测试内核已启动${c.reset} (临时测试端口: ${runner.mixedPort}, 控制端口: ${runner.ctlPort})`);
  } catch (err) {
    console.log(`  ${c.red}✖ 启动测试实例失败: ${err.message}${c.reset}`);
    process.exit(1);
  }

  // 确保退出时清理进程
  const cleanup = () => {
    if (runner) runner.stop();
  };
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });
  process.on('uncaughtException', (err) => { cleanup(); console.error(err); process.exit(1); });

  let detailedResults = [];
  let testCandidates = [];
  let aliveNodes = [];
  try {
    // 4. 第一阶段：快速并发延迟测速
    printSection(`4. 第一轮测试：并发测速与 Google 基础连通性 (${allProxies.length} 个待测节点)`);

    const pingResults = await testGooglePings(runner, allProxies, (evt) => {
      process.stdout.write(`\r  正在并发测速... [${evt.current}/${evt.total}] 当前: ${truncate(evt.item.proxy.name, 25)} -> ${evt.item.delay > 0 ? evt.item.delay + 'ms' : '超时'}`.padEnd(70));
    });
    console.log(`\n  ${c.green}✔ 第一轮测速完成！${c.reset}`);

    aliveNodes = pingResults.filter(r => r.alive);
    console.log(`  连通存活节点数: ${c.bold}${c.green}${aliveNodes.length}${c.reset} / ${allProxies.length}`);

    if (aliveNodes.length === 0) {
      console.log(`  ${c.yellow}⚠️ 所有待测节点均无法连通 Google，可能节点超时、欠费或机场被阻断。${c.reset}`);
      cleanup();
      process.exit(0);
    }

    // 按延迟升序排序 (最低延迟优先)
    aliveNodes.sort((a, b) => a.delay - b.delay);

    // 默认全测所有连通的节点，绝不截断到20个
    if (!cliOptions.limit || cliOptions.limit <= 0 || cliOptions.limit >= aliveNodes.length) {
      testCandidates = aliveNodes;
      console.log(`  ${c.cyan}🎯 全量连通检测模式: 将对全部 ${c.bold}${testCandidates.length}${c.reset}${c.cyan} 个连通节点进行第二轮深度 Antigravity 检验 (不设数量上限)${c.reset}`);
    } else {
      testCandidates = aliveNodes.slice(0, cliOptions.limit);
      console.log(`  ${c.gray}💡 指定了数量限制: 针对延迟最低的前 ${testCandidates.length} 个连通节点进行深度检验${c.reset}`);
    }

    // 5. 第二阶段：Antigravity 深度认证与防假可用排查
    printSection(`5. 第二轮深度检验：Antigravity 认证与 Google 内部区域授权 (共 ${testCandidates.length} 个连通节点全测)`);
    console.log(`  ${c.gray}正在严格排查: Google 香港重定向阻断、Gemini 地区限制、API 连接性...${c.reset}\n`);

    detailedResults = await testAntigravityCompatibility(runner, testCandidates, (evt) => {
      const item = evt.item;
      let tag = c.red + '✖ 无法使用' + c.reset;
      if (item.verdict === 'PASS') {
        tag = c.green + '✔ 完美支持 Antigravity' + c.reset;
      } else if (item.verdict === 'REGION_BLOCKED') {
        tag = c.yellow + `▲ 地区受限 (${item.blockReason})` + c.reset;
      } else if (item.verdict === 'WEB_ONLY') {
        tag = c.yellow + '▲ 仅网页能用 (API 受阻)' + c.reset;
      } else {
        tag = c.red + `✖ 无法使用 (${item.blockReason || '连接失败'})` + c.reset;
      }

      console.log(`  [${evt.current}/${evt.total}] ${item.flag} ${padRight(truncate(item.proxy.name, 28), 28)} 延迟:${padRight((item.delay + 'ms'), 7)} 网页:${item.webOk ? '✔' : '✖'} API:${item.geminiOk ? '✔' : '✖'} -> ${tag}`);
    });

  } finally {
    // 停止临时内核
    cleanup();
  }

  // 6. 展示测试汇总表格
  printSection('6. 最终检测详细结果');
  printTable(detailedResults);

  // 7. 导出合格节点配置
  const passedNodes = detailedResults.filter(r => r.verdict === 'PASS');
  let exportResult = null;
  if (passedNodes.length > 0) {
    const outputPath = cliOptions.out || path.join(__dirname, 'antigravity-nodes.yaml');
    exportResult = exportClashConfig(passedNodes, outputPath);
  }

  // 8. 打印汇总与使用说明
  printSummary(allProxies.length, aliveNodes ? aliveNodes.length : 0, passedNodes.length, exportResult);

  // 9. 独立加速服务启动引导
  if (passedNodes.length > 0) {
    if (cliOptions.start) {
      await startStandaloneService(passedNodes, { port: cliOptions.port || 10808, executablePath: corePath });
    } else if (process.stdin.isTTY) {
      const startNow = await askQuestion(`${c.yellow}是否立即启动【独立加速服务】？(无需开启 Clash，自动接管网络供 Antigravity 使用) [Y/n]: ${c.reset}`);
      if (!startNow || startNow.toLowerCase() === 'y' || startNow.toLowerCase() === 'yes') {
        await startStandaloneService(passedNodes, { port: cliOptions.port || 10808, executablePath: corePath });
      } else {
        console.log(`\n${c.cyan}已导出配置文件。你可以随时使用命令启动独立加速：${c.reset}`);
        console.log(`  node index.js --start\n`);
      }
    }
  }
}

function truncate(str, max) {
  if (!str) return '';
  return str.length > max ? str.slice(0, max - 1) + '…' : str;
}

function padRight(str, len) {
  str = String(str);
  return str.length >= len ? str : str + ' '.repeat(len - str.length);
}

main().catch(err => {
  console.error(`\n${c.red}运行时发生未知异常:${c.reset}`, err);
  process.exit(1);
});
