// 世界にいる「もの」の画面：市場（競合他社・仕入先）と、オブジェクト（すべてのエンティティ）
import { useMemo, useState } from 'react';
import { RIVAL_STRATEGIES, SUPPLIERS, locationById, supplierCategory, templateById } from '../../core/biz/catalog';
import { ENTITY_KINDS, entities, type EntityInfo, type EntityKind, type EntityStatus } from '../../core/biz/entities';
import type { BizTab } from '../../core/biz/guide';
import { CONTESTED, rivalValue, rivalsOf, shortageChance, supplierOf } from '../../core/biz/market';
import { analyze } from '../../core/biz/model';
import type { Business } from '../../core/biz/types';
import { Meter, T, TermList } from '../common';
import { man, useBiz } from './BizApp';

const STATUS: Record<EntityStatus, { mark: string; label: string; cls: string }> = {
  ok: { mark: '✓', label: '正常', cls: 'good' },
  warn: { mark: '△', label: '要確認', cls: 'warn' },
  bad: { mark: '✕', label: '問題あり', cls: 'bad' },
  off: { mark: '－', label: '止まっている・使っていない', cls: '' },
};

// ------------------------------------------------------------
// 市場
// ------------------------------------------------------------
export function MarketTab() {
  const { s } = useBiz();
  const fighting = s.businesses.filter((b) => b.active && rivalsOf(s, b).length);
  const buying = s.businesses.filter((b) => supplierCategory(b.template, b.channel));
  return (
    <div className="stack">
      <div className="card stack tight">
        <h3>
          ⚔️ 市場と<T id="market-share">競争</T>
        </h3>
        <p className="small muted">
          お客さんの約{CONTESTED * 100}%は、同じ種類の店・サービスを比べて選びます（店舗は同じ立地＝商圏の店だけ）。比べるのは「値段の安さ × 品質 × 知名度 × IT の便利さ（キャッシュレス・サイトの速さ）」。事業がもうかり始めると、まねをする会社が参入してきます。お客さんが取れない競合はやがて撤退し、お金があれば<T id="m-and-a">買収</T>もできます。
        </p>
      </div>

      {fighting.map((b) => (
        <ShareCard key={b.id} b={b} />
      ))}

      <h2 className="section-title">競合他社</h2>
      {s.competitors.length === 0 ? (
        <p className="small muted card">今のところ競合はいません。事業が黒字になって8週ほどたつと、参入してくることがあります。</p>
      ) : (
        <div className="grid-cards">
          {s.competitors.map((c) => (
            <RivalCard key={c.id} id={c.id} />
          ))}
        </div>
      )}

      <h2 className="section-title">
        <T id="supply-chain">仕入先</T>
      </h2>
      {buying.length === 0 ? (
        <p className="small muted card">店舗やネット通販の事業を始めると、材料・商品の仕入先を選べます。</p>
      ) : (
        buying.map((b) => <SupplierCard key={b.id} b={b} />)
      )}
    </div>
  );
}

function ShareCard({ b }: { b: Business }) {
  const { s } = useBiz();
  const a = analyze(s, b);
  const comp = a.competition!;
  const parts = [{ name: `${b.name}（自社）`, share: comp.share, mine: true }, ...comp.rivals.map((r) => ({ name: r.name, share: r.share, mine: false }))];
  return (
    <div className="card stack tight">
      <b>
        {templateById(b.template).icon} {b.name} の取り合い
      </b>
      <div className="share-bar" role="img" aria-label={parts.map((p) => `${p.name} ${Math.round(p.share * 100)}%`).join('、')}>
        {parts.map((p, i) => (
          <div key={p.name} className={`seg-${p.mine ? 'mine' : `r${i % 3}`}`} style={{ width: `${Math.max(2, p.share * 100)}%` }} title={`${p.name} ${Math.round(p.share * 100)}%`}>
            {p.share > 0.12 ? `${Math.round(p.share * 100)}%` : ''}
          </div>
        ))}
      </div>
      <div className="tiny">
        {parts.map((p) => (
          <span key={p.name} className="legend-item">
            {p.mine ? '■ ' : '□ '}
            {p.name} {Math.round(p.share * 100)}%
          </span>
        ))}
      </div>
      <div className="tiny muted">
        取られている分：需要 ×{comp.factor.toFixed(2)}（比べて選ぶ{CONTESTED * 100}%のお客さんのうち、こちらは {Math.round(comp.share * 100)}%）。値段・品質・広告・IT の便利さで巻き返せます。
      </div>
    </div>
  );
}

