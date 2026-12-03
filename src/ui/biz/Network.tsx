// ネットワークの画面：機器をケーブル・回線でつなぎ、IPアドレス・経路・開けたポートを確かめる
import { useMemo, useState } from 'react';
import { LINKS, SITE_KINDS, itemDef, linkDef } from '../../core/biz/catalog';
import { analyze } from '../../core/biz/model';
import { INTERNET, exposures, findItem, findPath, graph, inbound, netNodes, outbound, pathLatency, pathMbps, validateLink } from '../../core/biz/network';
import type { LinkKind } from '../../core/biz/types';
import { T } from '../common';
import { useBiz } from './BizApp';
import { ItemPanel } from './Sites';

const LAYER: Record<string, number> = { router: 0, firewall: 1, switch: 2, ap: 2, server: 3, pc: 4, pos: 4, device: 4 };
const COL_W = 230;
const ROW_H = 74;
const TOP = 90;

/** 2つの機器の組み合わせから、ふつう使うケーブルを選ぶ */
function defaultKind(s: ReturnType<typeof useBiz>['s'], a: string, b: string): LinkKind {
  if (a === INTERNET || b === INTERNET) return 'fiber';
  const fa = findItem(s, a);
  const fb = findItem(s, b);
  if (fa && fb && fa.site.id !== fb.site.id) return 'vpn';
  return 'lan';
}

