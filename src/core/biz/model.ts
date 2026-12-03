// ============================================================
// 経営と技術のモデル — 事業ごとに「お客さんが何人来たいか（需要）」と
// 「何人さばけるか（処理能力）」を、店舗の設備・社員・ネットワーク・サーバー・データベースから計算する。
// 乱数は使わない（同じ状態なら同じ結果）。毎週の出来事（故障・攻撃）は sim.ts が決める。
// ============================================================
import { EDI_SAVING, HOURS_PER_WEEK, KWH_PRICE, SIZES, itemDef, linkDef, locationById, marketSalary, rulesFor, tablesFor, DATA_TABLES, type TemplateDef } from './catalog';
import { findPath, inbound, outbound, serversByRole, INTERNET, pathMbps } from './network';
import { hasColumns, hasIndex } from './sql';
import { appeal, competition, supplierOf, type Competition } from './market';
import type { BizState, Business, Employee, Site } from './types';

export const OPEN_HOURS = 84; // 店の営業時間（12時間×7日）
export const WORK_HOURS = 40; // 社員1人の1週間の労働時間
export const CASHLESS = 0.4; // キャッシュレス決済の割合（日本の近年の実績は約4割）
export const PEAK = 3; // ピーク時のアクセスは平均の約3倍として計算
export const APP_SEC = 0.05; // Web サーバーが1リクエストに使う CPU 時間（秒・速さ1のコア）
export const DB_BASE_SEC = 0.001; // DB の1問い合わせの基本の時間（秒）
export const ROW_SEC = 0.000002; // DB が1行読むのにかかる時間（秒）
export const QUERIES = 5; // 1ページを作るのに DB へ問い合わせる回数（商品一覧・おすすめ・在庫など）

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export const rent = (site: Site) => locationById(site.location).rent * SIZES[site.size].w * SIZES[site.size].h;

/** 社員の仕事のはかどり（満足度・疲れ・残業） */
export function productivity(s: BizState, e: Employee) {
  let p = 0.6 + (0.6 * e.satisfaction) / 100;
  if (e.fatigue >= 70) p *= 0.7;
  if (s.policy.overtime) p *= 1.2;
  return p;
}

export const staffOf = (s: BizState, id: string) => s.employees.filter((e) => e.assign === id);

/** 拠点の居心地の合計 */
export const comfortOf = (site: Site) => site.items.reduce((a, i) => a + (itemDef(i.type).comfort ?? 0), 0);

/** 拠点の熱と冷房 */
export function heatOf(site: Site) {
  const heat = site.items.reduce((a, i) => a + (itemDef(i.type).server ? itemDef(i.type).power : 0), 0);
  const cool = 1 + site.items.reduce((a, i) => a + (itemDef(i.type).cooling ?? 0), 0); // 1kW ぶんは自然に逃げる
  return { heat, cool, over: heat > cool };
}

/** ラックに入りきらないサーバーの数 */
export function rackOverflow(site: Site) {
  const slots = site.items.reduce((a, i) => a + (itemDef(i.type).rackSlots ?? 0), 0);
  const servers = site.items.filter((i) => itemDef(i.type).server).length;
  return Math.max(0, servers - slots);
}

/** 動いているサーバー（ラックに入っている順に数える） */
export function serverRunning(s: BizState, id: string) {
  for (const site of s.sites) {
    const servers = site.items.filter((i) => itemDef(i.type).server);
    const k = servers.findIndex((i) => i.id === id);
    if (k >= 0) {
      const slots = site.items.reduce((a, i) => a + (itemDef(i.type).rackSlots ?? 0), 0);
      return k < slots;
    }
  }
  return false;
}

/** オフィスで働く人（店舗型の事業以外に配属された人） */
export function officeWorkers(s: BizState) {
  return s.employees.filter((e) => {
    if (!e.assign) return false;
    const b = s.businesses.find((x) => x.id === e.assign);
    return !b || b.channel !== 'store';
  });
}

/** オフィスの席とインターネットにつながった PC の数 */
export function officeResources(s: BizState) {
  const offices = s.sites.filter((x) => x.kind === 'office');
  const seats = offices.reduce((a, o) => a + o.items.filter((i) => i.type === 'desk').length, 0);
  const pcs = offices.reduce((a, o) => a + o.items.filter((i) => i.type === 'pc' && outbound(s, i.id)).length, 0);
  return { offices, seats, pcs };
}