function RivalCard({ id }: { id: string }) {
  const { s, dispatch } = useBiz();
  const c = s.competitors.find((x) => x.id === id)!;
  const t = templateById(c.template);
  const mine = s.businesses.find((b) => rivalsOf(s, b).includes(c));
  const price = rivalValue(c);
  return (
    <div className={`card stack tight rival ${c.down ? 'down' : ''}`}>
      <div className="spread">
        <b>
          ⚔️ {c.name}
          <span className="tiny muted">　{c.id}</span>
        </b>
        {c.down ? <span className="badge">－ 障害で停止中</span> : <span className="badge warn">{RIVAL_STRATEGIES[c.strategy].name}</span>}
      </div>
      <div className="tiny muted">
        {t.icon} {t.name}
        {c.location ? `・${locationById(c.location).name}` : ''}・第{c.since}週に参入。{RIVAL_STRATEGIES[c.strategy].desc}
      </div>
      <dl className="attrs">
        <dt>値段</dt>
        <dd>
          {c.price.toLocaleString()}
          {t.priceUnit}
          {mine && <span className="tiny muted">（自社 {mine.price.toLocaleString()}）</span>}
        </dd>
        <dt>品質</dt>
        <dd className="row tight">
          <Meter value={c.quality} /> {Math.round(c.quality)}
          {mine && <span className="tiny muted">（自社 {Math.round(mine.quality)}）</span>}
        </dd>
        <dt>知名度</dt>
        <dd>
          {Math.round(c.awareness * 100)}%{mine && <span className="tiny muted">（自社 {Math.round(mine.awareness * 100)}%）</span>}
        </dd>
        <dt>IT の力</dt>
        <dd className="row tight">
          <Meter value={c.tech} /> {Math.round(c.tech)}
        </dd>
        <dt>シェア</dt>
        <dd>{Math.round(c.share * 100)}%（先週）</dd>
      </dl>
      <button
        className="btn small"
        disabled={s.money < price}
        onClick={() => {
          if (confirm(`${c.name} を ${price}万円で買収しますか？${mine ? `「${mine.name}」が相手の知名度と品質を引き継ぎます。` : ''}`)) dispatch({ type: 'acquire', id: c.id });
        }}
      >
        💰 買収する（{man(price)}）
      </button>
    </div>
  );
}

function SupplierCard({ b }: { b: Business }) {
  const { s, dispatch } = useBiz();
  const cur = supplierOf(b)!;
  const a = analyze(s, b);
  const list = SUPPLIERS.filter((x) => x.category === cur.category);
  return (
    <div className="card stack tight">
      <b>
        {templateById(b.template).icon} {b.name}
        <span className="tiny muted">　原価（入力値）{b.unitCost.toLocaleString()}円 → 実際 {Math.round(a.unitCost).toLocaleString()}円</span>
      </b>
      <div className="supplier-list">
        {list.map((x) => {
          const on = x.id === cur.id;
          return (
            <button key={x.id} className={`supplier ${on ? 'on' : ''}`} onClick={() => dispatch({ type: 'setSupplier', id: b.id, supplierId: x.id })} aria-pressed={on}>
              <span className="row tight">
                <span aria-hidden="true">{x.icon}</span> <b>{x.name}</b> {on && <span className="badge accent">取引中</span>}
              </span>
              <span className="tiny">
                原価 {Math.round(x.cost * 100)}%・品質 {x.quality ? `+${x.quality}` : '±0'}・欠品 {(shortageChance(x, a.record) * 100).toFixed(1)}%/週・{x.edi ? <T id="edi">EDI</T> : '電話・FAX'}
              </span>
              <span className="tiny muted">{x.desc}</span>
            </button>
          );
        })}
      </div>
      {cur.edi && !a.record && <div className="tiny note-line">・売上データを記録すると、EDI で自動発注になり原価 −3%・欠品が半分になります。</div>}
    </div>
  );
}

// ------------------------------------------------------------
// オブジェクト（エンティティ一覧）
// ------------------------------------------------------------
const SCREEN_OF: Partial<Record<EntityKind, BizTab>> = { site: 'sites', item: 'sites', link: 'net', business: 'biz', employee: 'staff', competitor: 'market', supplier: 'market', table: 'db', company: 'money' };

