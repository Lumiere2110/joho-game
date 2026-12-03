// 拠点・設備の画面：店舗・オフィス・データセンターを借り、マス目に設備を置く
import { useState } from 'react';
import { ITEMS, LOCATIONS, OPENING_WEEKS, PORTS, SITE_KINDS, SIZES, itemDef, locationById } from '../../core/biz/catalog';
import { comfortOf, heatOf, rackOverflow, rent, workplaceOf } from '../../core/biz/model';
import { findItem, netNodes, outbound } from '../../core/biz/network';
import type { ItemType, LocationId, Placed, ServerRole, Site, SiteKind, SiteSize } from '../../core/biz/types';
import { T } from '../common';
import { man, useBiz } from './BizApp';

export function SitesTab() {
  const { s } = useBiz();
  const [sel, setSel] = useState<string | null>(s.sites[0]?.id ?? null);
  const [renting, setRenting] = useState(s.sites.length === 0);
  const site = s.sites.find((x) => x.id === sel) ?? s.sites[0];
  return (
    <div className="stack">
      <div className="site-tabs" role="tablist">
        {s.sites.map((x) => (
          <button key={x.id} role="tab" aria-selected={site?.id === x.id} className={`site-tab ${site?.id === x.id ? 'on' : ''}`} onClick={() => { setSel(x.id); setRenting(false); }}>
            <span aria-hidden="true">{SITE_KINDS[x.kind].icon}</span> {x.name}
            <span className="tiny muted">{locationById(x.location).name}</span>
          </button>
        ))}
        <button className={`site-tab add ${renting ? 'on' : ''}`} onClick={() => setRenting(!renting)}>
          ＋ 拠点を借りる
        </button>
      </div>
      {renting && <RentForm onDone={(id) => { setRenting(false); if (id) setSel(id); }} />}
      {site && !renting && <SiteEditor key={site.id} site={site} />}
    </div>
  );
}

