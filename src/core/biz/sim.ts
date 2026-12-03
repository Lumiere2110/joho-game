// ============================================================
// 1週間のシミュレーション（経営サンドボックス）
//   1. 機器の故障・停電・回線断・サイバー攻撃が起きるか決める（乱数は Rng だけ）
//   2. 事業ごとに売上・原価を計算（model.ts）。止まった時間のぶん売上が減る
//   3. データベースに売上・注文・会員を記録する
//   4. 社員の満足度・疲れ・成長・退職
//   5. 費用を払い、評判・認知度を更新する
// ============================================================
import type { Rng } from '../rng';
import { BIZ_SKILLS, FAMILY, GIVEN, TITLES, itemDef, linkDef, marketSalary, rulesFor, tablesFor } from './catalog';
import { analyze, avgSatisfaction, companyValue, heatOf, liveWebServers, onlineReady, productivity, satisfactionTarget, weeklyFixed, OPEN_HOURS, columnsOf } from './model';
import { exposures, findPath, inbound, isWan, outbound, serversByRole } from './network';
import { maybeEnter, rivalOutages, shortageChance, supplierOf, updateRivals } from './market';
import { appendRows, hasColumns } from './sql';
import type { BizSkill, BizState, BizWeek, Business, Employee, Incident, WeekReport } from './types';

export function log(s: BizState, text: string, kind: 'info' | 'good' | 'bad' = 'info') {
  s.log.unshift({ week: s.week, text, kind });
  if (s.log.length > 150) s.log.length = 150;
}

export function makeCandidate(rng: Rng, id: string, week: number): Employee {
  const t = rng.pick(TITLES);
  const skills = Object.fromEntries(BIZ_SKILLS.map((k) => [k, rng.int(1, 2)])) as Record<BizSkill, number>;
  skills[t.main] = rng.int(2, 5);
  const salary = Math.round(marketSalary(skills) * rng.range(0.9, 1.15) * 10) / 10;
  return {
    id,
    name: `${rng.pick(FAMILY)} ${rng.pick(GIVEN)}`,
    title: t.title,
    skills,
    exp: Object.fromEntries(BIZ_SKILLS.map((k) => [k, 0])) as Record<BizSkill, number>,
    salary,
    satisfaction: 65,
    fatigue: 0,
    assign: null,
    hiredWeek: week,
  };
}

export function refreshCandidates(s: BizState, rng: Rng) {
  s.candidates = [0, 1, 2, 3].map(() => makeCandidate(rng, `e${s.nextId++}`, s.week));
}

function gainExp(e: Employee, k: BizSkill, amount: number): boolean {
  e.exp[k] += amount;
  const need = e.skills[k] * 4;
  if (e.skills[k] < 5 && e.exp[k] >= need) {
    e.exp[k] -= need;
    e.skills[k]++;
    return true;
  }
  return false;
}

/** 情報システム部（IT担当）の力。故障の復旧と攻撃への守りに効く */
export function itPower(s: BizState) {
  return s.employees.filter((e) => e.assign === 'it').reduce((a, e) => a + e.skills.infra * productivity(s, e), 0);
}

/** 監視サーバーがサーバーまで届いているか（届かないと見張れない） */
export function monitoring(s: BizState) {
  const mons = s.sites.flatMap((x) => x.items.filter((i) => itemDef(i.type).monitor));
  const servers = s.sites.flatMap((x) => x.items.filter((i) => itemDef(i.type).server));
  return servers.length > 0 && mons.some((m) => servers.some((v) => findPath(s, m.id, v.id)));
}

/** DBサーバーから NAS に届き、バックアップがとれているか */
export function backedUp(s: BizState) {
  const nas = s.sites.flatMap((x) => x.items.filter((i) => itemDef(i.type).backup));
  const dbs = serversByRole(s, 'db');
  return dbs.length > 0 && nas.some((n) => dbs.some((d) => findPath(s, d.item.id, n.id)));
}

/** 復旧にかかる時間（時間）。IT担当がいると早く、監視があると早く気づける */
export const repairHours = (s: BizState, base: number) => Math.max(1, base / (1 + itPower(s) / 3) / (monitoring(s) ? 1.5 : 1));

