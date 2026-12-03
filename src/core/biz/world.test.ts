// 世界のもの（競合他社・仕入先・新しい設備・エンティティ）のテスト
import { findEntity, entities } from './entities';
import { newBizGame, reduceBiz, type BizAction } from './game';
import { CONTESTED, competition, rivalValue } from './market';
import { analyze } from './model';
import { migrateBiz } from './save';
import { backedUp, monitoring } from './sim';
import { runCommand } from './terminal';
import type { BizState, Competitor } from './types';

function play(s: BizState, acts: BizAction[]) {
  for (const a of acts) s = reduceBiz(s, a);
  return s;
}

/** 郊外の雑貨店（レジはネットにつなぐ） */
function shop() {
  let s = newBizGame(3, 'テスト', '社長');
  s.money = 9000;
  s = play(s, [{ type: 'rentSite', kind: 'store', location: 'suburb', size: 'M', name: '店' }]);
  const id = s.sites[0].id;
  const items = ['register', 'router', 'ap', ...Array(8).fill('shelf')] as const;
  items.forEach((item, i) => (s = reduceBiz(s, { type: 'place', siteId: id, item, x: i % 8, y: Math.floor(i / 8) })));
  s = play(s, [
    { type: 'link', a: 'rt1', b: 'internet', kind: 'fiber' },
    { type: 'link', a: 'ap1', b: 'rt1', kind: 'lan' },
    { type: 'createBusiness', name: '雑貨', product: '雑貨', template: 'retail', channel: 'store', price: 2500, unitCost: 1250, marketing: 2, siteId: id },
  ]);
  const b = s.businesses[0].id;
  for (const c of s.candidates.slice(0, 2)) s = play(s, [{ type: 'hire', id: c.id }, { type: 'assign', id: c.id, to: b }]);
  return s;
}

const rival = (patch: Partial<Competitor> = {}): Competitor => ({ id: 'c900', name: 'ライバル雑貨', template: 'retail', location: 'suburb', strategy: 'low', price: 2500, quality: 30, awareness: 0.05, tech: 50, cash: 300, share: 0, down: false, since: 1, ...patch });

describe('競合他社', () => {
  it('同じ商圏の競合にお客さんを取られ、強い競合ほど多く取られる', () => {
    const s = shop();
    const base = analyze(s, s.businesses[0]).demand;
    s.competitors.push(rival());
    const weak = analyze(s, s.businesses[0]);
    expect(weak.demand).toBeLessThan(base);
    expect(weak.demand).toBeGreaterThanOrEqual(Math.floor(base * (1 - CONTESTED)));
    s.competitors[0] = rival({ quality: 90, awareness: 0.9, price: 1800 });
    expect(analyze(s, s.businesses[0]).demand).toBeLessThan(weak.demand);
    // 別の立地の店とは取り合わない
    s.competitors[0] = rival({ location: 'station' });
    expect(competition(s, s.businesses[0], 1).factor).toBe(1);
  });

  it('買収すると競合がいなくなり、知名度を引き継ぐ', () => {
    let s = shop();
    s.competitors.push(rival({ awareness: 0.5 }));
    const price = rivalValue(s.competitors[0]);
    const before = { money: s.money, aw: s.businesses[0].awareness };
    s = reduceBiz(s, { type: 'acquire', id: 'c900' });
    expect(s.competitors.length).toBe(0);
    expect(s.money).toBeCloseTo(before.money - price);
    expect(s.businesses[0].awareness).toBeGreaterThan(before.aw);
  });

  it('もうかっている事業には競合が参入し、取れない競合は撤退する（決定的）', () => {
    let s = shop();
    s.money = 100000;
    for (let i = 0; i < 60; i++) s = reduceBiz(s, { type: 'nextWeek' });
    const again = (() => {
      let t = shop();
      t.money = 100000;
      for (let i = 0; i < 60; i++) t = reduceBiz(t, { type: 'nextWeek' });
      return t;
    })();
    expect(again.competitors).toEqual(s.competitors);
    expect(s.log.some((l) => l.text.includes('参入'))).toBe(true);
  });
});

