/**
 * Gemini API 連携（フィードバック・今日の意識・目標バランス・過去実績の要約）
 */
import { GEMINI_MODEL } from "../config.js";
import { state, listNotes } from "./state.js";
import { SCHEDULES, PAST_DOJO, CURRENT_DOJOS } from "../data/schedules.js";
import { calcRecentTotals, lastPracticedBySkill } from "./stats.js";
import { SKILL_META, SKILL_KEYS, getSkill, getSkillsForClasses } from "../data/skills.js";
import { DOW_LABELS, ymd, durationHours } from "./utils.js";

export function hasApiKey(){
  return !!state.settings.apiKey;
}

/**
 * Gemini を呼び出す
 * @param {string} prompt
 * @param {object} [opt]
 *   system      … システム指示（役割・守るルール）
 *   schema      … 指定するとJSONで返させる（Geminiの responseSchema 形式）
 *   temperature … 出力のばらつき（低いほど安定）
 * @returns {Promise<string|object>} schema指定時はパース済みのオブジェクト
 */
export async function callGemini(prompt, {system, schema, temperature} = {}){
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(state.settings.apiKey)}`;
  const body = { contents:[{ role:"user", parts:[{text:prompt}] }] };
  if(system) body.systemInstruction = { parts:[{text:system}] };
  const generationConfig = {};
  if(temperature!==undefined) generationConfig.temperature = temperature;
  if(schema){
    generationConfig.responseMimeType = "application/json";
    generationConfig.responseSchema = schema;
  }
  if(Object.keys(generationConfig).length) body.generationConfig = generationConfig;

  const res = await fetch(url, {
    method:"POST",
    headers:{"Content-Type":"application/json"},
    body: JSON.stringify(body),
  });
  if(!res.ok){
    const errData = await res.json().catch(()=>({}));
    throw new Error(errData?.error?.message || `HTTP ${res.status}`);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("");
  if(!text) throw new Error("応答が空でした");
  if(!schema) return text.trim();

  try{
    return JSON.parse(text);
  }catch(e){
    const m = text.match(/\{[\s\S]*\}/);
    if(m) return JSON.parse(m[0]);
    throw new Error("応答をJSONとして読めませんでした");
  }
}

/* ---------- プロンプトの共通部品 ---------- */

function goalLine(){
  const g = state.settings.goalText?.trim();
  return g ? `目標: ${g}` : "（目標は未設定）";
}
function backgroundLine(){
  const b = state.settings.background?.trim();
  return b ? `\n選手の背景・経歴:\n${b}\n` : "";
}
function dojoLabel(dojo){
  const s = SCHEDULES[dojo];
  return s ? `${s.name}${s.sub?`（${s.sub}）`:''}` : dojo;
}

/* ---------- 練習ノートへのフィードバック ---------- */

export async function getFeedback(classes, noteText){
  let classLine = "（記録されたクラスはありません）";
  if(classes && classes.length>0){
    const skills = getSkillsForClasses(classes);
    classLine = classes.map((c,i)=>`${c.name}（${c.start}-${c.end}, カテゴリ: ${SKILL_META[skills[i]].label}）`).join("、");
  }

  const prompt = `あなたは格闘技ジムのコーチです。以下の練習ノートに対して、短く（3〜4文程度）、具体的で実践的なフィードバックを日本語で書いてください。
励ましつつ、次回の練習で意識すべき点を1つ提案してください。目標が設定されている場合は、その目標に向けて今の練習がどう役立つかも触れてください。選手の経歴・経験レベルを踏まえた、レベルに合ったアドバイスにしてください。
${backgroundLine()}
この日に行ったクラス: ${classLine}
${goalLine()}

練習ノート:
${noteText}`;

  return await callGemini(prompt);
}

/* ---------- 今日の意識 ---------- */

const FOCUS_SYSTEM = `あなたは総合格闘技ジムの専属コーチです。担当選手の練習記録をすべて読んだうえで、今日の練習で意識する「たった1つのテーマ」を決めます。

判断の手順（頭の中で行い、出力には書かない）:
1. 練習ノートとフィードバックから、繰り返し出てくる課題・うまくいかなかったこと・本人が次回やると書いたことを拾う。新しい記録ほど重視する。
2. 目標と推奨バランスに対して、直近の練習量が足りていないカテゴリや、しばらく練習していないカテゴリを確認する。
3. 過去のジム（ゴンズジム）での経験から、選手の得意・不得意と経験レベルを把握する。
4. 1〜3の候補の中から、「今日受けるクラスの中で実際に試せるもの」を1つだけ選ぶ。今日のクラスで練習できない課題は選ばない。

