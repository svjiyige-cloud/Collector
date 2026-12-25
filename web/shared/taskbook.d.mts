// 客户端使用的手动路由入口。
export function buildManualTaskText(
  item: { id: string; title: string; body: string },
  project: string,
): string;

type Item = { id: string; title?: string | null; body?: string | null };
export function existingProject(name: string): string;
export function newProject(name?: string): string;
export function dispatchBrief(items: Item[], source: string, scene?: string): string;
export function agentBrief(item: Item): string;
export function collectorBrief(item: Item): string;
export function reviewBrief(item: Item, instruction: string, project: string): string;
export const QUOTE_HEADER: string;
export const REPLY_HEADER: string;
export function actionBrief(input: { noticeTitle?: string | null; project: string; itemId: string; actionLabel: string; hint?: string; task: string }, auto?: boolean): string;
export function confirmBrief(item: Item, action: {label: string; hint?: string; value?: string}, project: string): string;
interface Turn { id: string; reply: boolean; text: string; quote: string; background: string }
export function followUpBrief(input: Turn): string;
export function noticeBrief(input: Turn & {title?: string | null; project: string; resume: boolean}): string;
export function confirmationInput(item: Item, action: {label: string; value?: string}): string;