export function NetworkTab() {
  const { s, dispatch, focus, setFocus } = useBiz();
  const [from, setFrom] = useState<string | null>(null);
  const [kind, setKind] = useState<LinkKind | 'auto'>('auto');
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const nodes = netNodes(s);
  const g = useMemo(() => graph(s), [s]);

  // 機器の位置：拠点ごとに縦の列、役割ごとに段
  const pos = new Map<string, { x: number; y: number }>();
  const sites = s.sites.filter((x) => x.items.some((i) => itemDef(i.type).net));
  const width = Math.max(600, sites.length * COL_W + 40);
  pos.set(INTERNET, { x: width / 2, y: 36 });
  sites.forEach((site, c) => {
    const rows = new Map<number, string[]>();
    for (const it of site.items) {
      const r = itemDef(it.type).net;
      if (!r) continue;
      const L = LAYER[r];
      if (!rows.has(L)) rows.set(L, []);
      rows.get(L)!.push(it.id);
    }
    let y = TOP + 30;
    for (const L of [0, 1, 2, 3, 4]) {
      const ids = rows.get(L);
      if (!ids) continue;
      // 1段に3つまで。多いときは折り返す
      for (let k = 0; k < ids.length; k += 3) {
        const chunk = ids.slice(k, k + 3);
        chunk.forEach((id, j) => pos.set(id, { x: 20 + c * COL_W + ((j + 1) * COL_W) / (chunk.length + 1), y }));
        y += ROW_H;
      }
    }
  });
  const height = Math.max(260, ...[...pos.values()].map((p) => p.y + 50));

  const click = (id: string) => {
    if (from && from !== id) {
      const k = kind === 'auto' ? defaultKind(s, from, id) : kind;
      const err = validateLink(s, from, id, k);
      if (err) setMsg({ text: err, ok: false });
      else {
        dispatch({ type: 'link', a: from, b: id, kind: k });
        setMsg({ text: `${from} と ${id} を ${linkDef(k).name} でつなぎました（${linkDef(k).setup}万円）。`, ok: true });
      }
      setFrom(null);
      return;
    }
    setFrom(null);
    setFocus(focus === id ? null : id);
  };

  const sel = focus ? nodes.find((n) => n.id === focus) : null;
  const selItem = sel?.item ?? null;
  const ex = exposures(s);
  const wifi: { a: string; b: string }[] = [];
  for (const [a, es] of g) for (const e of es) if (e.kind === 'wifi' && a < e.to) wifi.push({ a, b: e.to });

  return (
    <div className="stack">
      <div className="card stack tight">
        <div className="spread">
          <h3>ネットワーク構成図</h3>
          <div className="row tight small">
            ケーブルの種類：
            <select value={kind} onChange={(e) => setKind(e.target.value as LinkKind | 'auto')} aria-label="ケーブルの種類">
              <option value="auto">自動（LAN／回線／VPN）</option>
              {LINKS.map((l) => (
                <option key={l.kind} value={l.kind}>
                  {l.name}（{l.setup}万円{l.weekly ? `＋${l.weekly}万円/週` : ''}）
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="tiny muted">
          機器を選んで「ここからつなぐ」を押し、つなぎ先の機器を押すとケーブルを引けます。ルーターは光回線で <b>internet</b> に、ほかの拠点のルーターとは <T id="vpn">VPN</T> でつなぎます。
          色：<span className="lg lan">━ LAN</span> <span className="lg wan">━ インターネット回線</span> <span className="lg vpn">┅ VPN</span> <span className="lg wifi">┈ 無線</span>
        </div>
        {from && (
          <div className="hint small">
            ▶ <b>{from}</b> からつなぎます。つなぎ先の機器を押してください。
            <button className="btn small ghost" onClick={() => setFrom(null)}>
              やめる
            </button>
          </div>
        )}
        {msg && <div className={`${msg.ok ? 'goodbox' : 'badbox'} small`}>{msg.text}</div>}
        {pos.size <= 1 ? (
          <div className="muted small">ネットワーク機器がありません。「拠点・設備」でルーター・スイッチ・PC・サーバーなどを置きましょう。</div>
        ) : (
          <div className="scroll-x">
            <svg className="netmap" viewBox={`0 0 ${width} ${height}`} style={{ minWidth: width }} role="img" aria-label="ネットワーク構成図">
              {sites.map((site, c) => (
                <g key={site.id}>
                  <rect x={20 + c * COL_W + 6} y={TOP - 8} width={COL_W - 12} height={height - TOP - 4} rx={10} className="site-box" />
                  <text x={20 + c * COL_W + 16} y={TOP + 10} className="site-label">
                    {SITE_KINDS[site.kind].icon} {site.name}（192.168.{s.sites.indexOf(site) + 1}.0/24）
                  </text>
                </g>
              ))}
              {s.links.map((l) => {
                const a = pos.get(l.a);
                const b = pos.get(l.b);
                if (!a || !b) return null;
                const cls = l.kind === 'vpn' ? 'vpn' : l.kind === 'fiber' || l.kind === 'dedicated' ? 'wan' : 'lan';
                const live = l.kind !== 'vpn' || (g.get(l.a) ?? []).some((e) => e.to === l.b);
                return <line key={l.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`edge ${cls} ${l.kind === 'lan10g' ? 'thick' : ''} ${live ? '' : 'dead'}`} />;
              })}
              {wifi.map((w) => {
                const a = pos.get(w.a);
                const b = pos.get(w.b);
                return a && b ? <line key={`${w.a}-${w.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="edge wifi" /> : null;
              })}
              {[...pos.entries()].map(([id, p]) => {
                const n = nodes.find((x) => x.id === id)!;
                const d = n.item ? itemDef(n.item.type) : null;
                const up = id === INTERNET || outbound(s, id);
                return (
                  <g key={id} className={`nnode ${focus === id ? 'sel' : ''} ${from === id ? 'from' : ''} ${up ? 'up' : 'down'}`} transform={`translate(${p.x},${p.y})`} onClick={() => click(id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && click(id)} aria-label={`${id} ${up ? 'インターネットに出られる' : 'つながっていない'}`}>
                    <circle r={id === INTERNET ? 26 : 20} />
                    <text className="nicon" y={6} textAnchor="middle">
                      {id === INTERNET ? '🌐' : d!.icon}
                    </text>
                    <text className="nid" y={id === INTERNET ? 40 : 34} textAnchor="middle">
                      {id}
                      {n.item?.role && n.item.role !== 'none' ? `・${n.item.role.toUpperCase()}` : ''}
                    </text>
                    {id !== INTERNET && (
                      <text className="nip" y={46} textAnchor="middle">
                        {n.ip}
                      </text>
                    )}
                    {!up && (
                      <text className="nwarn" x={16} y={-14}>
                        ✕
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
        <div className="tiny muted">緑の枠＝インターネットに出られる、灰色＋✕＝つながっていない機器。</div>
      </div>

      {sel && (
        <div className="cols">
          <div className="stack">
            {selItem ? (
              <ItemPanel item={selItem} />
            ) : (
              <div className="card stack tight">
                <b>🌐 インターネット</b>
                <div className="small">世界中のネットワークの集まり。ルーターから光回線か専用線を引いてつなぎます。お客さまはここから Web サーバーにやってきます。</div>
              </div>
            )}
          </div>
          <div className="card stack tight">
            <div className="row">
              <button className="btn primary small" onClick={() => setFrom(sel.id)}>
                🔌 ここからつなぐ
              </button>
            </div>
            <b className="small">つながっているケーブル</b>
            {s.links
              .filter((l) => l.a === sel.id || l.b === sel.id)
              .map((l) => (
                <div key={l.id} className="row tight small">
                  {l.a} ⇔ {l.b}（{linkDef(l.kind).name}）
                  <button className="btn small ghost" onClick={() => dispatch({ type: 'unlink', id: l.id })}>
                    外す
                  </button>
                </div>
              ))}
            {sel.id !== INTERNET && <Reach id={sel.id} />}
          </div>
        </div>
      )}

      <div className="cols">
        <div className="card stack tight">
          <h3>事業ごとのつながり</h3>
          {!s.businesses.length && <div className="muted small">事業を始めると、ここに必要なつながりが出ます。</div>}
          {s.businesses.map((b) => {
            const a = analyze(s, b);
            const net = a.checks.filter((c) => /ネット|インターネット|届く|PC|DB|Web|レジ/.test(c.label));
            return (
              <div key={b.id} className="stack tight">
                <b className="small">{b.name}</b>
                <ul className="checks">
                  {net.map((c) => (
                    <li key={c.label} className={c.ok ? 'ok' : c.warn ? 'warn' : 'ng'}>
                      {c.ok ? '✓' : c.warn ? '△' : '✕'} {c.label}
                      {!c.ok && c.fix && <div className="tiny muted">→ {c.fix}</div>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
        <div className="card stack tight">
          <h3>
            🛡 外から見えるもの（<T id="port-scan">ポートスキャン</T>）
          </h3>
          {s.sites.flatMap((x) => x.items).filter((i) => itemDef(i.type).server).length === 0 && <div className="muted small">サーバーがありません。</div>}
          {s.sites
            .flatMap((x) => x.items)
            .filter((i) => itemDef(i.type).server)
            .map((i) => {
              const open = [443, 80].filter((p) => inbound(s, i.id, p).ok);
              const bad = ex.filter((x) => x.node === i.id);
              const r = inbound(s, i.id, 443);
              return (
                <div key={i.id} className="small">
                  <b>{i.id}</b>（{i.role ?? 'none'}）：{open.length || bad.length ? [...open.map((p) => `${p} 開`), ...bad.map((x) => `⚠${x.port} 開`)].join('・') : '外からは入れない'}
                  {open.length > 0 && <span className="tiny muted">　{r.firewall ? 'ファイアウォールで見張り中' : 'ファイアウォールなし（攻撃されやすい）'}</span>}
                  {bad.length > 0 && <div className="tiny bad-t">危ないポートが開いています。ルーター・ファイアウォールで閉じましょう。</div>}
                </div>
              );
            })}
        </div>
      </div>
    </div>
  );
}

/** 選んだ機器から、インターネットや DB サーバーへ届くか */
function Reach({ id }: { id: string }) {
  const { s } = useBiz();
  const dbs = s.sites.flatMap((x) => x.items.filter((i) => i.role === 'db'));
  const targets = [INTERNET, ...dbs.map((d) => d.id)].filter((t) => t !== id);
  return (
    <div className="stack tight small">
      <b>
        <T id="ping">ping</T> の結果
      </b>
      {targets.map((t) => {
        const p = findPath(s, id, t);
        return (
          <div key={t} className={p ? 'good-t' : 'bad-t'}>
            {id} → {t}：{p ? `届く（${p.length - 1}ホップ・往復 ${pathLatency(s, p).toFixed(1)}ms・最も遅い区間 ${pathMbps(s, p)}Mbps）` : '届かない'}
            {p && <div className="tiny muted">経路：{p.join(' → ')}</div>}
          </div>
        );
      })}
      {findItem(s, id) && itemDef(findItem(s, id)!.item.type).server && (
        <div className={inbound(s, id, 443).ok ? 'good-t' : 'muted'}>
          internet → {id}（443番）：{inbound(s, id, 443).ok ? '届く（公開中）' : inbound(s, id, 443).blockedAt ? `${inbound(s, id, 443).blockedAt} で止められている` : '経路がない'}
        </div>
      )}
    </div>
  );
}
