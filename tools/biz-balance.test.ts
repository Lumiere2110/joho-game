// 経営サンドボックスのバランス確認（npx vitest run tools/biz-balance --silent=false）
// 典型的な始め方で、何週で黒字になるか・お金がどう動くかを表示する
import { newBizGame, reduceBiz, type BizAction } from '../src/core/biz/game';
import { analyze } from '../src/core/biz/model';
import { SIZES } from '../src/core/biz/catalog';
import type { BizState, ItemType } from '../src/core/biz/types';

const play = (s: BizState, acts: BizAction[]) => acts.reduce(reduceBiz, s);
function placeAll(s: BizState, items: ItemType[]) {
  const site = s.sites.at(-1)!;
  const w = SIZES[site.size].w;
  items.forEach((item, i) => (s = reduceBiz(s, { type: 'place', siteId: site.id, item, x: i % w, y: Math.floor(i / w) })));
  return s;
}
function hire(s: BizState, n: number, to: string, title?: string) {
  for (let i = 0; i < n; i++) {
    const c = s.candidates.find((x) => !title || x.title === title) ?? s.candidates[0];
    s = play(s, [{ type: 'hire', id: c.id }, { type: 'assign', id: c.id, to }]);
    if (!s.candidates.length) s = reduceBiz({ ...s, candidates: [] }, { type: 'nextWeek' });
  }
  return s;
}
function run(name: string, s: BizState, weeks = 26) {
  const rows: string[] = [];
  for (let i = 0; i < weeks; i++) {
    s = reduceBiz(s, { type: 'nextWeek' });
    const h = s.history.at(-1)!;
    if (i % 4 === 3) rows.push(`w${h.week}: 売上${Math.round(h.revenue)} 利益${Math.round(h.profit)} 資金${Math.round(s.money)} 満足${Math.round(h.satisfaction)} 評判${Math.round(s.reputation)}`);
  }
  console.log(`== ${name} (開始時の資金 ${1000}) ==\n` + rows.join('\n') + `\n  ${s.businesses.map((b) => `${b.name}: ${JSON.stringify(analyze(s, b).bottleneck)} 品質${Math.round(b.quality)} 認知${Math.round(b.awareness * 100)}% 契約${Math.round(b.customers)}`).concat(s.competitors.map((c) => `競合 ${c.name}（${c.strategy}）シェア${Math.round(c.share * 100)}% 資金${Math.round(c.cash)}`)).join('\n  ')}`);
  return s;
}

describe('バランス', () => {
  it('カフェ（郊外・中）', () => {
    let s = newBizGame(11);
    s = play(s, [{ type: 'rentSite', kind: 'store', location: 'suburb', size: 'M', name: 'カフェ' }]);
    s = placeAll(s, ['kitchen', 'table', 'table', 'table', 'table', 'table', 'table', 'register', 'router', 'ap', 'plant']);
    s = play(s, [
      { type: 'link', a: 'rt1', b: 'internet', kind: 'fiber' },
      { type: 'link', a: 'ap1', b: 'rt1', kind: 'lan' },
      { type: 'createBusiness', name: 'カフェ', product: 'コーヒー', template: 'cafe', channel: 'store', price: 600, unitCost: 180, marketing: 2, siteId: s.sites[0].id },
    ]);
    s = hire(s, 2, s.businesses[0].id, '店舗スタッフ');
    s = run('カフェ', s);
    expect(s.gameOver).toBe(false);
  });

  it('雑貨店（駅前・小）', () => {
    let s = newBizGame(12);
    s = play(s, [{ type: 'rentSite', kind: 'store', location: 'station', size: 'S', name: '雑貨' }]);
    s = placeAll(s, ['shelf', 'shelf', 'shelf', 'shelf', 'shelf', 'shelf', 'shelf', 'shelf', 'register', 'register', 'router', 'ap']);
    s = play(s, [
      { type: 'link', a: 'rt1', b: 'internet', kind: 'fiber' },
      { type: 'link', a: 'ap1', b: 'rt1', kind: 'lan' },
      { type: 'createBusiness', name: '雑貨店', product: '雑貨', template: 'retail', channel: 'store', price: 2500, unitCost: 1250, marketing: 3, siteId: s.sites[0].id },
    ]);
    s = hire(s, 2, s.businesses[0].id, '店舗スタッフ');
    run('雑貨店', s);
  });

  it('受託開発（郊外オフィス）', () => {
    let s = newBizGame(13);
    s = play(s, [{ type: 'rentSite', kind: 'office', location: 'suburb', size: 'S', name: '本社' }]);
    s = placeAll(s, ['desk', 'desk', 'desk', 'pc', 'pc', 'pc', 'router', 'ap', 'coffee', 'plant']);
    s = play(s, [
      { type: 'link', a: 'rt1', b: 'internet', kind: 'fiber' },
      { type: 'link', a: 'ap1', b: 'rt1', kind: 'lan' },
      { type: 'createBusiness', name: '受託', product: '開発', template: 'contract', channel: 'service', price: 20, unitCost: 0, marketing: 2, siteId: null },
    ]);
    s = hire(s, 3, s.businesses[0].id, 'エンジニア');
    s = run('受託開発', s);
  });

  it('SaaS（郊外オフィス・サーバー2台）', () => {
    let s = newBizGame(14);
    s = play(s, [{ type: 'rentSite', kind: 'office', location: 'suburb', size: 'M', name: '本社' }]);
    s = placeAll(s, ['desk', 'desk', 'pc', 'pc', 'router', 'firewall', 'switch', 'rack', 'srvS', 'srvS', 'ap']);
    s = play(s, [
      { type: 'link', a: 'rt1', b: 'internet', kind: 'fiber' },
      { type: 'link', a: 'rt1', b: 'fw1', kind: 'lan' },
      { type: 'link', a: 'fw1', b: 'sw1', kind: 'lan' },
      { type: 'link', a: 'sw1', b: 'srv1', kind: 'lan' },
      { type: 'link', a: 'sw1', b: 'srv2', kind: 'lan' },
      { type: 'link', a: 'sw1', b: 'ap1', kind: 'lan' },
      { type: 'setRole', id: 'srv1', role: 'web' },
      { type: 'setRole', id: 'srv2', role: 'db' },
      { type: 'setPort', id: 'rt1', port: 443, open: true },
      { type: 'setPort', id: 'fw1', port: 443, open: true },
      { type: 'sql', sql: 'CREATE TABLE users (id INT PRIMARY KEY, email TEXT, plan TEXT, since INT);' },
      { type: 'createBusiness', name: 'SaaS', product: 'クラウド', template: 'saas', channel: 'online', price: 3000, unitCost: 300, marketing: 8, siteId: null },
    ]);
    s = hire(s, 2, s.businesses[0].id, 'エンジニア');
    s = run('SaaS', s, 40);
  });
});
