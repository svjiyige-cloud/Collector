// 分类改名和删除时同步维护已有描述，保留历史数据。
export interface CatDesc { text: string; manual?: boolean }

/** 读描述 map（useSetting 镜像——live 端有效值变化自动双写，离线也有值）。 */
let descChanges = new Map<string,CatDesc|null>();
export function syncDescChanges(changes: Map<string,CatDesc|null>) { descChanges = changes; }
export function readCatDescs(): Record<string, CatDesc> {
  try {
    const raw = localStorage.getItem("collector:setting:categoryDesc");
    const v = raw ? (JSON.parse(raw) as Record<string, CatDesc>) : null;
    const descs = v && typeof v === "object" ? v : {};
    for (const [name,value] of descChanges) {
      if (value) descs[name] = value;
      else delete descs[name];
    }
    return descs;
  } catch {}
  return {};
}