/** 攻撃が成功する確率（1回あたり） */
export function attackRisk(s: BizState) {
  const ex = exposures(s);
  let p = 0.04; // Webアプリの弱点を突かれる基本の確率
  for (const x of ex) p += x.firewall ? 0.12 : 0.3;
  const webs = s.sites.flatMap((site) => site.items.filter((i) => i.role === 'web'));
  if (webs.some((w) => inbound(s, w.id, 443).ok && !inbound(s, w.id, 443).firewall)) p += 0.08; // 見張りなしで公開
  return Math.min(0.9, (p / (1 + itPower(s) / 5)) * (monitoring(s) ? 0.8 : 1));
}

export function runWeek(s: BizState, rng: Rng) {
  const incidents: Incident[] = [];
  const outage = new Map<string, number>(); // 事業ID → 止まった時間
  const storeClosed = new Map<string, number>(); // 拠点ID → 閉めた時間
  const online = s.businesses.filter((b) => b.active && b.channel === 'online');
  const addOutage = (down: Set<string>, hours: number) => {
    for (const b of online) if (!onlineReady(s, b, down)) outage.set(b.id, Math.min(168, (outage.get(b.id) ?? 0) + hours));
  };

  // ---- 1. 故障・停電・回線断 ----
  for (const site of s.sites) {
    const hot = heatOf(site).over;
    for (const it of site.items) {
      if (!itemDef(it.type).server) continue;
      // サーバーの故障：1週間に約0.8%（平均で約2年に1回）。冷やしきれないと4倍
      if (rng.chance(hot ? 0.032 : 0.008)) {
        const h = repairHours(s, 24);
        let extra = it.role === 'db' ? 'DBサーバーが1台しかないと、その間サービス全体が止まる（冗長化が大事）。' : '';
        if (it.role === 'db') {
          if (backedUp(s)) extra += 'NAS のバックアップからデータを戻せた。';
          else {
            // バックアップがないと、最後に保存した時点からのデータを失う
            s.money -= 15;
            s.reputation = Math.max(0, s.reputation - 3);
            extra += 'バックアップがなく、直近のデータを失った（復旧作業 15万円・評判 −3）。NAS を置いて DB サーバーとつなごう。';
          }
        }
        incidents.push({ week: s.week, kind: 'failure', node: it.id, title: `${it.id} が故障`, detail: `${hot ? '熱がこもって' : ''}ディスクが壊れ、${h.toFixed(0)}時間止まった。${monitoring(s) ? '監視サーバーがすぐ知らせた。' : ''}${extra}` });
        addOutage(new Set([it.id]), h);
      }
    }
    // 停電：UPS がないと、その拠点の機器が止まる
    if (rng.chance(0.012)) {
      const ups = site.items.some((i) => itemDef(i.type).ups);
      if (ups) incidents.push({ week: s.week, kind: 'info', title: `${site.name} で停電`, detail: 'UPS が電気を送り続けたので、止まらずにすんだ。' });
      else {
        const down = new Set(site.items.filter((i) => itemDef(i.type).net).map((i) => i.id));
        incidents.push({ week: s.week, kind: 'outage', title: `${site.name} で停電（3時間）`, detail: 'UPS がないので機器が止まった。店舗はその間営業できない。' });
        addOutage(down, 3);
        if (site.kind === 'store') storeClosed.set(site.id, 3);
      }
    }
  }
  for (const l of s.links) {
    if (!isWan(l.kind) || !rng.chance(linkDef(l.kind).outage)) continue;
    const router = l.a === 'internet' ? l.b : l.a;
    incidents.push({ week: s.week, kind: 'outage', node: router, title: `${router} のインターネット回線が切れた（4時間）`, detail: '回線が1本だけだと、その間お客さまが Web サイトに入れない。' });
    addOutage(new Set([router]), 4);
  }

  // ---- サイバー攻撃 ----
  const exposed = liveWebServers(s).length > 0 || exposures(s).length > 0;
  if (exposed && rng.chance(0.3 + 0.1 * online.length)) {
    const risk = attackRisk(s);
    if (rng.chance(risk)) {
      const ex = exposures(s);
      const dbOpen = ex.find((x) => x.port === 3306);
      const sshOpen = ex.find((x) => x.port === 22);
      const people = s.db.tables.filter((t) => t.name === 'users' || t.name === 'orders').reduce((a, t) => a + t.total, 0);
      if (dbOpen || (sshOpen && people > 0)) {
        // 情報漏えい：お詫び（1件500円がよくある目安）と調査費、評判が大きく下がる
        const cost = 80 + people * 0.05;
        s.money -= cost;
        s.reputation = Math.max(0, s.reputation - 15);
        incidents.push({ week: s.week, kind: 'attack', node: (dbOpen ?? sshOpen)!.node, title: '不正アクセスで情報が漏れた', detail: `外に開いていた ${(dbOpen ?? sshOpen)!.port} 番ポートから侵入された。調査・お詫びに ${Math.round(cost)}万円。個人情報保護委員会への報告が必要。危ないポート（22・3306）は外に開けない。` });
      } else {
        const webs = s.sites.flatMap((site) => site.items.filter((i) => i.role === 'web'));
        const target = webs[0];
        if (target) {
          // バックアップがあれば、身代金を払わずに控えから戻せる
          const bk = backedUp(s);
          const h = repairHours(s, bk ? 12 : 48);
          const cost = bk ? 5 : 20;
          s.money -= cost;
          s.reputation = Math.max(0, s.reputation - (bk ? 2 : 5));
          incidents.push({ week: s.week, kind: 'attack', node: target.id, title: `${target.id} がランサムウェアに感染`, detail: `Webサーバーのデータが暗号化され、${h.toFixed(0)}時間かけて復旧した（${cost}万円）。${bk ? 'NAS のバックアップから戻せたので早く済んだ。' : 'バックアップ（NAS）があれば控えから早く戻せる。'}ファイアウォールと IT 担当・監視の見張りで防ぎやすくなる。` });
          addOutage(new Set(webs.map((w) => w.id)), h);
        }
      }
    } else incidents.push({ week: s.week, kind: 'info', title: '攻撃を防いだ', detail: 'インターネットからの不審な通信があったが、侵入されなかった。' });
  }

  // ---- 競合のシステム障害 ----
  rivalOutages(s, rng, incidents);

  // ---- 2. 事業ごとの売上 ----
  const weeks: BizWeek[] = [];
  const appealOf = new Map<string, number>(); // 競合との取り合いに使う、こちらの魅力
  const profitOf = new Map<string, number>();
  const utilOf = new Map<string, number>();
  let revenue = 0;
  let cogs = 0;
  for (const b of s.businesses) {
    if (!b.active) continue;
    const oh = outage.get(b.id) ?? 0;
    const a = analyze(s, b, oh);
    const closed = b.siteId ? storeClosed.get(b.siteId) ?? 0 : 0;
    // 仕入先の欠品：その週は品切れが多く、売れる数が4割減る
    const sup = supplierOf(b);
    const short = sup && rng.chance(shortageChance(sup, a.record)) ? 0.6 : 1;
    if (short < 1) incidents.push({ week: s.week, kind: 'market', title: `「${b.name}」で欠品`, detail: `仕入先（${sup!.name}）から商品・材料が届かず、品切れが続いた（売上 −40%）。${sup!.edi ? '' : '電子発注（EDI）対応の仕入先なら、売上データから自動で発注して欠品を減らせる。'}` });
    let sales = a.sales * (1 - closed / OPEN_HOURS) * short;
    const rev = a.revenue * (1 - closed / OPEN_HOURS) * short;
    if (b.channel === 'online' && rulesFor(b.template, b.channel).subscription) {
      // 月額課金：今週の契約者数で売上が決まる
      b.customers = Math.max(0, b.customers + (a.signups ?? 0) - (a.churn ?? 0));
      sales = a.signups ?? 0;
    }
    const cost = b.channel === 'online' && rulesFor(b.template, b.channel).subscription ? (b.customers * b.unitCost) / 4.33 / 10000 : (sales * a.unitCost) / 10000;
    revenue += rev;
    cogs += cost;
    utilOf.set(b.id, a.utilization);
    appealOf.set(b.id, a.appeal ?? 0);
    profitOf.set(b.id, rev - cost - b.marketing);
    weeks.push({ id: b.id, name: b.name, demand: a.demand, capacity: a.capacity, sales: Math.round(sales * 10) / 10, revenue: rev, cost: cost + b.marketing, bottleneck: a.bottleneck, notes: a.notes, response: a.response, rho: a.rho, outageHours: oh || undefined });
    // 品質と認知度
    b.quality += (a.qualityTarget - b.quality) * 0.2;
    b.awareness = Math.min(1, b.awareness + (1 - b.awareness) * Math.min(0.4, b.marketing / 60)) * 0.97;
    // ---- 3. データベースに記録 ----
    if (a.record) writeData(s, b, sales, rng);
  }

  // ---- 競合の動き・撤退・参入 ----
  updateRivals(s, appealOf, incidents);
  maybeEnter(s, rng, incidents, profitOf);

  // ---- 4. 社員 ----
  for (const e of [...s.employees]) {
    // お客さんを待たせ続ける店は、店員の負担が大きい（ほかの事業は決まった時間だけ働く）
    const bz = s.businesses.find((x) => x.id === e.assign);
    const util = bz?.channel === 'store' ? utilOf.get(bz.id) ?? 0 : 0;
    const t = satisfactionTarget(s, e, util);
    e.satisfaction += (t.target - e.satisfaction) * 0.3;
    e.fatigue = Math.max(0, Math.min(100, e.fatigue + (s.policy.overtime ? 8 : -10) + (util > 1.3 ? 4 : 0)));
    if (e.salary < marketSalary(e.skills) * 0.85 && s.week % 4 === 0) log(s, `${e.name} が「腕前が上がったので給料を上げてほしい」と言っています（相場 ${marketSalary(e.skills).toFixed(1)}万円/週）。`, 'info');
    const b = s.businesses.find((x) => x.id === e.assign);
    const k: BizSkill | null = e.assign === 'it' ? 'infra' : !b ? null : b.channel === 'store' ? 'service' : b.channel === 'online' ? 'dev' : rulesFor(b.template, b.channel).skill ?? 'dev';
    let up = k ? gainExp(e, k, 1) : false;
    if (s.policy.training > 0 && s.employees.length) {
      const best = BIZ_SKILLS.reduce((x, y) => (e.skills[y] < 5 && e.skills[y] >= e.skills[x] ? y : x));
      up = gainExp(e, k ?? best, s.policy.training / s.employees.length / 2) || up;
    }
    if (up) log(s, `${e.name} のスキルが上がった！`, 'good');
    const quit = e.satisfaction < 25 ? 0.2 : e.satisfaction < 40 ? 0.04 : 0;
    if (quit && rng.chance(quit)) {
      s.employees = s.employees.filter((x) => x !== e);
      incidents.push({ week: s.week, kind: 'quit', title: `${e.name} が退職した`, detail: `満足度が ${Math.round(e.satisfaction)} まで下がっていた。給料・職場の環境・仕事の量を見直そう。` });
    }
  }

  // ---- 5. お金・評判 ----
  const fixed = weeklyFixed(s);
  const breakdown: Record<string, number> = { 原価: cogs, ...fixed };
  const expenses = Object.values(breakdown).reduce((a, b) => a + b, 0);
  s.money += revenue - expenses;
  const act = s.businesses.filter((b) => b.active);
  if (act.length) {
    const served = weeks.map((w) => (w.demand > 0 ? Math.min(1, w.sales / w.demand) : 1));
    const target = act.reduce((a, b, i) => a + b.quality * (0.5 + 0.5 * (served[i] ?? 1)), 0) / act.length;
    s.reputation += (target - s.reputation) * 0.05;
  } else s.reputation *= 0.98;
  s.reputation = Math.max(0, Math.min(100, s.reputation));

  const report: WeekReport = { week: s.week, revenue, expenses, profit: revenue - expenses, breakdown, businesses: weeks, satisfaction: avgSatisfaction(s), incidents };
  s.history.push(report);
  if (s.history.length > 104) s.history.shift();
  for (const i of incidents) log(s, `${i.title}：${i.detail}`, i.kind === 'info' || (i.kind === 'market' && /障害|撤退/.test(i.title)) ? 'info' : 'bad');
  log(s, `第${s.week}週：売上 ${Math.round(revenue)}万円・費用 ${Math.round(expenses)}万円・利益 ${Math.round(revenue - expenses)}万円`, revenue >= expenses ? 'good' : 'info');
  s.week++;
  refreshCandidates(s, rng);
  checkAchievements(s);
  if (s.money < -1000 && s.money + (loanLimitOf(s) - s.loan) < 0) {
    s.gameOver = true;
    log(s, '資金が尽き、借りられるお金もなくなりました。倒産です。', 'bad');
  }
}

