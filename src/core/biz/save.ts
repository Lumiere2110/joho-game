// 経営サンドボックスのセーブとロード（ブラウザの localStorage に保存）
// 受託開発モード（v1）とは別の場所に保存する
import { defaultSupplier, supplierCategory } from './catalog';
import type { BizState } from './types';

const KEY = 'joho-biz-save-v2'; // v3 になっても同じ場所に保存し、読むときに移行する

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
    if (s.kind !== 'sandbox') return null;
    return migrateBiz(s);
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

/** 古いセーブを今の形に直す。直せないものは null */
export function migrateBiz(raw: BizState): BizState | null {
  const s = raw as Omit<BizState, 'version'> & { version: number };
  if (s.version === 2) {
    // v3：競合他社と仕入先を追加
    s.competitors = [];
    for (const b of s.businesses) b.supplierId = defaultSupplier(supplierCategory(b.template, b.channel));
    s.version = 3;
  }
  return s.version === 3 ? (s as BizState) : null;
}
