// ============================================================
// 小さな SQL エンジン — ゲームの中のデータベースを、本物と同じ書き方の SQL で操作する
// 使える文：
//   CREATE TABLE t (列 型 [PRIMARY KEY], ...)   DROP TABLE t
//   CREATE INDEX 名前 ON t (列)                DROP INDEX 名前
//   INSERT INTO t [(列, ...)] VALUES (...), (...)
//   SELECT 列|*|COUNT(*)|SUM(列)|AVG|MIN|MAX [AS 別名] FROM t [JOIN t2 ON 条件]
//          [WHERE 条件] [GROUP BY 列] [ORDER BY 列 [DESC]] [LIMIT n]
//   UPDATE t SET 列 = 式 [, ...] [WHERE 条件]    DELETE FROM t [WHERE 条件]
//   SHOW TABLES   DESCRIBE t   EXPLAIN SELECT ...（索引を使うか、何行読むかを表示）
// 処理の流れ：文字を「トークン」に分ける → 文の形を読み取る（構文解析）→ 実行する
// ============================================================
import type { ColType, Database, Table, Value } from './types';

export const MAX_ROWS = 300; // セーブが大きくなりすぎないよう、各テーブルが持つ行の上限（古いものから消す）

export interface SqlResult {
  ok: boolean;
  message: string;
  columns?: string[];
  rows?: Value[][];
  changed?: boolean; // データベースを変えたか
  plan?: string; // 索引を使ったか（EXPLAIN）
}

class SqlError extends Error {}

// ------------------------------------------------------------
// 字句解析（トークンに分ける）
// ------------------------------------------------------------
type Tok = { t: 'id' | 'num' | 'str' | 'sym' | 'end'; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '-' && src[i + 1] === '-') {
      while (i < src.length && src[i] !== '\n') i++; // -- から行末まではコメント
      continue;
    }
    if (c === "'") {
      let s = '';
      i++;
      while (i < src.length) {
        if (src[i] === "'" && src[i + 1] === "'") {
          s += "'";
          i += 2;
        } else if (src[i] === "'") break;
        else s += src[i++];
      }
      if (i >= src.length) throw new SqlError('文字列の終わりの「\'」がありません。');
      i++;
      out.push({ t: 'str', v: s });
      continue;
    }
    if (/[0-9]/.test(c)) {
      let s = '';
      while (i < src.length && /[0-9.]/.test(src[i])) s += src[i++];
      out.push({ t: 'num', v: s });
      continue;
    }
    if (/[\p{L}_]/u.test(c)) {
      let s = '';
      while (i < src.length && /[\p{L}\p{N}_]/u.test(src[i])) s += src[i++];
      out.push({ t: 'id', v: s });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '!=', '<>'].includes(two)) {
      out.push({ t: 'sym', v: two });
      i += 2;
      continue;
    }
    if ('(),;*=<>.+-/'.includes(c)) {
      out.push({ t: 'sym', v: c });
      i++;
      continue;
    }
    throw new SqlError(`「${c}」は使えない文字です。`);
  }
  out.push({ t: 'end', v: '' });
  return out;
}

// ------------------------------------------------------------
// 構文解析
// ------------------------------------------------------------
type Expr =
  | { k: 'lit'; v: Value }
  | { k: 'col'; table?: string; name: string }
  | { k: 'star' }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'not'; a: Expr }
  | { k: 'isnull'; a: Expr; not: boolean }
  | { k: 'fn'; name: string; arg: Expr };

const AGG = ['count', 'sum', 'avg', 'min', 'max'];

