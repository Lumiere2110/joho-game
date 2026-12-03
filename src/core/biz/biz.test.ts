// 経営サンドボックス：ボットが会社を作って動かし、経営と技術がつながっているかを確かめる
import { newBizGame, reduceBiz, type BizAction } from './game';
import { analyze } from './model';
import { findPath, inbound, validateLink } from './network';
import { runCommand } from './terminal';
import type { BizState } from './types';

function play(s: BizState, acts: BizAction[]) {
  for (const a of acts) s = reduceBiz(s, a);
  return s;
}
const site = (s: BizState, i = -1) => s.sites.at(i)!;

/** 店舗型：駅前のカフェ */
function cafe(seed = 1) {
  let s = newBizGame(seed, 'テスト株式会社', '社長');
  s.money = 5000;
  s = play(s, [{ type: 'rentSite', kind: 'store', location: 'suburb', size: 'M', name: 'カフェ1号店' }]);
  const id = site(s).id;
  const put = (item: Parameters<typeof reduceBiz>[1] & { type: 'place' }) => (s = reduceBiz(s, item));
  put({ type: 'place', siteId: id, item: 'kitchen', x: 0, y: 0 });
  for (let i = 0; i < 6; i++) put({ type: 'place', siteId: id, item: 'table', x: i, y: 2 });
  put({ type: 'place', siteId: id, item: 'register', x: 0, y: 4 });
  put({ type: 'place', siteId: id, item: 'register', x: 1, y: 4 });
  s = play(s, [{ type: 'createBusiness', name: 'ひだまりカフェ', product: 'コーヒー', template: 'cafe', channel: 'store', price: 600, unitCost: 180, marketing: 3, siteId: id }]);
  const b = s.businesses[0].id;
  for (const c of s.candidates.slice(0, 3)) s = play(s, [{ type: 'hire', id: c.id }, { type: 'assign', id: c.id, to: b }]);
  return s;
}

describe('拠点と設備', () => {
  it('置ける場所・お金を確かめる', () => {
    let s = newBizGame(1);
    s = reduceBiz(s, { type: 'rentSite', kind: 'store', location: 'station', size: 'S', name: '' });
    const id = site(s).id;
    const before = s.money;
    s = reduceBiz(s, { type: 'place', siteId: id, item: 'srvS', x: 0, y: 0 }); // 店舗にサーバーは置けない
    expect(site(s).items.length).toBe(0);
    s = reduceBiz(s, { type: 'place', siteId: id, item: 'register', x: 0, y: 0 });
    s = reduceBiz(s, { type: 'place', siteId: id, item: 'shelf', x: 0, y: 0 }); // 同じマスには置けない
    expect(site(s).items.map((i) => i.id)).toEqual(['pos1']);
    expect(s.money).toBe(before - 30);
  });
});

describe('ネットワーク', () => {
  it('ケーブルのつなぎ方の決まり・経路・ポート', () => {
    let s = newBizGame(1);
    s.money = 9999;
    s = play(s, [{ type: 'rentSite', kind: 'office', location: 'suburb', size: 'S', name: 'HQ' }]);
    const id = site(s).id;
    for (const [i, item] of (['router', 'firewall', 'switch', 'rack', 'srvS', 'pc'] as const).entries()) s = reduceBiz(s, { type: 'place', siteId: id, item, x: i, y: 0 });
    expect(validateLink(s, 'sw1', 'internet', 'lan')).toContain('ルーター');
    expect(validateLink(s, 'rt1', 'internet', 'fiber')).toBeNull();
    s = play(s, [
      { type: 'link', a: 'rt1', b: 'internet', kind: 'fiber' },
      { type: 'link', a: 'rt1', b: 'fw1', kind: 'lan' },
      { type: 'link', a: 'fw1', b: 'sw1', kind: 'lan' },
      { type: 'link', a: 'sw1', b: 'srv1', kind: 'lan' },
      { type: 'link', a: 'pc1', b: 'sw1', kind: 'lan' },
    ]);
    expect(findPath(s, 'pc1', 'internet')).toEqual(['pc1', 'sw1', 'fw1', 'rt1', 'internet']);
    expect(validateLink(s, 'pc1', 'fw1', 'lan')).toContain('ポート'); // PC は1口
    // 外から入るには、ルーターとファイアウォールの両方で開ける必要がある
    expect(inbound(s, 'srv1', 443).blockedAt).toBe('rt1');
    s = play(s, [{ type: 'setPort', id: 'rt1', port: 443, open: true }]);
    expect(inbound(s, 'srv1', 443).blockedAt).toBe('fw1');
    s = play(s, [{ type: 'setPort', id: 'fw1', port: 443, open: true }]);
    expect(inbound(s, 'srv1', 443)).toMatchObject({ ok: true, firewall: true });
    expect(inbound(s, 'srv1', 3306).ok).toBe(false);
    // ターミナルからも同じ操作ができる
    expect(runCommand(s, 'ping pc1 internet').lines[0].kind).toBe('ok');
    expect(runCommand(s, 'ping srv1 nothing').lines[0].kind).toBe('err');
    expect(runCommand(s, 'open rt1 3306').actions).toEqual([{ type: 'setPort', id: 'rt1', port: 3306, open: true }]);
  });
});