function RentForm({ onDone }: { onDone: (id: string | null) => void }) {
  const { s, dispatch } = useBiz();
  const [kind, setKind] = useState<SiteKind>('store');
  const [loc, setLoc] = useState<LocationId>('suburb');
  const [size, setSize] = useState<SiteSize>('S');
  const [name, setName] = useState('');
  const fake: Site = { id: '', name: '', kind, location: loc, size, items: [] };
  const r = rent(fake);
  const cost = r * OPENING_WEEKS;
  return (
    <div className="card stack">
      <h3>拠点を借りる</h3>
      <div className="tpl-grid">
        {(Object.keys(SITE_KINDS) as SiteKind[]).map((k) => (
          <button key={k} className={`option ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)} aria-pressed={kind === k}>
            <div className="title">
              <span aria-hidden="true">{SITE_KINDS[k].icon}</span> {SITE_KINDS[k].name}
            </div>
            <div className="tiny muted">{SITE_KINDS[k].desc}</div>
          </button>
        ))}
      </div>
      <div className="tpl-grid">
        {LOCATIONS.map((l) => (
          <button key={l.id} className={`option ${loc === l.id ? 'on' : ''}`} onClick={() => setLoc(l.id)} aria-pressed={loc === l.id}>
            <div className="title">{l.name}</div>
            <div className="tiny muted">{l.desc}</div>
            <div className="tiny">
              家賃 {(l.rent * 10000).toLocaleString()}円/マス/週・人通り {l.traffic.toLocaleString()}人/日・通勤 {l.commute >= 0 ? '+' : ''}
              {l.commute}
            </div>
          </button>
        ))}
      </div>
      <div className="row">
        <label className="stack tight small">
          <span>広さ</span>
          <select value={size} onChange={(e) => setSize(e.target.value as SiteSize)}>
            {(Object.keys(SIZES) as SiteSize[]).map((k) => (
              <option key={k} value={k}>
                {SIZES[k].label}・{SIZES[k].w}×{SIZES[k].h}マス
              </option>
            ))}
          </select>
        </label>
        <label className="stack tight small">
          <span>名前</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={`${SITE_KINDS[kind].name}${s.sites.length + 1}`} maxLength={20} />
        </label>
      </div>
      <div className="hint small">
        家賃 <b>{man(r)}/週</b>（約{man(r * 4.33)}/月）・契約時に敷金・礼金など {man(cost)}（家賃{OPENING_WEEKS}週分）。資金 {man(s.money)}。
      </div>
      <div className="row">
        <button
          className="btn primary"
          disabled={s.money < cost}
          onClick={() => {
            dispatch({ type: 'rentSite', kind, location: loc, size, name });
            onDone(`s${s.nextId}`);
          }}
        >
          借りる（{man(cost)}）
        </button>
        <button className="btn ghost" onClick={() => onDone(null)}>
          やめる
        </button>
      </div>
    </div>
  );
}

function SiteEditor({ site }: { site: Site }) {
  const { s, dispatch, focus, setFocus } = useBiz();
  const [tool, setTool] = useState<ItemType | null>(null);
  const { w, h } = SIZES[site.size];
  const selected = site.items.find((i) => i.id === focus) ?? null;
  const heat = heatOf(site);
  const over = rackOverflow(site);
  const people = s.employees.filter((e) => workplaceOf(s, e)?.id === site.id);
  const palette = ITEMS.filter((i) => i.sites.includes(site.kind));
  const nodes = netNodes(s);
  const at = (x: number, y: number) => site.items.find((i) => i.x === x && i.y === y);

  const clickCell = (x: number, y: number) => {
    const it = at(x, y);
    if (it) {
      setFocus(it.id === focus ? null : it.id);
      return;
    }
    if (tool) dispatch({ type: 'place', siteId: site.id, item: tool, x, y });
    else if (selected) dispatch({ type: 'moveItem', id: selected.id, x, y });
  };

  return (
    <div className="site-layout">
      <div className="card stack tight palette-card">
        <b className="small">置く設備を選ぶ</b>
        {palette.map((d) => (
          <button key={d.type} className={`pal-item ${tool === d.type ? 'on' : ''}`} onClick={() => setTool(tool === d.type ? null : d.type)} title={d.desc} aria-pressed={tool === d.type} disabled={s.money < d.cost}>
            <span className="ic" aria-hidden="true">{d.icon}</span>
            <span className="nm">{d.name}</span>
            <span className="tiny muted num">{d.cost}万</span>
          </button>
        ))}
        <div className="tiny muted">設備を選んで空いているマスを押すと置けます。置いた設備を選んで空きマスを押すと移動します。</div>
      </div>
      <div className="stack">
        <div className="card stack tight">
          <div className="spread">
            <h3>
              <span aria-hidden="true">{SITE_KINDS[site.kind].icon}</span>
              <input className="inline-name" defaultValue={site.name} onBlur={(e) => dispatch({ type: 'renameSite', siteId: site.id, name: e.target.value })} aria-label="拠点の名前" />
              <span className="tiny muted">
                {locationById(site.location).name}・{SIZES[site.size].label}
              </span>
            </h3>
            <button
              className="btn small danger"
              onClick={() => {
                if (confirm(`「${site.name}」を解約しますか？設備は3割の値段で売られます（敷金などは戻りません）。`)) dispatch({ type: 'closeSite', siteId: site.id });
              }}
            >
              解約
            </button>
          </div>
          <div className="floor" style={{ gridTemplateColumns: `repeat(${w}, 1fr)` }} role="grid" aria-label="間取り">
            {Array.from({ length: h }, (_, y) =>
              Array.from({ length: w }, (_, x) => {
                const it = at(x, y);
                const d = it ? itemDef(it.type) : null;
                const net = it && d?.net ? nodes.find((n) => n.id === it.id) : null;
                // ネットワーク機器は、インターネットに出られるかで色を変える
                const linked = it && d?.net ? outbound(s, it.id) : false;
                return (
                  <button
                    key={`${x}-${y}`}
                    className={`cell ${it ? 'filled' : ''} ${it?.id === focus ? 'sel' : ''} ${!it && (tool || selected) ? 'drop' : ''}`}
                    onClick={() => clickCell(x, y)}
                    aria-label={it ? `${d!.name} ${it.id}` : `空き（${x + 1}, ${y + 1}）`}
                    title={it ? `${d!.name}${net ? `（${it.id} ${net.ip}）` : ''}` : ''}
                  >
                    {it && (
                      <>
                        <span className="ic" aria-hidden="true">
                          {d!.icon}
                        </span>
                        {d!.net && <span className={`cell-id ${linked ? '' : 'unlinked'}`}>{it.id}</span>}
                        {it.role && it.role !== 'none' && <span className={`role-tag ${it.role}`}>{it.role.toUpperCase()}</span>}
                      </>
                    )}
                  </button>
                );
              }),
            )}
          </div>
          <div className="site-stats small">
            <span>家賃 {man(rent(site))}/週</span>
            <span>居心地 {comfortOf(site)}（ここで働く人 {people.length}人）</span>
            {site.kind !== 'store' && <span>席 {site.items.filter((i) => i.type === 'desk').length}・PC {site.items.filter((i) => i.type === 'pc').length}</span>}
            {site.items.some((i) => itemDef(i.type).server) && (
              <span className={heat.over ? 'bad-t' : ''}>
                サーバーの熱 {heat.heat.toFixed(1)}kW／<T id="cooling">冷房</T> {heat.cool.toFixed(1)}kW{heat.over ? '（冷えない！壊れやすい）' : ''}
              </span>
            )}
            {over > 0 && <span className="bad-t">ラックに入らないサーバー {over}台（動きません）</span>}
          </div>
        </div>
        {selected && <ItemPanel item={selected} />}
      </div>
    </div>
  );
}

export function ItemPanel({ item }: { item: Placed }) {
  const { s, dispatch, setFocus, setTab } = useBiz();
  const d = itemDef(item.type);
  const node = netNodes(s).find((n) => n.id === item.id);
  const links = s.links.filter((l) => l.a === item.id || l.b === item.id);
  const f = findItem(s, item.id);
  return (
    <div className="card stack tight">
      <div className="spread">
        <b>
          <span aria-hidden="true">{d.icon}</span> {d.name} <span className="muted">{d.net ? item.id : ''}</span>
          {f && <span className="tiny muted">　{f.site.name}</span>}
        </b>
        <span className="row tight">
          <button
            className="btn small danger"
            onClick={() => {
              dispatch({ type: 'removeItem', id: item.id });
              setFocus(null);
            }}
          >
            取り除く（{Math.round(d.cost * 0.3)}万円で売る）
          </button>
          <button className="btn small ghost" onClick={() => setFocus(null)} aria-label="閉じる">
            ✕
          </button>
        </span>
      </div>
      <div className="small">{d.desc}</div>
      {d.terms && (
        <div className="tiny">
          関連用語：
          {d.terms.map((t, i) => (
            <span key={t}>
              {i > 0 && '・'}
              <T id={t} />
            </span>
          ))}
        </div>
      )}
      {node && (
        <div className="small">
          <T id="ip-address">IPアドレス</T> <code>{node.ip}</code>
          {node.publicIp && (
            <>
              ・公開IP <code>{node.publicIp}</code>
            </>
          )}
          ・つないだケーブル {links.length}/{d.maxPorts}
          {links.length > 0 && <span className="tiny muted">（{links.map((l) => (l.a === item.id ? l.b : l.a)).join('・')}）</span>}
          <button className="btn small" style={{ marginLeft: 8 }} onClick={() => setTab('net')}>
            ネットワークでつなぐ →
          </button>
        </div>
      )}
      {d.server && (
        <div className="row small">
          役割：
          {(['web', 'db', 'none'] as ServerRole[]).map((r) => (
            <label key={r} className="row tight">
              <input type="radio" name={`role-${item.id}`} checked={(item.role ?? 'none') === r} onChange={() => dispatch({ type: 'setRole', id: item.id, role: r })} />
              {r === 'web' ? <T id="web-server">Webサーバー</T> : r === 'db' ? <T id="database">DBサーバー</T> : 'なし'}
            </label>
          ))}
          <span className="tiny muted">（{d.server.cores}コア・速さ {d.server.speed}）</span>
        </div>
      )}
      {item.ports && <PortEditor item={item} />}
    </div>
  );
}

export function PortEditor({ item }: { item: Placed }) {
  const { dispatch } = useBiz();
  const d = itemDef(item.type);
  return (
    <div className="stack tight small">
      <div>
        外（インターネット）から通す <T id="port">ポート</T>（{d.net === 'router' ? <T id="nat">ポート転送</T> : 'パケットフィルタリング'}）：
      </div>
      <div className="row">
        {PORTS.map((p) => (
          <label key={p.port} className={`port-toggle ${p.danger ? 'danger' : ''}`} title={p.desc}>
            <input type="checkbox" checked={(item.ports ?? []).includes(p.port)} onChange={(e) => dispatch({ type: 'setPort', id: item.id, port: p.port, open: e.target.checked })} />
            {p.port}/{p.name}
            {p.danger && <span aria-label="危険"> ⚠</span>}
          </label>
        ))}
      </div>
      <div className="tiny muted">Web を公開するなら 443（HTTPS）だけを開けます。22・3306 を外に開けると攻撃の的になります。</div>
    </div>
  );
}