class Parser {
  i = 0;
  constructor(private toks: Tok[]) {}
  peek(n = 0) {
    return this.toks[this.i + n];
  }
  kw(word: string) {
    const t = this.peek();
    if (t.t === 'id' && t.v.toLowerCase() === word) {
      this.i++;
      return true;
    }
    return false;
  }
  need(word: string) {
    if (!this.kw(word)) throw new SqlError(`「${word.toUpperCase()}」が必要です（「${this.peek().v || '文の終わり'}」の前）。`);
  }
  sym(v: string) {
    const t = this.peek();
    if (t.t === 'sym' && t.v === v) {
      this.i++;
      return true;
    }
    return false;
  }
  needSym(v: string) {
    if (!this.sym(v)) throw new SqlError(`「${v}」が必要です（「${this.peek().v || '文の終わり'}」の前）。`);
  }
  ident(what = '名前') {
    const t = this.peek();
    if (t.t !== 'id') throw new SqlError(`${what}が必要です（「${t.v || '文の終わり'}」）。`);
    this.i++;
    return t.v.toLowerCase();
  }
  end() {
    this.sym(';');
    if (this.peek().t !== 'end') throw new SqlError(`「${this.peek().v}」から後ろが読み取れません。`);
  }

  expr(): Expr {
    let a = this.and();
    while (this.kw('or')) a = { k: 'bin', op: 'or', a, b: this.and() };
    return a;
  }
  and(): Expr {
    let a = this.not();
    while (this.kw('and')) a = { k: 'bin', op: 'and', a, b: this.not() };
    return a;
  }
  not(): Expr {
    if (this.kw('not')) return { k: 'not', a: this.not() };
    return this.cmp();
  }
  cmp(): Expr {
    const a = this.add();
    const t = this.peek();
    if (t.t === 'sym' && ['=', '!=', '<>', '<', '>', '<=', '>='].includes(t.v)) {
      this.i++;
      return { k: 'bin', op: t.v === '<>' ? '!=' : t.v, a, b: this.add() };
    }
    if (this.kw('like')) return { k: 'bin', op: 'like', a, b: this.add() };
    if (this.kw('is')) {
      const not = this.kw('not');
      this.need('null');
      return { k: 'isnull', a, not };
    }
    return a;
  }
  add(): Expr {
    let a = this.mul();
    for (;;) {
      if (this.sym('+')) a = { k: 'bin', op: '+', a, b: this.mul() };
      else if (this.sym('-')) a = { k: 'bin', op: '-', a, b: this.mul() };
      else return a;
    }
  }
  mul(): Expr {
    let a = this.prim();
    for (;;) {
      if (this.sym('*')) a = { k: 'bin', op: '*', a, b: this.prim() };
      else if (this.sym('/')) a = { k: 'bin', op: '/', a, b: this.prim() };
      else return a;
    }
  }
  prim(): Expr {
    const t = this.peek();
    if (this.sym('(')) {
      const e = this.expr();
      this.needSym(')');
      return e;
    }
    if (this.sym('-')) return { k: 'bin', op: '-', a: { k: 'lit', v: 0 }, b: this.prim() };
    if (t.t === 'num') {
      this.i++;
      return { k: 'lit', v: Number(t.v) };
    }
    if (t.t === 'str') {
      this.i++;
      return { k: 'lit', v: t.v };
    }
    if (t.t === 'id') {
      const low = t.v.toLowerCase();
      if (low === 'null') {
        this.i++;
        return { k: 'lit', v: null };
      }
      if (AGG.includes(low) && this.peek(1).v === '(') {
        this.i += 2;
        const arg: Expr = this.sym('*') ? { k: 'star' } : this.expr();
        this.needSym(')');
        return { k: 'fn', name: low, arg };
      }
      this.i++;
      if (this.sym('.')) return { k: 'col', table: low, name: this.ident('列の名前') };
      return { k: 'col', name: low };
    }
    throw new SqlError(`「${t.v || '文の終わり'}」の場所に値か列の名前が必要です。`);
  }
}

// ------------------------------------------------------------
// 実行
// ------------------------------------------------------------
type Row = Map<string, Value>;

const hasAgg = (e: Expr): boolean => e.k === 'fn' || (e.k === 'bin' && (hasAgg(e.a) || hasAgg(e.b))) || ((e.k === 'not' || e.k === 'isnull') && hasAgg(e.a));

