/**
 * 批量导入（2026-09-27，web/桌面；移动端隐藏入口——顶栏按钮 hidden sm:）：
 * 粘贴大段文本 → 按 `--` 等分隔符拆条 → 复用 quick-parse 语义（显式 heading
 * 作标题、#标签提取、原文完整保留）→ 单事务原子批量入库（db.transact 数组
 * = 底层单事务，离线优先入队即成功）。
 *
 * 分隔符（用户定）：智能识别（文本里重复 ≥2 次的独占符号行）预填 + 手动可改，
 * 手改值经 settings 云端记忆、识别不出的场合回退。
 * 图片：默认保留原链接零开销；设置开启「转存到自己图床」时导入后后台转存
 * （见 import-relocate，不阻塞不闪视图）。
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { cn } from "@unified-service/ui/lib/utils";
import { Button } from "@unified-service/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@unified-service/ui/components/dialog";
import { Input } from "@unified-service/ui/components/input";
import { Label } from "@unified-service/ui/components/label";
import { Textarea } from "@unified-service/ui/components/textarea";
import { parseInput, resolveNewCat } from "@/lib/quick-parse";
import { canonicalAskWord } from "@/lib/cat-triggers";
import { ASK_CATEGORY, askOptsMeta } from "@/lib/ask";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { resolveDueMeta } from "@/lib/when-parse";
import { deferKeys } from "@/lib/defer";
import { useSetting } from "@/lib/settings";
import { prettyKey, quickKeysById, useQuickKeysId } from "@/lib/quick-keys";
import { Kbd } from "@unified-service/ui/components/kbd";
import { myUid } from "@/lib/platform-auth";
import { db, newItemId } from "@/lib/realtime";
import {
  detectSeparator,
  extractImageUrls,
  parseImport,
  splitEntries,
} from "@/lib/import-parse";
import { relocateImages } from "@/lib/import-relocate";
import { CopyButton, ItemCardSelectable } from "@/components/item-card";
import { useT } from "@/i18n";

// 条目编辑复用 MdEditor（2026-09-28 用户定：点开直接编辑）——lazy chunk
//（TipTap 大头），首开骨架占位
const MdEditor = lazy(() =>
  import("@/components/md-editor").then((m) => ({ default: m.MdEditor }))
);

/** 段 ↔ markdown 往返（与 quick 的 composeInitial/parseInput 同语义：
 *  title 作显式 # 标题、tags 尾行 #tag——编辑保存回写原文段不变形）。 */
function segToMarkdown(e: {
  title: string;
  body: string;
  tags: string[];
  category?: string | null;
  askSearch?: boolean;
}): string {
  const parts: string[] = [];
  if (e.title) parts.push(`# ${e.title}`);
  if (e.body) parts.push(e.body);
  if (e.tags.length > 0) parts.push(e.tags.map((t) => `#${t}`).join(" "));
  // 段内分类 token 末行回填（2026-10-19）：body 里的 token 已剥除，编辑
  // 回写不带它的话该段重解析后分类丢失（往返不变形）。统一用 `+` 形态——
  // 它是超集语法（词表已有的也认），新分类段不因词表尚未收录而丢
  if (e.category) parts.push(`+${e.category}${e.askSearch ? ` ${canonicalAskWord()}` : ""}`);
  return parts.join("\n\n");
}

