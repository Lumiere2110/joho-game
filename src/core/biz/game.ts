// ============================================================
// 経営サンドボックス — すべての操作（Action）と reducer
// 画面とターミナルは dispatch(action) を呼ぶだけ。状態を変える処理はすべてここ。
// reducer は純粋（同じ状態と操作なら同じ結果）。乱数は rngState から作る Rng だけを使う。
// ============================================================
import { drillById, judgeDrill } from '../drills';
import type { Block } from '../program';
import { Rng } from '../rng';
import { DATA_TABLES, OPENING_WEEKS, SIZES, START_MONEY, defaultSupplier, itemDef, linkDef, rulesFor, supplierById, supplierCategory, tablesFor, templateById } from './catalog';
import { rivalValue, rivalsOf } from './market';
import { loanLimit, rent } from './model';
import { validateLink } from './network';
import { checkAchievements, log, refreshCandidates, runWeek } from './sim';
import { execSql } from './sql';
import type { BizState, Business, Channel, ItemType, LinkKind, LocationId, Policy, ServerRole, SiteKind, SiteSize, TemplateId } from './types';

export type BizAction =
  | { type: 'newGame'; seed: number; companyName: string; ceoName: string }
  | { type: 'learnTerm'; id: string }
  | { type: 'rentSite'; kind: SiteKind; location: LocationId; size: SiteSize; name: string }
  | { type: 'closeSite'; siteId: string }
  | { type: 'renameSite'; siteId: string; name: string }
  | { type: 'place'; siteId: string; item: ItemType; x: number; y: number }
  | { type: 'removeItem'; id: string }
  | { type: 'moveItem'; id: string; x: number; y: number }
  | { type: 'setRole'; id: string; role: ServerRole }
  | { type: 'setPort'; id: string; port: number; open: boolean }
  | { type: 'link'; a: string; b: string; kind: LinkKind }
  | { type: 'unlink'; id: string }
  | { type: 'sql'; sql: string }
  | { type: 'createBusiness'; name: string; product: string; template: TemplateId; channel: Channel; price: number; unitCost: number; marketing: number; siteId: string | null }
  | { type: 'updateBusiness'; id: string; patch: Partial<Pick<Business, 'name' | 'product' | 'price' | 'unitCost' | 'marketing' | 'siteId' | 'catalog' | 'active'>> }
  | { type: 'closeBusiness'; id: string }
  | { type: 'setSupplier'; id: string; supplierId: string }
  | { type: 'acquire'; id: string }
  | { type: 'hire'; id: string }
  | { type: 'fire'; id: string }
  | { type: 'assign'; id: string; to: string | null }
  | { type: 'setSalary'; id: string; salary: number }
  | { type: 'setPolicy'; patch: Partial<Policy> }
  | { type: 'borrow'; amount: number }
  | { type: 'repay'; amount: number }
  | { type: 'nextWeek' }
  | { type: 'solveDrill'; id: string; blocks: Block[] };

export function newBizGame(seed: number, companyName = 'ルミエール株式会社', ceoName = 'あなた'): BizState {
  const s: BizState = {
    version: 3,
    kind: 'sandbox',
    companyName,
    ceoName,
    rngState: seed,
    week: 1,
    money: START_MONEY,
    loan: 0,
    reputation: 10,
    sites: [],
    links: [],
    db: { tables: [] },
    businesses: [],
    competitors: [],
    employees: [],
    candidates: [],
    policy: { overtime: false, welfare: 0, training: 0 },
    history: [],
    log: [],
    knownTerms: [],
    drills: [],
    achievements: [],
    nextId: 1,
    gameOver: false,
  };
  const rng = new Rng(seed);
  refreshCandidates(s, rng);
  s.rngState = rng.state;
  log(s, `${ceoName} が「${companyName}」を設立しました。資本金 ${START_MONEY}万円。どんな事業で勝負しますか？`, 'good');
  return s;
}

export function reduceBiz(state: BizState, a: BizAction): BizState {
  if (a.type === 'newGame') return newBizGame(a.seed, a.companyName, a.ceoName);
  const s: BizState = structuredClone(state);
  const rng = new Rng(s.rngState);
  applyBiz(s, a, rng);
  s.rngState = rng.state;
  return s;
}

const learn = (s: BizState, ids: string[] | undefined) => {
  for (const id of ids ?? []) if (!s.knownTerms.includes(id)) s.knownTerms.push(id);
};