export interface Check {
  label: string;
  ok: boolean;
  fix?: string; // どうすれば直るか
  warn?: boolean; // 動くが損をしている
}

export interface Analysis {
  demand: number;
  capacity: number;
  sales: number;
  bottleneck: string;
  checks: Check[];
  notes: string[];
  unitCost: number; // 実際の原価（円）
  revenue: number; // 万円/週（見込み）
  qualityTarget: number;
  utilization: number; // 需要 ÷ 処理能力
  response?: number;
  rho?: number;
  lost?: number;
  signups?: number;
  churn?: number;
  requestsPeak?: number;
  dbRead?: { rows: number; indexed: boolean; table: string; column: string };
  record: boolean; // データベースに記録できるか
  competition?: Competition; // 競合との取り合い
  appeal?: number; // 比べられたときのこちらの魅力（market.ts の appeal）
}

/** 仕入先・電子発注・棚卸ロスを入れた実際の原価（円） */
function realUnitCost(b: Business, record: boolean, notes: string[], shrink: boolean) {
  const sup = supplierOf(b);
  let c = b.unitCost * (sup?.cost ?? 1);
  if (sup?.edi && record) c *= 1 - EDI_SAVING;
  if (shrink) c *= 1.02;
  if (sup && sup.edi && !record) notes.push(`${sup.name} は電子発注（EDI）に対応。売上データを記録すれば自動発注で原価 −${EDI_SAVING * 100}%`);
  return c;
}

/** 競合に取られる分を需要に反映し、メモを残す */
function applyCompetition(s: BizState, b: Business, tech: number, notes: string[]) {
  const comp = competition(s, b, tech);
  if (comp.rivals.length && comp.factor < 0.97) notes.push(`競合（${comp.rivals.map((r) => r.name).join('・')}）にお客さんを取られている。比べて選ぶ人のうちこちらは ${Math.round(comp.share * 100)}%`);
  return comp;
}

const priceFactor = (t: TemplateDef, price: number) => clamp(Math.pow(t.refPrice / Math.max(1, price), 1.5), 0.05, 3);
const repFactor = (s: BizState) => 0.8 + s.reputation / 250;
const qualFactor = (b: Business) => 0.6 + b.quality / 125;

/** DB サーバーにつながっていて、必要なテーブルがあるか */
function dataReady(s: BizState, b: Business, from: string[], down?: Set<string>) {
  const tables = tablesFor(b.template, b.channel);
  const tablesOk = tables.every((t) => hasColumns(s.db, t, columnsOf(t)));
  const dbs = serversByRole(s, 'db').filter((x) => serverRunning(s, x.item.id) && !down?.has(x.item.id));
  const reach = dbs.length > 0 && from.some((f) => dbs.some((d) => findPath(s, f, d.item.id, down)));
  return { tables, tablesOk, hasDb: dbs.length > 0, reach };
}

/** テーブルに必要な列（CREATE 文から読み取る） */
export function columnsOf(table: string): string[] {
  const m = DATA_TABLES[table]?.sql.match(/\((.*)\)/);
  return m ? m[1].split(',').map((x) => x.trim().split(/\s+/)[0]) : [];
}

