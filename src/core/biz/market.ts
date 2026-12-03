// ============================================================
// 市場 — 競合他社と仕入先
//   ・同じ種類の事業をしている会社とは、お客さんを取り合う（店舗は同じ立地＝商圏の店だけ）。
//     お客さんの約4割は「どの店にするか」を比べて選ぶ、と考える。
//     比べるときの魅力 ＝ 値段の安さ × 品質 × 知られているか × IT の便利さ
//   ・競合は毎週、作戦（安さ／品質／相手に合わせる）に沿って値段や品質を変える。
//     お客さんが取れずにお金が尽きると撤退する。こちらが買収することもできる。
//   ・仕入先で原価・品質・欠品のしやすさが変わる。電子発注（EDI）＋売上データで原価が下がる。
// 乱数は呼び出し側から渡された Rng だけを使う。
// ============================================================
import type { Rng } from '../rng';
import { RIVAL_NAMES, defaultSupplier, rulesFor, supplierById, supplierCategory, type SupplierDef } from './catalog';
import type { BizState, Business, Competitor, Incident, RivalStrategy, TemplateId } from './types';

/** お客さんのうち、店（会社）を比べて選ぶ人の割合 */
export const CONTESTED = 0.4;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** 比べられたときの魅力（大きいほど選ばれる）。tech は 0〜1 */
export function appeal(price: number, refPrice: number, quality: number, awareness: number, tech: number) {
  const pf = clamp(Math.pow(refPrice / Math.max(1, price), 1.5), 0.05, 3);
  return pf * (0.6 + quality / 125) * (0.3 + awareness) * (0.6 + 0.4 * clamp(tech, 0, 1));
}

/** その事業と同じ市場にいる競合 */
export function rivalsOf(s: BizState, b: Business): Competitor[] {
  if (b.template === 'custom') return []; // 自由な事業はまだだれもやっていない（ブルーオーシャン）
  const loc = b.channel === 'store' ? s.sites.find((x) => x.id === b.siteId)?.location ?? null : null;
  return s.competitors.filter((c) => c.template === b.template && (b.channel !== 'store' || c.location === loc));
}

export const rivalAppeal = (c: Competitor) => (c.down ? 0 : appeal(c.price, rulesFor(c.template, 'store').refPrice, c.quality, c.awareness, c.tech / 100));

export interface Competition {
  factor: number; // 需要にかける倍率（競合がいなければ 1）
  share: number; // 比べて選ぶお客さんのうち、こちらが取れる割合
  rivals: { id: string; name: string; share: number }[];
}

/** 競合がいるとき、需要がどれだけ減るか。tech はこちらの IT の便利さ 0〜1 */
export function competition(s: BizState, b: Business, tech: number): Competition {
  const rivals = rivalsOf(s, b);
  if (!rivals.length) return { factor: 1, share: 1, rivals: [] };
  const t = rulesFor(b.template, b.channel);
  const mine = appeal(b.price, t.refPrice, b.quality, b.awareness, tech);
  const total = mine + rivals.reduce((a, c) => a + rivalAppeal(c), 0);
  const share = total > 0 ? mine / total : 0;
  return {
    factor: 1 - CONTESTED * (1 - share),
    share,
    rivals: rivals.map((c) => ({ id: c.id, name: c.name, share: total > 0 ? rivalAppeal(c) / total : 0 })),
  };
}

/** 買収にかかるお金（手元のお金＋ブランド・品質・技術の価値） */
export const rivalValue = (c: Competitor) => Math.round(Math.max(80, c.cash + c.awareness * 500 + c.quality * 4 + c.tech * 2));

// ------------------------------------------------------------
// 仕入先
// ------------------------------------------------------------
/** 事業が使っている仕入先（使わない事業は null） */
export function supplierOf(b: Business): SupplierDef | null {
  const cat = supplierCategory(b.template, b.channel);
  if (!cat) return null;
  const sup = supplierById(b.supplierId);
  return sup && sup.category === cat ? sup : supplierById(defaultSupplier(cat))!;
}

/** 1週間に欠品する確率。EDI と売上データがそろうと自動発注で発注漏れが減り、半分になる */
export const shortageChance = (sup: SupplierDef, recorded: boolean) => (1 - sup.reliability) * (sup.edi && recorded ? 0.5 : 1);

// ------------------------------------------------------------
// 競合の1週間（sim.ts から呼ぶ）
// ------------------------------------------------------------
/** 市場の大きさのめやす（シェアが3割から1割ずれると、1週間のもうけが この値×0.15 万円ずれる） */
const MARKET_SCALE: Record<Exclude<TemplateId, 'custom'>, number> = { cafe: 25, retail: 30, ec: 40, saas: 50, contract: 30 };

