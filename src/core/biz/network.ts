// ============================================================
// ネットワーク — 置いた機器とケーブルから、つながり方・IPアドレス・到達性を調べる
//   ・機器（PC・レジ・サーバー・ルーター・スイッチ・ファイアウォール・無線AP）がノード
//   ・ケーブル／回線（Link）が辺。無線APがつながっていれば、同じ拠点の PC・レジ・カメラなどは無線でつながる
//   ・インターネットから中に入る通信は、通り道のルーター・ファイアウォールで
//     そのポートを開けていないと通れない（ポート転送・パケットフィルタリング）
//   ・中から外へ出る通信（PC がWebを見る、レジがカード会社に問い合わせる）は通れる（NAT）
// ============================================================
import { itemDef, linkDef, type NetRole } from './catalog';
import type { BizState, Link, LinkKind, Placed, Site } from './types';

export const INTERNET = 'internet';

export interface NetNode {
  id: string;
  role: NetRole | 'internet';
  siteId: string | null;
  item: Placed | null;
  ip: string;
  publicIp?: string;
}

/** 拠点の番号（1から）。IP アドレスの3つ目の数字にする：192.168.<番号>.x */
const siteIndex = (s: BizState, siteId: string) => s.sites.findIndex((x) => x.id === siteId) + 1;

export function netNodes(s: BizState): NetNode[] {
  const out: NetNode[] = [{ id: INTERNET, role: 'internet', siteId: null, item: null, ip: '—' }];
  let pub = 10;
  for (const site of s.sites) {
    const k = siteIndex(s, site.id);
    let host = 10;
    for (const it of site.items) {
      const d = itemDef(it.type);
      if (!d.net) continue;
      // ルーターは「その拠点の出入口（デフォルトゲートウェイ）」なので .1 をもらう
      const ip = d.net === 'router' ? `192.168.${k}.1` : `192.168.${k}.${host++}`;
      const node: NetNode = { id: it.id, role: d.net, siteId: site.id, item: it, ip };
      if (d.net === 'router' && s.links.some((l) => isWan(l.kind) && (l.a === it.id || l.b === it.id))) node.publicIp = `203.0.113.${pub++}`;
      out.push(node);
    }
  }
  return out;
}

export const isWan = (k: LinkKind) => k === 'fiber' || k === 'dedicated';

export function findItem(s: BizState, id: string): { site: Site; item: Placed } | null {
  for (const site of s.sites) {
    const item = site.items.find((i) => i.id === id);
    if (item) return { site, item };
  }
  return null;
}

const roleOf = (s: BizState, id: string): NetRole | 'internet' | null => {
  if (id === INTERNET) return 'internet';
  const f = findItem(s, id);
  return f ? itemDef(f.item.type).net ?? null : null;
};

/** その機器につながっているケーブルの数 */
export const degree = (s: BizState, id: string) => s.links.filter((l) => l.a === id || l.b === id).length;

