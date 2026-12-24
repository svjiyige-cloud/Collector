// ─── 视图导航状态（首页 ↔ 分类 ↔ 归档 ↔ 发给我的互斥切换）───
// Esc 回首页（2026-09-28 用户需求：返回键也要能回首页）——Android 返回键
// 协商（main.tsx __collectorBack）对 data-back-close 视图派 Esc，这里消费；
// 桌面/web 按 Esc 同样生效。切换统一入口清搜索与多选（回调注入）。
// 发给我的（2026-10-25 多用户）：别人 @ 我的条目（单发 shareToUid=我 或
// 群发 __team__），行级权限已在服务端隔离，客户端只过滤展示。
//
// 视图历史栈（2026-11-02 collector_00df8868 桌面诉求「进分类后切回去
// 麻烦」）：goto 系入口与 Esc 回首页都是「用户显式导航」——离开前的视图
// 快照入 back 栈、清 forward；goBack/goForward 浏览器式换向。程序性视图
// 跟随（分类改名/删除时 CategorySheets 直写 setViewCategory）不是用户
// 导航，不记历史。跳转类入口（jumpToItem/restoreJumpBack）走 goto 系，
// 自动入栈——「跳到条目 → ←」与「跳回原位 → ←」都能再回跳转点，语义
// 自然。入口 = 顶栏 ←/→ 按钮（非触屏；见 TopBar）+ ⌘[/⌘] 键盘（Windows
// Ctrl+[/] 同认、附赠 Alt+←/→；弹窗开着时让位 modalVisible，与 Esc
// 规矩一致）。桌面菜单无 ⌘[ 键等效（唯一自定义 keyEquivalent 是 ⌘A），
// WKWebView 对 ⌘[ 无预定义认领，DOM keydown 直达——无需动 Tauri 菜单。
// 切换提速（2026-11-04 collector_069b8faa 用户实锤「切换分类卡卡的！切换
// 要快啊！要加载数据，你进去再加载不行嘛」）：视图 state 更新全部包
// startTransition——切分类是 Main 巨组件的一次大重渲（全库 filter 链 +
// 全卡片 mount + Masonry 同步实测重排），同步走会把同一批的菜单关闭动画
// 一起冻结（点击后整屏死寂几百 ms = 「卡」的感知来源）。transition 化后
// 紧急更新（logo 菜单关闭、历史按钮亮起）立即 commit——点击瞬间有响应；
// 视图重渲降为低优先级 time-sliced 渲染（每片让出主线程，动画不冻结），
// 渲染完成一次性换上新视图（旧视图保持显示，无骨架/空白闪烁）——正是
// 「先进去，数据再加载」的语义。嵌套无害：transition 内再进 transition
// 直接同批执行。依赖切换时序的下游定位全是轮询收敛（scrollToItemFlash
// 50ms 轮询 / restoreScrollTop 50ms 收敛循环），commit 稍晚自然追平。
import {
	startTransition,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type RefObject,
} from "react";
import { isWindows } from "../../lib/platform";
import { modalVisible } from "../../lib/ui-events";
import { restoreScrollTop } from "../../lib/jump-back";

/** 视图快照（历史栈单元）：四维互斥族的完整落点 + 离开前滚动位置。 */
type ViewSnapshot = {
  cat: string | null;
  archive: boolean;
  shared: boolean;
  sent: boolean;
  /** 公共项目视图（2026-11-14 collector_12346555 多收集箱）：第五维互斥族。 */
  projects: boolean;
  /** 离开前的主窗滚动位置（2026-11-04 collector_3a9c764f）：栈恢复
   *  （goBack/goForward）时还原——浏览器式「后退恢复滚动」；普通切视图
   *  仍是新视图落顶部（无历史位置可回）。 */
  scrollY: number;
};
/** 四维互斥族（快照去掉滚动）：导航目标/比较用——目标是「要去的地方」，
 *  无滚动位置（新视图落顶部）。 */
type ViewDims = Omit<ViewSnapshot, "scrollY">;

