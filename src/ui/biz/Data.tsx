// データベースとターミナルの画面
// データベース：SQL でテーブルを作り、事業が記録したデータを分析する
// ターミナル：コマンドと SQL を直接打ち込んで会社とシステムを操作する
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DATA_TABLES, tablesFor } from '../../core/biz/catalog';
import { columnsOf, serverRunning } from '../../core/biz/model';
import { serversByRole } from '../../core/biz/network';
import { execSql, isReadOnly, type SqlResult } from '../../core/biz/sql';
import { runCommand, type TermLine } from '../../core/biz/terminal';
import type { Value } from '../../core/biz/types';
import { T } from '../common';
import { useBiz } from './BizApp';

function ResultTable({ columns, rows }: { columns: string[]; rows: Value[][] }) {
  return (
    <div className="scroll-x">
      <table className="small sql-table">
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 100).map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j} className={typeof v === 'number' ? 'right num' : ''}>
                  {v === null ? <span className="muted">NULL</span> : typeof v === 'number' ? (Number.isInteger(v) ? v : Math.round(v * 100) / 100).toLocaleString() : v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 100 && <div className="tiny muted">（最初の100行だけ表示）</div>}
    </div>
  );
}

const SAMPLES: { label: string; sql: string }[] = [
  { label: 'テーブルの一覧', sql: 'SHOW TABLES;' },
  { label: '曜日ごとの売れ方', sql: 'SELECT day % 7 AS 曜日, SUM(qty) AS 売れた数, SUM(amount) AS 売上 FROM sales GROUP BY day % 7 ORDER BY 曜日;' },
  { label: '商品ごとの売上', sql: 'SELECT product, SUM(qty), SUM(amount) AS total FROM sales GROUP BY product ORDER BY total DESC;' },
  { label: '最近の注文', sql: 'SELECT * FROM orders ORDER BY id DESC LIMIT 10;' },
  { label: '注文と商品を結合', sql: 'SELECT products.category, COUNT(*) AS 件数, SUM(orders.amount) AS 売上 FROM orders JOIN products ON orders.product_id = products.id GROUP BY products.category;' },
  { label: 'プラン別の契約者', sql: 'SELECT plan, COUNT(*) FROM users GROUP BY plan;' },
  { label: '索引を使うか調べる', sql: "EXPLAIN SELECT * FROM users WHERE email = 'user1@example.com';" },
];

