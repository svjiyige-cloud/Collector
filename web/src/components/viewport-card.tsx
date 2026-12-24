import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

type Anchor = { id: string };
export const itemIds = (item: Anchor) => [item.id];
export const threadIds = (thread: { items: Anchor[] }) => thread.items.map(item => item.id);

// 每次渲染独立分配首屏额度，分组多时也只同步挂载一屏，折叠组不占用额度。
export function firstScreen<T>(ids: (item: T) => string[]) {
  let remaining = 15;
  return (count: number, open = true) => {
    const eager = open ? Math.min(remaining, count) : 0;
    remaining -= eager;
    return { eager, ids };
  };
}

// 同一滚动容器共用一个观察器。卡片首次接近视口后保留原节点和已加载媒体。
const mounts = new Map<Element, () => void>();
const anchors = new Map<string, Set<() => void>>();
const observers = new WeakMap<Element | Document, IntersectionObserver>();
function observerFor(el: Element) {
  const root = el.closest("[data-main-scroll]") ?? document;
  let observer = observers.get(root);
  if (!observer) {
    observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRect.height > 0) mounts.get(entry.target)?.();
      }
    }, { root: root === document ? null : root, rootMargin: "480px 0px" });
    observers.set(root, observer);
  }
  return observer;
}

/** 通知定位、恢复历史位置可以直接打开屏幕外的卡片，含会话中的单条回复。 */
export function revealCard(id: string) {
  anchors.get(id)?.forEach(mount => mount());
}

export function ViewportCard<T>({ item, eager, estimate, ids, children }: {
  item: T;
  eager: boolean;
  estimate: (item: T) => number;
  ids: (item: T) => string[];
  children: (item: T) => ReactNode;
}) {
  const [ready, setReady] = useState(eager || typeof IntersectionObserver === "undefined");
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ready) return;
    const el = ref.current;
    if (!el || eager) {
      setReady(true);
      return;
    }
    const observer = observerFor(el);
    const mount = () => setReady(true);
    mounts.set(el, mount);
    observer.observe(el);
    const keys = ids(item);
    for (const id of keys) {
      if (!anchors.has(id)) anchors.set(id, new Set());
      anchors.get(id)!.add(mount);
    }
    return () => {
      observer.unobserve(el);
      mounts.delete(el);
      for (const id of keys) {
        const callbacks = anchors.get(id);
        callbacks?.delete(mount);
        if (!callbacks?.size) anchors.delete(id);
      }
    };
  }, [ready, eager, item, ids]);
  const height = useMemo(() => ready || eager ? 0 : estimate(item), [ready, eager, item, estimate]);
  if (ready || eager) return children(item);
  return <div ref={ref} aria-hidden style={{ height }} />;
}
