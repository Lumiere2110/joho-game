// ============================================================
// 経営サンドボックス — 数値のカタログ（立地・設備・回線・事業のひな形）
// 金額の単位は「万円」。売値・原価だけは「円」で持つ。
// できるだけ実際の相場の考え方に近づけている（家賃は坪単価、電気代は kWh 単価など）。
// ============================================================
import type { BizSkill, Channel, ItemType, LinkKind, LocationId, RivalStrategy, SiteKind, SiteSize, SupplierCategory, TemplateId } from './types';

export const START_MONEY = 1000; // 資本金（万円）
export const KWH_PRICE = 30; // 電気代（円/kWh）
export const HOURS_PER_WEEK = 168;

// ------------------------------------------------------------
// 立地
// ------------------------------------------------------------
export interface LocationDef {
  id: LocationId;
  name: string;
  desc: string;
  rent: number; // 1マス（約4㎡）あたりの家賃（万円/週）。坪単価から計算
  traffic: number; // 店の前を通る人（人/日）
  commute: number; // 通勤のしやすさ（社員の満足度 −10〜+10）
}

export const LOCATIONS: LocationDef[] = [
  { id: 'suburb', name: '郊外', desc: '家賃が安い住宅地。人通りはそこそこ。', rent: 0.14, traffic: 3000, commute: 0 },
  { id: 'station', name: '駅前', desc: '人通りが多いが家賃が高い。店舗向き。', rent: 0.55, traffic: 9000, commute: 8 },
  { id: 'downtown', name: '都心オフィス街', desc: '通勤しやすく人材も集まる。家賃は最高。', rent: 0.7, traffic: 7000, commute: 10 },
  { id: 'industrial', name: '工業地帯', desc: '家賃も電気代も安い。人はほとんど通らない。データセンター向き。', rent: 0.06, traffic: 300, commute: -8 },
];
export const locationById = (id: LocationId) => LOCATIONS.find((l) => l.id === id)!;

export const SIZES: Record<SiteSize, { w: number; h: number; label: string }> = {
  S: { w: 6, h: 5, label: '小（約120㎡）' },
  M: { w: 8, h: 6, label: '中（約190㎡）' },
  L: { w: 10, h: 8, label: '大（約320㎡）' },
};

/** 契約時に払うお金（敷金・礼金・仲介手数料など）＝家賃の何週分か */
export const OPENING_WEEKS = 10;

export const SITE_KINDS: Record<SiteKind, { name: string; icon: string; desc: string }> = {
  office: { name: 'オフィス', icon: '🏢', desc: '社員が働く場所。デスク・PC・休憩スペース、サーバーも置ける。' },
  store: { name: '店舗', icon: '🏪', desc: 'お客さんが来る場所。レジ・棚・キッチン・席を置く。' },
  datacenter: { name: 'データセンター', icon: '🗄️', desc: 'サーバーを集めて置く場所。ラック・空調・UPS が大事。' },
};

// ------------------------------------------------------------
// 設備
// ------------------------------------------------------------
/** ネットワークでの役割。device = ネットワークにつなぐ機器（NAS・監視・カメラ・サイネージ） */
export type NetRole = 'pc' | 'pos' | 'server' | 'router' | 'switch' | 'firewall' | 'ap' | 'device';

export interface ItemDef {
  type: ItemType;
  name: string;
  icon: string;
  cost: number; // 買う値段（万円）
  upkeep: number; // 維持費（保守・消耗品。万円/週）
  power: number; // 消費電力（kW）。電気代と発熱になる
  sites: SiteKind[]; // 置ける拠点
  desc: string;
  comfort?: number; // 居心地（社員の満足度）
  seats?: number; // 働く席の数
  register?: number; // レジ1台で1時間に会計できる人数
  shelf?: boolean;
  kitchen?: number; // 1時間に作れる数
  tableSeats?: number; // お客さんの席
  rackSlots?: number; // サーバーを何台入れられるか
  server?: { cores: number; speed: number }; // speed = 1コアあたりの速さ（S=1）
  cooling?: number; // 冷やせる熱（kW）
  ups?: boolean;
  backup?: boolean; // データの控えをとる（NAS）
  monitor?: boolean; // 機器を見張る（監視サーバー）
  camera?: boolean; // 防犯カメラ
  signage?: boolean; // デジタルサイネージ
  net?: NetRole;
  maxPorts?: number; // つなげるケーブルの数
  prefix?: string; // ネットワーク上の名前の頭（srv1 など）
  terms?: string[];
}

