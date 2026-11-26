/**
 * 今日の意識タブ
 * 今日どの道場のどのクラスに行くかを選ぶと、Geminiが記録・目標・過去実績から
 * 「今日意識すること」を1つと、クラスごとの意識ポイントを提案する
 */
import { state, getNote } from "../core/state.js";
import { updateSettings } from "../core/store.js";
import { rerender } from "../core/render.js";
import { getTodayFocus, hasApiKey } from "../core/gemini.js";
import { SCHEDULES, CURRENT_DOJOS } from "../data/schedules.js";
import { getClassColor } from "../data/skills.js";
import { escapeHtml, escapeAttr, ymd, DOW_LABELS } from "../core/utils.js";

const classKey = (c)=> `${c.dojo}|${c.name}|${c.start}`;

// 今日の各道場のクラス（フリートレーニングは除く）
function todaysClasses(){
  const dayKey = DOW_LABELS[new Date().getDay()];
  return CURRENT_DOJOS.map(dojo=>({
    dojo,
    classes: (SCHEDULES[dojo].days[dayKey]||[])
      .filter(c=> c.name!=="フリートレーニング")
      .map(c=>({dojo, name:c.name, start:c.start, end:c.end})),
  })).filter(g=> g.classes.length);
}

// 選択状態：今日の分だけ覚えておく。初回は今日のノートに記録済みのクラスを選んでおく
function getSelection(){
  const today = ymd(new Date());
  if(state.ui.focusSelectionDate !== today){
    const sel = new Set();
    const cached = state.settings.focusSuggestion;
    if(cached?.date===today && cached.classes) cached.classes.forEach(c=> sel.add(classKey(c)));
    else CURRENT_DOJOS.forEach(dojo=> (getNote(dojo, today)?.classes||[]).forEach(c=> sel.add(classKey({dojo, ...c}))));
    state.ui.focusSelection = sel;
    state.ui.focusSelectionDate = today;
  }
  return state.ui.focusSelection;
}

export function renderFocusTab(el){
  const ui = state.ui;
  const groups = todaysClasses();
  const selection = getSelection();
  const today = ymd(new Date());
  const cached = state.settings.focusSuggestion;
  const hasResult = cached?.date===today && cached.result;
  const d = new Date();

  el.innerHTML = `
    <div class="card">
      <div class="card-title">今日行くクラスを選ぶ（${d.getMonth()+1}/${d.getDate()} ${DOW_LABELS[d.getDay()]}曜）</div>
      ${groups.length===0 ? `<div class="empty">今日はどの道場も通常クラスがありません。</div>` : groups.map(g=>{
        const s = SCHEDULES[g.dojo];
        return `
          <div class="focus-dojo" style="--dojo:${s.color}">
            <div class="focus-dojo-name">${s.short}</div>
            <div class="class-picker">
              ${g.classes.map(c=>{
                const color = getClassColor(c.name);
                return `
                  <label class="class-pick-item" style="border-color:${color}66">
                    <input type="checkbox" class="focus-pick" data-key="${escapeAttr(classKey(c))}" ${selection.has(classKey(c))?'checked':''}>
                    <span class="class-pick-dot" style="background:${color}"></span>
                    <span class="class-pick-name">${c.name}</span>
                    <span class="class-pick-time">${c.start}-${c.end}</span>
                  </label>`;
              }).join('')}
            </div>
          </div>`;
      }).join('')}
      <button class="btn btn-primary btn-full" id="genFocus" style="margin-top:12px;"
        ${(!hasApiKey() || selection.size===0 || ui.focusLoading)?'disabled':''}>
        ${ui.focusLoading ? 'Geminiが記録を読んで考え中...' : (hasResult ? '選んだクラスで出し直す' : '選んだクラスで今日の意識を出す')}
      </button>
      ${!hasApiKey() ? `<div class="setup-help" style="margin-top:10px;">※ Gemini APIキーが未設定です。目標設定タブから設定してください。</div>` : ''}
    </div>

    ${ui.focusError ? `<div class="card"><div class="fb-box"><div class="fb-error">提案取得エラー: ${escapeHtml(ui.focusError)}</div></div></div>` : ''}
    ${hasResult ? renderResult(cached) : ''}

    <div class="empty">※ 選んだクラス、最近の練習ノートとFB、直近4週の練習量と目標バランス、ゴンズジム時代の記録、前提情報・目標をもとに、Geminiが今日のテーマを1つ提案します。</div>
  `;

  el.querySelectorAll('.focus-pick').forEach(cb=>{
    cb.onchange = ()=>{
      if(cb.checked) selection.add(cb.dataset.key); else selection.delete(cb.dataset.key);
      const btn = document.getElementById('genFocus');
      btn.disabled = !hasApiKey() || selection.size===0 || ui.focusLoading;
    };
  });
  document.getElementById('genFocus').onclick = ()=> generate(groups);
}

function renderResult(cached){
  const r = cached.result;
  const forLabel = cached.classes.map(c=> `${SCHEDULES[c.dojo]?.short} ${c.name}`).join('、');
  return `
    <div class="card">
      <div class="focus-highlight">
        <div class="focus-label">今日意識すること</div>
        <div class="focus-main">${escapeHtml(r.focus)}</div>
      </div>
      <div class="focus-reason">
        <div class="focus-reason-label">理由</div>
        <div class="focus-reason-text">${escapeHtml(r.reason)}</div>
        ${r.evidence?.length ? `<ul class="focus-evidence">${r.evidence.map(e=>`<li>${escapeHtml(e)}</li>`).join('')}</ul>` : ''}
      </div>
      ${r.classPoints?.length ? `
        <div class="focus-reason">
          <div class="focus-reason-label">クラスごとの意識ポイント</div>
          ${r.classPoints.map(p=>`
            <div class="focus-class-point">
              <div class="focus-class-name" style="color:${getClassColor(p.className)}">${escapeHtml(p.className)}</div>
              <div class="focus-reason-text">${escapeHtml(p.point)}</div>
            </div>`).join('')}
        </div>` : ''}
      ${r.checkQuestion ? `
        <div class="focus-reason">
          <div class="focus-reason-label">練習後に振り返ること</div>
          <div class="focus-reason-text">${escapeHtml(r.checkQuestion)}</div>
        </div>` : ''}
      <div class="setup-help" style="margin-top:12px;">対象: ${escapeHtml(forLabel)}</div>
    </div>`;
}

async function generate(groups){
  const selection = state.ui.focusSelection;
  // 画面の並び順（道場→時間）のまま渡す
  const selected = groups.flatMap(g=> g.classes).filter(c=> selection.has(classKey(c)));
  if(!selected.length) return;

  state.ui.focusLoading = true;
  state.ui.focusError = null;
  rerender();
  try{
    const result = await getTodayFocus(selected);
    updateSettings({focusSuggestion: {date: ymd(new Date()), classes: selected, result}});
  }catch(err){
    state.ui.focusError = err.message;
  }
  state.ui.focusLoading = false;
  rerender();
}
