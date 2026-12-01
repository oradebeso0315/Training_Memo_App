/**
 * 練習時間の集計（スキルタブ・目標ライン用）
 */
import { state, hasContent } from "./state.js";
import { SKILL_KEYS, getSkillsForClasses } from "../data/skills.js";
import { durationHours, parseYmd } from "./utils.js";
import { PAST_DOJO } from "../data/schedules.js";

/**
 * カテゴリ別の練習時間(h)を合計する
 * @param {string|null} dojo   道場キー（nullなら全道場）
 * @param {"month"|"year"|"total"} period
 */
export function calcSkillTotals(dojo, period){
  const totals = Object.fromEntries(SKILL_KEYS.map(k=>[k,0]));
  const now = new Date();
  const yearPrefix = String(now.getFullYear());
  const monthPrefix = `${yearPrefix}-${String(now.getMonth()+1).padStart(2,'0')}`;

  Object.values(state.notes).forEach(note=>{
    if(dojo && note.dojo!==dojo) return;
    if(!note.classes.length) return;
    if(period==="month" && !note.date.startsWith(monthPrefix)) return;
    if(period==="year" && !note.date.startsWith(yearPrefix)) return;

    const skills = getSkillsForClasses(note.classes);
    note.classes.forEach((c,i)=>{
      totals[skills[i]] += durationHours(c.start, c.end);
    });
  });
  return totals;
}

const DAY = 1000*60*60*24;

// 期間の長さを「週」で返す  full: 期間全体 / elapsed: 期間の始まり〜今日
function getPeriodWeeks(period){
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  if(period==="month"){
    const daysInMonth = new Date(y, m+1, 0).getDate();
    return {full: daysInMonth/7, elapsed: now.getDate()/7};
  }
  if(period==="year"){
    const daysInYear = Math.round((new Date(y+1,0,1) - new Date(y,0,1))/DAY);
    const elapsed = Math.floor((now - new Date(y,0,1))/DAY) + 1;
    return {full: daysInYear/7, elapsed: elapsed/7};
  }
  // total: 今の道場での一番古い記録〜今日（終わりがないので full = elapsed）
  // （目標は今の道場に通い始めてから立てたものなので、過去のジムの期間は目標の計算に入れない）
  const dates = Object.values(state.notes).filter(n=> hasContent(n) && n.dojo!==PAST_DOJO).map(n=>n.date).sort();
  const weeks = dates.length ? Math.max((Math.floor((now - parseYmd(dates[0]))/DAY) + 1)/7, 1) : 1;
  return {full: weeks, elapsed: weeks};
}

/**
 * 週間目標バランスを、指定期間の目標に換算
 * @returns {{full:object, pace:object}|null}
 *   full … 期間全体の目標（今月なら12月まるごと分）
 *   pace … 今日までに到達しておきたい目安（月初なら小さい）
 */
export function getGoalForPeriod(period){
  const balance = state.settings.goalBalance;
  if(!balance) return null;
  const w = getPeriodWeeks(period);
  return {
    full: Object.fromEntries(SKILL_KEYS.map(k=>[k, (balance[k]||0) * w.full])),
    pace: Object.fromEntries(SKILL_KEYS.map(k=>[k, (balance[k]||0) * w.elapsed])),
  };
}

/**
 * 直近◯日間のカテゴリ別練習時間と練習日数（今日の意識のAI入力用）
 * @param {number} days
 * @param {string[]|null} dojos  対象の道場（nullなら全道場）
 */
export function calcRecentTotals(days, dojos=null){
  const totals = Object.fromEntries(SKILL_KEYS.map(k=>[k,0]));
  const from = new Date(); from.setHours(0,0,0,0); from.setDate(from.getDate()-days+1);
  const practiceDays = new Set();
  Object.values(state.notes).forEach(note=>{
    if(dojos && !dojos.includes(note.dojo)) return;
    if(!note.classes.length || parseYmd(note.date) < from) return;
    practiceDays.add(note.date);
    const skills = getSkillsForClasses(note.classes);
    note.classes.forEach((c,i)=>{ totals[skills[i]] += durationHours(c.start, c.end); });
  });
  return {totals, days: practiceDays.size};
}

// カテゴリごとに最後に練習した日（"YYYY-MM-DD" / なければ null）
export function lastPracticedBySkill(dojos=null){
  const last = Object.fromEntries(SKILL_KEYS.map(k=>[k,null]));
  Object.values(state.notes).forEach(note=>{
    if(dojos && !dojos.includes(note.dojo)) return;
    getSkillsForClasses(note.classes).forEach(sk=>{
      if(!last[sk] || note.date > last[sk]) last[sk] = note.date;
    });
  });
  return last;
}
