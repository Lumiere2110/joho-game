// ============================================================
// ターミナル — コマンドを文字で入力して会社とシステムを操作する
// runCommand は「画面に出す文字」と「実行する操作（Action）」を返すだけで、状態は変えない。
// SQL（SELECT・CREATE TABLE など）はそのまま入力できる。
// ============================================================
import { BIZ_SKILL_NAMES, BIZ_SKILLS, LINKS, PORTS, SUPPLIERS, itemDef, linkDef, supplierCategory } from './catalog';
import { ENTITY_KINDS, entities, findEntity, type EntityKind } from './entities';
import { rivalValue, rivalsOf, supplierOf } from './market';
import type { BizAction } from './game';
import { analyze, fixedTotal, loanLimit } from './model';
import { INTERNET, findItem, findPath, inbound, netNodes, pathLatency, pathMbps, validateLink } from './network';
import { execSql, isReadOnly } from './sql';
import type { BizState, LinkKind, ServerRole, Value } from './types';

export interface TermLine {
  kind: 'out' | 'err' | 'ok' | 'table';
  text?: string;
  columns?: string[];
  rows?: Value[][];
}

export interface CommandResult {
  lines: TermLine[];
  actions: BizAction[];
  clear?: boolean;
}

export const COMMANDS: { cmd: string; desc: string }[] = [
  { cmd: 'help', desc: 'コマンドの一覧' },
  { cmd: 'status', desc: '会社の状況（お金・評判・社員・事業）' },
  { cmd: 'biz', desc: '事業の一覧' },
  { cmd: 'biz <事業> price <値段>', desc: '値段を変える（例：biz b3 price 550）' },
  { cmd: 'biz <事業> ad <万円>', desc: '1週間の広告費を変える' },
  { cmd: 'check <事業>', desc: '事業に足りないもの・技術面の影響を調べる' },
  { cmd: 'ls [種類]', desc: '会社の中のもの（エンティティ）の一覧。種類：site item link business employee competitor supplier table' },
  { cmd: 'inspect <ID>', desc: 'ものの属性と関連を見る（例：inspect srv1、inspect sales）' },
  { cmd: 'market', desc: '競合他社と、こちらとの取り合いの様子' },
  { cmd: 'acquire <競合ID>', desc: '競合他社を買収する' },
  { cmd: 'supplier <事業> [仕入先ID]', desc: '仕入先の一覧・切り替え' },
  { cmd: 'staff', desc: '社員の一覧' },
  { cmd: 'assign <社員> <事業|it|none>', desc: '社員を配属する（it = 情報システム部）' },
  { cmd: 'nodes', desc: 'ネットワーク機器と IP アドレスの一覧（ip でも可）' },
  { cmd: 'links', desc: 'ケーブル・回線の一覧' },
  { cmd: 'link <機器A> <機器B> [lan|lan10g|fiber|dedicated|vpn]', desc: 'ケーブル・回線をつなぐ（例：link rt1 internet fiber）' },
  { cmd: 'unlink <リンクID>', desc: 'ケーブルを外す' },
  { cmd: 'ping <機器A> <機器B>', desc: '届くか・往復の時間を調べる' },
  { cmd: 'traceroute <機器A> <機器B>', desc: '通り道（経路）と一番遅いところを表示' },
  { cmd: 'role <サーバー> <web|db|none>', desc: 'サーバーの役割を決める' },
  { cmd: 'open <ルーター/FW> <ポート>', desc: '外からそのポートへの通信を通す（close で閉じる）' },
  { cmd: 'scan', desc: '外（インターネット）から入れるポートを調べる（ポートスキャン）' },
  { cmd: 'SELECT … / CREATE TABLE … など', desc: 'SQL をそのまま入力して実行（SHOW TABLES で一覧）' },
  { cmd: 'borrow <万円> / repay <万円>', desc: 'お金を借りる・返す' },
  { cmd: 'next [週数]', desc: '時間を進める（最大10週）' },
  { cmd: 'clear', desc: '画面を消す' },
];