export const ITEMS: ItemDef[] = [
  { type: 'desk', name: 'デスクと椅子', icon: '🪑', cost: 8, upkeep: 0, power: 0, sites: ['office', 'store'], seats: 1, desc: '社員1人分の席。席がないとオフィスの社員の満足度が下がる。' },
  { type: 'pc', name: 'パソコン', icon: '💻', cost: 15, upkeep: 0.05, power: 0.05, sites: ['office', 'store'], net: 'pc', maxPorts: 1, prefix: 'pc', desc: '社員1人に1台。ネットワークにつながっていないと仕事がはかどらない。' },
  { type: 'meeting', name: '会議テーブル', icon: '🗣️', cost: 20, upkeep: 0, power: 0, sites: ['office'], comfort: 3, desc: '話し合いの場所。居心地 +3。' },
  { type: 'coffee', name: 'コーヒーマシン', icon: '☕', cost: 10, upkeep: 0.2, power: 0.1, sites: ['office'], comfort: 4, desc: '居心地 +4。' },
  { type: 'plant', name: '観葉植物', icon: '🪴', cost: 2, upkeep: 0.02, power: 0, sites: ['office', 'store'], comfort: 1, desc: '居心地 +1。' },
  { type: 'sofa', name: '休憩ソファ', icon: '🛋️', cost: 12, upkeep: 0, power: 0, sites: ['office'], comfort: 3, desc: '居心地 +3。' },
  { type: 'aircon', name: '業務用エアコン', icon: '❄️', cost: 25, upkeep: 0.1, power: 1.5, sites: ['office', 'store', 'datacenter'], comfort: 2, cooling: 6, desc: '居心地 +2。サーバーの熱を 6kW 分冷やせる。冷やしきれないとサーバーが壊れやすくなる。', terms: ['cooling'] },
  { type: 'register', name: 'レジ（POS端末）', icon: '🧾', cost: 30, upkeep: 0.1, power: 0.05, sites: ['store'], register: 40, net: 'pos', maxPorts: 1, prefix: 'pos', desc: '1時間に約40人の会計。ネットワークにつなぐとキャッシュレス決済と売上の記録ができる。', terms: ['pos'] },
  { type: 'shelf', name: '商品棚', icon: '🗄', cost: 6, upkeep: 0, power: 0, sites: ['store'], shelf: true, desc: '品ぞろえ。物販の店では8台あると十分。' },
  { type: 'kitchen', name: 'キッチン', icon: '🍳', cost: 120, upkeep: 0.8, power: 3, sites: ['store'], kitchen: 40, desc: '1時間に約40食・40杯をつくれる。飲食店には必須。' },
  { type: 'table', name: 'お客さまの席（4席）', icon: '🍽️', cost: 10, upkeep: 0, power: 0, sites: ['store'], tableSeats: 4, desc: '飲食店の席。1席で1時間に約1.5人（滞在40分）。' },
  { type: 'rack', name: 'サーバーラック', icon: '🗃️', cost: 40, upkeep: 0.1, power: 0, sites: ['office', 'datacenter'], rackSlots: 10, desc: 'サーバーを10台まで収める棚。サーバーは同じ拠点のラックに入れる。' },
  { type: 'srvS', name: 'サーバー（小・4コア）', icon: '🖥️', cost: 30, upkeep: 0.3, power: 0.3, sites: ['office', 'datacenter'], server: { cores: 4, speed: 1 }, net: 'server', maxPorts: 2, prefix: 'srv', desc: '4コア。役割（Web／DB）を決めて使う。', terms: ['scale-up'] },
  { type: 'srvM', name: 'サーバー（中・16コア）', icon: '🖥️', cost: 80, upkeep: 0.6, power: 0.5, sites: ['office', 'datacenter'], server: { cores: 16, speed: 1.2 }, net: 'server', maxPorts: 2, prefix: 'srv', desc: '16コア・1コアも速い。', terms: ['scale-up'] },
  { type: 'srvL', name: 'サーバー（大・32コア）', icon: '🖥️', cost: 200, upkeep: 1.2, power: 0.9, sites: ['office', 'datacenter'], server: { cores: 32, speed: 1.5 }, net: 'server', maxPorts: 2, prefix: 'srv', desc: '32コア。大きなデータベース向き。', terms: ['scale-up'] },
  { type: 'router', name: 'ルーター', icon: '📡', cost: 15, upkeep: 0.05, power: 0.02, sites: ['office', 'store', 'datacenter'], net: 'router', maxPorts: 5, prefix: 'rt', desc: '社内ネットワークとインターネット（ほかのネットワーク）をつなぐ。外から入れるポートを決められる（ポート転送）。', terms: ['router', 'nat'] },
  { type: 'switch', name: 'スイッチ（24ポート）', icon: '🔀', cost: 8, upkeep: 0.02, power: 0.03, sites: ['office', 'store', 'datacenter'], net: 'switch', maxPorts: 24, prefix: 'sw', desc: '同じネットワークの機器をたくさんつなぐ。', terms: ['switch'] },
  { type: 'firewall', name: 'ファイアウォール', icon: '🧱', cost: 40, upkeep: 0.3, power: 0.05, sites: ['office', 'datacenter'], net: 'firewall', maxPorts: 8, prefix: 'fw', desc: '通してよい通信（ポート）だけを通し、攻撃を見張る。インターネットとサーバーの間に置く。', terms: ['firewall', 'port'] },
  { type: 'ap', name: '無線LANアクセスポイント', icon: '📶', cost: 5, upkeep: 0.01, power: 0.01, sites: ['office', 'store'], net: 'ap', maxPorts: 1, prefix: 'ap', desc: 'スイッチかルーターにつなぐと、同じ拠点の PC・レジが無線でつながる（ケーブル不要）。', terms: ['wifi'] },
  { type: 'nas', name: 'NAS（バックアップ用）', icon: '💾', cost: 25, upkeep: 0.05, power: 0.05, sites: ['office', 'datacenter'], backup: true, net: 'device', maxPorts: 1, prefix: 'nas', desc: 'ネットワークにつなぐ記憶装置。DBサーバーから届くようにつなぐと、毎晩データの控え（バックアップ）を世代ごとに残す。故障やランサムウェアのとき、ここから戻せる。', terms: ['backup', 'nas', 'rpo-rto'] },
  { type: 'monitor', name: '監視サーバー', icon: '📈', cost: 20, upkeep: 0.1, power: 0.1, sites: ['office', 'datacenter'], monitor: true, net: 'device', maxPorts: 1, prefix: 'mon', desc: 'サーバーが動いているか・通信がおかしくないかを1分ごとに確かめ、異常をすぐ知らせる。サーバーまで届くようにつなぐと、故障に早く気づいて復旧が速くなり、攻撃にも気づきやすくなる。', terms: ['system-monitoring', 'log-monitoring', 'mtbf-mttr'] },
  { type: 'camera', name: '防犯カメラ（ネットワーク型）', icon: '📹', cost: 8, upkeep: 0.03, power: 0.01, sites: ['store'], camera: true, net: 'device', maxPorts: 1, prefix: 'cam', desc: '録画をネットワーク越しに保存・確認できるカメラ。インターネットにつながっていると、物販の店の万引きなどの棚卸ロス（原価の約2%）を防ぐ。', terms: ['shrinkage'] },
  { type: 'signage', name: 'デジタルサイネージ', icon: '🖼️', cost: 20, upkeep: 0.05, power: 0.2, sites: ['store'], signage: true, net: 'device', maxPorts: 1, prefix: 'sig', desc: '店頭の電子看板。インターネットにつながっていると、おすすめやセールを本社から毎日更新でき、店の前を通る人が入りやすくなる（来店 +8%）。', terms: ['digital-signage'] },
  { type: 'ups', name: 'UPS（無停電電源装置）', icon: '🔋', cost: 30, upkeep: 0.05, power: 0, sites: ['office', 'store', 'datacenter'], ups: true, desc: '停電してもしばらく電気を送り、サーバーが止まらないようにする。', terms: ['ups'] },
];
export const itemDef = (t: ItemType) => ITEMS.find((i) => i.type === t)!;

