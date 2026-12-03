// ============================================================
// 経営サンドボックス — 型定義
// プレイヤーは会社の創業者兼社長。事業を自由に作り、拠点（店舗・オフィス・データセンター）に
// 設備を置き、ネットワークとデータベースを組み立てて、会社を大きくしていく。
// 新しい要素を足すときは、まずここに型を足してください。
// ============================================================

/** 拠点の種類 */
export type SiteKind = 'office' | 'store' | 'datacenter';
/** 立地 */
export type LocationId = 'suburb' | 'station' | 'downtown' | 'industrial';
export type SiteSize = 'S' | 'M' | 'L';

/** 置ける設備の種類 */
export type ItemType =
  | 'desk'
  | 'pc'
  | 'meeting'
  | 'coffee'
  | 'plant'
  | 'sofa'
  | 'aircon'
  | 'register'
  | 'shelf'
  | 'kitchen'
  | 'table'
  | 'rack'
  | 'srvS'
  | 'srvM'
  | 'srvL'
  | 'router'
  | 'switch'
  | 'firewall'
  | 'ap'
  | 'ups'
  | 'nas'
  | 'monitor'
  | 'camera'
  | 'signage';

/** サーバーの役割 */
export type ServerRole = 'web' | 'db' | 'none';

/** 拠点に置いた設備 */
export interface Placed {
  id: string; // ネットワーク上の名前にもなる（例 srv1, rt1）
  type: ItemType;
  x: number;
  y: number;
  role?: ServerRole; // サーバーのとき
  ports?: number[]; // ルーター・ファイアウォールで外から通す（開ける）ポート番号
}

export interface Site {
  id: string;
  name: string;
  kind: SiteKind;
  location: LocationId;
  size: SiteSize;
  items: Placed[];
}

/** ケーブル・回線の種類 */
export type LinkKind = 'lan' | 'lan10g' | 'fiber' | 'dedicated' | 'vpn';

/** 機器と機器のつながり */
export interface Link {
  id: string;
  a: string; // 機器の id（'internet' はインターネット）
  b: string;
  kind: LinkKind;
}

// ------------------------------------------------------------
// データベース（実際に SQL で操作できる小さな関係データベース）
// ------------------------------------------------------------
export type ColType = 'int' | 'real' | 'text';
export type Value = number | string | null;

export interface Column {
  name: string;
  type: ColType;
  pk?: boolean; // 主キー（自動で索引がつく）
}

export interface Table {
  name: string;
  columns: Column[];
  rows: Value[][]; // 実際に入っている行（多すぎると古いものから消す）
  indexes: { name: string; column: string }[];
  /** 本番で入っているはずの行数（rows は見本として最近のものだけ持つ） */
  total: number;
}

export interface Database {
  tables: Table[];
}

// ------------------------------------------------------------
// 事業
// ------------------------------------------------------------
/** 事業の形 store=店舗で売る online=インターネットで売る service=人が働いて稼ぐ（受託開発など） */
export type Channel = 'store' | 'online' | 'service';
export type TemplateId = 'cafe' | 'retail' | 'ec' | 'saas' | 'contract' | 'custom';

export interface Business {
  id: string;
  name: string; // 事業の名前（自由）
  product: string; // 何を売るか（自由）
  template: TemplateId;
  channel: Channel;
  price: number; // 売値（円）。service は 1人週あたりの単価（万円）、SaaS は1人あたり月額（円）
  unitCost: number; // 1つ売るのにかかる原価（円）。service は 0
  marketing: number; // 広告費（万円/週）
  siteId: string | null; // 店舗型：どの店舗で営業するか
  awareness: number; // 認知度 0〜1（広告でたまり、少しずつ忘れられる）
  quality: number; // 品質 0〜100（社員の腕前・設備・開発でたまる）
  customers: number; // SaaS の契約者数
  catalog: number; // オンライン：商品数（EC）／会員を探すデータの件数
  active: boolean;
  startWeek: number;
  supplierId: string; // 仕入先（店舗・EC）。SUPPLIERS の id
}

