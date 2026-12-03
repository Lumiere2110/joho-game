// 経営サンドボックスのアプリ全体：状態・上部バー・画面タブ・時間の進行・用語の説明
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { reduceBiz, type BizAction } from '../../core/biz/game';
import type { BizTab } from '../../core/biz/guide';
import { avgSatisfaction, companyValue } from '../../core/biz/model';
import { clearBiz, loadBiz, saveBiz } from '../../core/biz/save';
import type { BizState } from '../../core/biz/types';
import type { Action } from '../../core/game';
import { TERMS } from '../../core/glossary';
import { fmtDate } from '../../core/time';
import type { GameState } from '../../core/types';
import { GlossaryModal, TermModal } from '../App';
import { GameCtx, Modal, type Ctx } from '../common';
import { StudyScreen } from '../Study';
import { BusinessTab, DashboardTab, MoneyTab, StaffTab } from './Manage';
import { NetworkTab } from './Network';
import { SitesTab } from './Sites';
import { DatabaseTab, TerminalTab } from './Data';
import { MarketTab, ObjectsTab } from './World';

export interface BizCtxValue {
  s: BizState;
  dispatch: (a: BizAction) => void;
  tab: BizTab;
  setTab: (t: BizTab) => void;
  openTerm: (id: string) => void;
  /** 画面をまたいで選んでいる機器（拠点・ネットワーク画面で共有） */
  focus: string | null;
  setFocus: (id: string | null) => void;
}
export const BizCtx = createContext<BizCtxValue>(null!);
export const useBiz = () => useContext(BizCtx);

const TABS: { id: BizTab; label: string; icon: string }[] = [
  { id: 'dash', label: '経営ダッシュボード', icon: '📊' },
  { id: 'biz', label: '事業', icon: '💼' },
  { id: 'market', label: '市場', icon: '⚔️' },
  { id: 'sites', label: '拠点・設備', icon: '🏗️' },
  { id: 'net', label: 'ネットワーク', icon: '🔌' },
  { id: 'db', label: 'データベース', icon: '🗃️' },
  { id: 'objects', label: 'オブジェクト', icon: '🧊' },
  { id: 'term', label: 'ターミナル', icon: '⌨️' },
  { id: 'staff', label: '社員', icon: '👥' },
  { id: 'money', label: '財務', icon: '💴' },
  { id: 'study', label: '勉強会', icon: '🧩' },
];

type Root = BizState | null;
function rootReduce(s: Root, a: BizAction): Root {
  if (a.type === 'newGame') return reduceBiz(null as unknown as BizState, a);
  return s ? reduceBiz(s, a) : s;
}

export const man = (n: number) => `${Math.round(n).toLocaleString('ja-JP')}万円`;
export const signed = (n: number) => `${n >= 0 ? '+' : '−'}${Math.abs(Math.round(n)).toLocaleString('ja-JP')}万円`;

