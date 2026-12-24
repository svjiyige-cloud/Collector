import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "path";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** 构建版本号（月日-时分，如 0925-1240）：调试期区分新旧客户端——
 *  每次三端构建（web deploy / android / desktop 的 beforeBuildCommand 都会重跑
 *  web build）自动刷新，展示在设置面板底部与诊断日志头部。 */
const BUILD_VER = `${String(new Date().getMonth() + 1).padStart(2, "0")}${String(
  new Date().getDate()
).padStart(2, "0")}-${String(new Date().getHours()).padStart(2, "0")}${String(
  new Date().getMinutes()
).padStart(2, "0")}`;

/** 语义版本（tauri.conf.json——Android 应用内更新的版本比对源）。 */
const APP_VERSION = JSON.parse(
  readFileSync(resolve(__dirname, "../desktop/src-tauri/tauri.conf.json"), "utf8")
).version as string;

/** 生产构建的 gw 基址默认值（2026-10-26 Windows 端）：Windows 的 cmd.exe
 *  不支持 package script 里 posix 风格的 `VAR=value cmd` 前缀（build 脚本
 *  原本是 `VITE_TICKET_URL=... tsc && vite build`，在 Windows 上必然执行
 *  失败）——默认值收到配置里，build 脚本改为跨平台的 `tsc && vite build`；
 *  显式设置的环境变量仍优先（||= 只在未设置时兜底）。dev 不消费该值
 *  （relay.ts 的 GW_URL 在 DEV 恒 undefined，走 vite proxy）。 */
process.env.VITE_TICKET_URL ||= "https://gw.instantdb.pro";

export default defineConfig({
  define: {
    __BUILD_VER__: JSON.stringify(BUILD_VER),
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "collector-i18n",
      apply: "build",
      buildStart() {
        execFileSync(process.execPath, [resolve(__dirname, "scripts/check-i18n.mjs")], { stdio: "inherit" });
      },
    },
  ],
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
      // vendor UI 包（sync-ui.mjs 从 unified-service/packages/ui 同步）
      "@unified-service/ui/components": resolve(__dirname, "vendor/ui/components"),
      "@unified-service/ui/lib": resolve(__dirname, "vendor/ui/lib"),
      "@unified-service/ui/hooks": resolve(__dirname, "vendor/ui/hooks"),
      "@unified-service/ui/styles": resolve(__dirname, "vendor/ui/styles"),
    },
    // realtime SDK 走 npm 私服包（npm.youquxing.com，2026-11-01 起——此前
    // link 直连 unified-service/packages/realtime，2026-09-29 撤 vendor 后的
    // 第二次形态演进；单一实现源仍在 unified-service，发包版本化消费，
    // 本机不再要求两仓库并排）。dedupe 防 react 双实例。
    dedupe: ["react", "react-dom"],
  },
  // realtime 是 TS 源码包（exports 指向 .ts），不进依赖预构建
  optimizeDeps: { exclude: ["@unified-service/realtime"] },
  server: {
    proxy: {
      // dev 换票：scripts/gw-server.mjs（root key 只在服务端）
      "/api/ticket": "http://localhost:8788",
      // dev COS 预签名（同 gw-server，COS_SECRET_ID/KEY 在服务端）
      "/api/cos-sign": "http://localhost:8788",
      // dev 双区互备复制（2026-11-15 collector_9ba4020f：上传后镜像到另一
      // 后端，gw-server 同路由）
      "/api/file-replica": "http://localhost:8788",
      "/api/logo": "http://localhost:8788",
      // dev Jev 自动归类（同 gw-server，OPENROUTER_API_KEY 在服务端）
      "/api/classify": "http://localhost:8788",
      // dev 分类描述自学习（2026-10-06，glm-5.3-flash 样本归纳）
      "/api/cat-learn": "http://localhost:8788",
      // dev 学习模型列表（每周更新）
      "/api/learn-models": "http://localhost:8788",
      // dev 疑问条目 AI 问询（2026-10-06，chat completions 答疑）
      "/api/ask": "http://localhost:8788",
      // dev 决策卡片（2026-11-23 collector_21fe5580 cc 提问协议）：gw-server
      // 透传线上 gw worker（answer 端点鉴权双轨 + 读回-合并-写都在线上）
      "/api/decision": "http://localhost:8788",
      "/api/voice-fix": "http://localhost:8788",
      // dev AI 卡片结构优化（2026-10-25，chat completions 生成展示排版）
      "/api/optimize": "http://localhost:8788",
      // dev 安装包版本管理（2026-10-06：COS updates 前缀列桶/删除）
      "/api/update-files": "http://localhost:8788",
      // dev 豆包流式 ASR WS 隧道（2026-10-07 语音快录；ws: true 透传 upgrade）
      "/api/asr": { target: "http://localhost:8788", ws: true },
      // cchive Agent 派活代理（2026-10-25，gw-server 同路由）
      "/api/agent-dispatch": "http://localhost:8788",
      // 私有 Agent 服务器（2026-11-01：配置/部署令牌/测试连接/部署资产）
      "/api/pv-agent": "http://localhost:8788",
      // dev 落地页地理判定（2026-10-26，生产在 worker-site /api/geo——CF cf.country）
      "/api/geo": "http://localhost:8788",
      // dev 落地页 manifest（2026-10-26：生产是同域 worker KV 路由，dev 无此
      // 代理时 fetchManifest 拉到 SPA fallback html 静默 null——版本行不可见）。
      // Connection close 强制短连接：node→CF 的 keep-alive 连接会间歇断流
      //（502，release.mjs 同款经验——curl --http1.1 才稳），断流窗口版本行
      // 隐藏是 fetchManifest 设计内回落
      "/updates": {
        target: "https://collector.instantdb.pro",
        changeOrigin: true,
        headers: { Connection: "close" },
      },
    },
  },
});