// ------------------------------------------------------------
// 店舗型
// ------------------------------------------------------------
function analyzeStore(s: BizState, b: Business, t: TemplateDef): Analysis {
  const site = s.sites.find((x) => x.id === b.siteId && x.kind === 'store');
  const checks: Check[] = [];
  const notes: string[] = [];
  const empty = (why: string): Analysis => ({ demand: 0, capacity: 0, sales: 0, bottleneck: why, checks, notes, unitCost: b.unitCost, revenue: 0, qualityTarget: 0, utilization: 0, record: false });
  checks.push({ label: '営業する店舗', ok: !!site, fix: '「拠点」で店舗を借りて、この事業の店舗に選ぶ' });
  if (!site) return empty('店舗がない');
  const count = (type: string) => site.items.filter((i) => i.type === type).length;
  const regs = site.items.filter((i) => i.type === 'register');
  const staff = staffOf(s, b.id);
  checks.push({ label: 'レジ', ok: regs.length > 0, fix: '店舗にレジを置く' });
  checks.push({ label: '店員（社員を配属）', ok: staff.length > 0, fix: '「社員」で店員を配属する' });
  if (t.needsKitchen) {
    checks.push({ label: 'キッチン', ok: count('kitchen') > 0, fix: '店舗にキッチンを置く' });
    checks.push({ label: 'お客さまの席', ok: count('table') > 0, fix: '店舗に席を置く' });
  }
  if (t.needsShelf) checks.push({ label: '商品棚', ok: count('shelf') > 0, fix: '店舗に商品棚を置く' });

  // 需要：店の前を通る人 × 入る割合 × 値段・品質・評判・認知度
  const loc = locationById(site.location);
  const assort = t.needsShelf ? 0.3 + 0.7 * Math.min(1, count('shelf') / 8) : 1;
  let demand = loc.traffic * 7 * (t.capture ?? 0.02) * priceFactor(t, b.price) * qualFactor(b) * repFactor(s) * (1 + b.awareness) * assort;
  // ネットワーク：外とつながっていないレジは現金しか受け付けられない
  const online = regs.filter((r) => outbound(s, r.id)).length;
  const cashOnly = regs.length ? 1 - online / regs.length : 0;
  checks.push({ label: 'レジがインターネットにつながる（キャッシュレス決済）', ok: regs.length > 0 && cashOnly === 0, warn: true, fix: 'ルーター・回線・無線APかケーブルでレジをつなぐ' });
  if (cashOnly > 0) {
    demand *= 1 - CASHLESS * cashOnly;
    notes.push(`レジ${regs.length - online}台がネットにつながらず、キャッシュレスのお客さん（約${CASHLESS * 100}%）を逃している`);
  }
  // デジタルサイネージ：ネットにつながっていれば内容を毎日更新でき、入る人が増える
  const signs = site.items.filter((i) => itemDef(i.type).signage);
  if (signs.some((i) => outbound(s, i.id))) demand *= 1.08;
  else if (signs.length) notes.push('サイネージがネットにつながっていないので、古い内容のまま（効果なし）');
  // 競合：同じ立地の同じ種類の店とお客さんを取り合う。キャッシュレスに対応しているほど便利
  const comp = applyCompetition(s, b, 1 - CASHLESS * cashOnly, notes);
  demand *= comp.factor;
  // 処理能力：一番小さいところで決まる
  const caps: { name: string; v: number }[] = [];
  caps.push({ name: 'レジの会計', v: regs.length * (itemDef('register').register ?? 40) * OPEN_HOURS });
  const staffHours = staff.reduce((a, e) => a + productivity(s, e) * WORK_HOURS * (0.7 + e.skills.service * 0.15), 0);
  caps.push({ name: '店員の人数', v: (staffHours * 60) / (t.serviceMin ?? 3) });
  if (t.needsKitchen) {
    caps.push({ name: 'キッチン', v: count('kitchen') * (itemDef('kitchen').kitchen ?? 40) * OPEN_HOURS });
    caps.push({ name: '席の数', v: count('table') * 4 * 1.5 * OPEN_HOURS });
  }
  const min = caps.reduce((a, c) => (c.v < a.v ? c : a));
  const capacity = Math.floor(min.v);
  const sales = Math.floor(Math.min(demand, capacity));
  // データ：POS の売上を DB に記録できれば、発注を合わせて廃棄ロスを減らせる
  const d = dataReady(s, b, regs.map((r) => r.id));
  const record = d.tablesOk && d.reach;
  checks.push({ label: '売上をデータベースに記録（sales テーブル＋DBサーバー）', ok: record, warn: true, fix: !d.tablesOk ? 'データベース画面かターミナルで sales テーブルを作る' : !d.hasDb ? 'サーバーを置いて役割を DB にする' : 'レジから DB サーバーまでネットワークをつなぐ（別の拠点なら VPN）' });
  // 物販の店：ネットにつながった防犯カメラがないと、万引きなどの棚卸ロスで原価が約2%高い
  const shrink = !!t.needsShelf && !site.items.some((i) => itemDef(i.type).camera && outbound(s, i.id));
  if (shrink) notes.push('防犯カメラ（ネットにつないだもの）がないので、棚卸ロスで原価が2%高い');
  const unitCost = realUnitCost(b, record, notes, shrink) * (record ? 1 : 1.05);
  if (!record) notes.push('売上データがないので発注が勘頼み。廃棄ロスで原価が5%高い');
  // 品質：店員の接客の腕前と、待たせたかどうか
  const avgSkill = staff.length ? staff.reduce((a, e) => a + e.skills.service, 0) / staff.length : 0;
  const util = capacity > 0 ? demand / capacity : demand > 0 ? 9 : 0;
  const qualityTarget = clamp(20 + avgSkill * 14 + Math.min(10, comfortOf(site)) + (supplierOf(b)?.quality ?? 0) - (util > 1 ? Math.min(30, (util - 1) * 40) : 0), 0, 100);
  if (util > 1.05) notes.push(`お客さんを待たせている（${min.name}が足りない）。品質と評判が下がる`);
  return { demand: Math.round(demand), capacity, sales, bottleneck: util > 1 ? min.name : '需要（お客さんの数）', checks, notes, unitCost, revenue: (sales * b.price) / 10000, qualityTarget, utilization: util, record, competition: comp, appeal: compAppeal(b, 1 - CASHLESS * cashOnly) };
}