export function DatabaseTab() {
  const { s, dispatch } = useBiz();
  const [sql, setSql] = useState('SHOW TABLES;');
  const [res, setRes] = useState<SqlResult | null>(null);
  const dbs = serversByRole(s, 'db').filter((d) => serverRunning(s, d.item.id));
  const need = [...new Set(s.businesses.flatMap((b) => tablesFor(b.template, b.channel)))];

  const run = (src = sql) => {
    // 結果はコピーで計算して見せ、書き換える文は reducer にも送る（同じ結果になる）
    const r = execSql(structuredClone(s.db), src);
    setRes(r);
    if (r.ok && !isReadOnly(src)) dispatch({ type: 'sql', sql: src });
  };

  return (
    <div className="stack">
      <div className="cols">
        <div className="card stack tight">
          <h3>
            事業に必要な <T id="database">テーブル</T>
          </h3>
          <div className={`small ${dbs.length ? 'good-t' : 'bad-t'}`}>
            {dbs.length ? `✓ DBサーバー ${dbs.map((d) => d.item.id).join('・')} が動いています` : '✕ DBサーバーがありません。オフィスかデータセンターにラックとサーバーを置き、役割を DB にしましょう（テーブルの設計は先にできます）。'}
          </div>
          {!need.length && <div className="muted small">事業を始めると、記録に使うテーブルがここに出ます。</div>}
          {need.map((t) => {
            const has = s.db.tables.find((x) => x.name === t);
            const okCols = has && columnsOf(t).every((c) => has.columns.some((x) => x.name === c));
            return (
              <div key={t} className="stack tight need-table">
                <div className="small">
                  {okCols ? '✓' : '✕'} <b>{t}</b>：{DATA_TABLES[t].why}
                </div>
                {!okCols && (
                  <div className="row tight">
                    <code className="tiny">{DATA_TABLES[t].sql}</code>
                    <button className="btn small" onClick={() => setSql(DATA_TABLES[t].sql)}>
                      入力欄へ
                    </button>
                  </div>
                )}
                {has && !okCols && <div className="tiny bad-t">列が足りません（必要：{columnsOf(t).join(', ')}）。DROP TABLE {t}; で消して作り直せます。</div>}
              </div>
            );
          })}
        </div>
        <div className="card stack tight">
          <h3>
            <T id="sql">SQL</T> を実行
          </h3>
          <textarea
            className="code"
            rows={4}
            value={sql}
            onChange={(e) => setSql(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run();
            }}
            spellCheck={false}
            aria-label="SQL"
          />
          <div className="row tight">
            <button className="btn primary small" onClick={() => run()}>
              ▶ 実行（Ctrl+Enter）
            </button>
            {SAMPLES.map((x) => (
              <button key={x.label} className="btn small ghost" onClick={() => setSql(x.sql)} title={x.sql}>
                {x.label}
              </button>
            ))}
          </div>
          {res && (
            <div className="stack tight">
              {res.columns && res.rows && <ResultTable columns={res.columns} rows={res.rows} />}
              <div className={`small ${res.ok ? 'good-t' : 'bad-t'}`}>{res.message}</div>
              {res.plan && !/^\s*explain/i.test(sql) && (
                <div className="tiny muted">
                  <T id="explain">実行計画</T>：{res.plan}
                </div>
              )}
            </div>
          )}
          <div className="tiny muted">使える文：SELECT（WHERE・JOIN・GROUP BY・ORDER BY・LIMIT・COUNT/SUM/AVG/MIN/MAX）・INSERT・UPDATE・DELETE・CREATE TABLE・CREATE INDEX・DROP・SHOW TABLES・DESCRIBE・EXPLAIN</div>
        </div>
      </div>
      <div className="table-grid">
        {s.db.tables.map((t) => (
          <div key={t.name} className="card stack tight">
            <div className="spread">
              <b>🗃️ {t.name}</b>
              <span className="tiny muted">本番 {t.total.toLocaleString()}行（見本 {t.rows.length}行）</span>
            </div>
            <table className="small">
              <tbody>
                {t.columns.map((c) => {
                  const idx = t.indexes.find((i) => i.column === c.name);
                  return (
                    <tr key={c.name}>
                      <th>{c.name}</th>
                      <td className="tiny muted">{c.type.toUpperCase()}</td>
                      <td className="tiny">{c.pk ? '🔑 主キー' : idx ? `⚡ 索引 ${idx.name}` : ''}</td>
                      <td>
                        {!c.pk && !idx && (
                          <button className="btn small ghost" onClick={() => setSql(`CREATE INDEX idx_${t.name}_${c.name} ON ${t.name} (${c.name});`)} title="この列に索引を作る SQL を入力欄へ">
                            索引
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {t.rows.length > 0 && <ResultTable columns={t.columns.map((c) => c.name)} rows={t.rows.slice(-5)} />}
            <div className="row tight">
              <button className="btn small" onClick={() => setSql(`SELECT * FROM ${t.name} LIMIT 20;`)}>
                中身を見る
              </button>
              <button className="btn small ghost" onClick={() => setSql(`DROP TABLE ${t.name};`)}>
                消す…
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// ターミナル（画面を切り替えても内容が残るように、外側に持つ）
// ------------------------------------------------------------
const screenLines: TermLine[] = [];
const history: string[] = [];

export function TerminalTab() {
  const { s, dispatch } = useBiz();
  const [lines, setLines] = useState<TermLine[]>(() => (screenLines.length ? screenLines : [{ kind: 'out', text: `${s.companyName} 社内システムへようこそ。help でコマンドの一覧、SQL はそのまま入力できます。` }]));
  const [input, setInput] = useState('');
  const [hi, setHi] = useState(history.length);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const prompt = `${s.ceoName}@${s.companyName}:~$`;

  useEffect(() => {
    screenLines.splice(0, screenLines.length, ...lines.slice(-400));
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [lines]);

  const exec = (src: string) => {
    const r = runCommand(s, src);
    if (src.trim()) history.push(src);
    setHi(history.length);
    if (r.clear) setLines([]);
    else setLines((x) => [...x, { kind: 'out', text: `${prompt} ${src}` }, ...r.lines]);
    for (const a of r.actions) dispatch(a);
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      exec(input);
      setInput('');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const i = Math.max(0, hi - 1);
      setHi(i);
      setInput(history[i] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const i = Math.min(history.length, hi + 1);
      setHi(i);
      setInput(history[i] ?? '');
    }
  };

  return (
    <div className="stack">
      <div className="terminal" onClick={() => box.current?.focus()}>
        {lines.map((l, i) =>
          l.kind === 'table' ? (
            <ResultTable key={i} columns={l.columns!} rows={l.rows!} />
          ) : (
            <div key={i} className={`tl ${l.kind}`}>
              {l.text}
            </div>
          ),
        )}
        <div className="tl prompt-line">
          <span className="prompt">{prompt}</span>
          <input ref={box} value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={key} autoFocus spellCheck={false} aria-label="コマンドを入力" autoComplete="off" />
        </div>
        <div ref={end} />
      </div>
      <div className="row tight">
        {['help', 'status', 'nodes', 'scan', 'ping rt1 internet', 'traceroute pc1 internet', 'SHOW TABLES', 'next'].map((c) => (
          <button key={c} className="btn small ghost" onClick={() => exec(c)}>
            {c}
          </button>
        ))}
      </div>
      <div className="tiny muted">↑↓ キーで前に入力したコマンドを呼び出せます。</div>
    </div>
  );
}
