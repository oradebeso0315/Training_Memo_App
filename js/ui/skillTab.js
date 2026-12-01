/**
 * スキルタブ：カテゴリ別の練習時間をレーダーチャートと棒グラフで表示
 */
import { state } from "../core/state.js";
import { rerender } from "../core/render.js";
import { calcSkillTotals, getGoalForPeriod } from "../core/stats.js";
import { SKILL_KEYS, SKILL_META } from "../data/skills.js";

const PERIOD_LABELS = {month:"今月", year:"今年", total:"累計"};
const ACCENT = "#c8a06e";

export function renderSkillTab(el){
  const period = state.ui.skillPeriod;
  const totals = calcSkillTotals(null, period);
  const goal = getGoalForPeriod(period); // 目標未設定なら null

  // レーダーの外周 = 実績と目標のうち一番大きい値（どちらも外周で切れないように）
  const maxAll = Math.max(...SKILL_KEYS.map(k=> Math.max(totals[k], goal ? goal.full[k] : 0)), 1);

  el.innerHTML = `
    <div class="card">
      <div class="card-title-row">
        <div class="card-title">スキルバランス（${PERIOD_LABELS[period]}）</div>
        <select id="skillPeriodSelect" class="period-select">
          <option value="month" ${period==="month"?'selected':''}>月別（今月）</option>
          <option value="year" ${period==="year"?'selected':''}>年別（今年）</option>
          <option value="total" ${period==="total"?'selected':''}>累計</option>
        </select>
      </div>
      <div class="radar-wrap">
        ${radarSvg(totals, goal, maxAll)}
        <div class="radar-legend">
          <div class="legend-item"><div class="legend-dot" style="background:${ACCENT}"></div>記録した時間</div>
          ${goal ? `<div class="legend-item"><div class="legend-dot" style="background:#fff;opacity:.5"></div>${PERIOD_LABELS[period]}の目標</div>` : ''}
        </div>
      </div>
    </div>
    <div class="card">
      <div class="card-title">要素別 記録時間${goal ? ' / 目標' : ''}</div>
      ${goal ? `<div class="setup-help" style="margin-bottom:12px;">ゲージ満タン＝${PERIOD_LABELS[period]}全体の目標 ／ 白線＝今日までに到達しておきたい目安</div>` : `<div class="empty">目標設定タブで目標を入力すると、Geminiが推奨バランスを計算してここに目標ラインが表示されます。</div>`}
      ${SKILL_KEYS.map(k=> skillRow(k, totals[k], goal ? goal.full[k] : null, goal ? goal.pace[k] : null, Math.max(...SKILL_KEYS.map(x=>totals[x]), 1))).join('')}
    </div>
    <div class="empty">※ 全道場の記録をもとに自動集計しています。記録を削除するとグラフも更新されます。</div>
  `;

  document.getElementById('skillPeriodSelect').onchange = (e)=>{
    state.ui.skillPeriod = e.target.value;
    rerender();
  };
}

/**
 * 要素別のゲージ
 *  目標あり … 満タン = 期間全体の目標、白線 = 今日までに到達しておきたい目安
 *  目標なし … 満タン = 一番練習したカテゴリの時間（カテゴリ同士の比較）
 */
function skillRow(k, val, goal, pace, maxActual){
  const meta = SKILL_META[k];
  const hasGoal = goal!==null && goal>0;
  const pct = Math.min(100, (hasGoal ? val/goal : val/maxActual)*100);
  let detail = '';
  if(hasGoal){
    const rate = Math.round(val/goal*100);
    const diff = val - pace;
    const paceText = rate>=100 ? '<span class="pace-ok">達成</span>'
      : diff>=0 ? `<span class="pace-ok">目安より +${diff.toFixed(1)}h</span>`
      : `<span class="pace-ng">目安まで あと${(-diff).toFixed(1)}h</span>`;
    detail = `<div class="skill-detail">${rate}% ・ ${paceText}</div>`;
  }
  const pacePct = hasGoal && pace<goal ? (pace/goal)*100 : null;
  return `
    <div class="skill-row">
      <div class="skill-label" style="color:${meta.hex}">${meta.label}</div>
      <div class="skill-main">
        <div class="skill-bar-track">
          <div class="skill-bar-fill" style="width:${pct}%;background:${meta.hex}"></div>
          ${pacePct!==null ? `<div class="skill-bar-goal" style="left:${pacePct}%"></div>` : ''}
        </div>
        ${detail}
      </div>
      <div class="skill-val">${val.toFixed(1)}h${hasGoal ? ` / ${goal.toFixed(1)}h` : ''}</div>
    </div>
  `;
}

function radarSvg(totals, goal, max){
  const size=340, cx=size/2, cy=size/2, r=130;
  const angles = SKILL_KEYS.map((_,i)=> -Math.PI/2 + i*(Math.PI*2/SKILL_KEYS.length));
  const at = (i, rad)=> [cx + rad*Math.cos(angles[i]), cy + rad*Math.sin(angles[i])];
  const pointsFor = (values)=> SKILL_KEYS.map((k,i)=> at(i, r*Math.min(1, values[k]/max)));
  const poly = (pts)=> pts.map(p=>p.join(',')).join(' ');

  const grid = [0.25,0.5,0.75,1].map(f=>
    `<polygon points="${poly(SKILL_KEYS.map((_,i)=>at(i, r*f)))}" fill="none" stroke="#232a35" stroke-width="1"/>`
  ).join('');
  const axes = SKILL_KEYS.map((k,i)=>{
    const [x,y] = at(i, r);
    const [lx,ly] = at(i, r+30);
    return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#232a35" stroke-width="1"/>
      <text x="${lx}" y="${ly}" fill="${SKILL_META[k].hex}" font-size="13" font-weight="700" text-anchor="middle" dominant-baseline="middle" font-family="Zen Kaku Gothic New, sans-serif">${SKILL_META[k].label}</text>`;
  }).join('');
  const actual = pointsFor(totals);

  return `
    <svg class="radar-svg" viewBox="-40 0 ${size+80} ${size}" style="overflow:visible">
      ${grid}${axes}
      ${goal ? `<polygon points="${poly(pointsFor(goal.full))}" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.5"/>` : ''}
      <polygon points="${poly(actual)}" fill="${ACCENT}" fill-opacity="0.28" stroke="${ACCENT}" stroke-width="2"/>
      ${actual.map(p=>`<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${ACCENT}"/>`).join('')}
    </svg>
  `;
}