function exprName(e: Expr): string {
  if (e.k === 'col') return e.table ? `${e.table}.${e.name}` : e.name;
  if (e.k === 'fn') return `${e.name.toUpperCase()}(${e.arg.k === 'star' ? '*' : exprName(e.arg)})`;
  if (e.k === 'lit') return String(e.v);
  if (e.k === 'bin') return `${exprName(e.a)} ${e.op} ${exprName(e.b)}`;
  return '式';
}

const truthy = (v: Value) => v !== null && v !== 0 && v !== '';

function evalE(e: Expr, row: Row, group?: Row[]): Value {
  switch (e.k) {
    case 'lit':
      return e.v;
    case 'star':
      return 1;
    case 'col': {
      const key = e.table ? `${e.table}.${e.name}` : e.name;
      if (!row.has(key)) throw new SqlError(`列「${key}」がありません。`);
      return row.get(key)!;
    }
    case 'not':
      return truthy(evalE(e.a, row, group)) ? 0 : 1;
    case 'isnull': {
      const isN = evalE(e.a, row, group) === null;
      return (e.not ? !isN : isN) ? 1 : 0;
    }
    case 'fn': {
      if (!group) throw new SqlError(`${e.name.toUpperCase()}() は SELECT の列か ORDER BY で使います。`);
      const vals = e.arg.k === 'star' ? group.map(() => 1) : group.map((r) => evalE(e.arg, r)).filter((v) => v !== null);
      if (e.name === 'count') return vals.length;
      const nums = vals.map(Number).filter((n) => !Number.isNaN(n));
      if (!nums.length) return null;
      if (e.name === 'sum') return nums.reduce((a, b) => a + b, 0);
      if (e.name === 'avg') return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
      if (e.name === 'min') return Math.min(...nums);
      return Math.max(...nums);
    }
    case 'bin': {
      if (e.op === 'and') return truthy(evalE(e.a, row, group)) && truthy(evalE(e.b, row, group)) ? 1 : 0;
      if (e.op === 'or') return truthy(evalE(e.a, row, group)) || truthy(evalE(e.b, row, group)) ? 1 : 0;
      const a = evalE(e.a, row, group);
      const b = evalE(e.b, row, group);
      if (a === null || b === null) return null; // NULL との比較・計算は NULL（「分からない」）
      switch (e.op) {
        case '=':
          return a == b ? 1 : 0;
        case '!=':
          return a != b ? 1 : 0;
        case '<':
          return a < b ? 1 : 0;
        case '>':
          return a > b ? 1 : 0;
        case '<=':
          return a <= b ? 1 : 0;
        case '>=':
          return a >= b ? 1 : 0;
        case 'like': {
          // % は「何文字でも」、_ は「1文字」
          const re = new RegExp('^' + String(b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'i');
          return re.test(String(a)) ? 1 : 0;
        }
        case '+':
          return Number(a) + Number(b);
        case '-':
          return Number(a) - Number(b);
        case '*':
          return Number(a) * Number(b);
        case '/':
          return Number(b) === 0 ? null : Number(a) / Number(b);
      }
    }
  }
  return null;
}

const findTable = (db: Database, name: string) => db.tables.find((t) => t.name === name);
function table(db: Database, name: string): Table {
  const t = findTable(db, name);
  if (!t) throw new SqlError(`テーブル「${name}」がありません（SHOW TABLES で一覧を見られます）。`);
  return t;
}

function toRow(t: Table, r: Value[], alias = t.name): Row {
  const m: Row = new Map();
  t.columns.forEach((c, i) => {
    m.set(c.name, r[i]);
    m.set(`${alias}.${c.name}`, r[i]);
  });
  return m;
}

function coerce(c: { name: string; type: ColType }, v: Value): Value {
  if (v === null) return null;
  if (c.type === 'text') return String(v);
  const n = Number(v);
  if (typeof v === 'string' && (v.trim() === '' || Number.isNaN(n))) throw new SqlError(`列「${c.name}」は数（${c.type.toUpperCase()}）です。「'${v}'」は入れられません。`);
  return c.type === 'int' ? Math.trunc(n) : n;
}

/** 索引（または主キー）を使える条件か調べる：WHERE に「列 = 値」が AND でつながっていれば使える */
export function indexFor(t: Table, where?: Expr): string | null {
  if (!where) return null;
  const eqCols: string[] = [];
  const walk = (e: Expr) => {
    if (e.k === 'bin' && e.op === 'and') {
      walk(e.a);
      walk(e.b);
    } else if (e.k === 'bin' && e.op === '=') {
      if (e.a.k === 'col' && e.b.k === 'lit') eqCols.push(e.a.name);
      if (e.b.k === 'col' && e.a.k === 'lit') eqCols.push(e.b.name);
    }
  };
  walk(where);
  for (const c of eqCols) {
    if (t.columns.find((x) => x.name === c)?.pk) return `主キー（${c}）`;
    const ix = t.indexes.find((x) => x.column === c);
    if (ix) return `索引 ${ix.name}（${c}）`;
  }
  return null;
}

/** 索引を使うと約 log₂(n) 回、使わないと n 行を読む */
export function readCost(t: Table, idx: string | null) {
  const n = Math.max(1, t.total);
  return idx ? Math.ceil(Math.log2(n + 1)) + 1 : n;
}

function planText(t: Table, where?: Expr) {
  const idx = indexFor(t, where);
  return idx
    ? `${idx} を使って探す：B+木をたどって約 ${readCost(t, idx)} 回の比較（本番の行数 ${t.total.toLocaleString()} 行）`
    : `索引を使えないので全件を読む（フルスキャン）：${t.total.toLocaleString()} 行${where ? '。WHERE の「列 = 値」の列に索引を作ると速くなる' : ''}`;
}

function select(db: Database, p: Parser, explain: boolean): SqlResult {
  const distinct = p.kw('distinct');
  const items: { e: Expr; alias?: string }[] = [];
  do {
    if (p.sym('*')) items.push({ e: { k: 'star' } });
    else {
      const e = p.expr();
      let alias: string | undefined;
      if (p.kw('as')) alias = p.ident('別名');
      items.push({ e, alias });
    }
  } while (p.sym(','));
  p.need('from');
  const t1 = table(db, p.ident('テーブル名'));
  let rows: Row[] = t1.rows.map((r) => toRow(t1, r));
  let star = [...t1.columns.map((c) => c.name)];
  if (p.kw('join') || (p.kw('inner') && (p.need('join'), true))) {
    const t2 = table(db, p.ident('テーブル名'));
    p.need('on');
    const on = p.expr();
    const out: Row[] = [];
    for (const a of rows)
      for (const r of t2.rows) {
        const b = toRow(t2, r);
        const m: Row = new Map(a);
        // 両方にある列の名前は「テーブル.列」でしか呼べないようにする
        for (const [k, v] of b) {
          if (!k.includes('.') && m.has(k)) m.delete(k);
          else m.set(k, v);
        }
        if (truthy(evalE(on, m))) out.push(m);
      }
    rows = out;
    star = [...t1.columns.map((c) => `${t1.name}.${c.name}`), ...t2.columns.map((c) => `${t2.name}.${c.name}`)];
  }
  let where: Expr | undefined;
  if (p.kw('where')) where = p.expr();
  const groupBy: Expr[] = [];
  if (p.kw('group')) {
    p.need('by');
    do groupBy.push(p.expr());
    while (p.sym(','));
  }
  const order: { e: Expr; desc: boolean }[] = [];
  if (p.kw('order')) {
    p.need('by');
    do {
      const e = p.expr();
      const desc = p.kw('desc');
      if (!desc) p.kw('asc');
      order.push({ e, desc });
    } while (p.sym(','));
  }
  let limit = Infinity;
  if (p.kw('limit')) {
    const t = p.peek();
    if (t.t !== 'num') throw new SqlError('LIMIT のあとには数を書きます。');
    p.i++;
    limit = Number(t.v);
  }
  p.end();

  const plan = planText(t1, where);
  if (explain) return { ok: true, message: plan, plan };

  if (where) rows = rows.filter((r) => truthy(evalE(where!, r)));
  const columns: string[] = [];
  for (const it of items) {
    if (it.e.k === 'star') columns.push(...star);
    else columns.push(it.alias ?? exprName(it.e));
  }
  const aggMode = groupBy.length > 0 || items.some((x) => hasAgg(x.e));
  // 結果の1行と、並べ替えに使う値の組
  let out: { vals: Value[]; ctx: Row; group?: Row[] }[] = [];
  const project = (ctx: Row, group?: Row[]) => {
    const vals: Value[] = [];
    const named: Row = new Map(ctx);
    for (const it of items) {
      if (it.e.k === 'star') {
        if (aggMode) throw new SqlError('集計（GROUP BY や COUNT など）と * はいっしょに使えません。');
        for (const c of star) vals.push(ctx.get(c) ?? null);
      } else {
        const v = evalE(it.e, ctx, group);
        vals.push(v);
        if (it.alias) named.set(it.alias, v);
      }
    }
    return { vals, ctx: named, group };
  };
  if (aggMode) {
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const key = JSON.stringify(groupBy.map((g) => evalE(g, r)));
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(r);
    }
    if (!groupBy.length && !groups.size) groups.set('[]', []);
    for (const g of groups.values()) out.push(project(g[0] ?? new Map(), g));
  } else out = rows.map((r) => project(r));
  if (order.length)
    out.sort((x, y) => {
      for (const o of order) {
        const a = evalE(o.e, x.ctx, x.group);
        const b = evalE(o.e, y.ctx, y.group);
        if (a === b) continue;
        if (a === null) return 1;
        if (b === null) return -1;
        return (a < b ? -1 : 1) * (o.desc ? -1 : 1);
      }
      return 0;
    });
  let res = out.map((x) => x.vals);
  if (distinct) {
    const seen = new Set<string>();
    res = res.filter((r) => {
      const k = JSON.stringify(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  res = res.slice(0, limit);
  return { ok: true, message: `${res.length}行`, columns, rows: res, plan };
}

/** SQL を1文実行する。db は直接書き換える（呼ぶ側でコピーを渡す） */
export function execSql(db: Database, src: string): SqlResult {
  try {
    const p = new Parser(tokenize(src));
    if (p.peek().t === 'end') return { ok: false, message: 'SQL を入力してください。' };
    const explain = p.kw('explain');
    if (p.kw('select')) return select(db, p, explain);
    if (explain) throw new SqlError('EXPLAIN は SELECT の前に書きます。');

    if (p.kw('show')) {
      p.need('tables');
      p.end();
      return { ok: true, message: `${db.tables.length}個のテーブル`, columns: ['テーブル', '列', '行数（本番）', '索引'], rows: db.tables.map((t) => [t.name, t.columns.map((c) => c.name).join(', '), t.total, t.indexes.map((i) => i.column).join(', ') || '—']) };
    }
    if (p.kw('describe') || p.kw('desc')) {
      const t = table(db, p.ident('テーブル名'));
      p.end();
      return { ok: true, message: `テーブル ${t.name}`, columns: ['列', '型', 'キー・索引'], rows: t.columns.map((c) => [c.name, c.type.toUpperCase(), c.pk ? '主キー' : t.indexes.find((i) => i.column === c.name)?.name ?? '']) };
    }
    if (p.kw('create')) {
      if (p.kw('table')) {
        const name = p.ident('テーブル名');
        if (findTable(db, name)) throw new SqlError(`テーブル「${name}」はもうあります。`);
        p.needSym('(');
        const cols: Table['columns'] = [];
        do {
          const c = p.ident('列の名前');
          if (cols.some((x) => x.name === c)) throw new SqlError(`列「${c}」が2つあります。`);
          const ty = p.ident('型（INT／REAL／TEXT）');
          let type: ColType;
          if (['int', 'integer', 'bigint'].includes(ty)) type = 'int';
          else if (['real', 'float', 'double', 'decimal'].includes(ty)) type = 'real';
          else if (['text', 'varchar', 'char', 'date'].includes(ty)) type = 'text';
          else throw new SqlError(`型「${ty}」は使えません。INT・REAL・TEXT のどれかにします。`);
          if (p.sym('(')) {
            // VARCHAR(100) のような長さの指定は読み飛ばす
            while (!p.sym(')')) p.i++;
          }
          let pk = false;
          if (p.kw('primary')) {
            p.need('key');
            if (cols.some((x) => x.pk)) throw new SqlError('主キーは1つにします。');
            pk = true;
          }
          cols.push(pk ? { name: c, type, pk } : { name: c, type });
        } while (p.sym(','));
        p.needSym(')');
        p.end();
        db.tables.push({ name, columns: cols, rows: [], indexes: [], total: 0 });
        return { ok: true, message: `テーブル ${name} を作りました。`, changed: true };
      }
      if (p.kw('index')) {
        const name = p.ident('索引の名前');
        p.need('on');
        const t = table(db, p.ident('テーブル名'));
        p.needSym('(');
        const col = p.ident('列の名前');
        p.needSym(')');
        p.end();
        if (!t.columns.some((c) => c.name === col)) throw new SqlError(`列「${col}」がありません。`);
        if (db.tables.some((x) => x.indexes.some((i) => i.name === name))) throw new SqlError(`索引「${name}」はもうあります。`);
        t.indexes.push({ name, column: col });
        return { ok: true, message: `索引 ${name} を ${t.name}(${col}) に作りました。この列で探すのが約 ${t.total.toLocaleString()} 回 → 約 ${readCost(t, name)} 回の比較になります。`, changed: true };
      }
      throw new SqlError('CREATE のあとは TABLE か INDEX です。');
    }
    if (p.kw('drop')) {
      if (p.kw('table')) {
        const name = p.ident('テーブル名');
        p.end();
        table(db, name);
        db.tables = db.tables.filter((t) => t.name !== name);
        return { ok: true, message: `テーブル ${name} を消しました（中のデータも消えました）。`, changed: true };
      }
      if (p.kw('index')) {
        const name = p.ident('索引の名前');
        p.end();
        const t = db.tables.find((x) => x.indexes.some((i) => i.name === name));
        if (!t) throw new SqlError(`索引「${name}」がありません。`);
        t.indexes = t.indexes.filter((i) => i.name !== name);
        return { ok: true, message: `索引 ${name} を消しました。`, changed: true };
      }
      throw new SqlError('DROP のあとは TABLE か INDEX です。');
    }
    if (p.kw('insert')) {
      p.need('into');
      const t = table(db, p.ident('テーブル名'));
      let cols = t.columns.map((c) => c.name);
      if (p.sym('(')) {
        cols = [];
        do cols.push(p.ident('列の名前'));
        while (p.sym(','));
        p.needSym(')');
      }
      p.need('values');
      const add: Value[][] = [];
      do {
        p.needSym('(');
        const vals: Value[] = [];
        do vals.push(evalE(p.expr(), new Map()));
        while (p.sym(','));
        p.needSym(')');
        if (vals.length !== cols.length) throw new SqlError(`値の数（${vals.length}）が列の数（${cols.length}）と合いません。`);
        const row: Value[] = t.columns.map((c) => {
          const k = cols.indexOf(c.name);
          return k < 0 ? null : coerce(c, vals[k]);
        });
        for (const c of cols) if (!t.columns.some((x) => x.name === c)) throw new SqlError(`列「${c}」がありません。`);
        add.push(row);
      } while (p.sym(','));
      p.end();
      const pk = t.columns.findIndex((c) => c.pk);
      if (pk >= 0)
        for (const r of add) {
          if (r[pk] === null) throw new SqlError(`主キー「${t.columns[pk].name}」は空にできません。`);
          if ([...t.rows, ...add.filter((x) => x !== r)].some((x) => x[pk] === r[pk])) throw new SqlError(`主キー「${t.columns[pk].name}」= ${r[pk]} はもうあります（主キーは重ならない）。`);
        }
      t.rows.push(...add);
      t.total += add.length;
      if (t.rows.length > MAX_ROWS) t.rows.splice(0, t.rows.length - MAX_ROWS);
      return { ok: true, message: `${add.length}行を追加しました。`, changed: true };
    }
    if (p.kw('update')) {
      const t = table(db, p.ident('テーブル名'));
      p.need('set');
      const sets: { col: number; e: Expr }[] = [];
      do {
        const c = p.ident('列の名前');
        const k = t.columns.findIndex((x) => x.name === c);
        if (k < 0) throw new SqlError(`列「${c}」がありません。`);
        p.needSym('=');
        sets.push({ col: k, e: p.expr() });
      } while (p.sym(','));
      let where: Expr | undefined;
      if (p.kw('where')) where = p.expr();
      p.end();
      let n = 0;
      for (const r of t.rows) {
        const row = toRow(t, r);
        if (where && !truthy(evalE(where, row))) continue;
        const nv = sets.map((x) => coerce(t.columns[x.col], evalE(x.e, row)));
        sets.forEach((x, i) => (r[x.col] = nv[i]));
        n++;
      }
      return { ok: true, message: `${n}行を書き換えました。${where ? '' : '（WHERE がないので全部の行です）'}`, changed: n > 0, plan: planText(t, where) };
    }
    if (p.kw('delete')) {
      p.need('from');
      const t = table(db, p.ident('テーブル名'));
      let where: Expr | undefined;
      if (p.kw('where')) where = p.expr();
      p.end();
      const before = t.rows.length;
      t.rows = t.rows.filter((r) => where && !truthy(evalE(where, toRow(t, r))));
      const n = before - t.rows.length;
      t.total = where ? Math.max(t.rows.length, t.total - n) : 0;
      return { ok: true, message: `${n}行を消しました。${where ? '' : '（WHERE がないので全部の行です）'}`, changed: n > 0 };
    }
    throw new SqlError(`「${p.peek().v}」で始まる文は使えません。SELECT・INSERT・UPDATE・DELETE・CREATE・DROP・SHOW TABLES・DESCRIBE が使えます。`);
  } catch (e) {
    if (e instanceof SqlError) return { ok: false, message: e.message };
    throw e;
  }
}

/** SQL が読み取り専用か（SELECT・SHOW・DESCRIBE・EXPLAIN） */
export const isReadOnly = (src: string) => /^\s*(select|show|describe|desc|explain)\b/i.test(src);

/** 列に索引（主キーを含む）があるか */
export function hasIndex(db: Database, table: string, column: string): boolean {
  const t = findTable(db, table);
  if (!t) return false;
  return !!t.columns.find((c) => c.name === column)?.pk || t.indexes.some((i) => i.column === column);
}

/** 決まった列を持つテーブルがあるか（ゲームが記録に使う） */
export function hasColumns(db: Database, table: string, columns: string[]): boolean {
  const t = findTable(db, table);
  return !!t && columns.every((c) => t.columns.some((x) => x.name === c));
}

/** ゲームがデータを書き込む（列の名前で指定。足りない列は NULL） */
export function appendRows(db: Database, table: string, rows: Record<string, Value>[], total = rows.length) {
  const t = findTable(db, table);
  if (!t) return;
  const pk = t.columns.find((c) => c.pk);
  let next = pk ? Math.max(0, ...t.rows.map((r) => Number(r[t.columns.indexOf(pk)]) || 0), t.total) + 1 : 0;
  for (const r of rows) {
    const vals = t.columns.map((c) => {
      if (c.pk && r[c.name] === undefined) return next++;
      const v = r[c.name];
      return v === undefined ? null : c.type === 'text' ? (v === null ? null : String(v)) : v;
    });
    t.rows.push(vals);
  }
  t.total += total;
  if (t.rows.length > MAX_ROWS) t.rows.splice(0, t.rows.length - MAX_ROWS);
}