const loanLimitOf = (s: BizState) => {
  const rev = s.history.slice(-4);
  const avg = rev.length ? rev.reduce((a, h) => a + h.revenue, 0) / rev.length : 0;
  return 500 + s.reputation * 20 + avg * 10;
};

const CATEGORIES = ['服', '雑貨', '食品', '本', '家電'];
const PLANS = ['free', 'standard', 'pro'];

/** 事業の結果をデータベースに書き込む（行は見本として最近のものだけ持ち、total に本当の件数を足す） */
function writeData(s: BizState, b: Business, sales: number, rng: Rng) {
  const tables = tablesFor(b.template, b.channel);
  if (!tables.every((t) => hasColumns(s.db, t, columnsOf(t)))) return;
  if (b.channel === 'store') {
    // 曜日で売れ方が違う（土日は多い）。分析すると混む曜日が分かる
    const w = [0.85, 0.85, 0.9, 0.9, 1.0, 1.3, 1.2];
    const sum = w.reduce((a, x) => a + x, 0);
    appendRows(
      s.db,
      'sales',
      w.map((x, d) => {
        const qty = Math.round((sales * x) / sum);
        return { day: (s.week - 1) * 7 + d + 1, product: b.product || b.name, qty, amount: qty * b.price };
      }),
      7,
    );
  } else if (b.channel === 'service') {
    appendRows(s.db, 'projects', [{ client: `${rng.pick(['市役所', '商店街', '病院', '学校', '工場'])}の案件`, week: s.week, amount: Math.round(sales * b.price) }]);
  } else if (tables.includes('users')) {
    const t = s.db.tables.find((x) => x.name === 'users')!;
    const n = Math.min(8, Math.round(sales));
    appendRows(s.db, 'users', Array.from({ length: n }, () => ({ email: `user${t.total + 1 + rng.int(0, 999999)}@example.com`, plan: rng.pick(PLANS), since: s.week })), n);
    t.total = Math.max(t.rows.length, Math.round(b.customers)); // 本番の契約者数に合わせる
  } else {
    const p = s.db.tables.find((x) => x.name === 'products')!;
    if (p.total < b.catalog) {
      appendRows(s.db, 'products', Array.from({ length: Math.min(20, b.catalog - p.total) }, (_, i) => ({ name: `商品${p.total + i + 1}`, category: rng.pick(CATEGORIES), price: Math.round(b.price * rng.range(0.5, 1.5)) })), 0);
      p.total = b.catalog;
    }
    const n = Math.min(10, Math.round(sales));
    appendRows(s.db, 'orders', Array.from({ length: n }, () => ({ day: (s.week - 1) * 7 + rng.int(1, 7), product_id: rng.int(1, Math.max(1, b.catalog)), amount: Math.round(b.price * rng.range(0.6, 1.6)) })), Math.round(sales));
  }
}