// ------------------------------------------------------------
// ケーブル・回線
// ------------------------------------------------------------
export interface LinkDef {
  kind: LinkKind;
  name: string;
  setup: number; // 工事・購入費（万円）
  weekly: number; // 月額を週に直した料金（万円/週）
  mbps: number; // 実際に出る速さ（Mbps）
  outage: number; // 1週間に回線が止まる確率
  desc: string;
  terms?: string[];
}

export const LINKS: LinkDef[] = [
  { kind: 'lan', name: 'LANケーブル（1Gbps）', setup: 0.3, weekly: 0, mbps: 1000, outage: 0, desc: '同じ拠点の中の機器をつなぐ。', terms: ['bandwidth'] },
  { kind: 'lan10g', name: 'LANケーブル（10Gbps）', setup: 2, weekly: 0, mbps: 10000, outage: 0, desc: '同じ拠点の中を高速につなぐ。サーバー同士に。', terms: ['bandwidth'] },
  { kind: 'fiber', name: '光回線（共有型 1Gbps）', setup: 3, weekly: 0.15, mbps: 400, outage: 0.02, desc: 'ルーターとインターネットをつなぐ安い回線。混む時間は遅くなる（ここでは実効 400Mbps）。', terms: ['best-effort'] },
  { kind: 'dedicated', name: '専用線（帯域保証 1Gbps）', setup: 10, weekly: 4, mbps: 1000, outage: 0.002, desc: '速さが保証された高い回線。止まりにくい。', terms: ['best-effort'] },
  { kind: 'vpn', name: 'VPN（拠点間）', setup: 1, weekly: 0.5, mbps: 0, outage: 0, desc: '別の拠点のルーター同士を、インターネットの上の暗号化した通り道でつなぐ。速さは両方の回線の遅いほう。', terms: ['vpn'] },
];
export const linkDef = (k: LinkKind) => LINKS.find((l) => l.kind === k)!;