// ------------------------------------------------------------
// 市場にいるほかの会社（競合他社）と仕入先
// ------------------------------------------------------------
/** 競合他社の作戦 low=安さで勝負 premium=品質で勝負 balanced=相手に合わせる */
export type RivalStrategy = 'low' | 'premium' | 'balanced';

export interface Competitor {
  id: string;
  name: string;
  template: TemplateId; // どの市場で戦うか（同じ種類の事業と客を取り合う）
  location: LocationId | null; // 店舗型は同じ立地（商圏）の店とだけ取り合う
  strategy: RivalStrategy;
  price: number; // 売値（円）。受託は万円/人週
  quality: number; // 0〜100
  awareness: number; // 認知度 0〜1
  tech: number; // IT の力 0〜100（キャッシュレス・サイトの速さ・止まりにくさ）
  cash: number; // 手元のお金（万円）。尽きると撤退する
  share: number; // 先週の、取り合っているお客さんのうちこの会社が取った割合
  down: boolean; // 今週システム障害で止まっている
  since: number; // 参入した週
}

/** 仕入先と結んだ契約の種類（カタログは catalog.ts の SUPPLIERS） */
export type SupplierCategory = 'food' | 'goods';

// ------------------------------------------------------------
// 社員
// ------------------------------------------------------------
export type BizSkill = 'sales' | 'service' | 'dev' | 'infra' | 'manage';

export interface Employee {
  id: string;
  name: string;
  title: string;
  skills: Record<BizSkill, number>; // 1〜5
  exp: Record<BizSkill, number>;
  salary: number; // 週給（万円）
  satisfaction: number; // 満足度 0〜100
  fatigue: number; // 疲れ 0〜100
  assign: string | null; // 事業ID / 'it'（情報システム部）/ null（待機）
  hiredWeek: number;
}

/** 会社の方針 */
export interface Policy {
  overtime: boolean; // 残業する（仕事は進むが疲れて満足度が下がる）
  welfare: number; // 福利厚生費（万円/人/週）
  training: number; // 研修費（万円/週）。社員の経験値になる
}

// ------------------------------------------------------------
// 1週間の結果
// ------------------------------------------------------------
export interface BizWeek {
  id: string;
  name: string;
  demand: number; // 来たかったお客さん（件）
  capacity: number; // さばける上限（件）
  sales: number; // 実際に売れた数（件）
  revenue: number; // 売上（万円）
  cost: number; // 原価＋広告（万円）
  bottleneck: string; // 一番の足かせ
  notes: string[]; // ネットワーク・データベースなど技術面の影響
  response?: number; // オンライン：平均応答時間（秒）
  rho?: number; // オンライン：サーバーの利用率
  outageHours?: number;
}

export interface Incident {
  week: number;
  kind: 'failure' | 'attack' | 'outage' | 'quit' | 'info' | 'market';
  title: string;
  detail: string;
  node?: string;
}

export interface WeekReport {
  week: number;
  revenue: number;
  expenses: number;
  profit: number;
  breakdown: Record<string, number>; // 費用の内訳
  businesses: BizWeek[];
  satisfaction: number; // 社員の平均満足度
  incidents: Incident[];
}

export interface LogEntry {
  week: number;
  text: string;
  kind: 'info' | 'good' | 'bad';
}

export interface BizState {
  version: 3;
  kind: 'sandbox';
  companyName: string;
  ceoName: string;
  rngState: number;
  week: number;
  money: number; // 万円
  loan: number; // 借入金（万円）
  reputation: number; // 評判 0〜100
  sites: Site[];
  links: Link[];
  db: Database;
  businesses: Business[];
  competitors: Competitor[];
  employees: Employee[];
  candidates: Employee[];
  policy: Policy;
  history: WeekReport[];
  log: LogEntry[];
  knownTerms: string[];
  drills: string[];
  achievements: string[];
  nextId: number;
  gameOver: boolean;
}