const SQL_START = /^\s*(select|insert|update|delete|create|drop|show|describe|desc|explain)\b/i;

const out = (text: string): TermLine => ({ kind: 'out', text });
const err = (text: string): TermLine => ({ kind: 'err', text });
const ok = (text: string): TermLine => ({ kind: 'ok', text });

function findBiz(s: BizState, key: string) {
  return s.businesses.find((b) => b.id === key || b.name === key) ?? s.businesses.find((b) => b.name.includes(key));
}

export function runCommand(s: BizState, line: string): CommandResult {
  const src = line.trim();
  if (!src) return { lines: [], actions: [] };
  // ---- SQL ----
  const sql = /^sql\s+/i.test(src) ? src.replace(/^sql\s+/i, '') : SQL_START.test(src) ? src : null;
  if (sql !== null) {
    const db = structuredClone(s.db);
    const r = execSql(db, sql);
    const lines: TermLine[] = [];
    if (!r.ok) return { lines: [err(r.message)], actions: [] };
    if (r.columns && r.rows) lines.push({ kind: 'table', columns: r.columns, rows: r.rows });
    lines.push(ok(r.message));
    if (r.plan && /^\s*explain/i.test(sql)) lines.splice(0, lines.length, ok(r.plan));
    else if (r.plan && r.rows) lines.push(out(`実行計画：${r.plan}`));
    return { lines, actions: isReadOnly(sql) ? [] : [{ type: 'sql', sql }] };
  }

  const [cmd, ...args] = src.split(/\s+/);
  switch (cmd.toLowerCase()) {
    case 'help':
    case '?':
      return { lines: [out('使えるコマンド：'), ...COMMANDS.map((c) => out(`  ${c.cmd.padEnd(34)} ${c.desc}`)), out('機器の名前（srv1・rt1 など）は「拠点」画面か nodes で確かめられます。')], actions: [] };
    case 'clear':
    case 'cls':
      return { lines: [], actions: [], clear: true };
    case 'status': {
      const last = s.history[s.history.length - 1];
      return {
        lines: [
          out(`${s.companyName}　第${s.week}週　社長：${s.ceoName}`),
          out(`資金 ${Math.round(s.money)}万円　借入 ${s.loan}万円（上限 ${loanLimit(s)}）　評判 ${Math.round(s.reputation)}`),
          out(`社員 ${s.employees.length}人　事業 ${s.businesses.length}つ　拠点 ${s.sites.length}か所　固定費 約${Math.round(fixedTotal(s))}万円/週`),
          out(last ? `先週：売上 ${Math.round(last.revenue)}万円　費用 ${Math.round(last.expenses)}万円　利益 ${Math.round(last.profit)}万円` : 'まだ1週間たっていません（next で進める）'),
        ],
        actions: [],
      };
    }
    case 'biz': {
      if (!args.length) {
        if (!s.businesses.length) return { lines: [out('事業がありません。「事業」画面で新しい事業を作りましょう。')], actions: [] };
        return {
          lines: [
            {
              kind: 'table',
              columns: ['ID', '名前', '売り方', '値段', '広告', '品質', '認知度'],
              rows: s.businesses.map((b) => [b.id, b.name, b.channel, b.price, b.marketing, Math.round(b.quality), `${Math.round(b.awareness * 100)}%`]),
            },
          ],
          actions: [],
        };
      }
      const b = findBiz(s, args[0]);
      if (!b) return { lines: [err(`事業「${args[0]}」がありません（biz で一覧）。`)], actions: [] };
      const v = Number(args[2]);
      if (args[1] === 'price' && v > 0) return { lines: [ok(`${b.name} の値段を ${v} にします。`)], actions: [{ type: 'updateBusiness', id: b.id, patch: { price: v } }] };
      if ((args[1] === 'ad' || args[1] === 'marketing') && v >= 0) return { lines: [ok(`${b.name} の広告費を ${v}万円/週にします。`)], actions: [{ type: 'updateBusiness', id: b.id, patch: { marketing: v } }] };
      if (args[1] === 'catalog' && v > 0) return { lines: [ok(`${b.name} の商品数を ${v} にします。`)], actions: [{ type: 'updateBusiness', id: b.id, patch: { catalog: v } }] };
      return { lines: [err('使い方：biz <事業> price <値段> ／ biz <事業> ad <万円> ／ biz <事業> catalog <商品数>')], actions: [] };
    }
    case 'check': {
      const b = args[0] ? findBiz(s, args[0]) : s.businesses[0];
      if (!b) {
        if (!s.businesses.length) return { lines: [err('事業がありません。「事業」画面で始めましょう。')], actions: [] };
        return { lines: [err(`事業「${args[0]}」がありません。使えるID：${s.businesses.map((x) => `${x.id}（${x.name}）`).join('・')}`)], actions: [] };
      }
      const a = analyze(s, b);
      return {
        lines: [
          out(`■ ${b.name}（${b.product}）`),
          ...a.checks.map((c) => (c.ok ? ok(`  ✓ ${c.label}`) : c.warn ? out(`  △ ${c.label} → ${c.fix}`) : err(`  ✕ ${c.label} → ${c.fix}`))),
          out(`  需要 ${a.demand}・処理能力 ${a.capacity}・見込み販売 ${a.sales}（足かせ：${a.bottleneck}）`),
          ...(a.response !== undefined && Number.isFinite(a.response) ? [out(`  応答時間 ${a.response.toFixed(2)}秒・ピーク時の利用率 ${(a.rho! * 100).toFixed(0)}%・ピーク ${a.requestsPeak!.toFixed(1)}件/秒`)] : []),
          ...(a.dbRead ? [out(`  DB：${a.dbRead.table}.${a.dbRead.column} で探すたびに ${a.dbRead.rows.toLocaleString()} 回読む（${a.dbRead.indexed ? '索引あり' : '索引なし'}）`)] : []),
          ...a.notes.map((n) => out(`  ・${n}`)),
        ],
        actions: [],
      };
    }
    case 'ls':
    case 'objects': {
      const kind = args[0] as EntityKind | undefined;
      if (kind && !(kind in ENTITY_KINDS)) return { lines: [err(`種類は ${Object.keys(ENTITY_KINDS).join('・')} のどれかです。`)], actions: [] };
      const list = entities(s).filter((e) => !kind || e.kind === kind);
      const mark = { ok: '✓', warn: '△', bad: '✕', off: '－' } as const;
      return { lines: [{ kind: 'table', columns: ['ID', '種類', '名前', '状態', 'ひとこと'], rows: list.map((e) => [e.id, ENTITY_KINDS[e.kind].name, e.name, mark[e.status], e.summary]) }, out('inspect <ID> で属性と関連を見られます。')], actions: [] };
    }
    case 'inspect':
    case 'show':
    case 'cat': {
      if (!args[0]) return { lines: [err('使い方：inspect <ID>（ls で一覧）')], actions: [] };
      const e = findEntity(s, args.join(' '));
      if (!e) return { lines: [err(`「${args.join(' ')}」は見つかりません（ls で一覧）。`)], actions: [] };
      return {
        lines: [
          out(`${e.icon} ${e.name}（${ENTITY_KINDS[e.kind].name}・ID ${e.id}）　${e.summary}`),
          { kind: 'table', columns: ['属性', '値'], rows: e.attrs.map((a) => [a.label, a.value]) },
          ...(e.relations.length ? [out('関連：' + e.relations.map((r) => `${r.label} → ${r.id}`).join('　'))] : []),
        ],
        actions: [],
      };
    }
    case 'market': {
      if (!s.competitors.length) return { lines: [out('今のところ競合他社はいません。事業がもうかり始めると、まねをする会社が参入してきます。')], actions: [] };
      return {
        lines: [
          { kind: 'table', columns: ['ID', '会社', '市場', '作戦', '値段', '品質', 'IT', 'シェア', '買収額'], rows: s.competitors.map((c) => [c.id, c.name, c.template, c.strategy, c.price, Math.round(c.quality), Math.round(c.tech), `${Math.round(c.share * 100)}%`, rivalValue(c)]) },
          ...s.businesses.filter((b) => rivalsOf(s, b).length).map((b) => out(`${b.name}：比べて選ぶお客さんのうち ${Math.round((analyze(s, b).competition?.share ?? 1) * 100)}% がこちら`)),
        ],
        actions: [],
      };
    }
    case 'acquire': {
      const c = s.competitors.find((x) => x.id === args[0] || x.name === args[0]);
      if (!c) return { lines: [err('使い方：acquire <競合ID>（market で一覧）')], actions: [] };
      if (s.money < rivalValue(c)) return { lines: [err(`お金が足りません（${rivalValue(c)}万円必要）。`)], actions: [] };
      return { lines: [ok(`${c.name} を ${rivalValue(c)}万円で買収します。`)], actions: [{ type: 'acquire', id: c.id }] };
    }
    case 'supplier': {
      const b = args[0] ? findBiz(s, args[0]) : s.businesses.find((x) => supplierCategory(x.template, x.channel));
      if (!b) return { lines: [err('使い方：supplier <事業> [仕入先ID]')], actions: [] };
      const cat = supplierCategory(b.template, b.channel);
      if (!cat) return { lines: [err(`${b.name} は仕入れをしない事業です。`)], actions: [] };
      const list = SUPPLIERS.filter((x) => x.category === cat);
      if (!args[1])
        return {
          lines: [
            out(`${b.name} の今の仕入先：${supplierOf(b)!.name}`),
            { kind: 'table', columns: ['ID', '名前', '原価', '品質', '欠品しない率', 'EDI'], rows: list.map((x) => [x.id, x.name, `${Math.round(x.cost * 100)}%`, x.quality, `${(x.reliability * 100).toFixed(1)}%`, x.edi ? '対応' : '－']) },
          ],
          actions: [],
        };
      const sup = list.find((x) => x.id === args[1]);
      if (!sup) return { lines: [err(`仕入先「${args[1]}」はこの事業では使えません。`)], actions: [] };
      return { lines: [ok(`${b.name} の仕入先を ${sup.name} にします。`)], actions: [{ type: 'setSupplier', id: b.id, supplierId: sup.id }] };
    }
    case 'staff':
      if (!s.employees.length) return { lines: [out('社員がいません。「社員」画面で採用しましょう。')], actions: [] };
      return {
        lines: [
          {
            kind: 'table',
            columns: ['ID', '名前', '肩書き', ...BIZ_SKILLS.map((k) => BIZ_SKILL_NAMES[k]), '週給', '満足度', '配属'],
            rows: s.employees.map((e) => [e.id, e.name, e.title, ...BIZ_SKILLS.map((k) => e.skills[k]), e.salary, Math.round(e.satisfaction), e.assign === 'it' ? '情報システム部' : s.businesses.find((b) => b.id === e.assign)?.name ?? '待機']),
          },
        ],
        actions: [],
      };
    case 'assign': {
      const e = s.employees.find((x) => x.id === args[0] || x.name.includes(args[0] ?? '\0'));
      if (!e || !args[1]) return { lines: [err('使い方：assign <社員ID> <事業ID|it|none>')], actions: [] };
      const to = args[1] === 'none' ? null : args[1] === 'it' ? 'it' : findBiz(s, args[1])?.id;
      if (to === undefined) return { lines: [err(`事業「${args[1]}」がありません。`)], actions: [] };
      return { lines: [ok(`${e.name} を ${to === 'it' ? '情報システム部' : to ? findBiz(s, to)!.name : '待機'} に配属します。`)], actions: [{ type: 'assign', id: e.id, to }] };
    }
    case 'nodes':
    case 'ip':
    case 'ifconfig':
    case 'ipconfig': {
      const nodes = netNodes(s).filter((n) => n.id !== INTERNET);
      if (!nodes.length) return { lines: [out('ネットワーク機器がありません。拠点にルーター・スイッチ・PC などを置きましょう。')], actions: [] };
      return {
        lines: [
          {
            kind: 'table',
            columns: ['名前', '種類', '拠点', 'IPアドレス', '外から見えるIP', '役割・開けたポート'],
            rows: nodes.map((n) => [n.id, itemDef(n.item!.type).name, s.sites.find((x) => x.id === n.siteId)?.name ?? '', n.ip, n.publicIp ?? '', n.item?.role && n.item.role !== 'none' ? n.item.role : n.item?.ports ? n.item.ports.join(',') || '（閉）' : '']),
          },
          out('192.168.x.x は社内だけで使うプライベートIPアドレス。インターネットからはルーターの公開IPアドレス（203.0.113.x）が見える。'),
        ],
        actions: [],
      };
    }
    case 'links':
      if (!s.links.length) return { lines: [out('ケーブルがありません。link <機器A> <機器B> でつなぎます。')], actions: [] };
      return { lines: [{ kind: 'table', columns: ['ID', 'A', 'B', '種類', '速さ'], rows: s.links.map((l) => [l.id, l.a, l.b, linkDef(l.kind).name, l.kind === 'vpn' ? '回線しだい' : `${linkDef(l.kind).mbps}Mbps`]) }], actions: [] };
    case 'link': {
      const [a, b, k = 'lan'] = args;
      if (!a || !b) return { lines: [err('使い方：link <機器A> <機器B> [lan|lan10g|fiber|dedicated|vpn]')], actions: [] };
      const kind = k as LinkKind;
      if (!LINKS.some((x) => x.kind === kind)) return { lines: [err(`種類は ${LINKS.map((x) => x.kind).join('・')} のどれかです。`)], actions: [] };
      const bad = validateLink(s, a, b, kind);
      if (bad) return { lines: [err(bad)], actions: [] };
      if (s.money < linkDef(kind).setup) return { lines: [err('お金が足りません。')], actions: [] };
      return { lines: [ok(`${a} と ${b} を ${linkDef(kind).name} でつなぎました（${linkDef(kind).setup}万円）。`)], actions: [{ type: 'link', a, b, kind }] };
    }
    case 'unlink':
      if (!s.links.some((l) => l.id === args[0])) return { lines: [err('そのIDのケーブルはありません（links で一覧）。')], actions: [] };
      return { lines: [ok(`${args[0]} を外します。`)], actions: [{ type: 'unlink', id: args[0] }] };
    case 'ping':
    case 'traceroute':
    case 'tracert': {
      const [a, b] = args;
      if (!a || !b) return { lines: [err(`使い方：${cmd} <機器A> <機器B>（internet も指定できる）`)], actions: [] };
      const nodes = netNodes(s);
      const na = nodes.find((n) => n.id === a);
      const nb = nodes.find((n) => n.id === b);
      if (!na || !nb) return { lines: [err(`機器「${!na ? a : b}」がありません（nodes で一覧）。`)], actions: [] };
      // 外から中へは、ポートが開いていないと届かない（ここでは HTTPS=443 で確かめる）
      if (a === INTERNET && !inbound(s, b, 443).ok) {
        const r = inbound(s, b, 443);
        return { lines: [err(r.path ? `要求タイムアウト：${r.blockedAt} が 443 番ポートを通していません（open ${r.blockedAt} 443）。` : '要求タイムアウト：経路がありません。')], actions: [] };
      }
      const path = findPath(s, a, b);
      if (!path) return { lines: [err(`宛先に到達できません：${a} から ${b} へつながる経路がありません。`)], actions: [] };
      const ms = pathLatency(s, path);
      const addr = b === INTERNET ? 'インターネット上のサーバー' : nb.publicIp ?? nb.ip;
      if (cmd === 'ping') return { lines: [ok(`${b}（${addr}）から応答：時間 ${ms.toFixed(1)}ms　${path.length - 1}ホップ`)], actions: [] };
      return {
        lines: [...path.map((id, i) => out(`  ${String(i).padStart(2)}  ${id.padEnd(10)} ${nodes.find((n) => n.id === id)?.publicIp ?? nodes.find((n) => n.id === id)?.ip ?? ''}`)), ok(`経路の一番遅いところ：${pathMbps(s, path)}Mbps　往復 約${ms.toFixed(1)}ms`)],
        actions: [],
      };
    }
    case 'role': {
      const [id, r] = args;
      const role = r as ServerRole;
      if (!id || !['web', 'db', 'none'].includes(r)) return { lines: [err('使い方：role <サーバー> <web|db|none>')], actions: [] };
      const f = findItem(s, id);
      if (!f || !itemDef(f.item.type).server) return { lines: [err(`サーバー「${id}」がありません（nodes で一覧）。`)], actions: [] };
      return { lines: [ok(`${id} の役割を ${r} にしました。`)], actions: [{ type: 'setRole', id, role }] };
    }
    case 'open':
    case 'close': {
      const [id, p] = args;
      const port = Number(p);
      if (!id || !Number.isInteger(port) || port <= 0 || port > 65535) return { lines: [err(`使い方：${cmd} <ルーター/ファイアウォール> <ポート番号>`)], actions: [] };
      const f = findItem(s, id);
      if (!f || !f.item.ports) return { lines: [err(`「${id}」はルーターでもファイアウォールでもありません。`)], actions: [] };
      const info = PORTS.find((x) => x.port === port);
      const lines = [ok(`${id} で ${port} 番ポート${info ? `（${info.name}）` : ''}を${cmd === 'open' ? '開けます' : '閉じます'}。`)];
      if (cmd === 'open' && info?.danger) lines.push(err(`注意：${info.desc}`));
      return { lines, actions: [{ type: 'setPort', id, port, open: cmd === 'open' }] };
    }
    case 'scan': {
      const lines: TermLine[] = [out('インターネットから、各サーバーのよく使うポートを調べます…')];
      let any = false;
      for (const n of netNodes(s)) {
        if (!n.item || !itemDef(n.item.type).server) continue;
        const open = PORTS.filter((p) => inbound(s, n.id, p.port).ok);
        if (!open.length) continue;
        any = true;
        for (const p of open) lines.push(p.danger ? err(`  ${n.id}  ${p.port}/${p.name} 開いている ← 危険：${p.desc}`) : ok(`  ${n.id}  ${p.port}/${p.name} 開いている`));
      }
      if (!any) lines.push(out('  外から入れるポートはありません。'));
      return { lines, actions: [] };
    }
    case 'borrow':
    case 'repay': {
      const v = Number(args[0]);
      if (!(v > 0)) return { lines: [err(`使い方：${cmd} <万円>`)], actions: [] };
      return { lines: [ok(`${v}万円を${cmd === 'borrow' ? '借ります' : '返します'}。`)], actions: [{ type: cmd === 'borrow' ? 'borrow' : 'repay', amount: v }] };
    }
    case 'next': {
      const n = Math.max(1, Math.min(10, Number(args[0]) || 1));
      return { lines: [ok(`${n}週間進めます。`)], actions: Array.from({ length: n }, () => ({ type: 'nextWeek' as const })) };
    }
    default:
      return { lines: [err(`「${cmd}」というコマンドはありません。help で一覧を表示します。`)], actions: [] };
  }
}
