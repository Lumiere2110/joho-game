// 経営の画面：ダッシュボード・事業・社員・財務
import { useState } from 'react';
import { BIZ_SKILL_NAMES, BIZ_SKILLS, DATA_TABLES, SUPPLIERS, TEMPLATES, locationById, marketSalary, rulesFor, supplierCategory, tablesFor, templateById } from '../../core/biz/catalog';
import { supplierOf } from '../../core/biz/market';
import { bizGuide } from '../../core/biz/guide';
import { analyze, companyValue, fixedTotal, loanLimit, officeResources, officeWorkers, satisfactionTarget, staffOf, weeklyFixed, type Analysis } from '../../core/biz/model';
import { ACHIEVEMENTS, attackRisk } from '../../core/biz/sim';
import type { BizAction } from '../../core/biz/game';
import type { Business, Channel, TemplateId } from '../../core/biz/types';
import { fmtDateShort } from '../../core/time';
import { LineChart, Meter, T, satTone } from '../common';
import { man, signed, useBiz } from './BizApp';

/** 数を入力して、Enter かフォーカスを外したときに決める */
export function NumField({ value, onCommit, step = 1, min = 0, suffix, label, width = 90 }: { value: number; onCommit: (v: number) => void; step?: number; min?: number; suffix?: string; label: string; width?: number }) {
  const [v, setV] = useState(String(value));
  const [last, setLast] = useState(value);
  if (last !== value) {
    setLast(value);
    setV(String(value));
  }
  const commit = () => {
    const n = Number(v);
    if (Number.isFinite(n) && n >= min && n !== value) onCommit(n);
    else setV(String(value));
  };
  return (
    <label className="numfield">
      <span className="tiny muted">{label}</span>
      <span className="row tight">
        <input type="number" value={v} step={step} min={min} style={{ width }} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} aria-label={label} />
        {suffix && <span className="tiny muted">{suffix}</span>}
      </span>
    </label>
  );
}

const fmtN = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString('ja-JP') : (Math.round(n * 10) / 10).toLocaleString('ja-JP'));