export function BizApp({ onExit }: { onExit: () => void }) {
  const [state, dispatch] = useReducer(rootReduce, null, () => loadBiz());
  const [tab, setTabRaw] = useState<BizTab>('dash');
  const [focus, setFocus] = useState<string | null>(null);
  const [term, setTerm] = useState<string | null>(null);
  const [glossary, setGlossary] = useState(false);
  const [help, setHelp] = useState(false);
  const [auto, setAuto] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const prevWeek = useRef(state?.week ?? 0);

  useEffect(() => {
    if (state) saveBiz(state);
  }, [state]);

  const setTab = useCallback((t: BizTab) => {
    setTabRaw(t);
    window.scrollTo(0, 0);
  }, []);
  const openTerm = useCallback((id: string) => {
    setTerm(id);
    dispatch({ type: 'learnTerm', id });
  }, []);

  // 自動で進める（障害・攻撃・退職があったら止める）
  useEffect(() => {
    if (!auto || !state || state.gameOver) return;
    const t = setTimeout(() => dispatch({ type: 'nextWeek' }), 1500);
    return () => clearTimeout(t);
  }, [auto, state]);
  useEffect(() => {
    if (!state) return;
    if (state.week !== prevWeek.current) {
      prevWeek.current = state.week;
      const last = state.history[state.history.length - 1];
      const bad = last?.incidents.find((i) => i.kind !== 'info');
      if (bad) {
        setNotice(`${bad.title}：${bad.detail}`);
        setAuto(false);
      }
      if (state.gameOver) setAuto(false);
    }
  }, [state]);

  const value = useMemo<BizCtxValue | null>(() => (state ? { s: state, dispatch, tab, setTab, openTerm, focus, setFocus } : null), [state, tab, setTab, openTerm, focus]);

  // 受託開発モードの部品（用語リンク・勉強会・プログラム）をそのまま使うための橋渡し
  const shim = useMemo<Ctx | null>(
    () =>
      state
        ? {
            s: { knownTerms: state.knownTerms, drills: state.drills } as unknown as GameState,
            dispatch: (a: Action) => {
              if (a.type === 'solveDrill') dispatch({ type: 'solveDrill', id: a.id, blocks: a.blocks });
              if (a.type === 'learnTerm') dispatch({ type: 'learnTerm', id: a.id });
            },
            openTerm,
            mode: 'detail',
            screen: 'study',
            setScreen: () => undefined,
            sel: null,
            setSel: () => undefined,
            frozen: false,
          }
        : null,
    [state, openTerm],
  );

  if (!state || !value || !shim) return <Founding onStart={(companyName, ceoName) => dispatch({ type: 'newGame', seed: (Date.now() % 2147483647) | 0, companyName, ceoName })} onExit={onExit} />;

  const last = state.history[state.history.length - 1];
  return (
    <BizCtx.Provider value={value}>
      <GameCtx.Provider value={shim}>
        <header className="topbar biz-top">
          <div className="tb-brand">
            <div className="logo-mark">経</div>
            <div>
              <div className="tb-name">{state.companyName}</div>
              <div className="tiny muted">社長 {state.ceoName}</div>
            </div>
          </div>
          <div className="tb-stats">
            <Stat label="日付" value={`${fmtDate(state.week)}`} sub={`第${state.week}週`} />
            <Stat label="資金" value={man(state.money)} tone={state.money < 0 ? 'bad' : undefined} />
            <Stat label="先週の利益" value={last ? signed(last.profit) : '—'} tone={last ? (last.profit >= 0 ? 'good' : 'bad') : undefined} />
            <Stat label="評判" value={`${Math.round(state.reputation)}`} />
            <Stat label="社員満足度" value={state.employees.length ? `${Math.round(avgSatisfaction(state))}` : '—'} tone={state.employees.length && avgSatisfaction(state) < 40 ? 'bad' : undefined} />
            <Stat label="企業価値" value={man(companyValue(state))} />
          </div>
          <div className="tb-time" role="group" aria-label="時間の進み方">
            <button className="btn primary small" onClick={() => dispatch({ type: 'nextWeek' })} disabled={state.gameOver || auto}>
              ▶ 1週間進める
            </button>
            <button className={`tbtn ${auto ? 'on' : ''}`} onClick={() => setAuto(!auto)} disabled={state.gameOver} title={auto ? '止める' : '自動で進める（1.5秒で1週間。事故があると止まる）'} aria-label={auto ? '一時停止' : '自動で進める'}>
              {auto ? '⏸' : '⏩'}
            </button>
          </div>
          <div className="tb-tools">
            <button className="btn small" onClick={() => setGlossary(true)}>
              用語集 {state.knownTerms.length}/{TERMS.length}
            </button>
            <button className="btn ghost small" onClick={() => setHelp(true)}>
              遊び方・メニュー
            </button>
          </div>
        </header>
        <nav className="screens" aria-label="画面の切り替え">
          {TABS.map((x) => (
            <button key={x.id} className={`scr ${tab === x.id ? 'on' : ''}`} onClick={() => setTab(x.id)} aria-current={tab === x.id ? 'page' : undefined}>
              <span aria-hidden="true">{x.icon}</span> {x.label}
            </button>
          ))}
        </nav>
        {notice && (
          <div className="pausebar" role="status">
            <span>⚠ {notice}</span>
            <button className="btn ghost small" onClick={() => setNotice(null)} aria-label="閉じる">
              ✕
            </button>
          </div>
        )}
        {state.gameOver && (
          <div className="pausebar bad" role="alert">
            <span>倒産しました。メニューから新しい会社を作れます。</span>
          </div>
        )}
        <main className="main wide">
          {tab === 'dash' && <DashboardTab />}
          {tab === 'biz' && <BusinessTab />}
          {tab === 'market' && <MarketTab />}
          {tab === 'objects' && <ObjectsTab />}
          {tab === 'sites' && <SitesTab />}
          {tab === 'net' && <NetworkTab />}
          {tab === 'db' && <DatabaseTab />}
          {tab === 'term' && <TerminalTab />}
          {tab === 'staff' && <StaffTab />}
          {tab === 'money' && <MoneyTab />}
          {tab === 'study' && <StudyScreen />}
        </main>
        {term && <TermModal id={term} onClose={() => setTerm(null)} />}
        {glossary && (
          <GlossaryModal
            onClose={() => setGlossary(false)}
            onPick={(id: string) => {
              setGlossary(false);
              openTerm(id);
            }}
          />
        )}
        {help && <HelpModal onClose={() => setHelp(false)} onExit={onExit} />}
      </GameCtx.Provider>
    </BizCtx.Provider>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="stat">
      <div className="k">{label}</div>
      <div className={`v num ${tone === 'bad' ? 'neg' : tone === 'good' ? 'pos' : ''}`}>{value}</div>
      {sub && <div className="tiny muted">{sub}</div>}
    </div>
  );
}

