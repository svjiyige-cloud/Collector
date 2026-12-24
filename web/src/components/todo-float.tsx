import { useEffect, useMemo, useRef, useState } from "react";
import { AppWindow, ListTodo, Minimize2, X } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { db, type Item } from "@/lib/realtime";
import { scopeItems } from "@/lib/item-scope";
import { taskListExcerpt, type TaskLine } from "@/lib/task-list";
import { cardTitle } from "@/lib/cards";
import { dragZoneMouseDown } from "@/lib/drag-zone";
import { toggleTaskLine } from "@/features/items/actions";
import { TaskListView } from "@/components/task-list-view";
import { useFloatAutoSize } from "@/lib/float-size";

/**
 * 待办浮窗（桌面 #/todo-float 专属，2026-10-19 用户需求「待办卡片也要支持
 * 右上角悬浮，隐藏主窗口，像账户卡片项目的浮窗那样」）——主窗收起后屏幕
 * 右上角常驻的小浮窗，显示**带 checkbox 的待办列表条目**（markdown task
 * list `- [ ] / - [x]`），与主界面顶栏 TodoBadge 筛选同概念同口径
 * （taskListExcerpt 检测，见 lib/task-list.ts）。
 *
 * 数据：**正常 live query 订阅**（同主窗 #1 的 where resolved:false）——浮窗
 * 是独立 WebView，无订阅就无数据流（Android 浮层「订阅驱动 SDK 建连」同款
 * 教训）；quick 的 passive 模式不适用（那是「只写不读」的输入窗）。桥接
 * 路径下订阅走 Rust rtstore（与主窗共用连接），浏览器路径独立建连。
 *
 * 展示**直接复用主界面**（2026-10-19 用户定案「现有的显示和一些逻辑为
 * 什么不直接复用」）：task 行渲染 = card-blocks 的 TaskListView（与卡片
 * 同一份 checkbox 打钩 + 行尾单条复制 + 30 行封顶），wrap 形态文本折行
 * 完整显示（「移除走马灯，让文本折行显示完全」——不做截断/滚动）。
 *
 * 交互：每行 checkbox 直接打钩（toggleTaskLine——SDK 乐观更新断网可勾）+
 * 行尾 hover 单条复制（触屏常显，同卡片）；块头点击 = 唤回主窗并打开该
 * 条目编辑；header「回到主窗口」= 销毁浮窗 + 回主窗（AppWindow 图标对齐
 * accounts-cards，2026-10-19 用户定案「回到主窗口，浮窗留着过年？！」）；
 * 叉号/Esc = 只关浮窗（不唤主窗，2026-10-19 用户定案）。**失焦不隐藏**
 * （常驻置顶是它的存在意义，与 quick 的离焦即藏相反），只降半透明
 * （quickDim 云端偏好，quick 同配方）+ 弱化边框。
 *
 * 视觉 = quick 终案配方（2026-10-18「和账号卡片一样的浮窗」）：根容器零
 * 外边距贴内容（窗口边界 = 面板边界，阴影在窗口原生层 shadow(true)）、
 * bg-background/90 半透明 + backdrop-blur、失焦 border-border/30 弱化；
 * 窗口 resizable 可拖宽（apply 用当前视口宽，用户拖过的宽度保留）；高度
 * 随内容自适应 setSize（80ms 防抖，高频 resize 跨 IPC 拖慢渲染——quick
 * 实锤）+ 520px 封顶列表内滚。
 *
 * 缩球（2026-11-20 collector_8ab69f52 用户需求「允许临时缩成一个小球，
 * 半隐入屏幕，点击再展开。这样就不会干扰操作了」）：header「缩成小球」
 * 按钮 → Rust collapse_todo_float 缩窗 48×48 + 就近贴边半隐（球心压屏缘，
 * 露一半）→ 本组件切球形态（未完成计数入球，点击展开，可拖动换边——
 * 松手 Rust tuck_todo_float 重新吸边）。球态窗口几何由 Rust 接管：
 * useFloatAutoSize 停用（enabled=false），Esc 改为展开而非关窗。窗口
 * resize 无法补间（逐帧 setSize 跨 IPC 冻结 WKWebView 渲染），「缩球/
 * 展开」的动效落在内容层（ball-pop / animate-section-in 进场）。
 */

