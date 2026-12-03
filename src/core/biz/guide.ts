// ============================================================
// 経営サンドボックスの「次にやること」
// 自由に遊べるゲームだが、最初は何をすればよいか分かりにくいので、
// 最初の事業を軌道に乗せるまでの手順を示す。完了判定は状態から計算する。
// ============================================================
import { tablesFor } from './catalog';
import { analyze } from './model';
import type { BizState } from './types';

export type BizTab = 'dash' | 'biz' | 'market' | 'sites' | 'net' | 'db' | 'objects' | 'term' | 'staff' | 'money' | 'study';

export interface GuideStep {
  id: string;
  title: string;
  text: string;
  tab: BizTab;
  done: boolean;
}

export function bizGuide(s: BizState): GuideStep[] {
  const b = s.businesses[0];
  const a = b ? analyze(s, b) : null;
  return [
    { id: 'site', title: '拠点を借りる', text: '「拠点」で店舗かオフィスを借ります。カフェや雑貨店なら店舗、ネット事業や受託開発ならオフィス（サーバーも置ける）。', tab: 'sites', done: s.sites.length > 0 },
    { id: 'biz', title: '事業を始める', text: '「事業」で何を売るかを決めます。ひな形を選ぶか、「自由な事業」で名前・売り方・値段を決めます。', tab: 'biz', done: !!b },
    { id: 'staff', title: '社員を雇って配属する', text: '「社員」で採用し、事業に配属します。店舗なら接客、ネット事業や受託開発なら開発が得意な人を。', tab: 'staff', done: s.employees.some((e) => e.assign) },
    { id: 'equip', title: '必要な設備を置く', text: '「事業」の ✕ の項目を見て、「拠点」でレジ・キッチン・サーバーなどを置きます。', tab: 'sites', done: !!a && a.checks.filter((c) => !c.warn).every((c) => c.ok) },
    { id: 'net', title: 'ネットワークをつなぐ', text: '「ネットワーク」でルーターをインターネット（光回線）につなぎ、スイッチや無線APで機器をつなぎます。ターミナルの ping でも確かめられます。', tab: 'net', done: !!a && !a.checks.some((c) => !c.ok && /ネット|インターネット|届く|PC/.test(c.label)) },
    { id: 'db', title: 'データベースにテーブルを作る', text: '「データベース」かターミナルで、事業の記録に使うテーブルを CREATE TABLE で作ります。DB サーバーも必要です。', tab: 'db', done: !!b && tablesFor(b.template, b.channel).every((t) => s.db.tables.some((x) => x.name === t)) },
    { id: 'week', title: '1週間進める', text: '上の「▶ 1週間進める」で時間を進め、売上と費用を見ます。', tab: 'dash', done: s.history.length > 0 },
    { id: 'profit', title: '黒字にする', text: '「事業」で足かせ（ボトルネック）を見て、値段・広告・設備・人を調整します。', tab: 'biz', done: s.history.some((h) => h.profit > 0) },
  ];
}