// ------------------------------------------------------------
// オンライン型（EC・SaaS）
// ------------------------------------------------------------
/** Web サーバーとして外から見えるもの */
export function liveWebServers(s: BizState, down?: Set<string>) {
  return serversByRole(s, 'web').filter((w) => serverRunning(s, w.item.id) && !down?.has(w.item.id) && (inbound(s, w.item.id, 443, down).ok || inbound(s, w.item.id, 80, down).ok));
}

/** そのネット事業が動くか（故障した機器を down に入れて確かめられる） */
export function onlineReady(s: BizState, b: Business, down?: Set<string>): boolean {
  const webs = liveWebServers(s, down);
  if (!webs.length) return false;
  const d = dataReady(s, b, webs.map((w) => w.item.id), down);
  return d.tablesOk && d.reach;
}

function analyzeOnline(s: BizState, b: Business, t: TemplateDef, outageHours = 0): Analysis {
  const checks: Check[] = [];
  const notes: string[] = [];
  const websAll = serversByRole(s, 'web');
  const webs = liveWebServers(s);
  const staff = staffOf(s, b.id);
  checks.push({ label: 'Webサーバー（サーバーの役割を Web に）', ok: websAll.length > 0, fix: 'オフィスかデータセンターにラックとサーバーを置き、役割を Web にする' });
  checks.push({
    label: 'インターネットから Webサーバーに届く（443 番ポートを開ける）',
    ok: webs.length > 0,
    fix: 'ルーターに回線（internet）をつなぎ、ルーター（とファイアウォール）で 443 を開ける',
  });
  const d = dataReady(s, b, webs.map((w) => w.item.id));
  for (const tb of d.tables) checks.push({ label: `${tb} テーブル`, ok: hasColumns(s.db, tb, columnsOf(tb)), fix: `データベース画面かターミナルで ${DATA_TABLES[tb].sql}` });
  checks.push({ label: 'DBサーバー（役割を DB に）に Webサーバーから届く', ok: d.hasDb && d.reach, fix: d.hasDb ? 'Webサーバーと DBサーバーをスイッチ（別の拠点なら VPN）でつなぐ' : 'サーバーを置いて役割を DB にする' });
  checks.push({ label: 'サポート・開発の担当（社員を配属）', ok: staff.length > 0, warn: true, fix: '「社員」でエンジニアを配属する' });
  const ready = webs.length > 0 && d.tablesOk && d.reach;

  // 訪問者：認知度と評判で決まる
  const visits = 6000 * (b.awareness * 5 + s.reputation / 40) * qualFactor(b);
  const sub = !!t.subscription;
  // リクエスト数（件/秒）。ピークで考える
  const reqWeek = visits * (sub ? 3 : t.pages ?? 10) + (sub ? b.customers * (t.pages ?? 40) * 7 : 0);
  const lambda = (reqWeek / (HOURS_PER_WEEK * 3600)) * PEAK;
  // Web サーバーの処理能力（件/秒）＝コア数×速さ÷1件の時間
  const muWeb = webs.reduce((a, w) => a + (itemDef(w.item.type).server!.cores * itemDef(w.item.type).server!.speed) / APP_SEC, 0);
  // DB：毎回 lookup の列で探す。索引があれば log n、なければ全件を読む
  const lk = t.lookup!;
  const rows = sub ? Math.max(1, Math.round(b.customers)) : Math.max(1, b.catalog);
  const indexed = hasIndex(s.db, lk.table, lk.column);
  const read = indexed ? Math.ceil(Math.log2(rows + 1)) + 1 : rows;
  const dbSec = QUERIES * (DB_BASE_SEC + read * ROW_SEC);
  const dbs = serversByRole(s, 'db').filter((x) => serverRunning(s, x.item.id));
  const muDb = dbs.reduce((a, x) => a + (itemDef(x.item.type).server!.cores * itemDef(x.item.type).server!.speed) / dbSec, 0);
  // 回線：インターネットから Web サーバーまでの一番遅いところ
  const path = webs.length ? findPath(s, INTERNET, webs[0].item.id) : null;
  const mbps = path ? pathMbps(s, path) : 0;
  const muNet = mbps > 0 ? (mbps * 1e6) / ((t.kb ?? 100) * 8 * 1000) : 0; // 1秒に送れるページ数

  let response = Infinity;
  let rho = 0;
  let lost = 1;
  if (ready && muWeb > 0 && muDb > 0 && muNet > 0) {
    rho = Math.max(lambda / muWeb, lambda / muDb, lambda / muNet);
    // 待ち行列（M/M/1）を3つ通ると考える：応答時間 = Σ 1/(μ−λ)
    if (rho < 1) {
      response = 1 / (muWeb - lambda) + 1 / (muDb - lambda) + 1 / (muNet - lambda) + 0.05;
      lost = 0;
    } else {
      lost = 1 - 1 / rho; // さばききれない分はタイムアウト
      response = 8;
    }
  }
  if (ready && !indexed && rows > 2000) notes.push(`${lk.table}.${lk.column} に索引がないので、毎回 ${rows.toLocaleString()} 行を読んでいる（索引があれば約 ${Math.ceil(Math.log2(rows + 1)) + 1} 回）`);
  if (ready && rho >= 0.8) notes.push(`ピーク時の利用率 ${(rho * 100).toFixed(0)}%：${lambda / muWeb >= rho - 1e-9 ? 'Webサーバー' : lambda / muDb >= rho - 1e-9 ? 'DBサーバー' : '回線'}が混んでいる`);
  if (outageHours > 0) notes.push(`今週 ${outageHours.toFixed(0)} 時間止まった`);
  // 遅いほどお客さんが離れる（ここでは 0.5秒を超えた1秒ごとに約3分の1ずつ減るとして計算）
  const speed = ready ? (1 - lost) / (1 + 0.5 * Math.max(0, Math.min(response, 8) - 0.5)) : 0;
  const avail = 1 - outageHours / HOURS_PER_WEEK;
  const pf = priceFactor(t, b.price);
  const catalogF = sub ? 1 : 0.7 + 0.3 * Math.min(1, b.catalog / 5000);
  let demand: number;
  let sales: number;
  let revenue: number;
  let signups: number | undefined;
  let churn: number | undefined;
  // 競合：サイトが速く止まらないほど、比べたときに選ばれる
  const comp = applyCompetition(s, b, ready ? speed : 0, notes);
  if (sub) {
    // 市場の大きさには限りがある（契約者が増えるほど、新しく契約する人は減る）
    const market = 20000 * (0.5 + s.reputation / 50);
    demand = visits * (t.conv ?? 0.01) * pf * repFactor(s) * Math.max(0, 1 - b.customers / market) * comp.factor;
    signups = demand * speed * avail;
    // 解約：月3%（週0.7%）が基本。止まったり遅かったりすると増える
    churn = b.customers * (0.007 + outageHours * 0.001 + (response > 2 ? 0.01 : 0));
    sales = Math.round(signups);
    revenue = (b.customers * b.price) / 4.33 / 10000;
  } else {
    demand = visits * (t.conv ?? 0.02) * pf * repFactor(s) * catalogF * comp.factor;
    sales = Math.floor(demand * speed * avail);
    revenue = (sales * b.price) / 10000;
  }
  // 品質：開発する人の腕前が積み上がる。サポートが足りないと下がる
  const devPower = staff.reduce((a, e) => a + e.skills.dev * productivity(s, e), 0);
  const load = sub ? b.customers / 3000 : sales / 400; // サポート1人で SaaS 3000人／EC 週400件
  const support = staff.length;
  const qualityTarget = clamp(25 + devPower * 7 + (supplierOf(b)?.quality ?? 0) * 0.5 - (load > support ? Math.min(30, (load - support) * 10) : 0) - (response > 2 ? 15 : 0), 0, 100);
  if (load > support) notes.push(`サポートの人手が足りない（${support}人で約${Math.ceil(load)}人分の仕事）`);
  return {
    demand: Math.round(demand),
    capacity: ready ? Math.round(demand * speed) : 0,
    sales,
    bottleneck: !ready ? checks.find((c) => !c.ok && !c.warn)?.label ?? '準備ができていない' : lost > 0 ? 'サーバー・回線の処理能力' : response > 1 ? '応答が遅い' : '需要（お客さんの数）',
    checks,
    notes,
    unitCost: sub ? b.unitCost : realUnitCost(b, ready, notes, false),
    revenue,
    qualityTarget,
    utilization: rho,
    response: ready ? response : undefined,
    rho: ready ? rho : undefined,
    lost,
    signups,
    churn,
    requestsPeak: lambda,
    dbRead: { rows: read, indexed, table: lk.table, column: lk.column },
    record: ready,
    competition: comp,
    appeal: compAppeal(b, ready ? speed : 0),
  };
}

