using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace AntigravityLauncher
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string electronExe = Path.Combine(baseDir, "node_modules", "electron", "dist", "electron.exe");
            string mainJs = Path.Combine(baseDir, "electron", "main.js");

            if (!File.Exists(electronExe))
            {
                MessageBox.Show(
                    "未找到桌面运行环境 (node_modules\\electron\\dist\\electron.exe)。\n请先在项目目录执行依赖安装。",
                    "Antigravity 节点筛选器",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            if (!File.Exists(mainJs))
            {
                MessageBox.Show(
                    "未找到程序入口文件 (electron\\main.js)。",
                    "Antigravity 节点筛选器",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                return;
            }

            var psi = new ProcessStartInfo
            {
                FileName = electronExe,
                Arguments = "\"" + mainJs + "\"",
                WorkingDirectory = baseDir,
                UseShellExecute = false,
                CreateNoWindow = true
            };

            if (psi.EnvironmentVariables.ContainsKey("ELECTRON_RUN_AS_NODE"))
            {
                psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
            }

            Process.Start(psi);
        }
    }
}