/** 面板高度封顶（列表区 flex-1 内滚；与 Rust 初始 420 占位衔接）。 */
const WIN_H_MAX = 520;

/** 单个待办条目块：块头（标题折行 + 未完成/总数计数，点击唤回主窗打开
 *  编辑）+ task 行（TaskListView 复用——checkbox 打钩 + 行尾单条复制，
 *  wrap 折行完整显示）。
 *  headless（仅单待办条目时）：块头整行退役——计数/标题并入浮窗 header
 *  （「待办 3/5」一行看完），这里只出 task 行。 */
function TodoBlock({ item, tasks, onOpen, headless = false }: { item: Item; tasks: TaskLine[]; onOpen: (id: string) => void; headless?: boolean }) {
  const { t } = useT();
  const unchecked = tasks.filter((t) => !t.checked).length;
  // cardTitle 对「首行即 task 行」的无标题待办刻意让位（见 cards.ts）——
  // 标题空则块头只显示计数（列表本体自释，不编造标题）
  const title = cardTitle(item);
  const rows = <TaskListView item={item} tasks={tasks} onToggle={toggleTaskLine} wrap ulClass="py-1" />;
  if (headless) return rows;
  return (
    <div className="flex flex-col gap-1 py-1">
      {/* 块头：标题折行完整显示（break-words，不截断）+ 计数；点击唤回
          主窗打开该条目。role=button 的 div（内部无嵌套 button，键盘
          Enter/Space 补 a11y） */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpen(item.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen(item.id);
          }
        }}
        title={t("todo.openInMain")}
        className="flex w-full cursor-pointer items-start gap-1.5 rounded-md px-1 py-0.5 text-left transition-colors hover:bg-muted/60"
      >
        {title ? (
          <span className="min-w-0 flex-1 whitespace-normal break-words text-xs font-medium leading-5">{title}</span>
        ) : (
          <span className="flex-1" />
        )}
        <span className="shrink-0 pt-0.5 text-[10px] tabular-nums text-muted-foreground">
          {unchecked}/{tasks.length}
        </span>
      </div>
      {rows}
    </div>
  );
}