// ------------------------------------------------------------
// 人が働く型（受託開発など）
// ------------------------------------------------------------
function analyzeService(s: BizState, b: Business, t: TemplateDef): Analysis {
  const checks: Check[] = [];
  const notes: string[] = [];
  const staff = staffOf(s, b.id);
  const res = officeResources(s);
  const workers = officeWorkers(s).length;
  checks.push({ label: 'オフィス', ok: res.offices.length > 0, fix: '「拠点」でオフィスを借りる' });
  checks.push({ label: '働く人（社員を配属）', ok: staff.length > 0, fix: '「社員」でエンジニアを配属する' });
  const pcShare = workers ? Math.min(1, res.pcs / workers) : 0;
  checks.push({ label: '1人1台、ネットにつながった PC', ok: workers > 0 && pcShare >= 1, warn: true, fix: 'オフィスに PC を置き、無線APかケーブル＋ルーター＋回線でつなぐ' });
  if (pcShare < 1 && staff.length) notes.push(`ネットにつながった PC が足りない（${res.pcs}台／${workers}人）。足りない人は半分しか働けない`);
  const skill = t.skill ?? 'dev';
  // 1人が1週間にこなせる仕事（人週）。腕前3でちょうど1人週
  const capacity = staff.reduce((a, e) => a + productivity(s, e) * (0.5 + e.skills[skill] / 6) * (0.5 + 0.5 * pcShare), 0);
  const salesPower = staff.reduce((a, e) => a + e.skills.sales, 0) * 0.3;
  const comp = applyCompetition(s, b, 0.5 + 0.5 * pcShare, notes);
  const demand = (2 + s.reputation / 8 + b.awareness * 10 + salesPower) * priceFactor(t, b.price) * comp.factor;
  const sold = Math.min(demand, capacity);
  const d = dataReady(s, b, res.offices.flatMap((o) => o.items.filter((i) => i.type === 'pc').map((i) => i.id)));
  const record = d.tablesOk && d.reach;
  checks.push({ label: '案件をデータベースで管理（projects テーブル＋DBサーバー）', ok: record, warn: true, fix: 'projects テーブルを作り、PC から DB サーバーへつなぐ' });
  if (!record) notes.push('案件の管理が表計算頼みで手間がかかる（売上 −5%）');
  const revenue = sold * b.price * (record ? 1 : 0.95);
  const util = capacity > 0 ? demand / capacity : demand > 0 ? 9 : 0;
  const avg = staff.length ? staff.reduce((a, e) => a + e.skills[skill], 0) / staff.length : 0;
  const qualityTarget = clamp(20 + avg * 15 - (util > 1.2 ? 10 : 0), 0, 100);
  return { demand: Math.round(demand * 10) / 10, capacity: Math.round(capacity * 10) / 10, sales: Math.round(sold * 10) / 10, bottleneck: util > 1 ? '働く人の数・腕前' : '仕事の依頼の数', checks, notes, unitCost: 0, revenue, qualityTarget, utilization: util, record, competition: comp, appeal: compAppeal(b, 0.5 + 0.5 * pcShare) };
}