守ること:
- テーマは抽象的な精神論（「集中する」「全力でやる」など）にしない。動作・位置・タイミングなど、練習中に意識できる具体的な内容にする。
- 理由は、どの日のノートのどんな記述から判断したかを具体的に書く（日付を入れる）。記録がない内容をでっちあげない。
- 選手の経験レベルに合った難しさにする。
- 日本語で、簡潔に。`;

const FOCUS_SCHEMA = {
  type: "OBJECT",
  properties: {
    focus:   { type:"STRING", description:"今日のテーマ。10〜25文字の短いフレーズ" },
    reason:  { type:"STRING", description:"このテーマを選んだ理由。2〜3文。根拠にしたノートの日付を含める" },
    evidence:{ type:"ARRAY", description:"根拠にした記録（最大3件）", items:{ type:"STRING", description:"例: 10/5 HEARTS「三角の距離が遠かった」" } },
    classPoints: {
      type:"ARRAY", description:"今日受ける各クラスで、テーマをどう試すか",
      items:{ type:"OBJECT", properties:{
        className:{ type:"STRING" },
        point:{ type:"STRING", description:"そのクラスでの具体的な意識ポイント。1〜2文" },
      }, required:["className","point"] },
    },
    checkQuestion: { type:"STRING", description:"練習後にノートで振り返るための問い1つ" },
  },
  required: ["focus","reason","evidence","classPoints","checkQuestion"],
};

// AIに渡す「選手の状況」をまとめる
function buildCoachContext(){
  const s = state.settings;
  const recent4w = calcRecentTotals(28, CURRENT_DOJOS);
  const last = lastPracticedBySkill(CURRENT_DOJOS);
  const fmt = (n)=> n.toFixed(1);

  const balanceLines = SKILL_KEYS.map(k=>{
    const goal = s.goalBalance ? `／目標 週${fmt(s.goalBalance[k]||0)}h（4週で${fmt((s.goalBalance[k]||0)*4)}h）` : "";
    return `- ${SKILL_META[k].label}: 直近4週 ${fmt(recent4w.totals[k])}h${goal}／最後に練習: ${last[k] || "記録なし"}`;
  }).join("\n");

  // 今の道場の記録（新しい順・最大10件）。FBも含めて渡す
  const recentNotes = listNotes({dojos: CURRENT_DOJOS, newestFirst:true}).slice(0, 10);
  const recentText = recentNotes.length===0 ? "（まだ記録がありません）" : recentNotes.map(noteForPrompt).join("\n---\n");

  // 過去のジム：カテゴリ別の累計と、メモがある記録（新しい順・最大12件）
  const pastNotes = listNotes({dojo: PAST_DOJO, newestFirst:true});
  let pastText = "（記録なし）";
  if(pastNotes.length){
    const totals = Object.fromEntries(SKILL_KEYS.map(k=>[k,0]));
    pastNotes.forEach(n=>{
      const sk = getSkillsForClasses(n.classes);
      n.classes.forEach((c,i)=>{ totals[sk[i]] += durationHours(c.start,c.end); });
    });
    const first = pastNotes[pastNotes.length-1].date, lastDate = pastNotes[0].date;
    const withMemo = pastNotes.filter(n=> n.text && n.text.trim()).slice(0, 12);
    pastText = `期間 ${first}〜${lastDate}、${pastNotes.length}回
カテゴリ別累計: ${SKILL_KEYS.map(k=>`${SKILL_META[k].label} ${fmt(totals[k])}h`).join(" / ")}
${withMemo.length ? "メモのある記録:\n" + withMemo.map(noteForPrompt).join("\n---\n") : ""}`;
  }

  return `## 選手の背景・経歴
${s.background?.trim() || "（未記入）"}

## 目標
${s.goalText?.trim() || "（未設定）"}
${s.goalAdvice ? `コーチの行動アドバイス（以前作成）: ${s.goalAdvice}` : ""}

## 練習量（今の道場・直近4週間：練習日数 ${recent4w.days}日）
${balanceLines}

## 最近の練習ノート（新しい順）
${recentText}

## 過去のジム（ゴンズジム・神戸）の記録
${pastText}`;
}

function noteForPrompt(n){
  const sk = getSkillsForClasses(n.classes);
  const classes = n.classes.map((c,i)=>`${c.name}(${SKILL_META[sk[i]].label})`).join("、");
  return `[${n.date} ${SCHEDULES[n.dojo]?.short || n.dojo}] ${classes || "クラス記録なし"}