describe('経営と技術', () => {
  it('カフェを開くと売上が立ち、レジがネットにつながるとキャッシュレスのお客さんが増える', () => {
    let s = cafe();
    const b = s.businesses[0];
    const offline = analyze(s, b);
    expect(offline.checks.find((c) => c.label === 'レジ')!.ok).toBe(true);
    // ルーター＋光回線＋無線AP でレジをつなぐ
    const id = site(s).id;
    s = play(s, [
      { type: 'place', siteId: id, item: 'router', x: 7, y: 0 },
      { type: 'place', siteId: id, item: 'ap', x: 7, y: 1 },
      { type: 'link', a: 'rt1', b: 'internet', kind: 'fiber' },
      { type: 'link', a: 'ap1', b: 'rt1', kind: 'lan' },
    ]);
    const online = analyze(s, s.businesses[0]);
    expect(online.demand).toBeGreaterThan(offline.demand * 1.5);
    for (let i = 0; i < 12; i++) s = reduceBiz(s, { type: 'nextWeek' });
    const last = s.history.at(-1)!;
    expect(last.revenue).toBeGreaterThan(20);
    expect(s.achievements).toContain('net');
  });

  it('ネット通販：サーバー・回線・テーブルがそろうと動き、索引がないと遅くなる', () => {
    let s = newBizGame(3);
    s.money = 9999;
    s = play(s, [{ type: 'rentSite', kind: 'office', location: 'suburb', size: 'M', name: '本社' }]);
    const id = site(s).id;
    for (const [i, item] of (['router', 'firewall', 'switch', 'rack', 'srvS', 'srvS', 'aircon', 'desk', 'desk', 'pc', 'pc', 'ap'] as const).entries()) s = reduceBiz(s, { type: 'place', siteId: id, item, x: i % 8, y: Math.floor(i / 8) });
    s = play(s, [
      { type: 'createBusiness', name: 'ミドリ商店', product: '雑貨', template: 'ec', channel: 'online', price: 4000, unitCost: 2400, marketing: 10, siteId: null },
    ]);
    const b = () => s.businesses[0];
    expect(analyze(s, b()).capacity).toBe(0);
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
      { type: 'sql', sql: 'CREATE TABLE products (id INT PRIMARY KEY, name TEXT, category TEXT, price INT);' },
      { type: 'sql', sql: 'CREATE TABLE orders (id INT PRIMARY KEY, day INT, product_id INT, amount INT);' },
    ]);
    for (const c of s.candidates.slice(0, 2)) s = play(s, [{ type: 'hire', id: c.id }, { type: 'assign', id: c.id, to: b().id }]);
    const a1 = analyze(s, b());
    expect(a1.checks.filter((c) => !c.warn).every((c) => c.ok)).toBe(true);
    expect(a1.sales).toBeGreaterThan(0);
    // 商品が20万件に増えると、索引なしでは毎回全件を読んで遅くなる
    s = play(s, [{ type: 'updateBusiness', id: b().id, patch: { catalog: 200000, marketing: 40 } }]);
    for (let i = 0; i < 10; i++) s = reduceBiz(s, { type: 'nextWeek' });
    const slow = analyze(s, b());
    s = play(s, [{ type: 'sql', sql: 'CREATE INDEX idx_category ON products (category);' }]);
    const fast = analyze(s, b());
    console.log('slow', slow.response, slow.rho, slow.requestsPeak, slow.sales, 'fast', fast.response, fast.rho, fast.sales, s.history.map((h) => Math.round(h.revenue) + '/' + Math.round(h.profit)).join(' '));
    expect(slow.dbRead!.indexed).toBe(false);
    expect(fast.response!).toBeLessThan(slow.response!);
    expect(fast.sales).toBeGreaterThan(slow.sales);
    // 注文がデータベースに記録されている
    expect(s.db.tables.find((t) => t.name === 'orders')!.total).toBeGreaterThan(0);
    expect(runCommand(s, 'SELECT COUNT(*) FROM orders').lines[0].kind).toBe('table');
  });

  it('社員の満足度：給料が相場より低いと下がり、居心地の良い職場で上がる', () => {
    let s = cafe();
    const e = s.employees[0];
    s = play(s, [{ type: 'setSalary', id: e.id, salary: 3 }]);
    for (let i = 0; i < 6; i++) s = reduceBiz(s, { type: 'nextWeek' });
    const low = s.employees.find((x) => x.id === e.id);
    // 給料が低すぎると、満足度が下がって辞めてしまうこともある
    expect(!low || low.satisfaction < 50).toBe(true);
  });

  it('同じシード・同じ操作なら同じ結果（reducer が純粋）', () => {
    const run = () => {
      let s = cafe(7);
      for (let i = 0; i < 8; i++) s = reduceBiz(s, { type: 'nextWeek' });
      return s;
    };
    expect(run()).toEqual(run());
  });

  it('ターミナルの SQL：書き換える文は Action になり、読むだけの文はならない', () => {
    const s = newBizGame(1);
    expect(runCommand(s, 'CREATE TABLE sales (day INT, product TEXT, qty INT, amount INT);').actions[0]).toMatchObject({ type: 'sql' });
    expect(runCommand(s, 'SHOW TABLES').actions).toEqual([]);
    expect(runCommand(s, 'next 3').actions.length).toBe(3);
    expect(runCommand(s, 'unknown').lines[0].kind).toBe('err');
  });
});