/** よく使うポート番号 */
export const PORTS: { port: number; name: string; desc: string; danger?: boolean }[] = [
  { port: 443, name: 'HTTPS', desc: '暗号化した Web。お客さまに見せるサイトに使う。' },
  { port: 80, name: 'HTTP', desc: '暗号化しない Web。' },
  { port: 22, name: 'SSH', desc: 'サーバーを遠くから操作する。外に開けると総当たり攻撃を受けやすい。', danger: true },
  { port: 3306, name: 'MySQL', desc: 'データベース。外に開けてはいけない。', danger: true },
];

// ------------------------------------------------------------
// 事業のひな形
// ------------------------------------------------------------
export interface TemplateDef {
  id: TemplateId;
  name: string;
  icon: string;
  channel: Channel;
  product: string;
  price: number; // 初期の売値
  unitCost: number; // 原価
  refPrice: number; // 相場（お客さんが「ふつう」と感じる値段）
  desc: string;
  priceUnit: string;
  // 店舗型
  capture?: number; // 店の前を通る人のうち、入る人の割合
  serviceMin?: number; // お客さん1人に店員がかける時間（分）
  needsKitchen?: boolean;
  needsShelf?: boolean;
  // オンライン型
  conv?: number; // 訪問者が買う（契約する）割合
  pages?: number; // 1回の訪問で見るページ数（SaaS は契約者1人が1日に送るリクエスト数）
  kb?: number; // 1ページのデータ量（KB）
  subscription?: boolean; // 月額課金（SaaS）
  lookup?: { table: string; column: string }; // 毎回データベースで探す列
  catalog?: number; // 最初の商品数など
  // 人が働く型
  skill?: BizSkill;
  terms: string[];
}

export const TEMPLATES: TemplateDef[] = [
  { id: 'cafe', name: 'カフェ', icon: '☕', channel: 'store', product: 'コーヒーと軽食', price: 600, unitCost: 180, refPrice: 600, priceUnit: '円/人', capture: 0.03, serviceMin: 3, needsKitchen: true, desc: '店舗型。キッチン・席・レジが必要。原価率30%。', terms: ['gross-margin', 'pos'] },
  { id: 'retail', name: '雑貨店', icon: '🛍️', channel: 'store', product: '生活雑貨', price: 2500, unitCost: 1250, refPrice: 2500, priceUnit: '円/人', capture: 0.006, serviceMin: 4, needsShelf: true, desc: '店舗型。商品棚とレジが必要。原価率50%。', terms: ['gross-margin', 'pos'] },
  { id: 'ec', name: 'ネット通販（EC）', icon: '📦', channel: 'online', product: 'オリジナル商品', price: 4000, unitCost: 2400, refPrice: 4000, priceUnit: '円/注文', conv: 0.02, pages: 10, kb: 300, lookup: { table: 'products', column: 'category' }, catalog: 5000, desc: 'オンライン型。Webサーバー・DBサーバー・インターネット回線と、products・orders テーブルが必要。', terms: ['conversion', 'response-time'] },
  { id: 'saas', name: 'クラウドサービス（SaaS）', icon: '☁️', channel: 'online', product: '業務管理クラウド', price: 3000, unitCost: 300, refPrice: 3000, priceUnit: '円/人・月', conv: 0.003, pages: 200, kb: 20, subscription: true, lookup: { table: 'users', column: 'email' }, catalog: 0, desc: 'オンライン型・月額課金。契約者が積み上がるが、止まると解約される。users テーブルが必要。', terms: ['saas', 'churn'] },
  { id: 'contract', name: '受託開発', icon: '🛠️', channel: 'service', product: 'システム開発', price: 20, unitCost: 0, refPrice: 20, priceUnit: '万円/人週', skill: 'dev', desc: '人が働く型。エンジニアの腕前×人数で稼ぐ。各自にPCとインターネットが必要。', terms: ['man-week'] },
  { id: 'custom', name: '自由な事業', icon: '✨', channel: 'store', product: '', price: 1000, unitCost: 400, refPrice: 1000, priceUnit: '円', capture: 0.02, serviceMin: 3, desc: '名前・売り物・売り方（店舗／オンライン／人が働く）・値段を自由に決める。', terms: ['break-even'] },
];
export const templateById = (id: TemplateId) => TEMPLATES.find((t) => t.id === id)!;