describe('仕入先', () => {
  it('仕入先で原価と品質が変わり、EDI＋売上データで原価が下がる', () => {
    let s = shop();
    const std = analyze(s, s.businesses[0]).unitCost;
    s = reduceBiz(s, { type: 'setSupplier', id: s.businesses[0].id, supplierId: 'goods-import' });
    expect(s.businesses[0].supplierId).toBe('goods-import');
    expect(analyze(s, s.businesses[0]).unitCost).toBeLessThan(std);
    // 飲食の仕入先は物販の店には使えない
    s = reduceBiz(s, { type: 'setSupplier', id: s.businesses[0].id, supplierId: 'food-organic' });
    expect(s.businesses[0].supplierId).toBe('goods-import');
  });
});

describe('新しい設備', () => {
  it('NAS と監視サーバーは、つないで届いたときだけ効く', () => {
    let s = newBizGame(1);
    s.money = 9999;
    s = play(s, [{ type: 'rentSite', kind: 'office', location: 'suburb', size: 'S', name: 'HQ' }]);
    const id = s.sites[0].id;
    for (const [i, item] of (['switch', 'rack', 'srvS', 'nas', 'monitor'] as const).entries()) s = reduceBiz(s, { type: 'place', siteId: id, item, x: i, y: 0 });
    s = reduceBiz(s, { type: 'setRole', id: 'srv1', role: 'db' });
    expect(backedUp(s)).toBe(false);
    expect(monitoring(s)).toBe(false);
    s = play(s, [
      { type: 'link', a: 'srv1', b: 'sw1', kind: 'lan' },
      { type: 'link', a: 'nas1', b: 'sw1', kind: 'lan' },
      { type: 'link', a: 'mon1', b: 'sw1', kind: 'lan' },
    ]);
    expect(backedUp(s)).toBe(true);
    expect(monitoring(s)).toBe(true);
  });

  it('物販の店は、ネットにつないだ防犯カメラで棚卸ロスがなくなる', () => {
    let s = shop();
    const before = analyze(s, s.businesses[0]).unitCost;
    s = reduceBiz(s, { type: 'place', siteId: s.sites[0].id, item: 'camera', x: 0, y: 3 });
    expect(analyze(s, s.businesses[0]).unitCost).toBeCloseTo(before / 1.02);
  });
});

describe('エンティティ', () => {
  it('すべてのものを同じ形で見られ、関連がたどれる', () => {
    let s = shop();
    s.competitors.push(rival());
    s = reduceBiz(s, { type: 'sql', sql: 'CREATE TABLE sales (day INT, product TEXT, qty INT, amount INT);' });
    const all = entities(s);
    for (const k of ['company', 'site', 'item', 'link', 'business', 'employee', 'competitor', 'supplier', 'table']) expect(all.some((e) => e.kind === k)).toBe(true);
    // 関連の先はすべて存在する（internet 以外）
    const ids = new Set(all.map((e) => e.id));
    for (const e of all) for (const r of e.relations) if (r.id !== 'internet') expect(ids.has(r.id)).toBe(true);
    const b = findEntity(s, s.businesses[0].id)!;
    expect(b.relations.some((r) => r.id === 'c900')).toBe(true);
    expect(b.relations.some((r) => r.id === 'goods-wholesale')).toBe(true);
    expect(findEntity(s, 'sales')!.kind).toBe('table');
  });

  it('ターミナルの ls・inspect・supplier・acquire', () => {
    const s = shop();
    s.competitors.push(rival());
    expect(runCommand(s, 'ls item').lines[0].rows!.some((r) => r[0] === 'pos1')).toBe(true);
    expect(runCommand(s, 'inspect rt1').lines[1].rows!.some((r) => r[0] === 'IPアドレス')).toBe(true);
    expect(runCommand(s, `supplier ${s.businesses[0].id} goods-maker`).actions).toEqual([{ type: 'setSupplier', id: s.businesses[0].id, supplierId: 'goods-maker' }]);
    expect(runCommand(s, 'acquire c900').actions).toEqual([{ type: 'acquire', id: 'c900' }]);
    expect(runCommand(s, 'ls dragon').lines[0].kind).toBe('err');
  });
});

describe('セーブの移行', () => {
  it('v2 のセーブを v3 に直す', () => {
    const s = shop() as unknown as Record<string, unknown>;
    const old = structuredClone(s);
    old.version = 2;
    delete old.competitors;
    for (const b of old.businesses as Record<string, unknown>[]) delete b.supplierId;
    const m = migrateBiz(old as unknown as BizState)!;
    expect(m.version).toBe(3);
    expect(m.competitors).toEqual([]);
    expect(m.businesses[0].supplierId).toBe('goods-wholesale');
  });
});
