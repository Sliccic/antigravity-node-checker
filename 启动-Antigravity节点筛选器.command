#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

# 补充 macOS 常见 Node.js 安装路径（Finder 双击启动时默认 PATH 较精简）
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.fnm/current/bin:$PATH"
if ! command -v node >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.nvm/nvm.sh"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] 未检测到 Node.js，请先从 https://nodejs.org/ 或使用 brew install node 安装。"
  read -r -p "按回车键退出..."
  exit 1
fi

if [ ! -d "node_modules/electron" ]; then
  echo "首次运行，正在安装依赖 (npm install)..."
  npm install
fi

exec npm start -- "$@"