/** ケーブルをつないでよいか。だめなら理由を返す */
export function validateLink(s: BizState, a: string, b: string, kind: LinkKind): string | null {
  if (a === b) return '同じ機器どうしはつなげません。';
  const ra = roleOf(s, a);
  const rb = roleOf(s, b);
  if (!ra || !rb) return 'その名前の機器がありません。';
  if (s.links.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return 'すでにつながっています。';
  for (const [id, r] of [
    [a, ra],
    [b, rb],
  ] as const) {
    if (r === 'internet') continue;
    const f = findItem(s, id)!;
    const max = itemDef(f.item.type).maxPorts ?? 0;
    if (degree(s, id) >= max) return `${id} のポート（差し込み口）がいっぱいです（${max}口）。`;
  }
  if (isWan(kind)) {
    const router = ra === 'internet' ? b : rb === 'internet' ? a : null;
    if (!router || roleOf(s, router) !== 'router') return 'インターネット回線は「ルーター」と「internet」の間に引きます。';
    if (s.links.some((l) => isWan(l.kind) && (l.a === router || l.b === router))) return 'このルーターにはもう回線があります。';
    return null;
  }
  if (ra === 'internet' || rb === 'internet') return 'インターネットには、ルーターから光回線か専用線でつなぎます。';
  const sa = findItem(s, a)!.site.id;
  const sb = findItem(s, b)!.site.id;
  if (kind === 'vpn') {
    if (ra !== 'router' || rb !== 'router') return 'VPN はルーターどうしをつなぎます。';
    if (sa === sb) return 'VPN は別の拠点どうしをつなぎます（同じ拠点なら LAN ケーブルで）。';
    return null;
  }
  if (sa !== sb) return 'LAN ケーブルは同じ拠点の中だけです。別の拠点とは VPN でつなぎます。';
  return null;
}

/** 辺（つながり）と、その速さ（Mbps） */
interface Edge {
  to: string;
  mbps: number;
  kind: LinkKind | 'wifi';
}

function hasWan(s: BizState, router: string) {
  return s.links.some((l) => isWan(l.kind) && (l.a === router || l.b === router));
}

function wanMbps(s: BizState, router: string) {
  const l = s.links.find((x) => isWan(x.kind) && (x.a === router || x.b === router));
  return l ? linkDef(l.kind).mbps : 0;
}

export function graph(s: BizState, down: Set<string> = new Set()): Map<string, Edge[]> {
  const g = new Map<string, Edge[]>();
  const add = (a: string, b: string, mbps: number, kind: Edge['kind']) => {
    if (down.has(a) || down.has(b)) return;
    if (!g.has(a)) g.set(a, []);
    if (!g.has(b)) g.set(b, []);
    g.get(a)!.push({ to: b, mbps, kind });
    g.get(b)!.push({ to: a, mbps, kind });
  };
  for (const l of s.links) {
    if (l.kind === 'vpn') {
      // VPN はインターネットの上を通るので、両方のルーターに回線がないと使えない
      if (!hasWan(s, l.a) || !hasWan(s, l.b)) continue;
      add(l.a, l.b, Math.min(wanMbps(s, l.a), wanMbps(s, l.b)), 'vpn');
    } else add(l.a, l.b, linkDef(l.kind).mbps, l.kind);
  }
  // 無線：ケーブルでつながったアクセスポイントがあれば、同じ拠点のケーブルなしの PC・レジは無線でつながる
  for (const site of s.sites) {
    const ap = site.items.find((i) => i.type === 'ap' && degree(s, i.id) > 0 && !down.has(i.id));
    if (!ap) continue;
    for (const it of site.items) {
      const r = itemDef(it.type).net;
      if ((r === 'pc' || r === 'pos' || r === 'device') && degree(s, it.id) === 0) add(ap.id, it.id, 300, 'wifi');
    }
  }
  return g;
}

/** 幅優先探索（BFS）で、いちばん少ない段数の通り道を探す */
export function findPath(s: BizState, from: string, to: string, down?: Set<string>): string[] | null {
  const g = graph(s, down);
  if (from === to) return [from];
  const prev = new Map<string, string>([[from, '']]);
  const q = [from];
  while (q.length) {
    const cur = q.shift()!;
    for (const e of g.get(cur) ?? []) {
      if (prev.has(e.to)) continue;
      prev.set(e.to, cur);
      if (e.to === to) {
        const path = [to];
        let p = cur;
        while (p) {
          path.unshift(p);
          p = prev.get(p)!;
        }
        return path;
      }
      q.push(e.to);
    }
  }
  return null;
}

/** 通り道の中で一番遅いところの速さ（ボトルネック） */
export function pathMbps(s: BizState, path: string[]): number {
  const g = graph(s);
  let min = Infinity;
  for (let i = 0; i + 1 < path.length; i++) {
    const e = (g.get(path[i]) ?? []).filter((x) => x.to === path[i + 1]);
    min = Math.min(min, Math.max(0, ...e.map((x) => x.mbps)));
  }
  return min === Infinity ? 0 : min;
}

/** 往復の遅延（ミリ秒）のめやす：LAN 0.2ms、無線 2ms、インターネット回線 5ms、VPN 12ms */
export function pathLatency(s: BizState, path: string[]): number {
  const g = graph(s);
  let ms = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const e = (g.get(path[i]) ?? []).find((x) => x.to === path[i + 1]);
    ms += e?.kind === 'vpn' ? 12 : e?.kind === 'wifi' ? 2 : e && isWan(e.kind as LinkKind) ? 5 : 0.2;
  }
  return ms * 2;
}

/** 外（インターネット）から、その機器のそのポートに入れるか */
export function inbound(s: BizState, node: string, port: number, down?: Set<string>): { ok: boolean; path: string[] | null; blockedAt?: string; firewall: boolean } {
  const path = findPath(s, INTERNET, node, down);
  if (!path) return { ok: false, path: null, firewall: false };
  let firewall = false;
  for (const id of path.slice(1, -1)) {
    const f = findItem(s, id);
    if (!f) continue;
    const r = itemDef(f.item.type).net;
    if (r === 'router' || r === 'firewall') {
      if (r === 'firewall') firewall = true;
      if (!(f.item.ports ?? []).includes(port)) return { ok: false, path, blockedAt: id, firewall };
    }
  }
  return { ok: true, path, firewall };
}

/** 中から外（インターネット）へ出られるか */
export const outbound = (s: BizState, node: string, down?: Set<string>) => !!findPath(s, node, INTERNET, down);

export function serversByRole(s: BizState, role: 'web' | 'db') {
  return s.sites.flatMap((site) => site.items.filter((i) => itemDef(i.type).server && (i.role ?? 'none') === role).map((item) => ({ site, item })));
}

/** 外から入れてしまう危ないポート（SSH・データベース） */
export function exposures(s: BizState): { node: string; port: number; firewall: boolean }[] {
  const out: { node: string; port: number; firewall: boolean }[] = [];
  for (const site of s.sites)
    for (const it of site.items) {
      if (!itemDef(it.type).server) continue;
      for (const port of [22, 3306]) {
        const r = inbound(s, it.id, port);
        if (r.ok) out.push({ node: it.id, port, firewall: r.firewall });
      }
    }
  return out;
}

export const linkLabel = (l: Link) => `${l.a} ⇔ ${l.b}（${linkDef(l.kind).name}）`;