const compAppeal = (b: Business, tech: number) => appeal(b.price, rulesFor(b.template, b.channel).refPrice, b.quality, b.awareness, tech);

export function analyze(s: BizState, b: Business, outageHours = 0): Analysis {
  const t = rulesFor(b.template, b.channel);
  if (b.channel === 'store') return analyzeStore(s, b, t);
  if (b.channel === 'online') return analyzeOnline(s, b, t, outageHours);
  return analyzeService(s, b, t);
}

// ------------------------------------------------------------
// 社員の満足度
// ------------------------------------------------------------
export interface SatParts {
  target: number;
  parts: { label: string; v: number }[];
}

export function workplaceOf(s: BizState, e: Employee): Site | null {
  const b = s.businesses.find((x) => x.id === e.assign);
  if (b?.channel === 'store') return s.sites.find((x) => x.id === b.siteId) ?? null;
  return s.sites.find((x) => x.kind === 'office') ?? null;
}

export function satisfactionTarget(s: BizState, e: Employee, util = 0): SatParts {
  const parts: { label: string; v: number }[] = [];
  parts.push({ label: '給料（相場とくらべて）', v: clamp((e.salary / marketSalary(e.skills) - 1) * 50, -20, 15) });
  const site = workplaceOf(s, e);
  if (site) {
    const people = s.employees.filter((x) => workplaceOf(s, x)?.id === site.id).length;
    parts.push({ label: '職場の居心地', v: Math.min(12, (comfortOf(site) / Math.max(1, people)) * 4) });
    parts.push({ label: '通勤のしやすさ', v: locationById(site.location).commute });
  } else parts.push({ label: '職場がない', v: -10 });
  const office = officeWorkers(s);
  if (office.includes(e)) {
    const r = officeResources(s);
    if (r.seats < office.length) parts.push({ label: '自分の席がない人がいる', v: -12 });
    if (r.pcs < office.length) parts.push({ label: 'ネットにつながる PC が足りない', v: -8 });
  }
  if (!e.assign) parts.push({ label: '仕事がない（待機）', v: -5 });
  if (s.policy.welfare > 0) parts.push({ label: '福利厚生', v: Math.min(12, s.policy.welfare * 4) });
  if (s.policy.overtime) parts.push({ label: '残業', v: -12 });
  if (util > 1.1) parts.push({ label: 'お客さんが多すぎて忙しい', v: -Math.min(15, (util - 1.1) * 20) });
  if (e.fatigue > 50) parts.push({ label: '疲れ', v: -Math.round((e.fatigue - 50) / 4) });
  const target = clamp(55 + parts.reduce((a, p) => a + p.v, 0), 0, 100);
  return { target, parts };
}