export function TodoFloat() {
  const { t } = useT();
  // 订阅与主窗 #1 同款（where resolved:false 全量 + createdAt 倒序）；浮窗
  // 客户端再滤未归档 + 带待办清单（与主界面 TodoBadge / todoOnly 筛选同
  // 口径）。查询对象 useMemo 稳定引用（桥接层按 JSON 序列化做订阅 key）。
  const q = useMemo(
    () =>
      ({
        items: { $: { where: { resolved: false }, order: { field: "createdAt", dir: "desc" } } },
      }) as const,
    []
  );
  const r = db.useQuery(q);
  const rows = useMemo(
    () =>
      // 账户数据域裁剪（2026-10-27 collector_92a8c438）：浮窗只显示本账户的
      // 待办（admin 订阅是全库行）
      scopeItems(
        ((r.data as Record<string, Item[]> | undefined)?.items ?? []).filter(
          (i) => !i.archived && typeof i.body === "string"
        )
      ),
    [r.data]
  );
  // 目标过滤（2026-11-20 collector_58077bfa 用户需求）：条目卡片/编辑弹窗
  // 的浮窗按钮带 target=该条目 id——只悬浮这一个条目；顶栏/托盘入口不带
  // target = 全部。state 由 spawn_todo_float 写入，这里挂载拉取一次 + 监听
  // 已存在窗口的即时切换事件（点击另一条目的浮窗按钮时 emit）。
  const [onlyId, setOnlyId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<string | null>("get_todo_float_target"))
      .then((v) => {
        if (alive) setOnlyId(v ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string | null>("todo-float-target", (e) => setOnlyId(e.payload ?? null))
      )
      .then((f) => {
        un = f;
      })
      .catch(() => {});
    return () => {
      un?.();
    };
  }, []);
  // 待办条目 = 带连续 task 行块的（taskListExcerpt 非空）。排序：有未完成
  // 项在前（全勾沉底但保留显示——完成的清单还有核对价值），同档 createdAt
  // 倒序
  const allTodoItems = useMemo(() => {
    const blocks: { it: Item; tasks: TaskLine[] }[] = [];
    for (const it of rows) {
      const tasks = taskListExcerpt(it);
      if (tasks) blocks.push({ it, tasks });
    }
    return blocks.sort((a, b) => {
      const ua = a.tasks.some((t) => !t.checked) ? 0 : 1;
      const ub = b.tasks.some((t) => !t.checked) ? 0 : 1;
      if (ua !== ub) return ua - ub;
      return (b.it.createdAt ?? 0) - (a.it.createdAt ?? 0);
    });
  }, [rows]);
  // 目标过滤落地：onlyId 命中则只留该条目（条目已解决/不再有待办清单则空，
  // 走「暂无待办」——不编造内容）
  const todoItems = useMemo(
    () => (onlyId ? allTodoItems.filter((b) => b.it.id === onlyId) : allTodoItems),
    [allTodoItems, onlyId]
  );
  // 连接中判定双态兼容：浏览器 SDK 首帧 undefined、桥接层首帧 null（都还没数据）
  const loading = r.data == null;
  // 单待办条目形态（2026-10-19 用户需求「计数并入标题行」）：块头整行
  // 退役——标题/未完成计数上浮到 header（「待办 3/5」一行看完），列表直接
  // 从 task 行开始
  const single = todoItems.length === 1 ? todoItems[0] : null;
  const singleCount = single
    ? `${single.tasks.filter((t) => !t.checked).length}/${single.tasks.length}`
    : null;
  const singleTitle = single ? cardTitle(single.it) : "";

  // 失焦态（accounts-cards 浮窗同款，2026-10-19 用户点名）：不隐藏（常驻
  // 置顶是它的存在意义），整体变淡 + 边框/阴影弱化
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, []);

  // 球未完成总数（球面主内容）：跨当前过滤集（onlyId 目标过滤已生效）求和
  const uncheckedTotal = useMemo(
    () => todoItems.reduce((n, b) => n + b.tasks.filter((t) => !t.checked).length, 0),
    [todoItems]
  );

  // ── 缩球态（2026-11-20 collector_8ab69f52）──
  // 球态由 Rust TodoFloatBall state 为权威源（spawn 入口联动展开、close 清
  // 空都在 Rust 侧）：挂载拉取 + 事件同步（同 onlyId 的 get+listen 双路
  // 模式）。前端点击时乐观翻转（setBall 即刻），Rust emit 幂等确认——乐观
  // 翻转是必须的：窗口缩到 48×48 到 Rust emit 之间有间隙，期间面板内容还
  // 在量高度，autosize 必须立刻停（enabled 依赖 ball）。
  const [ball, setBall] = useState(false);
  const ballRef = useRef(false);
  ballRef.current = ball;
  useEffect(() => {
    let alive = true;
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<boolean>("is_todo_float_ball"))
      .then((v) => {
        if (alive) setBall(!!v);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen<boolean>("todo-float-ball", (e) => setBall(!!e.payload)))
      .then((f) => {
        un = f;
      })
      .catch(() => {});
    return () => {
      un?.();
    };
  }, []);
  // 球被拖动后重新吸边：drag-move-end 是 Rust 拖动结束的可靠信号（鼠标在
  // 窗口外松开也发），只在球态响应（面板态拖动是常规移窗，不吸边）
  useEffect(() => {
    let un: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen("drag-move-end", () => {
          if (ballRef.current) {
            import("@tauri-apps/api/core")
              .then(({ invoke }) => invoke("tuck_todo_float"))
              .catch(() => {});
          }
        })
      )
      .then((f) => {
        un = f;
      })
      .catch(() => {});
    return () => {
      un?.();
    };
  }, []);
  const collapse = () => {
    setBall(true);
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("collapse_todo_float"))
      .catch(() => {});
  };
  const expand = () => {
    setBall(false);
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("expand_todo_float"))
      .catch(() => {});
  };

  // 关闭浮窗（叉号/Esc 共用）：只销毁浮窗不唤主窗（2026-10-19 用户定案
  // 「点击叉号，不要唤起主窗口」——唤回是「回到主窗口」按钮的职责）。
  // 浏览器/dev 无 tauri 命令静默（渲染验证不受影响）。
  const close = () => {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("close_todo_float"))
      .catch(() => {});
  };
  // 点块头：唤回主窗 + 打开该条目编辑（Rust emit 定位事件给主窗）
  const openItem = (id: string) => {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("open_todo_item", { id }))
      .catch(() => {});
  };
  // 回到主窗口：销毁浮窗 + 唤回主窗（2026-10-19 用户定案「回到主窗口，
  // 浮窗留着过年？！」——与 accounts-cards 的 AppWindow 按钮同语义）
  const focusMain = () => {
    import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("focus_main"))
      .catch(() => {});
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // 球态 Esc = 展开（2026-11-20）：半隐小球常驻是「不想被干扰」，Esc
      // 是想拿回列表——直接关窗销毁反而过重
      if (ballRef.current) expand();
      else close();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 窗口高度随内容自适应（2026-11-04 抽 lib/float-size.ts 共用，agent-float
  // 同配方）：宽度取当前视口宽、80ms 防抖、拖动期间 hold + 松手补偿；面板
  // CSS 侧 max-h 封顶（列表内滚），根容器实测高度天然 ≤ 上限。球态停用
  // （几何由 Rust 接管，见 float-size.ts 注释）
  const rootRef = useFloatAutoSize(WIN_H_MAX, !ball);

  // 球形态（2026-11-20）：48×48 圆球（size-12 与 Rust TODO_BALL_L 同值），
  // 未完成计数入球（0 显 ListTodo 图标），点击展开。**点击与拖动分流**：
  // 球整体是拖动把手（root data-drag-zone，CG 跟随拖动下光标恒在球上，
  // 松手必发 click）——用 screenX/Y 位移阈值判定，拖过 6px 视为移球不展开
  //（screenX 是屏幕绝对坐标，窗口跟手平移不影响它；clientX 会恒不变）。
  // 球面不点按钮元素（button 在拖动豁免集内，会吃掉拖动）。
  const downPt = useRef<{ x: number; y: number } | null>(null);
  if (ball) {
    return (
      <div ref={rootRef} data-drag-zone onMouseDown={dragZoneMouseDown} className="w-full">
        <div
          role="button"
          tabIndex={0}
          title={t("todo.expandBall")}
          onPointerDown={(e) => {
            downPt.current = { x: e.screenX, y: e.screenY };
          }}
          onClick={(e) => {
            const p = downPt.current;
            downPt.current = null;
            if (p && Math.hypot(e.screenX - p.x, e.screenY - p.y) > 6) return;
            expand();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              expand();
            }
          }}
          className={cn(
            "ball-pop flex size-12 cursor-pointer touch-none select-none items-center justify-center rounded-full border bg-background/95 backdrop-blur transition-colors duration-200 hover:bg-muted/70",
            // 失焦弱化同面板口径（border/30 + 整体 80%）；阴影在窗口原生层
            //（透明窗 shadow 跟随内容 alpha 形状 = 圆形），CSS 阴影出窗即裁
            focused ? "border-border" : "border-border/30 opacity-80"
          )}
        >
          {uncheckedTotal > 0 ? (
            <span className="text-sm leading-none font-semibold tabular-nums">{uncheckedTotal}</span>
          ) : (
            <ListTodo className="size-4 text-muted-foreground" />
          )}
        </div>
      </div>
    );
  }

  return (
    // data-drag-zone：面板子树按住皆可拖（button 在豁免列表内可点；手动
    // 拖动绕开 tao 合成事件坐标 bug——2026-10-24，lib/drag-zone.ts）；根
    // 容器零外边距贴内容（2026-10-18 终案）
    <div ref={rootRef} data-drag-zone onMouseDown={dragZoneMouseDown} className="w-full">
      <div
        style={{ maxHeight: WIN_H_MAX }}
        className={cn(
          "animate-section-in flex flex-col gap-1.5 rounded-xl border bg-background/90 px-4 py-4 text-foreground backdrop-blur transition-[border-color,opacity] duration-200",
          // 离焦（2026-10-19 用户三轮收口）：只留可读性优先的对比——
          // opacity 80（65 太淡看不清）+ 边框弱化。**不用 CSS box-shadow**
          //（首版 shadow-2xl 在窗口矩形边界被裁，左下/右下溢出尖角——
          // 窗口贴内容零外边距，任何外向阴影都出窗即裁；立体感由原生
          // 窗口阴影 shadow(true) 提供）
          focused ? "border-border opacity-100" : "border-border/30 opacity-80"
        )}
      >
        {/* header = 拖拽把手（负 margin 盖住面板顶部 padding，同 quick）。
            单待办条目时条目块头并入这里：标题 + 未完成/总数计数上浮
            （「待办 3/5」一行看完），列表直接从 task 行开始 */}
        <div className="-mt-4 flex cursor-grab select-none items-center gap-2 px-4 pb-1 pt-4 text-xs text-muted-foreground active:cursor-grabbing">
          <ListTodo className="size-3.5 shrink-0 text-primary" />
          <span className="shrink-0 font-medium text-foreground">{t("todo.title")}</span>
          {/* 单条目标题（cardTitle 非空才显示；button 在 tauri drag 豁免
              列表内可点）——点击打开该条目，文本折行完整显示 */}
          {single && singleTitle ? (
            <button
              type="button"
              onClick={() => openItem(single.it.id)}
              title={t("todo.openInMain")}
              className="min-w-0 flex-1 cursor-pointer whitespace-normal break-words py-0.5 text-left text-xs font-normal leading-5"
            >
              {singleTitle}
            </button>
          ) : undefined}
          {/* 计数：单条目 = 该条目 未完成/总数（点击打开该条目——无标题
              条目的唯一入口）；多条目 = 条目数（纯展示） */}
          {singleCount ? (
            <button
              type="button"
              onClick={() => openItem(single!.it.id)}
              title={t("todo.openInMain")}
              className="shrink-0 py-0.5 tabular-nums opacity-70 transition-opacity hover:opacity-100"
            >
              {singleCount}
            </button>
          ) : (
            <span className="tabular-nums opacity-70">{todoItems.length}</span>
          )}
          <span className="ml-auto flex shrink-0 items-center">
            {/* 缩成小球（2026-11-20）：临时收纳半隐入屏幕缘，点球再展开——
                干扰操作的临时退场，不是关闭 */}
            <button
              type="button"
              aria-label={t("todo.collapseBall")}
              title={t("todo.collapseBall")}
              onClick={() => collapse()}
              className="flex size-6 items-center justify-center rounded-md hover:bg-muted"
            >
              <Minimize2 className="size-3.5" />
            </button>
            {/* 回到主窗口：销毁浮窗 + 唤回主窗（图标 AppWindow 对齐
                accounts-cards 浮窗的「打开主窗口」按钮，同源视觉语言） */}
            <button
              type="button"
              aria-label={t("todo.backToMain")}
              title={t("todo.backToMain")}
              onClick={() => focusMain()}
              className="flex size-6 items-center justify-center rounded-md hover:bg-muted"
            >
              <AppWindow className="size-3.5" />
            </button>
            {/* 显式关闭：只销毁浮窗（主窗保持原状态，不唤起） */}
            <button
              type="button"
              aria-label={t("todo.closeFloat")}
              title={t("todo.closeFloat")}
              onClick={() => close()}
              className="-mr-2 flex size-6 items-center justify-center rounded-md hover:bg-muted"
            >
              <X className="size-3.5" />
            </button>
          </span>
        </div>
        {/* 列表区：待办条目块竖排，限高内滚。滚动条**贴浮窗右边缘**
            （2026-10-19 用户定案「要么不要有，要么贴右边缘」）：-mr-4 吃掉
            面板右 padding 让轨道贴窗口缘、pr-4 补回内容缩进（分隔线宽度
            不变）。overflow-x-hidden 兜底（「不要出现横向滚动条」——长连续
            文本即使 break-words 正常也不给横滚冒头的机会） */}
        <div className="thin-sb -mr-4 flex min-h-0 flex-1 flex-col divide-y divide-border/40 overflow-x-hidden overflow-y-auto pr-4">
          {loading ? (
            <div className="py-8 text-center text-xs text-muted-foreground/50">{t("todo.connecting")}</div>
          ) : todoItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">{t("todo.empty")}</div>
          ) : (
            todoItems.map(({ it, tasks }) => (
              <TodoBlock key={it.id} item={it} tasks={tasks} onOpen={openItem} headless={single != null} />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