function Founding({ onStart, onExit }: { onStart: (company: string, ceo: string) => void; onExit: () => void }) {
  const [company, setCompany] = useState('ルミエール株式会社');
  const [ceo, setCeo] = useState('');
  return (
    <div className="title-screen">
      <div className="card title-card stack">
        <div className="row">
          <div className="logo-mark big">経</div>
          <div>
            <h1>会社をつくる</h1>
            <div className="muted">経営サンドボックス — あなたは創業者兼社長</div>
          </div>
        </div>
        <p>
          資本金 1,000万円から、何をしてもかまいません。カフェ、雑貨店、ネット通販、クラウドサービス、受託開発、それとも自分だけの事業？
          店舗やオフィスを借りて設備を置き、ネットワークとデータベースを組み立て、社員を雇って、利益と社員の満足度を高めながら会社を大きくしましょう。
        </p>
        <label className="stack small">
          <span>会社の名前</span>
          <input type="text" value={company} onChange={(e) => setCompany(e.target.value)} maxLength={24} />
        </label>
        <label className="stack small">
          <span>社長（あなた）の名前</span>
          <input type="text" value={ceo} onChange={(e) => setCeo(e.target.value)} maxLength={16} placeholder="例：青木 ハルト" />
        </label>
        <div className="row">
          <button className="btn ghost" onClick={onExit}>
            ← モード選択へ
          </button>
          <button className="btn primary big" style={{ marginLeft: 'auto' }} disabled={!company.trim()} onClick={() => onStart(company.trim(), ceo.trim() || '社長')}>
            会社を設立する
          </button>
        </div>
      </div>
    </div>
  );
}

function HelpModal({ onClose, onExit }: { onClose: () => void; onExit: () => void }) {
  return (
    <Modal onClose={onClose} wide>
      <h2>遊び方（経営サンドボックス）</h2>
      <div className="stack small">
        <p>
          あなたは会社の<b>創業者兼社長</b>です。決まったゴールはありません。事業を自由に作り、<b>利益</b>と<b>社員の満足度</b>を高めながら会社を発展させましょう。ダッシュボードの「実績」が目安になります。
        </p>
        <ol className="stack" style={{ paddingLeft: 20 }}>
          <li>
            <b>拠点・設備</b>：店舗・オフィス・データセンターを借り、マス目に設備を置きます。立地で家賃と人通りが変わります。
          </li>
          <li>
            <b>事業</b>：ひな形（カフェ・雑貨店・ネット通販・SaaS・受託開発）か、名前・売り物・売り方・値段を自由に決めた事業を始めます。✕ の項目が足りないもの、「足かせ」が伸びを止めているところです。
          </li>
          <li>
            <b>ネットワーク</b>：ルーターをインターネットにつなぎ、スイッチ・無線AP・ファイアウォールで機器をつなぎます。外からサーバーに入れるのは、ルーターとファイアウォールで開けたポートだけです。
          </li>
          <li>
            <b>データベース</b>：SQL でテーブルを作り、データを分析します。よく探す列に索引を作ると速くなります。
          </li>
          <li>
            <b>ターミナル</b>：コマンド（ping・traceroute・scan・open など）と SQL を直接入力できます。help で一覧。
          </li>
          <li>
            <b>社員</b>：採用・配属・給料・残業・福利厚生を決めます。腕前が上がると相場の給料も上がり、据え置くと不満がたまります。
          </li>
        </ol>
        <p>
          経営と技術はつながっています。レジがネットにつながらないとキャッシュレスのお客さんを逃し、索引がないとサイトが遅くなって売れなくなり、危ないポートを開けると情報漏えいで大損します。逆に、売上が伸びるとアクセスが増え、サーバーや回線の増強が必要になります。
        </p>
        <p className="muted">進行は自動でブラウザに保存されます。青い点線の言葉をクリックすると用語の説明が出て、用語集に登録されます。</p>
        <div className="row">
          <button className="btn" onClick={onExit}>
            モード選択へ
          </button>
          <button
            className="btn danger"
            onClick={() => {
              if (confirm('この会社のセーブデータを消して、最初からやり直しますか？')) {
                clearBiz();
                location.reload();
              }
            }}
          >
            会社をたたんで最初から
          </button>
          <button className="btn primary" style={{ marginLeft: 'auto' }} onClick={onClose}>
            閉じる
          </button>
        </div>
      </div>
    </Modal>
  );
}