const HOME: ViewDims = { cat: null, archive: false, shared: false, sent: false, projects: false };
const sameView = (a: ViewDims, b: ViewDims) =>
  a.cat === b.cat && a.archive === b.archive && a.shared === b.shared && a.sent === b.sent && a.projects === b.projects;

export function useViewNav(
  onLeave: () => void,
  /** 主窗滚动容器（2026-11-04 collector_3a9c764f）：历史栈快照读它记滚动
   *  位置、栈恢复时对它 scrollTo；缺省回落文档滚动（与 restoreScrollTop 同）。 */
  scrollElRef?: RefObject<HTMLDivElement | null>
) {
  /** 归档视图（2026-09-27 用户定：logo 切换主页 ↔ 归档；2026-09-28 改为
   *  logo 菜单的「归档」项 + 移动端长按 logo 直达）。 */
  const [viewArchive, setViewArchive] = useState(false);
  /** 分类视图（2026-09-28 用户定案：归类 = 收纳——归入分类的条目从首页移
   *  到分类下；首页 = 未分类收件箱。null = 首页；与 viewArchive 互斥）。 */
  const [viewCategory, setViewCategory] = useState<string | null>(null);
  /** 发给我的视图（2026-10-25）：与归档/分类互斥。 */
  const [viewShared, setViewShared] = useState(false);
  /** 已发送视图（2026-10-28 collector_b1534ce7/collector_1b50cca5）：我发
   *  出去的条目（发件侧与「发给我的」对称）——发送记录专属视图，互斥族。 */
  const [viewSent, setViewSent] = useState(false);
  /** 公共项目视图（2026-11-14 collector_12346555）：团队共享收集箱——
   *  任意成员推条目、全员可见、loop 一并拉取。互斥族第五维。 */
  const [viewProjects, setViewProjects] = useState(false);
  const viewCategoryRef = useRef<string | null>(null);
  viewCategoryRef.current = viewCategory;
  const viewArchiveRef = useRef(viewArchive);
  viewArchiveRef.current = viewArchive;
  const viewSharedRef = useRef(viewShared);
  viewSharedRef.current = viewShared;
  const viewSentRef = useRef(viewSent);
  viewSentRef.current = viewSent;
  const viewProjectsRef = useRef(viewProjects);
  viewProjectsRef.current = viewProjects;

  /** 当前是否在归档/分类/收件视图（快捷键 gating 用 ref 免重挂监听）。 */
  const archiveOpenView = useCallback(
    () =>
      viewArchiveRef.current ||
      viewSharedRef.current ||
      viewSentRef.current ||
      viewProjectsRef.current ||
      viewCategoryRef.current !== null,
    []
  );

  // ── 历史栈（back = 当前视图之前的落点，不含当前；forward = goBack 攒
  //    下的前进落点）。栈操作全走 ref（同步、免重渲染），navAvail 只驱动
  //    按钮显隐/可用态。快照读 ref 旧值——push 必须发生在导航 setState 前，
  //    离开的才是「离开前的视图」。 ──
  const historyRef = useRef<{ back: ViewSnapshot[]; forward: ViewSnapshot[] }>({
    back: [],
    forward: [],
  });
  const [navAvail, setNavAvail] = useState({ back: false, forward: false });
  const snapshotOf = useCallback(
    (): ViewSnapshot => ({
      cat: viewCategoryRef.current,
      archive: viewArchiveRef.current,
      shared: viewSharedRef.current,
      sent: viewSentRef.current,
      projects: viewProjectsRef.current,
      scrollY: scrollElRef?.current?.scrollTop ?? 0,
    }),
    [scrollElRef]
  );

  // 从长列表底部切到另一个长列表时，首帧直接展示新视图顶部。
  // 等新内容提交再复位，保留历史快照的滚动位置，前进/后退仍由 restoreScrollTop 接管。
  const resetScroll = useRef(false);
  useLayoutEffect(() => {
    if (resetScroll.current && scrollElRef?.current) scrollElRef.current.scrollTop = 0;
    resetScroll.current = false;
  }, [viewCategory, viewArchive, viewShared, viewSent, viewProjects, scrollElRef]);

  /** 显式导航记账：离开前视图入 back 栈（与栈顶重复不叠）、清 forward。
   *  目标与当前相同（点已在的视图）＝ 无导航，不产生历史。 */
  const pushHistory = useCallback(
    (next: ViewDims) => {
      const cur = snapshotOf();
      if (sameView(cur, next)) return;
      resetScroll.current = true;
      const h = historyRef.current;
      if (h.back.length === 0 || !sameView(h.back[h.back.length - 1], cur)) {
        h.back.push(cur);
        if (h.back.length > 60) h.back.shift();
      }
      h.forward.length = 0;
      setNavAvail({ back: true, forward: false });
    },
    [snapshotOf]
  );

  /** 跳转类入口的「同视图定位」记点（2026-11-04 collector_3a9c764f「新建
   *  保存定位后，头像右侧的那个历史切换也可以显示一下」）：goto 系对
   *  sameView 短路（点已在的视图 = 无导航不记史），但定位跳转把滚动位置
   *  拽走同样是「离开」——同视图时先把当前位置（视图+滚动）压栈，顶栏
   *  ←/→ 随之可见，goBack 回到跳转前位置。跨视图跳转 gotoView 自然记栈，
   *  不需要它。与 pushHistory 的差异：无目标比较、不做 sameView 去重
   *  （链式连跳每一步都留回退点，栈顶同视图不同滚动也照压）。 */
  const pushPoint = useCallback(() => {
    const h = historyRef.current;
    h.back.push(snapshotOf());
    if (h.back.length > 60) h.back.shift();
    h.forward.length = 0;
    setNavAvail({ back: true, forward: false });
  }, [snapshotOf]);

  /** 恢复栈内快照：与 goto 系同样清搜索/多选（onLeave），但不记历史
   *  （栈操作由 goBack/goForward 自管，恢复不是新导航）。滚动位置随快照
   *  还原（2026-11-04 collector_3a9c764f）——切视图是新渲染，文档高度逐拍
   *  才稳定，restoreScrollTop 的收敛循环负责追平（同视图恢复直达）。
   *  transition 包裹（见文件头注释）：goBack/goForward 同享切换提速。 */
  const applySnapshot = useCallback(
    (s: ViewSnapshot) => {
      resetScroll.current = false;
      startTransition(() => {
        onLeave();
        setViewArchive(s.archive);
        setViewShared(s.shared);
        setViewSent(s.sent);
        setViewProjects(s.projects);
        setViewCategory(s.cat);
      });
      restoreScrollTop(s.scrollY, scrollElRef?.current ?? undefined);
    },
    [onLeave, scrollElRef]
  );

  const goBack = useCallback(() => {
    const h = historyRef.current;
    if (!h.back.length) return;
    h.forward.push(snapshotOf());
    applySnapshot(h.back.pop()!);
    setNavAvail({ back: h.back.length > 0, forward: true });
  }, [applySnapshot, snapshotOf]);
  const goForward = useCallback(() => {
    const h = historyRef.current;
    if (!h.forward.length) return;
    h.back.push(snapshotOf());
    applySnapshot(h.forward.pop()!);
    setNavAvail({ back: true, forward: h.forward.length > 0 });
  }, [applySnapshot, snapshotOf]);

  // Esc 回首页（多选态优先级更高——Main 的多选监听先 exitSelect）。弹层
  // 开着时让位（2026-10-29 collector_e3648482「弹窗开着按返回键应该关弹窗
  // 而不是直接回到收集库」）：这发 Esc 归弹窗自关，别顺手把视图也重置——
  // 否则「分类/归档/发给我的视图里开弹窗 → 返回」弹窗关了、视图同时跳回
  // 收集库（桌面 Esc 同病，守卫两平台一起治）。Esc 回首页也是显式导航，
  // 照常入历史栈（← 能回 Esc 前的视图）。
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (modalVisible()) return;
      if (viewArchiveRef.current) {
        pushHistory(HOME);
        startTransition(() => setViewArchive(false));
      } else if (viewSharedRef.current) {
        pushHistory(HOME);
        startTransition(() => setViewShared(false));
      } else if (viewSentRef.current) {
        pushHistory(HOME);
        startTransition(() => setViewSent(false));
      } else if (viewProjectsRef.current) {
        pushHistory(HOME);
        startTransition(() => setViewProjects(false));
      } else if (viewCategoryRef.current !== null) {
        pushHistory(HOME);
        startTransition(() => setViewCategory(null));
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [pushHistory]);

  // 前进/回退快捷键：⌘[/⌘]（macOS 浏览器/编辑器通用惯例；Ctrl+[/] 在
  // Windows/Linux 同认）。Alt+←/→ 只在 Windows 挂（Windows 浏览器惯例；
  // macOS Option+← 是「词左」文本导航，不能占）。弹窗开着时让位（同 Esc
  // 规矩：弹窗优先，视图导航在弹窗下层发生也无意义）。
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (modalVisible()) return;
      const bracketBack = (e.metaKey || e.ctrlKey) && e.key === "[";
      const bracketFwd = (e.metaKey || e.ctrlKey) && e.key === "]";
      const altBack = isWindows && e.altKey && e.key === "ArrowLeft";
      const altFwd = isWindows && e.altKey && e.key === "ArrowRight";
      if (bracketBack || altBack) {
        e.preventDefault();
        goBack();
      } else if (bracketFwd || altFwd) {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [goBack, goForward]);

  /** 切换视图的统一入口（菜单/长按共用）：清搜索与多选，各视图互斥。
   *  视图 state 更新包 transition（见文件头注释）；onLeave 里的清搜索/
   *  多选也在同一 transition 批里——它们是切换重渲的一部分，拆开会让
   *  紧急批先在旧视图上白渲一遍中间态。 */
  const gotoView = useCallback(
    (cat: string | null) => {
      pushHistory({ cat, archive: false, shared: false, sent: false, projects: false });
      startTransition(() => {
        onLeave();
        setViewArchive(false);
        setViewShared(false);
        setViewSent(false);
        setViewProjects(false);
        setViewCategory(cat);
      });
    },
    [onLeave, pushHistory]
  );
  const gotoArchive = useCallback(() => {
    pushHistory({ cat: null, archive: true, shared: false, sent: false, projects: false });
    startTransition(() => {
      onLeave();
      setViewCategory(null);
      setViewShared(false);
      setViewSent(false);
      setViewProjects(false);
      setViewArchive(true);
    });
  }, [onLeave, pushHistory]);
  const gotoShared = useCallback(() => {
    pushHistory({ cat: null, archive: false, shared: true, sent: false, projects: false });
    startTransition(() => {
      onLeave();
      setViewCategory(null);
      setViewArchive(false);
      setViewSent(false);
      setViewProjects(false);
      setViewShared(true);
    });
  }, [onLeave, pushHistory]);
  const gotoSent = useCallback(() => {
    pushHistory({ cat: null, archive: false, shared: false, sent: true, projects: false });
    startTransition(() => {
      onLeave();
      setViewCategory(null);
      setViewArchive(false);
      setViewShared(false);
      setViewProjects(false);
      setViewSent(true);
    });
  }, [onLeave, pushHistory]);
  const gotoProjects = useCallback(() => {
    pushHistory({ cat: null, archive: false, shared: false, sent: false, projects: true });
    startTransition(() => {
      onLeave();
      setViewCategory(null);
      setViewArchive(false);
      setViewShared(false);
      setViewSent(false);
      setViewProjects(true);
    });
  }, [onLeave, pushHistory]);

  return {
    viewArchive,
    viewCategory,
    viewShared,
    viewSent,
    viewProjects,
    viewCategoryRef,
    archiveOpenView,
    gotoView,
    gotoArchive,
    gotoShared,
    gotoSent,
    gotoProjects,
    setViewCategory,
    pushPoint,
    /** 历史栈驱动（2026-11-02 collector_00df8868）：canXxx = 有得回/有得
     *  进（顶栏按钮可用态）；navBack/navForward = 动作。切过一次视图后
     *  back∪forward 恒非空（换向只挪栈不清栈），按钮组不会频繁消失。 */
    canNavBack: navAvail.back,
    canNavForward: navAvail.forward,
    navBack: goBack,
    navForward: goForward,
  };
}
