// いちばん外側：遊び方（モード）を選ぶ
//   経営サンドボックス … 会社の創業者兼社長として、事業・拠点・ネットワーク・データベースを自由に作る（メイン）
//   受託開発モード   … 依頼を受けて情報システムを企画・設計・開発・運用する（これまでのゲーム）
import { useState } from 'react';
import { loadBiz } from '../core/biz/save';
import { loadGame } from '../core/save';
import { App } from './App';
import { BizApp } from './biz/BizApp';

type Which = 'sandbox' | 'classic' | null;
const KEY = 'joho-game-which';

function loadWhich(): Which {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'sandbox' || v === 'classic' ? v : null;
  } catch {
    return null;
  }
}

export function Root() {
  const [which, setWhichRaw] = useState<Which>(loadWhich);
  const setWhich = (w: Which) => {
    setWhichRaw(w);
    try {
      if (w) localStorage.setItem(KEY, w);
      else localStorage.removeItem(KEY);
    } catch {
      /* 保存できなくても動く */
    }
    window.scrollTo(0, 0);
  };
  if (which === 'sandbox') return <BizApp onExit={() => setWhich(null)} />;
  if (which === 'classic') return <App onExit={() => setWhich(null)} />;
  const biz = loadBiz();
  const classic = loadGame();
  return (
    <div className="title-screen">
      <div className="card title-card stack wide-title">
        <div className="row">
          <div className="logo-mark big">情</div>
          <div>
            <h1>情報ゲーム</h1>
            <div className="muted">企業経営 × 情報工学 × サンドボックス</div>
          </div>
        </div>
        <div className="mode-grid">
          <button className="mode-card primary" onClick={() => setWhich('sandbox')}>
            <div className="mode-icon" aria-hidden="true">
              🏢
            </div>
            <b>経営サンドボックス</b>
            <span className="badge good">メイン</span>
            <p className="small">
              あなたは会社の創業者兼社長。事業を自由に決め、店舗・オフィス・データセンターを建て、ネットワークとデータベースを自分で組み、ターミナルにコマンドや SQL を打ち込みながら会社を大きくしよう。
            </p>
            <span className="tiny muted">{biz ? `続きから：${biz.companyName}（第${biz.week}週・資金 ${Math.round(biz.money).toLocaleString()}万円）` : '新しい会社を作る'}</span>
          </button>
          <button className="mode-card" onClick={() => setWhich('classic')}>
            <div className="mode-icon" aria-hidden="true">
              🛠️
            </div>
            <b>受託開発モード</b>
            <span className="badge">シナリオ</span>
            <p className="small">依頼主の困りごとを調べ、要件定義・設計・開発・運用の6つのフェーズで情報システムを作る。案件ごとの物語で学ぶモード。</p>
            <span className="tiny muted">{classic ? `続きから：${classic.companyName}（第${classic.week}週）` : '新しく始める'}</span>
          </button>
        </div>
        <div className="tiny muted">進行はブラウザに自動で保存されます（2つのモードは別々に保存）。</div>
      </div>
    </div>
  );
}