// ------------------------------------------------------------
// 費用
// ------------------------------------------------------------
export function weeklyFixed(s: BizState) {
  const r: Record<string, number> = { 家賃: 0, 人件費: 0, '設備の維持・電気代': 0, 回線: 0, 広告: 0, 福利厚生: 0, 研修: 0, 借入の利息: 0 };
  for (const site of s.sites) {
    r['家賃'] += rent(site);
    for (const it of site.items) {
      const d = itemDef(it.type);
      r['設備の維持・電気代'] += d.upkeep + (d.power * HOURS_PER_WEEK * KWH_PRICE) / 10000;
    }
  }
  for (const l of s.links) r['回線'] += linkDef(l.kind).weekly;
  for (const b of s.businesses) if (b.active) r['広告'] += b.marketing;
  r['人件費'] = s.employees.reduce((a, e) => a + e.salary, 0);
  r['福利厚生'] = s.policy.welfare * s.employees.length;
  r['研修'] = s.policy.training;
  r['借入の利息'] = (s.loan * 0.02) / 52; // 年2%
  return r;
}

export const fixedTotal = (s: BizState) => Object.values(weeklyFixed(s)).reduce((a, b) => a + b, 0);

/** 借りられる上限 */
export function loanLimit(s: BizState) {
  const rev = s.history.slice(-4);
  const avg = rev.length ? rev.reduce((a, h) => a + h.revenue, 0) / rev.length : 0;
  return Math.round(500 + s.reputation * 20 + avg * 10);
}

/** 会社の価値のめやす（現金−借金＋設備の半分＋利益の力） */
export function companyValue(s: BizState) {
  const assets = s.sites.reduce((a, site) => a + site.items.reduce((x, i) => x + itemDef(i.type).cost, 0), 0);
  const recent = s.history.slice(-4);
  const profit = recent.length ? recent.reduce((a, h) => a + h.profit, 0) / recent.length : 0;
  return Math.round(s.money - s.loan + assets * 0.5 + Math.max(0, profit) * 52 * 3);
}

export const avgSatisfaction = (s: BizState) => (s.employees.length ? s.employees.reduce((a, e) => a + e.satisfaction, 0) / s.employees.length : 0);

