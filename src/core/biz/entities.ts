// ============================================================
// エンティティ（ゲームの世界にあるもの）の共通の見方
//   会社・拠点・設備・ケーブル・事業・社員・競合他社・仕入先・テーブルを、
//   どれも同じ形（名前・状態・属性・関連）で表す。データベース設計の
//   「エンティティ（実体）」「属性」「リレーション（関連）」と同じ考え方。
//   「オブジェクト」画面とターミナルの ls / inspect がこれを使う。
//   新しい種類のものをゲームに足したら、ここにも足す。
// ============================================================
import { BIZ_SKILL_NAMES, BIZ_SKILLS, LOCATIONS, RIVAL_STRATEGIES, SIZES, SITE_KINDS, SUPPLIERS, itemDef, linkDef, marketSalary, supplierCategory, templateById } from './catalog';
import { rivalValue, rivalsOf, supplierOf } from './market';
import { analyze, companyValue, heatOf, rackOverflow, rent, serverRunning, staffOf } from './model';
import { graph, netNodes } from './network';
import type { BizState } from './types';

export type EntityKind = 'company' | 'site' | 'item' | 'link' | 'business' | 'employee' | 'competitor' | 'supplier' | 'table';
export type EntityStatus = 'ok' | 'warn' | 'bad' | 'off';

export const ENTITY_KINDS: Record<EntityKind, { name: string; icon: string; desc: string }> = {
  company: { name: '会社', icon: '🏛️', desc: 'あなたの会社そのもの。お金・評判・企業価値を持つ。' },
  site: { name: '拠点', icon: '🏢', desc: '借りている店舗・オフィス・データセンター。設備が置かれる。' },
  item: { name: '設備・機器', icon: '🧰', desc: '拠点に置いたもの。ネットワークにつながる機器は IP アドレスを持つ。' },
  link: { name: 'ケーブル・回線', icon: '🔌', desc: '機器と機器をつなぐ線。' },
  business: { name: '事業', icon: '💼', desc: 'お金を稼ぐ仕組み。拠点・社員・システムを使う。' },
  employee: { name: '社員', icon: '🧑‍💼', desc: '会社で働く人。事業か情報システム部に所属する。' },
  competitor: { name: '競合他社', icon: '⚔️', desc: '同じ市場でお客さんを取り合うほかの会社。' },
  supplier: { name: '仕入先', icon: '🚚', desc: '材料や商品を買う取引先。' },
  table: { name: 'テーブル', icon: '🗃️', desc: 'データベースの表。事業のデータを記録する。' },
};

export interface EntityRef {
  id: string;
  label: string; // 関連の名前（例：置かれている拠点）
}

export interface EntityInfo {
  id: string;
  kind: EntityKind;
  name: string;
  icon: string;
  status: EntityStatus;
  summary: string; // 状態をひとことで
  attrs: { label: string; value: string }[]; // 属性
  relations: EntityRef[]; // 関連するほかのエンティティ
  terms?: string[];
}

const man = (v: number) => `${Math.round(v * 10) / 10}万円`;
const tableId = (name: string) => `table:${name}`;