${n.text?.trim() ? `メモ: ${n.text.trim()}` : ""}${n.fb ? `\nコーチFB: ${n.fb}` : ""}`.trim();
}

/**
 * 今日の意識を作る
 * @param {{dojo:string,name:string,start:string,end:string}[]} selected  今日受けるクラス
 * @returns {Promise<{focus,reason,evidence,classPoints,checkQuestion}>}
 */
export async function getTodayFocus(selected){
  const todayLabel = `${ymd(new Date())}（${DOW_LABELS[new Date().getDay()]}）`;
  const classLines = selected.map(c=>{
    return `- ${c.name}（${SCHEDULES[c.dojo].short}、${c.start}-${c.end}、カテゴリ: ${SKILL_META[getSkill(c.name)].label}）`;
  }).join("\n");

  const prompt = `${buildCoachContext()}

## 今日（${todayLabel}）受けるクラス
${classLines}

上の情報をもとに、今日の練習で意識するテーマを1つ決めてください。classPoints は、今日受けるクラスすべてについて、上に書いた順番で作ってください（className はクラス名をそのまま使う）。`;

  const result = await callGemini(prompt, {system: FOCUS_SYSTEM, schema: FOCUS_SCHEMA, temperature: 0.4});
  return {
    focus: result.focus || "",
    reason: result.reason || "",
    evidence: Array.isArray(result.evidence) ? result.evidence.slice(0,3) : [],
    classPoints: Array.isArray(result.classPoints) ? result.classPoints : [],
    checkQuestion: result.checkQuestion || "",
  };
}

/* ---------- 目標 → 週間練習バランス ---------- */

export async function calcGoalBalance(goalText){
  const prompt = `あなたは格闘技ジムのコーチです。以下の選手の背景と目標を読んで、2つのことを提案してください。

選手の現在の経験レベル・通えるペース（背景情報を参照）を踏まえて、現実的に達成可能な内容にしてください。
${backgroundLine()}
カテゴリの定義:
- 打撃: キックボクシング、ボクシングなどの打撃技術・スパー
- ノーギ: 道着なしの組み技・寝技（グラップリング）の技術・スパー
- ギあり: 道着ありの柔術の技術・スパー
- MMA: MMA総合練習、アマチュア選手向け練習

選手の目標:
${goalText}

1つ目: 目標達成のために理想的な「週間の練習時間バランス」を、打撃・ノーギ・ギあり・MMAの4カテゴリで提案（数値は週あたりの時間数、0〜15の範囲、小数可）。

2つ目: 「週間の練習時間バランス」だけでは目標達成に不十分な場合があります（例: 週1回ペースを1年続けても大会出場という行動目標には届かなかった、というケースもあります）。練習時間の配分に加えて、目標を達成するために必要な「行動面・ペース面のアドバイス」を3〜4文程度で日本語で書いてください。通う頻度、大会エントリーや申し込みのタイミング、スパー経験量の確保など、技術練習の配分だけでは見落としがちな点に触れてください。

出力は説明文なしで、以下のJSON形式のみを返してください:
{"balance":{"striking":数値,"nogi":数値,"gi":数値,"mma":数値},"advice":"行動面・ペース面のアドバイス文"}`;

  const raw = await callGemini(prompt);
  const cleaned = raw.replace(/```json|```/g,'').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if(!match) throw new Error("バランス計算の応答を解析できませんでした");
  const parsed = JSON.parse(match[0]);
  const balanceRaw = parsed.balance || parsed; // 旧形式の応答にも対応
  const balance = {};
  SKILL_KEYS.forEach(k=>{
    const v = Number(balanceRaw[k]);
    balance[k] = isNaN(v) ? 0 : Math.max(0, v);
  });
  return {balance, advice: parsed.advice || ""};
}

/* ---------- 過去実績（ゴンズジム）の要約 ---------- */

export async function summarizePastRecords(){
  const listText = listNotes({dojo: PAST_DOJO}).map(n=>{
    const classNames = n.classes.map(c=>c.name).join('、');
    return `${n.date}: ${classNames}${n.text?` / メモ: ${n.text}`:''}`;
  }).join('\n');

  const prompt = `以下は、ある格闘技選手がゴンズジム（神戸）で過去に練習した記録（日付ごとのクラスとメモ）です。この内容を読んで、選手の経歴・経験レベル・得意/不得意な分野・練習頻度の傾向を、3〜5文程度で日本語で要約してください。
今後コーチがこの選手にアドバイスする際の「前提情報」として使われます。説明文や見出しは付けず、要約文のみを出力してください。

記録:
${listText}`;

  return await callGemini(prompt);
}