// ------------------------------------------------------------
// 実績（目標）
// ------------------------------------------------------------
export interface Achievement {
  id: string;
  name: string;
  desc: string;
  check: (s: BizState) => boolean;
}

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'site', name: '最初の拠点', desc: '店舗かオフィスを借りる', check: (s) => s.sites.length > 0 },
  { id: 'biz', name: '起業', desc: '最初の事業を始める', check: (s) => s.businesses.length > 0 },
  { id: 'hire', name: '仲間ができた', desc: '社員を雇う', check: (s) => s.employees.length > 0 },
  { id: 'net', name: 'ネット開通', desc: 'どれかの機器がインターネットに出られる', check: (s) => s.sites.some((x) => x.items.some((i) => itemDef(i.type).net && itemDef(i.type).net !== 'router' && outbound(s, i.id))) },
  { id: 'table', name: 'データベース設計', desc: 'テーブルを作る', check: (s) => s.db.tables.length > 0 },
  { id: 'index', name: '索引の力', desc: '索引（CREATE INDEX）を作る', check: (s) => s.db.tables.some((t) => t.indexes.length > 0) },
  { id: 'profit', name: '黒字化', desc: '1週間の利益がプラスになる', check: (s) => s.history.some((h) => h.profit > 0) },
  { id: 'web', name: 'サービス公開', desc: 'Webサーバーをインターネットに公開する', check: (s) => liveWebServers(s).length > 0 },
  { id: 'secure', name: '堅牢な守り', desc: 'ファイアウォール越しに Web を公開し、危ないポートを開けていない', check: (s) => s.sites.some((x) => x.items.some((i) => i.role === 'web' && inbound(s, i.id, 443).ok && inbound(s, i.id, 443).firewall)) && exposures(s).length === 0 },
  { id: 'vpn', name: '拠点をつなぐ', desc: '拠点どうしを VPN でつなぐ', check: (s) => s.links.some((l) => l.kind === 'vpn') },
  { id: 'redundant', name: '止まらないシステム', desc: 'Webサーバーと DBサーバーを2台ずつ動かす', check: (s) => ['web', 'db'].every((r) => s.sites.flatMap((x) => x.items).filter((i) => i.role === r).length >= 2) },
  { id: 'multi', name: '多角経営', desc: '3つの事業を同時に営む', check: (s) => s.businesses.filter((b) => b.active).length >= 3 },
  { id: 'rev100', name: '週商100万円', desc: '1週間の売上が100万円をこえる', check: (s) => s.history.some((h) => h.revenue >= 100) },
  { id: 'team10', name: 'チーム10人', desc: '社員が10人になる', check: (s) => s.employees.length >= 10 },
  { id: 'happy', name: '働きがいのある会社', desc: '社員5人以上で、平均満足度が80以上', check: (s) => s.employees.length >= 5 && avgSatisfaction(s) >= 80 },
  { id: 'rev1000', name: '週商1000万円', desc: '1週間の売上が1000万円をこえる（年商5億円）', check: (s) => s.history.some((h) => h.revenue >= 1000) },
  { id: 'backup', name: '備えあれば', desc: 'NAS を置き、DB サーバーのバックアップをとる', check: (s) => backedUp(s) },
  { id: 'watch', name: '見張り番', desc: '監視サーバーでサーバーを見張る', check: (s) => monitoring(s) },
  { id: 'supplier', name: '取引先を選ぶ', desc: '仕入先を標準から切り替える', check: (s) => s.businesses.some((b) => b.supplierId && !b.supplierId.endsWith('wholesale')) },
  { id: 'rival-out', name: '競争に勝つ', desc: '同じ市場の競合が撤退する', check: (s) => s.log.some((l) => l.text.includes('競争に勝った')) },
  { id: 'acquire', name: 'M&A', desc: '競合他社を買収する', check: (s) => s.log.some((l) => l.text.includes('を買収しました')) },
  { id: 'value', name: '企業価値10億円', desc: '会社の価値が10億円（10万万円）をこえる', check: (s) => companyValue(s) >= 100000 },
];

export function checkAchievements(s: BizState) {
  for (const a of ACHIEVEMENTS) {
    if (s.achievements.includes(a.id) || !a.check(s)) continue;
    s.achievements.push(a.id);
    log(s, `🏆 実績「${a.name}」を達成！（${a.desc}）`, 'good');
  }
}