/** ネットワーク上の名前をつける（srv1, srv2 …）。名前のない設備は種類＋番号 */
function newItemId(s: BizState, type: ItemType) {
  const prefix = itemDef(type).prefix ?? type;
  const used = new Set(s.sites.flatMap((x) => x.items.map((i) => i.id)));
  for (let n = 1; ; n++) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

function findItemIn(s: BizState, id: string) {
  for (const site of s.sites) {
    const item = site.items.find((i) => i.id === id);
    if (item) return { site, item };
  }
  return null;
}

function pay(s: BizState, cost: number, what: string): boolean {
  if (s.money < cost) {
    log(s, `お金が足りません（${what}：${Math.round(cost * 10) / 10}万円）。`, 'bad');
    return false;
  }
  s.money -= cost;
  return true;
}

function applyBiz(s: BizState, a: BizAction, rng: Rng) {
  if (a.type === 'learnTerm') return learn(s, [a.id]);
  if (s.gameOver) return;
  switch (a.type) {
    // ---------------- 拠点と設備 ----------------
    case 'rentSite': {
      const site = { id: `s${s.nextId++}`, name: a.name.trim() || `${a.kind === 'store' ? '店舗' : a.kind === 'office' ? 'オフィス' : 'データセンター'}${s.sites.length + 1}`, kind: a.kind, location: a.location, size: a.size, items: [] };
      const cost = rent(site) * OPENING_WEEKS;
      if (!pay(s, cost, '契約金')) return;
      s.sites.push(site);
      log(s, `「${site.name}」を借りました（契約金 ${Math.round(cost)}万円、家賃 ${Math.round(rent(site) * 10) / 10}万円/週）。`, 'good');
      checkAchievements(s);
      return;
    }
    case 'closeSite': {
      const site = s.sites.find((x) => x.id === a.siteId);
      if (!site) return;
      const ids = new Set(site.items.map((i) => i.id));
      const refund = site.items.reduce((x, i) => x + itemDef(i.type).cost * 0.3, 0);
      s.money += refund;
      s.links = s.links.filter((l) => !ids.has(l.a) && !ids.has(l.b));
      s.sites = s.sites.filter((x) => x !== site);
      for (const b of s.businesses) if (b.siteId === site.id) b.siteId = null;
      log(s, `「${site.name}」を解約しました。設備を売って ${Math.round(refund)}万円になりました。`, 'info');
      return;
    }
    case 'renameSite': {
      const site = s.sites.find((x) => x.id === a.siteId);
      if (site && a.name.trim()) site.name = a.name.trim().slice(0, 20);
      return;
    }
    case 'place': {
      const site = s.sites.find((x) => x.id === a.siteId);
      if (!site) return;
      const d = itemDef(a.item);
      const { w, h } = SIZES[site.size];
      if (!d.sites.includes(site.kind)) return log(s, `${d.name} は${site.kind === 'store' ? '店舗' : site.kind === 'office' ? 'オフィス' : 'データセンター'}には置けません。`, 'bad');
      if (a.x < 0 || a.y < 0 || a.x >= w || a.y >= h || site.items.some((i) => i.x === a.x && i.y === a.y)) return;
      if (!pay(s, d.cost, d.name)) return;
      const item = { id: newItemId(s, a.item), type: a.item, x: a.x, y: a.y, ...(d.server ? { role: 'none' as ServerRole } : {}), ...(d.net === 'router' || d.net === 'firewall' ? { ports: [] } : {}) };
      site.items.push(item);
      learn(s, d.terms);
      return;
    }
    case 'removeItem': {
      const f = findItemIn(s, a.id);
      if (!f) return;
      f.site.items = f.site.items.filter((i) => i !== f.item);
      s.links = s.links.filter((l) => l.a !== a.id && l.b !== a.id);
      s.money += itemDef(f.item.type).cost * 0.3; // 中古で売る
      return;
    }
    case 'moveItem': {
      const f = findItemIn(s, a.id);
      if (!f) return;
      const { w, h } = SIZES[f.site.size];
      if (a.x < 0 || a.y < 0 || a.x >= w || a.y >= h || f.site.items.some((i) => i.x === a.x && i.y === a.y)) return;
      f.item.x = a.x;
      f.item.y = a.y;
      return;
    }
    case 'setRole': {
      const f = findItemIn(s, a.id);
      if (!f || !itemDef(f.item.type).server) return;
      f.item.role = a.role;
      learn(s, a.role === 'db' ? ['database'] : a.role === 'web' ? ['web-server'] : []);
      checkAchievements(s);
      return;
    }
    case 'setPort': {
      const f = findItemIn(s, a.id);
      if (!f || !f.item.ports) return;
      const ports = new Set(f.item.ports);
      if (a.open) ports.add(a.port);
      else ports.delete(a.port);
      f.item.ports = [...ports].sort((x, y) => x - y);
      learn(s, ['port']);
      checkAchievements(s);
      return;
    }
    case 'link': {
      const err = validateLink(s, a.a, a.b, a.kind);
      if (err) return log(s, err, 'bad');
      const d = linkDef(a.kind);
      if (!pay(s, d.setup, d.name)) return;
      s.links.push({ id: `l${s.nextId++}`, a: a.a, b: a.b, kind: a.kind });
      learn(s, d.terms);
      checkAchievements(s);
      return;
    }
    case 'unlink':
      s.links = s.links.filter((l) => l.id !== a.id);
      return;

    // ---------------- データベース ----------------
    case 'sql': {
      const r = execSql(s.db, a.sql);
      learn(s, ['sql']);
      if (/create\s+index/i.test(a.sql) && r.ok) learn(s, ['index']);
      if (r.changed) checkAchievements(s);
      return;
    }

    // ---------------- 事業 ----------------
    case 'createBusiness': {
      const t = templateById(a.template);
      const channel = a.template === 'custom' ? a.channel : t.channel;
      const r = rulesFor(a.template, channel);
      const b: Business = {
        id: `b${s.nextId++}`,
        name: a.name.trim().slice(0, 24) || t.name,
        product: a.product.trim().slice(0, 30) || t.product || a.name,
        template: a.template,
        channel,
        price: Math.max(1, a.price),
        unitCost: Math.max(0, a.unitCost),
        marketing: Math.max(0, a.marketing),
        siteId: channel === 'store' ? a.siteId : null,
        awareness: 0.05,
        quality: 30,
        customers: 0,
        catalog: r.catalog ?? 0,
        active: true,
        startWeek: s.week,
        supplierId: defaultSupplier(supplierCategory(a.template, channel)),
      };
      s.businesses.push(b);
      learn(s, t.terms);
      const need = tablesFor(b.template, b.channel).filter((x) => !s.db.tables.some((y) => y.name === x));
      log(s, `新しい事業「${b.name}」（${b.product}）を始めました。${need.length ? `記録用に ${need.join('・')} テーブルを作りましょう（${need.map((x) => DATA_TABLES[x].sql).join(' ')}）。` : ''}`, 'good');
      checkAchievements(s);
      return;
    }
    case 'updateBusiness': {
      const b = s.businesses.find((x) => x.id === a.id);
      if (!b) return;
      const p = a.patch;
      if (p.name !== undefined && p.name.trim()) b.name = p.name.trim().slice(0, 24);
      if (p.product !== undefined) b.product = p.product.slice(0, 30);
      if (p.price !== undefined && Number.isFinite(p.price)) b.price = Math.max(1, p.price);
      if (p.unitCost !== undefined && Number.isFinite(p.unitCost)) b.unitCost = Math.max(0, p.unitCost);
      if (p.marketing !== undefined && Number.isFinite(p.marketing)) b.marketing = Math.max(0, Math.min(500, p.marketing));
      if (p.catalog !== undefined && Number.isFinite(p.catalog)) b.catalog = Math.max(1, Math.min(10_000_000, Math.round(p.catalog)));
      if (p.siteId !== undefined && b.channel === 'store') b.siteId = p.siteId;
      if (p.active !== undefined) b.active = p.active;
      return;
    }
    case 'closeBusiness': {
      const b = s.businesses.find((x) => x.id === a.id);
      if (!b) return;
      s.businesses = s.businesses.filter((x) => x !== b);
      for (const e of s.employees) if (e.assign === b.id) e.assign = null;
      log(s, `事業「${b.name}」をやめました。`, 'info');
      return;
    }

    case 'setSupplier': {
      const b = s.businesses.find((x) => x.id === a.id);
      const sup = supplierById(a.supplierId);
      if (!b || !sup || sup.category !== supplierCategory(b.template, b.channel) || b.supplierId === sup.id) return;
      b.supplierId = sup.id;
      learn(s, ['supply-chain', ...(sup.edi ? ['edi'] : [])]);
      log(s, `「${b.name}」の仕入先を ${sup.name} に切り替えました。`, 'info');
      return;
    }

    // ---------------- 競合 ----------------
    case 'acquire': {
      const c = s.competitors.find((x) => x.id === a.id);
      if (!c) return;
      const price = rivalValue(c);
      if (!pay(s, price, `${c.name} の買収`)) return;
      // 同じ市場の自分の事業が、相手のブランド（知名度）と技術を引き継ぐ
      const mine = s.businesses.filter((b) => b.active && rivalsOf(s, b).includes(c));
      for (const b of mine) {
        b.awareness = Math.min(1, b.awareness + c.awareness * 0.6);
        if (c.quality > b.quality) b.quality += (c.quality - b.quality) * 0.3;
      }
      s.competitors = s.competitors.filter((x) => x !== c);
      learn(s, ['m-and-a']);
      log(s, `競合「${c.name}」を ${price}万円で買収しました。${mine.length ? `「${mine.map((b) => b.name).join('・')}」が相手のお客さんと知名度を引き継ぎます。` : ''}`, 'good');
      checkAchievements(s);
      return;
    }

    // ---------------- 社員 ----------------
    case 'hire': {
      const e = s.candidates.find((x) => x.id === a.id);
      if (!e) return;
      const fee = e.salary * 4; // 採用費（求人広告・紹介手数料のめやす）
      if (!pay(s, fee, '採用費')) return;
      s.candidates = s.candidates.filter((x) => x !== e);
      e.hiredWeek = s.week;
      s.employees.push(e);
      log(s, `${e.name}（${e.title}）を採用しました。採用費 ${Math.round(fee)}万円。`, 'good');
      checkAchievements(s);
      return;
    }
    case 'fire': {
      const e = s.employees.find((x) => x.id === a.id);
      if (!e) return;
      s.employees = s.employees.filter((x) => x !== e);
      s.money -= e.salary * 4; // 解雇には30日前の予告か、予告手当（約1か月分）が必要
      for (const o of s.employees) o.satisfaction -= 3; // 残った人も不安になる
      log(s, `${e.name} が退職しました（解雇予告手当 ${Math.round(e.salary * 4)}万円）。`, 'info');
      return;
    }
    case 'assign': {
      const e = s.employees.find((x) => x.id === a.id);
      if (!e) return;
      if (a.to && a.to !== 'it' && !s.businesses.some((b) => b.id === a.to)) return;
      e.assign = a.to;
      return;
    }
    case 'setSalary': {
      const e = s.employees.find((x) => x.id === a.id);
      if (!e || !Number.isFinite(a.salary)) return;
      const next = Math.max(3, Math.min(60, Math.round(a.salary * 10) / 10));
      if (next < e.salary) e.satisfaction -= 15; // 給料を下げると大きく下がる
      e.salary = next;
      return;
    }
    case 'setPolicy': {
      const p = a.patch;
      if (p.overtime !== undefined) s.policy.overtime = p.overtime;
      if (p.welfare !== undefined && Number.isFinite(p.welfare)) s.policy.welfare = Math.max(0, Math.min(5, p.welfare));
      if (p.training !== undefined && Number.isFinite(p.training)) s.policy.training = Math.max(0, Math.min(100, p.training));
      return;
    }

    // ---------------- お金 ----------------
    case 'borrow': {
      const amt = Math.floor(a.amount);
      if (amt <= 0 || s.loan + amt > loanLimit(s)) return log(s, `借りられるのは合計 ${loanLimit(s)}万円までです。`, 'bad');
      s.loan += amt;
      s.money += amt;
      learn(s, ['loan']);
      log(s, `銀行から ${amt}万円を借りました（年利2%）。`, 'info');
      return;
    }
    case 'repay': {
      const amt = Math.min(Math.floor(a.amount), s.loan, Math.floor(s.money));
      if (amt <= 0) return;
      s.loan -= amt;
      s.money -= amt;
      log(s, `借入金を ${amt}万円返しました。`, 'info');
      return;
    }

    case 'nextWeek':
      runWeek(s, rng);
      return;

    case 'solveDrill': {
      const d = drillById(a.id);
      if (!d || s.drills.includes(d.id) || !judgeDrill(d, a.blocks).pass) return;
      s.drills.push(d.id);
      learn(s, d.terms);
      for (const e of s.employees) {
        e.exp.dev += d.reward;
        if (e.skills.dev < 5 && e.exp.dev >= e.skills.dev * 4) {
          e.exp.dev -= e.skills.dev * 4;
          e.skills.dev++;
        }
      }
      log(s, `勉強会で「${d.title}」を解きました。全員の開発の経験 +${d.reward}`, 'good');
      return;
    }
  }
}