// ------------------------------------------------------------
// ダッシュボード
// ------------------------------------------------------------
export function DashboardTab() {
  const { s, setTab } = useBiz();
  const guide = bizGuide(s);
  const next = guide.find((g) => !g.done);
  const h = s.history.slice(-26);
  const last = s.history[s.history.length - 1];
  const alerts = s.businesses.filter((b) => b.active).flatMap((b) => analyze(s, b).checks.filter((c) => !c.ok).map((c) => ({ b, c })));
  return (
    <div className="stack">
      {next && (
        <div className="card stack tight guide-card">
          <div className="spread">
            <h3>📘 次にやること</h3>
            <span className="tiny muted">
              {guide.filter((g) => g.done).length}/{guide.length}
            </span>
          </div>
          <ol className="guide-steps">
            {guide.map((g) => (
              <li key={g.id} className={g.done ? 'done' : g === next ? 'now' : ''}>
                <span aria-hidden="true">{g.done ? '✓' : g === next ? '▶' : '・'}</span> {g.title}
              </li>
            ))}
          </ol>
          <div className="hint small">
            <b>{next.title}</b>：{next.text}
          </div>
          <div>
            <button className="btn primary small" onClick={() => setTab(next.tab)}>
              この画面へ →
            </button>
          </div>
        </div>
      )}
      <div className="cols">
        <div className="card stack">
          <h3>売上と費用（週ごと）</h3>
          {h.length >= 2 ? (
            <LineChart
              labels={h.map((x) => fmtDateShort(x.week))}
              series={[
                { name: '売上', values: h.map((x) => x.revenue), color: 'var(--series-1)' },
                { name: '費用', values: h.map((x) => x.expenses), color: 'var(--series-2)', dashed: true },
              ]}
              format={(v) => `${Math.round(v)}`}
            />
          ) : (
            <div className="muted small">2週間以上進めるとグラフが出ます（単位：万円）。</div>
          )}
          {last && (
            <div className="small">
              先週：売上 {man(last.revenue)}・費用 {man(last.expenses)}・<b className={last.profit >= 0 ? 'good-t' : 'bad-t'}>利益 {signed(last.profit)}</b>
            </div>
          )}
        </div>
        <div className="card stack">
          <h3>気をつけること</h3>
          {!alerts.length && !last?.incidents.length && <div className="muted small">いまのところ大きな問題はありません。</div>}
          {alerts.map(({ b, c }, i) => (
            <div key={i} className={`alert ${c.warn ? 'warn' : 'bad'}`}>
              <span aria-hidden="true">{c.warn ? '△' : '✕'}</span>
              <div>
                <b>{b.name}</b>：{c.label}
                {c.fix && <div className="tiny muted">→ {c.fix}</div>}
              </div>
            </div>
          ))}
          {last?.incidents.map((i, k) => (
            <div key={`i${k}`} className={`alert ${i.kind === 'attack' ? 'sec' : i.kind === 'info' ? 'info' : 'bad'}`}>
              <span aria-hidden="true">{i.kind === 'attack' ? '🛡' : i.kind === 'info' ? 'ℹ' : '⚠'}</span>
              <div>
                <b>{i.title}</b>
                <div className="tiny muted">{i.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
      {last && last.businesses.length > 0 && (
        <div className="card stack">
          <h3>先週の事業</h3>
          <div className="scroll-x">
            <table className="small">
              <thead>
                <tr>
                  <th>事業</th>
                  <th className="right">来たかった</th>
                  <th className="right">さばける</th>
                  <th className="right">売れた</th>
                  <th className="right">売上</th>
                  <th>足かせ（<T id="bottleneck">ボトルネック</T>）</th>
                </tr>
              </thead>
              <tbody>
                {last.businesses.map((b) => (
                  <tr key={b.id}>
                    <td>{b.name}</td>
                    <td className="right num">{fmtN(b.demand)}</td>
                    <td className="right num">{fmtN(b.capacity)}</td>
                    <td className="right num">{fmtN(b.sales)}</td>
                    <td className="right num">{man(b.revenue)}</td>
                    <td>{b.bottleneck}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="cols">
        <div className="card stack">
          <h3>🏆 実績 {s.achievements.length}/{ACHIEVEMENTS.length}</h3>
          <div className="ach-grid">
            {ACHIEVEMENTS.map((a) => {
              const got = s.achievements.includes(a.id);
              return (
                <div key={a.id} className={`ach ${got ? 'got' : ''}`} title={a.desc}>
                  <span aria-hidden="true">{got ? '🏆' : '🔒'}</span>
                  <div>
                    <b className="small">{a.name}</b>
                    <div className="tiny muted">{a.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <div className="card stack">
          <h3>できごと</h3>
          <ul className="log">
            {s.log.slice(0, 18).map((l, i) => (
              <li key={i} className={l.kind}>
                <span className="tiny muted">第{l.week}週</span> {l.text}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// 事業
// ------------------------------------------------------------
export function BusinessTab() {
  const { s } = useBiz();
  const [creating, setCreating] = useState(s.businesses.length === 0);
  return (
    <div className="stack">
      <div className="spread">
        <h2 style={{ margin: 0 }}>事業</h2>
        <button className="btn primary" onClick={() => setCreating(!creating)}>
          {creating ? '閉じる' : '＋ 新しい事業を始める'}
        </button>
      </div>
      {creating && <NewBusiness onDone={() => setCreating(false)} />}
      {s.businesses.map((b) => (
        <BusinessCard key={b.id} b={b} />
      ))}
      {!s.businesses.length && !creating && <div className="muted">まだ事業がありません。</div>}
    </div>
  );
}

function NewBusiness({ onDone }: { onDone: () => void }) {
  const { s, dispatch } = useBiz();
  const [tpl, setTpl] = useState<TemplateId>('cafe');
  const t = templateById(tpl);
  const [name, setName] = useState('');
  const [product, setProduct] = useState('');
  const [channel, setChannel] = useState<Channel>('store');
  const ch = tpl === 'custom' ? channel : t.channel;
  const r = rulesFor(tpl, ch);
  const [price, setPrice] = useState(t.price);
  const [cost, setCost] = useState(t.unitCost);
  const [ad, setAd] = useState(3);
  const stores = s.sites.filter((x) => x.kind === 'store');
  const [site, setSite] = useState<string>(stores[0]?.id ?? '');
  const pick = (id: TemplateId) => {
    const x = templateById(id);
    setTpl(id);
    const rr = rulesFor(id, id === 'custom' ? channel : x.channel);
    setPrice(id === 'custom' ? rr.price : x.price);
    setCost(id === 'custom' ? rr.unitCost : x.unitCost);
  };
  const unit = ch === 'service' ? '万円/人週' : r.subscription ? '円/人・月' : '円';
  return (
    <div className="card stack">
      <h3>新しい事業</h3>
      <div className="tpl-grid">
        {TEMPLATES.map((x) => (
          <button key={x.id} className={`option ${tpl === x.id ? 'on' : ''}`} onClick={() => pick(x.id)} aria-pressed={tpl === x.id}>
            <div className="title">
              <span aria-hidden="true">{x.icon}</span> {x.name}
            </div>
            <div className="tiny muted">{x.desc}</div>
          </button>
        ))}
      </div>
      <div className="form-grid">
        <label className="stack tight small">
          <span>事業の名前</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={t.name} maxLength={24} />
        </label>
        <label className="stack tight small">
          <span>売るもの・サービスの内容</span>
          <input type="text" value={product} onChange={(e) => setProduct(e.target.value)} placeholder={t.product || '例：手作りパン、家庭教師、ゲーム実況…'} maxLength={30} />
        </label>
        {tpl === 'custom' && (
          <label className="stack tight small">
            <span>売り方</span>
            <select
              value={channel}
              onChange={(e) => {
                const c = e.target.value as Channel;
                setChannel(c);
                const rr = rulesFor('custom', c);
                setPrice(rr.price);
                setCost(rr.unitCost);
              }}
            >
              <option value="store">店舗で売る（レジ・棚・店員）</option>
              <option value="online">インターネットで売る（Webサーバー・DB）</option>
              <option value="service">人が働いて稼ぐ（受託・コンサルなど）</option>
            </select>
          </label>
        )}
        {ch === 'store' && (
          <label className="stack tight small">
            <span>営業する店舗</span>
            <select value={site} onChange={(e) => setSite(e.target.value)}>
              <option value="">（あとで決める）</option>
              {stores.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}（{locationById(x.location).name}）
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="stack tight small">
          <span>値段（{unit}）</span>
          <input type="number" value={price} min={1} onChange={(e) => setPrice(Number(e.target.value))} />
        </label>
        {ch !== 'service' && (
          <label className="stack tight small">
            <span>原価（{r.subscription ? '円/人・月（サーバー代以外）' : '円/1つ'}）</span>
            <input type="number" value={cost} min={0} onChange={(e) => setCost(Number(e.target.value))} />
          </label>
        )}
        <label className="stack tight small">
          <span>広告費（万円/週）</span>
          <input type="number" value={ad} min={0} onChange={(e) => setAd(Number(e.target.value))} />
        </label>
      </div>
      <div className="hint small">
        相場の値段は {r.refPrice.toLocaleString()}
        {unit}。高くすると1つあたりの利益は増えるが、買う人は減る（<T id="price-elasticity">価格弾力性</T>）。
        {ch !== 'service' && price > 0 && (
          <>
            {' '}原価率 {Math.round((cost / price) * 100)}%（<T id="gross-margin">粗利</T> {(price - cost).toLocaleString()}円/1つ）。
          </>
        )}
        {` 記録に使うテーブル：${tablesFor(tpl, ch).join('・')}`}
      </div>
      {ch === 'store' && !stores.length && <div className="badbox small">店舗型の事業には店舗が必要です。「拠点・設備」で店舗を借りましょう（先に事業を作っておくこともできます）。</div>}
      <div className="row">
        <button
          className="btn primary"
          disabled={tpl === 'custom' && !name.trim()}
          onClick={() => {
            dispatch({ type: 'createBusiness', name, product, template: tpl, channel: ch, price, unitCost: ch === 'service' ? 0 : cost, marketing: ad, siteId: ch === 'store' ? site || null : null });
            onDone();
          }}
        >
          この事業を始める
        </button>
        {tpl === 'custom' && !name.trim() && <span className="tiny muted">自由な事業には名前をつけてください。</span>}
      </div>
    </div>
  );
}

function CheckList({ a }: { a: Analysis }) {
  return (
    <ul className="checks">
      {a.checks.map((c) => (
        <li key={c.label} className={c.ok ? 'ok' : c.warn ? 'warn' : 'ng'}>
          {c.ok ? '✓' : c.warn ? '△' : '✕'} {c.label}
          {!c.ok && c.fix && <div className="tiny muted">→ {c.fix}</div>}
        </li>
      ))}
    </ul>
  );
}

function BusinessCard({ b }: { b: Business }) {
  const { s, dispatch, setTab } = useBiz();
  const a = analyze(s, b);
  const t = templateById(b.template);
  const r = rulesFor(b.template, b.channel);
  const lastW = s.history[s.history.length - 1]?.businesses.find((x) => x.id === b.id);
  const staff = staffOf(s, b.id);
  const upd = (patch: Extract<BizAction, { type: 'updateBusiness' }>['patch']) => dispatch({ type: 'updateBusiness', id: b.id, patch });
  const unit = b.channel === 'service' ? '万円/人週' : r.subscription ? '円/人・月' : '円';
  const salesUnit = b.channel === 'service' ? '人週' : r.subscription ? '人（新規契約）' : b.channel === 'online' ? '件' : '人';
  return (
    <div className={`card stack biz-card ${b.active ? '' : 'paused'}`}>
      <div className="spread">
        <h3>
          <span aria-hidden="true">{t.icon}</span> {b.name}
          <span className="tiny muted">　{b.product}・{b.channel === 'store' ? '店舗' : b.channel === 'online' ? 'オンライン' : '人が働く'}・第{b.startWeek}週から</span>
        </h3>
        <span className="row tight">
          <button className="btn small" onClick={() => upd({ active: !b.active })}>
            {b.active ? '⏸ 休業する' : '▶ 再開する'}
          </button>
          <button
            className="btn small danger"
            onClick={() => {
              if (confirm(`事業「${b.name}」をやめますか？配属された社員は待機になります。`)) dispatch({ type: 'closeBusiness', id: b.id });
            }}
          >
            やめる
          </button>
        </span>
      </div>
      <div className="cols">
        <div className="stack tight">
          <div className="kpis">
            <Kpi label="来たかったお客さん" value={`${fmtN(a.demand)}`} unit={salesUnit} />
            <Kpi label="さばける上限" value={`${fmtN(a.capacity)}`} unit={salesUnit} />
            <Kpi label="今週の見込み売上" value={man(a.revenue)} />
            <Kpi label="先週の売上" value={lastW ? man(lastW.revenue) : '—'} />
          </div>
          <div className="small">
            足かせ：<b>{a.bottleneck}</b>
            <span className="tiny muted">（ここを広げないと伸びない）</span>
          </div>
          <div className="small row tight">
            品質 <Meter value={b.quality} tone={satTone(b.quality)} /> {Math.round(b.quality)}　認知度 <Meter value={b.awareness * 100} /> {Math.round(b.awareness * 100)}%
          </div>
          {r.subscription && <div className="small">契約者 {Math.round(b.customers).toLocaleString()}人（月額 {b.price.toLocaleString()}円）・解約 約{a.churn ? Math.round(a.churn) : 0}人/週（<T id="churn">解約率</T>）</div>}
          {a.response !== undefined && Number.isFinite(a.response) && (
            <div className="small">
              <T id="response-time">応答時間</T> <b className={a.response > 1 ? 'bad-t' : ''}>{a.response.toFixed(2)}秒</b>・ピーク {a.requestsPeak!.toFixed(1)}件/秒・利用率 {(a.rho! * 100).toFixed(0)}%
              {a.dbRead && (
                <span className="tiny muted">
                  　DB：{a.dbRead.table}.{a.dbRead.column} を探すたびに {a.dbRead.rows.toLocaleString()}回読む（{a.dbRead.indexed ? '索引あり' : '索引なし'}）
                </span>
              )}
            </div>
          )}
          {a.competition && a.competition.rivals.length > 0 && (
            <div className="small">
              ⚔️ <T id="market-share">競合</T>：{a.competition.rivals.map((r) => `${r.name} ${Math.round(r.share * 100)}%`).join('・')}　こちら <b>{Math.round(a.competition.share * 100)}%</b>
              <button className="btn small" onClick={() => setTab('market')}>
                市場を見る
              </button>
            </div>
          )}
          {a.notes.map((n) => (
            <div key={n} className="tiny note-line">
              ・{n}
            </div>
          ))}
        </div>
        <div className="stack tight">
          <b className="small">必要なもの</b>
          <CheckList a={a} />
          <div className="row tight">
            <button className="btn small" onClick={() => setTab('sites')}>
              設備を置く
            </button>
            <button className="btn small" onClick={() => setTab('net')}>
              ネットワーク
            </button>
            <button className="btn small" onClick={() => setTab('db')}>
              データベース
            </button>
            <button className="btn small" onClick={() => setTab('staff')}>
              社員（{staff.length}人）
            </button>
          </div>
        </div>
      </div>
      <div className="row controls">
        <NumField label={`値段（${unit}・相場 ${r.refPrice.toLocaleString()}）`} value={b.price} onCommit={(v) => upd({ price: v })} min={1} />
        {b.channel !== 'service' && <NumField label="原価（円）" value={b.unitCost} onCommit={(v) => upd({ unitCost: v })} />}
        <NumField label="広告費（万円/週）" value={b.marketing} onCommit={(v) => upd({ marketing: v })} />
        {b.channel === 'online' && !r.subscription && <NumField label="商品数（品ぞろえ）" value={b.catalog} onCommit={(v) => upd({ catalog: v })} min={1} width={110} />}
        {supplierCategory(b.template, b.channel) && (
          <label className="numfield">
            <span className="tiny muted">
              <T id="supply-chain">仕入先</T>
            </span>
            <select value={supplierOf(b)?.id ?? ''} onChange={(e) => dispatch({ type: 'setSupplier', id: b.id, supplierId: e.target.value })}>
              {SUPPLIERS.filter((x) => x.category === supplierCategory(b.template, b.channel)).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}（原価{Math.round(x.cost * 100)}%）
                </option>
              ))}
            </select>
          </label>
        )}
        {b.channel === 'store' && (
          <label className="numfield">
            <span className="tiny muted">店舗</span>
            <select value={b.siteId ?? ''} onChange={(e) => upd({ siteId: e.target.value || null })}>
              <option value="">（なし）</option>
              {s.sites
                .filter((x) => x.kind === 'store')
                .map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
            </select>
          </label>
        )}
      </div>
      {b.channel !== 'service' && b.price > 0 && (
        <div className="tiny muted">
          1つあたり：売値 {b.price.toLocaleString()}円 − 原価 {Math.round(a.unitCost).toLocaleString()}円 = 粗利 {Math.round(b.price - a.unitCost).toLocaleString()}円（原価率 {Math.round((a.unitCost / b.price) * 100)}%）。
          {tablesFor(b.template, b.channel).some((x) => !s.db.tables.some((y) => y.name === x)) && ` 必要なテーブル：${tablesFor(b.template, b.channel).map((x) => DATA_TABLES[x].sql).join(' ')}`}
        </div>
      )}
    </div>
  );
}

function Kpi({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="kpi">
      <div className="tiny muted">{label}</div>
      <div className="num">
        {value}
        {unit && <span className="tiny muted"> {unit}</span>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// 社員
// ------------------------------------------------------------
export function StaffTab() {
  const { s, dispatch } = useBiz();
  const [open, setOpen] = useState<string | null>(null);
  const office = officeResources(s);
  const workers = officeWorkers(s).length;
  return (
    <div className="stack">
      <div className="cols">
        <div className="card stack">
          <h3>会社の方針</h3>
          <label className="row small">
            <input type="checkbox" checked={s.policy.overtime} onChange={(e) => dispatch({ type: 'setPolicy', patch: { overtime: e.target.checked } })} />
            残業する（仕事が2割進むが、疲れて満足度が下がる）
          </label>
          <div className="row">
            <NumField label="福利厚生（万円/人/週・最大5）" value={s.policy.welfare} onCommit={(v) => dispatch({ type: 'setPolicy', patch: { welfare: v } })} step={0.5} />
            <NumField label="研修費（万円/週）" value={s.policy.training} onCommit={(v) => dispatch({ type: 'setPolicy', patch: { training: v } })} />
          </div>
          <div className="tiny muted">
            オフィスの席 {office.seats}・ネットにつながった PC {office.pcs}／オフィスで働く人 {workers}人。<T id="engagement">満足度</T>が高いほど仕事がはかどり、低いと辞めてしまいます。
          </div>
        </div>
        <div className="card stack">
          <h3>採用候補（毎週入れ替わる）</h3>
          {s.candidates.map((c) => (
            <div key={c.id} className="person">
              <div>
                <b>{c.name}</b> <span className="tiny muted">{c.title}</span>
                <div className="tiny">{BIZ_SKILLS.map((k) => `${BIZ_SKILL_NAMES[k]}${c.skills[k]}`).join('・')}</div>
              </div>
              <div className="right">
                <div className="small num">週給 {c.salary}万円</div>
                <button className="btn small primary" onClick={() => dispatch({ type: 'hire', id: c.id })}>
                  採用（{Math.round(c.salary * 4)}万円）
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="card stack">
        <h3>社員 {s.employees.length}人</h3>
        {!s.employees.length && <div className="muted small">まだ社員がいません。右上の採用候補から雇いましょう。</div>}
        {s.employees.map((e) => {
          const mk = marketSalary(e.skills);
          const parts = satisfactionTarget(s, e);
          return (
            <div key={e.id} className="person big">
              <div className="stack tight">
                <div>
                  <b>{e.name}</b> <span className="tiny muted">{e.title}・第{e.hiredWeek}週入社</span>
                </div>
                <div className="skills">
                  {BIZ_SKILLS.map((k) => (
                    <span key={k} className="skill" title={`${BIZ_SKILL_NAMES[k]} ${e.skills[k]}（経験 ${Math.round(e.exp[k] * 10) / 10}/${e.skills[k] * 4}）`}>
                      {BIZ_SKILL_NAMES[k]} <b>{'★'.repeat(e.skills[k])}</b>
                    </span>
                  ))}
                </div>
              </div>
              <div className="stack tight">
                <div className="small row tight">
                  満足度 <Meter value={e.satisfaction} tone={satTone(e.satisfaction)} /> <b>{Math.round(e.satisfaction)}</b>
                  <button className="btn small ghost" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>
                    {open === e.id ? '閉じる' : 'なぜ？'}
                  </button>
                </div>
                {open === e.id && (
                  <ul className="tiny sat-parts">
                    <li>基本 55</li>
                    {parts.parts.map((p) => (
                      <li key={p.label} className={p.v >= 0 ? 'good-t' : 'bad-t'}>
                        {p.label} {p.v >= 0 ? '+' : ''}
                        {Math.round(p.v)}
                      </li>
                    ))}
                    <li>→ 目標 {Math.round(parts.target)}（毎週3割ずつ近づく）</li>
                  </ul>
                )}
                <div className="tiny muted">疲れ {Math.round(e.fatigue)}</div>
              </div>
              <div className="stack tight">
                <div className="small row tight">
                  週給 <b className="num">{e.salary}万円</b>
                  <button className="btn small" onClick={() => dispatch({ type: 'setSalary', id: e.id, salary: e.salary + 0.5 })} aria-label="給料を上げる">
                    ＋
                  </button>
                  <button className="btn small" onClick={() => dispatch({ type: 'setSalary', id: e.id, salary: e.salary - 0.5 })} aria-label="給料を下げる">
                    −
                  </button>
                </div>
                <div className={`tiny ${e.salary < mk * 0.9 ? 'bad-t' : 'muted'}`}>相場 {mk.toFixed(1)}万円/週</div>
              </div>
              <div className="stack tight">
                <select value={e.assign ?? ''} onChange={(ev) => dispatch({ type: 'assign', id: e.id, to: ev.target.value || null })} aria-label={`${e.name} の配属`}>
                  <option value="">待機</option>
                  <option value="it">情報システム部（故障の復旧・攻撃の見張り）</option>
                  {s.businesses.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <button
                  className="btn small danger"
                  onClick={() => {
                    if (confirm(`${e.name} を解雇しますか？（解雇予告手当 ${Math.round(e.salary * 4)}万円。ほかの社員の満足度も下がります）`)) dispatch({ type: 'fire', id: e.id });
                  }}
                >
                  解雇
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// 財務
// ------------------------------------------------------------
export function MoneyTab() {
  const { s, dispatch } = useBiz();
  const [amt, setAmt] = useState(300);
  const fixed = weeklyFixed(s);
  const last = s.history[s.history.length - 1];
  const h = s.history.slice(-26);
  return (
    <div className="stack">
      <div className="cols">
        <div className="card stack">
          <h3>毎週かかるお金（固定費）</h3>
          <table className="small">
            <tbody>
              {Object.entries(fixed).map(([k, v]) => (
                <tr key={k}>
                  <th>{k}</th>
                  <td className="right num">{man(v)}</td>
                </tr>
              ))}
              <tr>
                <th>合計</th>
                <td className="right num">
                  <b>{man(fixedTotal(s))}</b>
                </td>
              </tr>
            </tbody>
          </table>
          <div className="tiny muted">
            売上に関係なくかかる <T id="break-even">固定費</T>。これを粗利でまかなえると黒字です。
          </div>
        </div>
        <div className="card stack">
          <h3>先週の損益</h3>
          {last ? (
            <table className="small">
              <tbody>
                <tr>
                  <th>売上</th>
                  <td className="right num">{man(last.revenue)}</td>
                </tr>
                {Object.entries(last.breakdown)
                  .filter(([, v]) => v > 0.05)
                  .map(([k, v]) => (
                    <tr key={k}>
                      <th>− {k}</th>
                      <td className="right num">{man(v)}</td>
                    </tr>
                  ))}
                <tr>
                  <th>利益</th>
                  <td className={`right num ${last.profit >= 0 ? 'good-t' : 'bad-t'}`}>
                    <b>{signed(last.profit)}</b>
                  </td>
                </tr>
              </tbody>
            </table>
          ) : (
            <div className="muted small">まだ1週間たっていません。</div>
          )}
        </div>
      </div>
      <div className="cols">
        <div className="card stack">
          <h3>利益の推移</h3>
          {h.length >= 2 ? <LineChart labels={h.map((x) => fmtDateShort(x.week))} series={[{ name: '利益', values: h.map((x) => x.profit), color: 'var(--series-1)' }]} format={(v) => `${Math.round(v)}`} /> : <div className="muted small">2週間以上進めると表示されます。</div>}
          <div className="small">
            資金 {man(s.money)}・会社の価値のめやす <b>{man(companyValue(s))}</b>
            <div className="tiny muted">価値 ＝ 資金 − 借入 ＋ 設備の半分 ＋ 最近の週の利益 × 52週 × 3年分</div>
          </div>
        </div>
        <div className="card stack">
          <h3>
            銀行（<T id="loan">借入</T>）
          </h3>
          <div className="small">
            借入金 <b>{man(s.loan)}</b>／上限 {man(loanLimit(s))}（評判と売上で増える）・年利2%
          </div>
          <div className="row">
            <input type="number" value={amt} min={10} step={50} onChange={(e) => setAmt(Number(e.target.value))} style={{ width: 100 }} aria-label="金額（万円）" />
            <span className="small">万円を</span>
            <button className="btn" onClick={() => dispatch({ type: 'borrow', amount: amt })} disabled={s.loan + amt > loanLimit(s)}>
              借りる
            </button>
            <button className="btn" onClick={() => dispatch({ type: 'repay', amount: amt })} disabled={!s.loan}>
              返す
            </button>
          </div>
          <div className="tiny muted">資金が −1,000万円を下回り、もう借りられなくなると倒産です。</div>
          <div className="tiny muted">サイバー攻撃が成功する確率（攻撃1回あたり）：約{Math.round(attackRisk(s) * 100)}%</div>
        </div>
      </div>
    </div>
  );
}