/** 自由な事業のとき、売り方に合わせて使う計算の元 */
export function rulesFor(template: TemplateId, channel: Channel): TemplateDef {
  const t = templateById(template);
  if (template !== 'custom') return t;
  const base = channel === 'online' ? templateById('ec') : channel === 'service' ? templateById('contract') : templateById('retail');
  return { ...base, id: 'custom', name: t.name, needsShelf: false };
}

/** 事業の記録に使うテーブル（作るときの SQL も見せる） */
export const DATA_TABLES: Record<string, { sql: string; why: string }> = {
  sales: { sql: 'CREATE TABLE sales (day INT, product TEXT, qty INT, amount INT);', why: '店舗の売上を記録する。ないと発注の見込みが立たず、廃棄ロスで原価が5%増える。' },
  products: { sql: 'CREATE TABLE products (id INT PRIMARY KEY, name TEXT, category TEXT, price INT);', why: 'ネット通販の商品一覧。ないとサイトが動かない。' },
  orders: { sql: 'CREATE TABLE orders (id INT PRIMARY KEY, day INT, product_id INT, amount INT);', why: 'ネット通販の注文を記録する。ないと注文を受けられない。' },
  users: { sql: 'CREATE TABLE users (id INT PRIMARY KEY, email TEXT, plan TEXT, since INT);', why: 'SaaS の契約者（ログインする人）。ないとサービスが動かない。' },
  projects: { sql: 'CREATE TABLE projects (id INT PRIMARY KEY, client TEXT, week INT, amount INT);', why: '受託開発の案件を記録する。ないと管理の手間で売上が5%減る。' },
};

export function tablesFor(template: TemplateId, channel: Channel): string[] {
  if (channel === 'store') return ['sales'];
  if (channel === 'service') return ['projects'];
  const r = rulesFor(template, channel);
  return r.subscription ? ['users'] : ['products', 'orders'];
}

// ------------------------------------------------------------
// 仕入先（材料・商品をどこから買うか）
// ------------------------------------------------------------
export interface SupplierDef {
  id: string;
  name: string;
  icon: string;
  category: SupplierCategory; // food=飲食の材料 goods=物販の商品
  cost: number; // 原価にかける倍率（標準＝1）
  quality: number; // 品質の目標値に足す
  reliability: number; // 1週間、欠品せずに届く確率
  edi: boolean; // 電子発注（EDI）に対応しているか
  desc: string;
}