/** 今週システム障害を起こす競合を決める（ネットの事業だけ。IT の力が弱いほど起きやすい） */
export function rivalOutages(s: BizState, rng: Rng, incidents: Incident[]) {
  for (const c of s.competitors) {
    const online = c.template === 'ec' || c.template === 'saas';
    c.down = online && rng.chance(((100 - c.tech) / 100) * 0.06);
    if (c.down) incidents.push({ week: s.week, kind: 'market', title: `競合「${c.name}」でシステム障害`, detail: 'サイトが止まり、比べて選ぶお客さんが今週はこちらに流れてくる。止まらない仕組みは信頼につながる。' });
  }
}

/** 競合が作戦に沿って動き、もうけ・撤退を決める */
export function updateRivals(s: BizState, mine: Map<string, number>, incidents: Incident[]) {
  for (const c of [...s.competitors]) {
    const t = rulesFor(c.template, 'store');
    const same = s.businesses.filter((b) => b.active && rivalsOf(s, b).includes(c));
    const playerPrice = same.length ? same[0].price : t.refPrice;
    // ---- 作戦 ----
    let target = t.refPrice;
    let ad = 0.3;
    if (c.strategy === 'low') target = Math.max(t.refPrice * 0.6, playerPrice * 0.9);
    else if (c.strategy === 'premium') {
      target = t.refPrice * 1.25;
      c.quality += (90 - c.quality) * 0.03;
    } else {
      target = playerPrice;
      ad = 0.5;
    }
    c.price = Math.round((c.price + (target - c.price) * 0.3) * 10) / 10;
    c.awareness = clamp(c.awareness + (ad - c.awareness) * 0.05, 0, 1);
    c.tech = clamp(c.tech + (c.strategy === 'low' ? 0.2 : 0.5), 0, 100);
    // ---- 取り合い ----
    // こちらがいない市場では、「そのほかの店」（魅力1つ分）と取り合うと考える
    const others = s.competitors.filter((x) => x.template === c.template && x.location === c.location);
    const pool = others.reduce((a, x) => a + rivalAppeal(x), 0) + (same.length ? same.reduce((a, b) => a + (mine.get(b.id) ?? 0), 0) : appeal(t.refPrice, t.refPrice, 40, 0.3, 0.5));
    c.share = pool > 0 ? rivalAppeal(c) / pool : 0;
    // シェアが約3割あればトントン。少ないと赤字が続く
    c.cash += (c.share - 0.3) * MARKET_SCALE[c.template as Exclude<TemplateId, 'custom'>] * 1.5 - (ad > 0.4 ? 1 : 0);
    if (c.cash < 0) {
      s.competitors = s.competitors.filter((x) => x !== c);
      incidents.push({ week: s.week, kind: 'market', title: `競合「${c.name}」が撤退した`, detail: `お客さんが集まらず、お金が尽きた（シェア ${Math.round(c.share * 100)}%）。${same.length ? '競争に勝った！比べて選ぶお客さんがこちらに来るようになる。' : ''}` });
    }
  }
}

/** うまくいっている事業には、まねをする会社が出てくる */
export function maybeEnter(s: BizState, rng: Rng, incidents: Incident[], profitOf: Map<string, number>) {
  for (const b of s.businesses) {
    if (!b.active || b.template === 'custom' || s.week - b.startWeek < 8) continue;
    if ((profitOf.get(b.id) ?? 0) <= 0 || rivalsOf(s, b).length >= 2 || !rng.chance(0.06)) continue;
    const used = new Set(s.competitors.map((c) => c.name));
    const names = RIVAL_NAMES[b.template as Exclude<TemplateId, 'custom'>].filter((n) => !used.has(n));
    if (!names.length) continue;
    const t = rulesFor(b.template, b.channel);
    const strategy = rng.pick<RivalStrategy>(['low', 'premium', 'balanced']);
    const c: Competitor = {
      id: `c${s.nextId++}`,
      name: rng.pick(names),
      template: b.template,
      location: b.channel === 'store' ? s.sites.find((x) => x.id === b.siteId)?.location ?? null : null,
      strategy,
      price: Math.round(t.refPrice * (strategy === 'low' ? 0.85 : strategy === 'premium' ? 1.2 : 1)),
      quality: rng.int(30, 60),
      awareness: rng.range(0.15, 0.35),
      tech: rng.int(20, 70),
      cash: rng.int(150, 400),
      share: 0,
      down: false,
      since: s.week,
    };
    s.competitors.push(c);
    incidents.push({ week: s.week, kind: 'market', title: `競合「${c.name}」が参入してきた`, detail: `「${b.name}」がもうかっているのを見て、同じ市場に入ってきた。作戦は「${strategy === 'low' ? '安さで勝負' : strategy === 'premium' ? '品質で勝負' : '相手に合わせる'}」。値段・品質・広告・IT の便利さで選ばれる店にしよう。` });
  }
}