/** 世界にあるすべてのエンティティ */
export function entities(s: BizState): EntityInfo[] {
  const out: EntityInfo[] = [];
  const g = graph(s);
  const nodes = netNodes(s);

  // ---- 会社 ----
  out.push({
    id: 'company',
    kind: 'company',
    name: s.companyName,
    icon: ENTITY_KINDS.company.icon,
    status: s.gameOver ? 'off' : s.money < 0 ? 'bad' : 'ok',
    summary: `社長 ${s.ceoName}・第${s.week}週`,
    attrs: [
      { label: '資金', value: man(s.money) },
      { label: '借入金', value: man(s.loan) },
      { label: '評判', value: `${Math.round(s.reputation)}` },
      { label: '企業価値', value: man(companyValue(s)) },
      { label: '社員', value: `${s.employees.length}人` },
    ],
    relations: [...s.sites.map((x) => ({ id: x.id, label: '拠点' })), ...s.businesses.map((b) => ({ id: b.id, label: '事業' }))],
  });

  // ---- 拠点 ----
  for (const site of s.sites) {
    const heat = heatOf(site);
    const over = rackOverflow(site);
    const loc = LOCATIONS.find((l) => l.id === site.location)!;
    out.push({
      id: site.id,
      kind: 'site',
      name: site.name,
      icon: SITE_KINDS[site.kind].icon,
      status: heat.over || over ? 'bad' : 'ok',
      summary: heat.over ? `熱がこもっている（${heat.heat.toFixed(1)}kW／冷房 ${heat.cool.toFixed(1)}kW）` : over ? `ラックに入らないサーバーが${over}台` : `${SITE_KINDS[site.kind].name}・${loc.name}`,
      attrs: [
        { label: '種類', value: SITE_KINDS[site.kind].name },
        { label: '立地', value: loc.name },
        { label: '広さ', value: SIZES[site.size].label },
        { label: '家賃', value: `${man(rent(site))}/週` },
        { label: '設備', value: `${site.items.length}個` },
      ],
      relations: [{ id: 'company', label: '会社' }, ...site.items.map((i) => ({ id: i.id, label: itemDef(i.type).name })), ...s.businesses.filter((b) => b.siteId === site.id).map((b) => ({ id: b.id, label: 'ここで営業する事業' }))],
    });
  }

  // ---- 設備・機器 ----
  for (const site of s.sites)
    for (const it of site.items) {
      const d = itemDef(it.type);
      const node = nodes.find((n) => n.id === it.id);
      const peers = (g.get(it.id) ?? []).map((e) => e.to);
      let status: EntityStatus = 'ok';
      let summary = d.desc.split('。')[0];
      if (d.server && !serverRunning(s, it.id)) [status, summary] = ['bad', 'ラックに入っていないので動いていない'];
      else if (d.server && (it.role ?? 'none') === 'none') [status, summary] = ['warn', '役割（Web／DB）が決まっていない'];
      else if (d.net && d.net !== 'router' && !peers.length) [status, summary] = ['warn', 'ネットワークにつながっていない'];
      const attrs = [
        { label: '種類', value: d.name },
        { label: '置き場所', value: `${site.name}（${it.x + 1}, ${it.y + 1}）` },
        { label: '値段・維持費', value: `${man(d.cost)}・${man(d.upkeep)}/週` },
        { label: '消費電力', value: `${d.power}kW` },
      ];
      if (node) attrs.push({ label: 'IPアドレス', value: node.publicIp ? `${node.ip}（外から ${node.publicIp}）` : node.ip });
      if (d.server) attrs.push({ label: '役割', value: it.role === 'web' ? 'Webサーバー' : it.role === 'db' ? 'DBサーバー' : 'なし' }, { label: 'CPU', value: `${d.server.cores}コア×速さ${d.server.speed}` });
      if (it.ports) attrs.push({ label: '開けたポート', value: it.ports.length ? it.ports.join(', ') : '（すべて閉じている）' });
      out.push({
        id: it.id,
        kind: 'item',
        name: it.id,
        icon: d.icon,
        status,
        summary,
        attrs,
        relations: [{ id: site.id, label: '置かれている拠点' }, ...peers.map((p) => ({ id: p, label: p === 'internet' ? 'インターネット' : 'つながっている機器' })), ...s.links.filter((l) => l.a === it.id || l.b === it.id).map((l) => ({ id: l.id, label: 'ケーブル' }))],
        terms: d.terms,
      });
    }

  // ---- ケーブル ----
  for (const l of s.links) {
    const d = linkDef(l.kind);
    out.push({
      id: l.id,
      kind: 'link',
      name: `${l.a} ⇔ ${l.b}`,
      icon: '🔌',
      status: 'ok',
      summary: d.name,
      attrs: [
        { label: '種類', value: d.name },
        { label: '速さ', value: l.kind === 'vpn' ? '両方の回線の遅いほう' : `${d.mbps}Mbps` },
        { label: '料金', value: `${man(d.weekly)}/週` },
        { label: '止まりやすさ', value: d.outage ? `1週間に${(d.outage * 100).toFixed(1)}%` : 'ほぼ止まらない' },
      ],
      relations: [l.a, l.b].map((id) => ({ id, label: id === 'internet' ? 'インターネット' : 'つないでいる機器' })),
      terms: d.terms,
    });
  }

  // ---- 事業 ----
  for (const b of s.businesses) {
    const a = analyze(s, b);
    const t = templateById(b.template);
    const fatal = a.checks.find((c) => !c.ok && !c.warn);
    const sup = supplierOf(b);
    const attrs = [
      { label: 'ひな形', value: t.name },
      { label: '売り物', value: b.product },
      { label: '値段', value: `${b.price}${t.priceUnit}` },
      { label: '品質・認知度', value: `${Math.round(b.quality)}・${Math.round(b.awareness * 100)}%` },
      { label: '見込み売上', value: `${man(a.revenue)}/週` },
      { label: '足かせ', value: a.bottleneck },
    ];
    if (a.competition?.rivals.length) attrs.push({ label: '取り合いのシェア', value: `${Math.round(a.competition.share * 100)}%` });
    out.push({
      id: b.id,
      kind: 'business',
      name: b.name,
      icon: t.icon,
      status: !b.active ? 'off' : fatal ? 'bad' : a.checks.some((c) => !c.ok) || a.notes.length ? 'warn' : 'ok',
      summary: !b.active ? '休業中' : fatal ? `足りない：${fatal.label}` : a.notes[0] ?? '順調',
      attrs,
      relations: [
        ...(b.siteId ? [{ id: b.siteId, label: '営業する店舗' }] : []),
        ...staffOf(s, b.id).map((e) => ({ id: e.id, label: '所属する社員' })),
        ...(sup ? [{ id: sup.id, label: '仕入先' }] : []),
        ...rivalsOf(s, b).map((c) => ({ id: c.id, label: '競合' })),
        ...s.db.tables.filter((x) => a.checks.some((c) => c.label.includes(x.name))).map((x) => ({ id: tableId(x.name), label: '使うテーブル' })),
      ],
      terms: t.terms,
    });
  }

  // ---- 社員 ----
  for (const e of s.employees) {
    const b = s.businesses.find((x) => x.id === e.assign);
    out.push({
      id: e.id,
      kind: 'employee',
      name: e.name,
      icon: '🧑‍💼',
      status: e.satisfaction < 40 ? 'bad' : e.satisfaction < 60 ? 'warn' : 'ok',
      summary: `${e.title}・満足度 ${Math.round(e.satisfaction)}`,
      attrs: [
        { label: '肩書き', value: e.title },
        { label: '所属', value: e.assign === 'it' ? '情報システム部' : b?.name ?? '待機' },
        { label: '週給（相場）', value: `${man(e.salary)}（${man(marketSalary(e.skills))}）` },
        { label: '満足度・疲れ', value: `${Math.round(e.satisfaction)}・${Math.round(e.fatigue)}` },
        { label: 'スキル', value: BIZ_SKILLS.map((k) => `${BIZ_SKILL_NAMES[k]}${e.skills[k]}`).join(' ') },
        { label: '入社', value: `第${e.hiredWeek}週` },
      ],
      relations: b ? [{ id: b.id, label: '所属する事業' }] : [{ id: 'company', label: '会社' }],
      terms: ['engagement'],
    });
  }

  // ---- 競合他社 ----
  for (const c of s.competitors) {
    const t = templateById(c.template);
    const mine = s.businesses.filter((b) => rivalsOf(s, b).includes(c));
    out.push({
      id: c.id,
      kind: 'competitor',
      name: c.name,
      icon: '⚔️',
      status: c.down ? 'off' : !mine.length ? 'ok' : c.share > 0.45 ? 'bad' : c.share > 0.3 ? 'warn' : 'ok',
      summary: c.down ? 'システム障害で止まっている' : `${t.name}・${RIVAL_STRATEGIES[c.strategy].name}`,
      attrs: [
        { label: '市場', value: `${t.name}${c.location ? `（${LOCATIONS.find((l) => l.id === c.location)!.name}）` : ''}` },
        { label: '作戦', value: `${RIVAL_STRATEGIES[c.strategy].name}：${RIVAL_STRATEGIES[c.strategy].desc}` },
        { label: '値段', value: `${c.price}${t.priceUnit}` },
        { label: '品質・認知度', value: `${Math.round(c.quality)}・${Math.round(c.awareness * 100)}%` },
        { label: 'IT の力', value: `${Math.round(c.tech)}` },
        { label: 'シェア（先週）', value: `${Math.round(c.share * 100)}%` },
        { label: '買収額', value: man(rivalValue(c)) },
        { label: '参入', value: `第${c.since}週` },
      ],
      relations: mine.map((b) => ({ id: b.id, label: 'お客さんを取り合う事業' })),
      terms: ['market-share', 'm-and-a'],
    });
  }

  // ---- 仕入先（使える可能性がある分野のものだけ） ----
  const cats = new Set(s.businesses.map((b) => supplierCategory(b.template, b.channel)).filter(Boolean));
  for (const sp of SUPPLIERS.filter((x) => cats.has(x.category))) {
    const users = s.businesses.filter((b) => supplierOf(b)?.id === sp.id);
    out.push({
      id: sp.id,
      kind: 'supplier',
      name: sp.name,
      icon: sp.icon,
      status: users.length ? 'ok' : 'off',
      summary: users.length ? `取引中（${users.map((b) => b.name).join('・')}）` : '取引していない',
      attrs: [
        { label: '分野', value: sp.category === 'food' ? '飲食の材料' : '物販の商品' },
        { label: '原価', value: `標準の ${Math.round(sp.cost * 100)}%` },
        { label: '品質', value: sp.quality ? `+${sp.quality}` : '標準' },
        { label: '欠品しにくさ', value: `1週間 ${(sp.reliability * 100).toFixed(1)}%` },
        { label: '電子発注（EDI）', value: sp.edi ? '対応' : '非対応（電話・FAX）' },
      ],
      relations: users.map((b) => ({ id: b.id, label: '取引している事業' })),
      terms: sp.edi ? ['supply-chain', 'edi'] : ['supply-chain'],
    });
  }

  // ---- テーブル ----
  for (const t of s.db.tables) {
    out.push({
      id: tableId(t.name),
      kind: 'table',
      name: t.name,
      icon: '🗃️',
      status: 'ok',
      summary: `${t.total.toLocaleString()}行・索引${t.indexes.length}個`,
      attrs: [
        { label: '列（属性）', value: t.columns.map((c) => `${c.name} ${c.type.toUpperCase()}${c.pk ? ' 主キー' : ''}`).join(', ') },
        { label: '行数', value: `${t.total.toLocaleString()}（見本 ${t.rows.length}）` },
        { label: '索引', value: t.indexes.length ? t.indexes.map((i) => `${i.name}(${i.column})`).join(', ') : 'なし' },
      ],
      relations: s.businesses.filter((b) => analyze(s, b).checks.some((c) => c.label.includes(t.name))).map((b) => ({ id: b.id, label: 'このテーブルを使う事業' })),
      terms: ['entity', 'primary-key', 'index'],
    });
  }
  return out;
}

/** id（名前でもよい）で1つ探す */
export function findEntity(s: BizState, key: string): EntityInfo | null {
  const all = entities(s);
  return all.find((e) => e.id === key) ?? all.find((e) => e.id === tableId(key)) ?? all.find((e) => e.name === key) ?? all.find((e) => e.name.includes(key)) ?? null;
}