export const SUPPLIERS: SupplierDef[] = [
  { id: 'food-wholesale', name: '大手食品卸', icon: '🚚', category: 'food', cost: 1, quality: 0, reliability: 0.995, edi: true, desc: '標準。品ぞろえが安定していて、電子発注（EDI）に対応。' },
  { id: 'food-local', name: '地元の市場', icon: '🧺', category: 'food', cost: 0.95, quality: 5, reliability: 0.96, edi: false, desc: '新鮮で少し安いが、天候しだいで仕入れられない週がある。発注は電話・FAX。' },
  { id: 'food-organic', name: '有機農家の直送', icon: '🌱', category: 'food', cost: 1.3, quality: 15, reliability: 0.93, edi: false, desc: '高いが品質がとても良い。量が少なく欠品しやすい。' },
  { id: 'goods-wholesale', name: '総合問屋', icon: '🚚', category: 'goods', cost: 1, quality: 0, reliability: 0.995, edi: true, desc: '標準。たくさんのメーカーの商品をまとめて仕入れる。EDI 対応。' },
  { id: 'goods-maker', name: 'メーカー直接取引', icon: '🏭', category: 'goods', cost: 0.88, quality: 0, reliability: 0.98, edi: true, desc: '問屋を通さないので安い。EDI 対応。' },
  { id: 'goods-import', name: '海外工場（独自商品）', icon: '🚢', category: 'goods', cost: 0.7, quality: 8, reliability: 0.9, edi: false, desc: 'とても安く、独自の商品を作れるが、船便の遅れでよく欠品する。' },
];
export const supplierById = (id: string) => SUPPLIERS.find((x) => x.id === id);
/** EDI（電子発注）と売上データを組み合わせたときの原価の下がり方（発注ミス・事務作業・在庫が減る） */
export const EDI_SAVING = 0.03;

/** その事業が仕入先を使うか（店舗と、月額でないネット通販）。使わないなら null */
export function supplierCategory(template: TemplateId, channel: Channel): SupplierCategory | null {
  if (channel === 'service') return null;
  const r = rulesFor(template, channel);
  if (r.subscription) return null;
  return r.needsKitchen ? 'food' : 'goods';
}
export const defaultSupplier = (c: SupplierCategory | null) => (c === 'food' ? 'food-wholesale' : c === 'goods' ? 'goods-wholesale' : '');

// ------------------------------------------------------------
// 競合他社
// ------------------------------------------------------------
export const RIVAL_NAMES: Record<Exclude<TemplateId, 'custom'>, string[]> = {
  cafe: ['珈琲ハウス木漏れ日', 'カフェ・ソレイユ', 'まちかど喫茶', 'BEAN STAND'],
  retail: ['くらし雑貨ミナモ', 'ザッカ堂', 'ホームショップ和', 'デイリーマート'],
  ec: ['ポチッと市場', 'はやとどけ通販', 'セレクトEC', 'ネット百貨'],
  saas: ['クラウドワークス社', 'カンタン業務', 'TaskFlow', 'まるっと管理'],
  contract: ['システム工房', 'テックパートナーズ', 'ミライ開発', 'コードワークス'],
};
export const RIVAL_STRATEGIES: Record<RivalStrategy, { name: string; desc: string }> = {
  low: { name: '安さで勝負', desc: 'こちらより安い値段をつけてくる。' },
  premium: { name: '品質で勝負', desc: '値段は高めだが、品質を上げ続ける。' },
  balanced: { name: '相手に合わせる', desc: 'こちらの値段に近づけ、広告にも力を入れる。' },
};

// ------------------------------------------------------------
// 社員
// ------------------------------------------------------------
export const BIZ_SKILL_NAMES: Record<BizSkill, string> = { sales: '営業・企画', service: '接客', dev: '開発', infra: 'インフラ', manage: 'マネジメント' };
export const BIZ_SKILLS: BizSkill[] = ['sales', 'service', 'dev', 'infra', 'manage'];

/** 市場の相場の週給（万円）。腕前が高い人ほど高い */
export const marketSalary = (skills: Record<BizSkill, number>) => 5 + Math.max(...Object.values(skills)) * 1.6 + Object.values(skills).reduce((a, b) => a + b, 0) * 0.2;

export const FAMILY = ['佐藤', '鈴木', '高橋', '田中', '伊藤', '渡辺', '山本', '中村', '小林', '加藤', '吉田', '山田', '松本', '井上', '木村', '林', '清水', '山口', '森', '池田'];
export const GIVEN = ['ハルト', 'ユイ', 'ソウタ', 'ミオ', 'レン', 'アオイ', 'ユウマ', 'ヒナ', 'イツキ', 'サクラ', 'カイト', 'リコ', 'ハル', 'メイ', 'タクミ', 'ノア', 'リク', 'ユナ', 'ソラ', 'ミナト'];
export const TITLES: { title: string; main: BizSkill }[] = [
  { title: '店舗スタッフ', main: 'service' },
  { title: '営業', main: 'sales' },
  { title: 'エンジニア', main: 'dev' },
  { title: 'インフラエンジニア', main: 'infra' },
  { title: 'マネージャー', main: 'manage' },
];
