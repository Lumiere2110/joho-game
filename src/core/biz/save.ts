// 経営サンドボックスのセーブとロード（ブラウザの localStorage に保存）
// 受託開発モード（v1）とは別の場所に保存する
import type { BizState } from './types';

const KEY = 'joho-biz-save-v2';

export function saveBiz(s: BizState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // 保存できない環境（プライベートモードなど）では何もしない
  }
}

export function loadBiz(): BizState | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as BizState;
    return s.version === 2 && s.kind === 'sandbox' ? s : null;
  } catch {
    return null;
  }
}

export function clearBiz() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* 何もしない */
  }
}