export function ObjectsTab() {
  const { s, setTab, setFocus } = useBiz();
  const all = useMemo(() => entities(s), [s]);
  const [kind, setKind] = useState<EntityKind | 'all'>('all');
  const [q, setQ] = useState('');
  const [selId, setSel] = useState<string>('company');
  const list = all.filter((e) => (kind === 'all' || e.kind === kind) && (!q || e.name.includes(q) || e.id.includes(q)));
  const sel = all.find((e) => e.id === selId) ?? all[0];
  const counts = all.reduce<Record<string, number>>((m, e) => ((m[e.kind] = (m[e.kind] ?? 0) + 1), m), {});
  const kinds = (Object.keys(ENTITY_KINDS) as EntityKind[]).filter((k) => counts[k]);
  return (
    <div className="stack">
      <div className="card stack tight">
        <h3>🧊 オブジェクト（会社の中のすべてのもの）</h3>
        <p className="small muted">
          拠点・設備・ケーブル・事業・社員・競合・仕入先・テーブルを、同じ形（<T id="entity">エンティティ</T>：属性と関連）で見られます。関連をクリックすると、つながっているものへ移動します。ターミナルでも <code>ls</code>・<code>inspect ID</code> で同じものが見られます。
        </p>
        <div className="row tight wrap">
          <button className={`chip ${kind === 'all' ? 'sel' : ''}`} onClick={() => setKind('all')} aria-pressed={kind === 'all'}>
            すべて {all.length}
          </button>
          {kinds.map((k) => (
            <button key={k} className={`chip ${kind === k ? 'sel' : ''}`} onClick={() => setKind(k)} aria-pressed={kind === k}>
              {ENTITY_KINDS[k].icon} {ENTITY_KINDS[k].name} {counts[k]}
            </button>
          ))}
          <input className="obj-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前・IDで探す" aria-label="名前・IDで探す" />
        </div>
      </div>
      <div className="obj-layout">
        <div className="card obj-list" role="listbox" aria-label="オブジェクトの一覧">
          {list.map((e) => (
            <button key={e.id} role="option" aria-selected={e.id === sel?.id} className={`obj-row ${e.id === sel?.id ? 'on' : ''}`} onClick={() => setSel(e.id)}>
              <span aria-hidden="true" className="ic">
                {e.icon}
              </span>
              <span className="nm">
                <b>{e.name}</b>
                <span className="tiny muted">
                  {ENTITY_KINDS[e.kind].name}・{e.id}
                </span>
              </span>
              <span className={`st ${STATUS[e.status].cls}`} title={STATUS[e.status].label}>
                {STATUS[e.status].mark}
              </span>
            </button>
          ))}
          {!list.length && <p className="small muted">見つかりません。</p>}
        </div>
        {sel && (
          <EntityDetail
            e={sel}
            all={all}
            onSelect={setSel}
            onOpen={() => {
              const t = SCREEN_OF[sel.kind];
              if (sel.kind === 'item') setFocus(sel.id);
              if (t) setTab(t);
            }}
          />
        )}
      </div>
    </div>
  );
}

function EntityDetail({ e, all, onSelect, onOpen }: { e: EntityInfo; all: EntityInfo[]; onSelect: (id: string) => void; onOpen: () => void }) {
  const st = STATUS[e.status];
  return (
    <div className="card stack tight obj-detail">
      <div className="spread">
        <h3>
          <span aria-hidden="true">{e.icon}</span> {e.name}
        </h3>
        <span className={`badge ${st.cls}`}>
          {st.mark} {st.label}
        </span>
      </div>
      <div className="tiny muted">
        {ENTITY_KINDS[e.kind].name}（ID：<code>{e.id}</code>）— {ENTITY_KINDS[e.kind].desc}
      </div>
      <div className="small">{e.summary}</div>
      <table className="attr-table">
        <caption className="tiny muted">属性</caption>
        <tbody>
          {e.attrs.map((a) => (
            <tr key={a.label}>
              <th scope="row">{a.label}</th>
              <td>{a.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="stack tight">
        <b className="small">関連（リレーション）</b>
        {e.relations.length === 0 ? (
          <span className="tiny muted">なし</span>
        ) : (
          <div className="row tight wrap">
            {e.relations.map((r, i) => {
              const t = all.find((x) => x.id === r.id);
              return (
                <button key={`${r.id}${i}`} className="chip" disabled={!t} onClick={() => t && onSelect(t.id)}>
                  <span className="tiny muted">{r.label} →</span> {t ? `${t.icon} ${t.name}` : r.id}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="row tight wrap">
        {SCREEN_OF[e.kind] && (
          <button className="btn small" onClick={onOpen}>
            画面で開く
          </button>
        )}
        <TermList ids={e.terms} />
      </div>
    </div>
  );
}