export function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT();
  const [text, setText] = useState("");
  // 预览卡片的 createdAt 展示锚点（打开时固定，不随渲染抖动）
  const [nowStamp] = useState(() => Date.now());
  /** null = 自动（用识别结果或上次手改值）；非空 = 本次手动指定。 */
  const [manualSep, setManualSep] = useState<string | null>(null);
  const [selection, setSelection] = useState<Set<number>>(new Set());
  // 保存键位与用户偏好同步（2026-09-28 用户需求：同主窗编辑弹窗——quick
  //  的 quickKeys 偏好，⌘⏎/⌥⏎/⏎ 三选一云端同步）
  const [editorKeysId] = useQuickKeysId();
  const editorKeys = quickKeysById(editorKeysId);
  /** 编辑目标段 index（2026-09-28 用户定：点开直接编辑，复用 MdEditor——
   *  保存回写原文段；index 域与 splitEntries 段同序同长）。 */
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [editMd, setEditMd] = useState("");
  // 手改值云端记忆（跨端同步）：仅作识别失败时的回退默认
  const [savedSep, setSavedSep] = useSetting<string>("importSeparator", "--");
  const [relocate] = useSetting<boolean>("importRelocate", false);
  // 分类词表（段内 `/分类` token 匹配门，2026-10-19——与 quick 保存同语义）
  const [categories, setCategories] = useSetting<string[]>("categories", []);

  // 粘贴常带首尾大片空白（复制自笔记/网页），统一在解析入口清掉——
  // 输入框内容不扰动（不打断编辑），展示/入库全走 src
  const src = useMemo(() => text.trim(), [text]);
  const detected = useMemo(() => detectSeparator(src), [src]);
  const effectiveSep = (manualSep ?? detected?.sep ?? savedSep).trim() || "--";
  const entries = useMemo(
    () => parseImport(src, effectiveSep, categories.length ? categories : undefined),
    [src, effectiveSep, categories]
  );
  // 剔除 = 物理删原文段（2026-09-28 用户定：粘贴原文同步删除对应条目，
  // 再导一遍不会重复）——无软剔除态，entries 随 text 派生
  const kept = entries;
  const imgCount = useMemo(
    () => kept.reduce((n, e) => n + extractImageUrls(e.body).length, 0),
    [kept]
  );

  const resetDerived = () => {
    setSelection(new Set());
  };
  /** 从粘贴原文物理删除段（预览「剔除」= 原文同步删，2026-09-28 用户
   *  需求）：按 splitEntries 同口径切段，过滤后以分隔行重排。 */
  const removeSegments = (idxs: Set<number>) => {
    const segs = splitEntries(src, effectiveSep).filter((_, i) => !idxs.has(i));
    setText(segs.length > 0 ? segs.join(`\n\n${effectiveSep}\n\n`) : "");
    setSelection(new Set());
  };
  const toggleSel = (i: number) =>
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const setSep = (v: string) => {
    const t = v.trim();
    setManualSep(t || null); // 清空回自动
    if (t) setSavedSep(t); // 手改值记住（下次识别不出时回退）
    resetDerived();
  };

  const submit = () => {
    if (kept.length === 0) return;
    // `+新分类` 声明并集追加词表（函数式合并最新值，幂等；段级生效名单）
    const addCats = [...new Set(kept.flatMap((e) => e.newCats ?? []))];
    if (addCats.length) setCategories((prev) => [...new Set([...prev, ...addCats])]);
    const now = Date.now();
    const rows = kept.map((e, i) => ({
      id: newItemId(),
      ...e,
      createdAt: now + i, // 递增：文档顺序 = 时间顺序（列表 desc 排序稳定）
    }));
    db.transact(
      rows.map((r) => {
        const due = resolveDueMeta(r.body);
        // 落点（resolveNewCat）：段内 `/分类` token > 收集箱 >（remindAutoCat
        // 开关开时）带日期自动归「提醒」——2026-11-14 起开关默认关；手动
        // token 记 catOrigin manual（计入手工语料）；`/疑问 联网` 参数词
        //（2026-10-27 collector_73102211）——导入无提示行开关，token 意图
        // 直接落库（段级 parseInput 已剥词并带回 askSearch）
        const cat = resolveNewCat(r.category, null, due?.dueAt);
        return db.tx.items[r.id].update({
          title: r.title,
          body: r.body,
          tags: r.tags,
          source: "import",
          metadata: {
            ...(due ?? {}),
            ...cat.meta,
            ...(cat.category === ASK_CATEGORY ? askOptsMeta(r.askSearch) : {}),
            ...(r.todo ? { todo: true } : {}),
            // `/稍后`（2026-11-26 collector_9d2d63dc 补齐导入路径）
            ...(r.defer ? deferKeys(null) : {}),
          },
          ...(cat.category && { category: cat.category }),
          // 布尔初值必带（2026-10-14「新增条目列表看不到」：NULL 行被已处理
          // 懒订阅 where resolved:0 滤掉）
          // 归属（2026-10-25 多用户）：member 行级写权限按 ownerUid 判定
          ...(myUid() && { ownerUid: myUid()! }),
          resolved: false,
          archived: false,
          createdAt: r.createdAt,
        });
      })
    );
    toast.success(
      t("imp.importedN", { n: rows.length }) +
        (imgCount
          ? t("imp.imgSuffix", {
              n: imgCount,
              state: relocate ? t("imp.imgMoving") : t("imp.imgKeep"),
            })
          : "")
    );
    if (relocate) void relocateImages(rows.map((r) => ({ id: r.id, body: r.body })));
    setText("");
    setManualSep(null);
    resetDerived();
    onClose();
  };

  /** 编辑保存（按钮与键位共用）：回写原文段（与解析同口径切段，保存 =
   *  段替换；清空保存被 disabled 拦截，段不会丢）。 */
  const saveEdit = () => {
    if (editIdx === null) return;
    const segs = splitEntries(src, effectiveSep);
    segs[editIdx] = editMd;
    setText(segs.join(`\n\n${effectiveSep}\n\n`));
    setEditIdx(null);
  };

  const selecting = selection.size > 0;

  // 预览滚动渐隐阴影（顶/底各有可滚内容才显示，贴边即隐）
  const previewRef = useRef<HTMLDivElement>(null);
  const [shadowTop, setShadowTop] = useState(false);
  const [shadowBottom, setShadowBottom] = useState(false);
  const updateScrollShadows = () => {
    const el = previewRef.current;
    if (!el) return;
    setShadowTop(el.scrollTop > 4);
    setShadowBottom(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
  };
  // 内容/剔除变化后重算（溢出与否变了）
  useEffect(() => {
    updateScrollShadows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries]);
  const allKeptSelected =
    kept.length > 0 && selection.size === kept.length;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100svh-4rem)] flex-col sm:max-w-2xl">
        <DialogHeader>
          {/* 复制按钮紧贴标题文字右侧（2026-09-29 用户实锤：justify-between
              把按钮推到最右与右上角关闭 ✕（absolute top-4 right-4）重叠看
              不见）——改 flex 紧排，标题旁边，绝不让位到角落 */}
          <div className="flex items-center gap-1.5">
            <DialogTitle>{t("imp.title")}</DialogTitle>
            {text.trim() && (
              <CopyButton
                className="-ml-0.5 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                iconClass="size-4"
                label={t("imp.copySource")}
                onCopy={() => {
                  void navigator.clipboard?.writeText(text).then(
                    () => toast.success(t("imp.copiedSource")),
                    () => toast.error(t("imp.copyFail"))
                  );
                }}
              />
            )}
          </div>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {/* 主输入先行（2026-09-27 用户定：打开即聚焦、固定高度不随粘贴
              内容撑开（内部滚动）、分隔符是识别后的辅助控制不占位不抢焦点；
              粘贴/失焦清头尾空白——复制常带大片尾随空行） */}
          <Textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              // 文本清空/换内容：手动分隔符失效，回到识别优先；剔除/选择重置
              if (!detectSeparator(e.target.value)) setManualSep(null);
              resetDerived();
            }}
            onPaste={() => {
              // 下一拍取粘贴后的完整值清头尾（粘贴总是整段插入，头尾 trim 无伤）
              setTimeout(() => setText((v) => v.trim()), 0);
            }}
            onBlur={() => setText((v) => v.trim())}
            onDrop={() => {
              // 拖放文本不触发 paste 事件（2026-09-29 用户粘贴空行场景）——
              // 同款下一拍清头尾空白
              setTimeout(() => setText((v) => v.trim()), 0);
            }}
            placeholder={t("imp.placeholder")}
            className="h-40 shrink-0 resize-none font-mono text-sm leading-relaxed"
            spellCheck={false}
            autoFocus
          />
          {/* 分隔符行：贴了文本且识别到才出现；识别值直接预填输入框（用户
              可改），hint 只报数目统计 */}
          {detected && (
            <div className="flex shrink-0 flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor="import-sep" className="shrink-0">
                  {t("imp.separator")}
                </Label>
                <span className="text-xs text-muted-foreground">
                  {t("imp.detected", { n: detected.count })}
                </span>
              </div>
              <Input
                {...NO_IME_SUGGEST}
                id="import-sep"
                value={manualSep ?? detected.sep}
                onChange={(e) => setSep(e.target.value)}
                className="w-40 font-mono"
                autoComplete="off"
              />
            </div>
          )}
          {/* 预览（用户定：与首页卡片一模一样——ItemCardSelectable 同渲染
              同交互，支持多选剔除；区域在下边可滚动、容器不套框；四周内距
              给 checkbox 浮出/卡片阴影呼吸空间——overflow-y-auto 会把
              overflow-x 一并裁剪，负偏移与阴影无内距会被截；顶底滚动渐隐
              阴影提示可滚动） */}
          {src && (
            <div className="relative min-h-0 flex-1 basis-[55vh]">
              {/* absolute inset-0 填充外壳（h-full 在 max-h 弹窗的 flex 链下
                  失效——滚动层被内容撑到 2320px 溢出弹窗，实测） */}
              <div
                ref={previewRef}
                onScroll={updateScrollShadows}
                className="absolute inset-0 overflow-y-auto px-3 py-2"
              >
                <div className="flex flex-col gap-4">
                  {entries.map((e, i) => (
                    <ItemCardSelectable
                      key={i}
                      item={{ ...e, id: `preview-${i}`, source: "import", createdAt: nowStamp }}
                      selected={selection.has(i)}
                      selecting={selecting}
                      onToggle={() => toggleSel(i)}
                      onOpen={() => {
                        // 点开直接编辑（2026-09-28 用户定：复用编辑器组件；
                        // 勾选只归 checkbox，卡片点击不进选择）
                        setEditMd(segToMarkdown(e));
                        setEditIdx(i);
                      }}
                      onCopy={() => {
                        // 单条复制（2026-09-29 用户需求：预览卡片也有操作）——
                        // 该条 markdown（与编辑回写同构）
                        void navigator.clipboard
                          ?.writeText(segToMarkdown(e))
                          .then(
                            () => toast.success(t("imp.copied")),
                            () => toast.error(t("imp.copyFail"))
                          );
                      }}
                      onDelete={() => {
                        // 单条删除 = 从粘贴原文删该段（与批量剔除同路径）
                        removeSegments(new Set([i]));
                      }}
                    />
                  ))}
                </div>
              </div>
              {/* 滚动方向渐隐（有内容可滚才显，贴边即隐） */}
              <div
                className={cn(
                  "pointer-events-none absolute inset-x-0 top-0 h-4 bg-gradient-to-b from-background to-transparent transition-opacity duration-150",
                  shadowTop ? "opacity-100" : "opacity-0"
                )}
              />
              <div
                className={cn(
                  "pointer-events-none absolute inset-x-0 bottom-0 h-4 bg-gradient-to-t from-background to-transparent transition-opacity duration-150",
                  shadowBottom ? "opacity-100" : "opacity-0"
                )}
              />
            </div>
          )}
        </div>
        {/* 多选操作条：底部居中悬浮短条（与首页同款）——剔除选中条目 */}
        {selecting && (
          <div className="fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 z-50 -translate-x-1/2">
            <div className="flex items-center gap-0.5 rounded-full border bg-card/95 p-1 shadow-2xl backdrop-blur">
              <span className="px-2.5 text-sm whitespace-nowrap text-muted-foreground">
                {t("board.selected")} <span className="font-semibold text-foreground">{selection.size}</span>
              </span>
              <span className="h-4 w-px bg-border" />
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full text-muted-foreground"
                onClick={() =>
                  setSelection(
                    allKeptSelected ? new Set() : new Set(entries.map((_, i) => i))
                  )
                }
              >
                {allKeptSelected ? t("board.deselectAll") : t("board.selectAll")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                className="rounded-full"
                onClick={() => removeSegments(selection)}
              >
                <Trash2 className="size-4" /> {t("imp.remove")}
              </Button>
            </div>
          </div>
        )}
        {/* 按钮行：只要间距不要分隔线（2026-09-27 用户对导入弹窗定案） */}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" disabled={kept.length === 0} onClick={submit}>
            {kept.length > 0 ? t("imp.importN", { n: kept.length }) : t("imp.importShort")}
          </Button>
        </div>
      </DialogContent>
      {/* 条目编辑（2026-09-28 用户定：点开直接编辑，复用 MdEditor）：保存
          回写原文段（parseInput 重新解析 → 段重组），预览/原文即时同步 */}
      <Dialog open={editIdx !== null} onOpenChange={(o) => !o && setEditIdx(null)}>
        <DialogContent className="flex max-h-[calc(100svh-6rem)] flex-col sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("imp.editTitle")}</DialogTitle>
          </DialogHeader>
          <div className="flex min-h-60 flex-1 flex-col">
            <Suspense
              fallback={
                <div className="h-44 animate-pulse rounded-md border border-input bg-muted/40" />
              }
            >
              <MdEditor
                value={editMd}
                onChange={setEditMd}
                focusEnd
                enterSubmit={editorKeys.save}
                onEnterSubmit={saveEdit}
                className="min-h-0 flex-1"
              />
            </Suspense>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditIdx(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              size="sm"
              disabled={!parseInput(editMd).title && !parseInput(editMd).body.trim()}
              onClick={saveEdit}
            >
              {t("common.save")}
              <Kbd className="ml-0.5">{prettyKey(editorKeys.save)}</Kbd>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Dialog>
  );
}
