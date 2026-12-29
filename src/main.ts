import './style.css';
import type { ChoiceQuestion, OrderQuestion, Question } from './types/question';

const STORAGE_KEY = 'english_dev_solved_v1';

interface BankItem {
  word: string;
  origIndex: number;
}

type ModeFilter = 'all' | 'order' | 'choice';
type QuestionGroup = 'order' | 'choice';

interface PageEntry {
  key: string;
  group: QuestionGroup;
  page: number;
  firstIndex: number;
  questionIds: string[];
}

let allQuestions: Question[] = [];
let sourceName = '';
let modeFilter: ModeFilter = 'all';
let questions: Question[] = [];

let currentIndex = 0;
let bank: BankItem[] = [];
let picked: number[] = [];
let selectedChoice: number | null = null;
const solvedIds = new Set<string>(loadSolved());
const lockedChoiceIds = new Set<string>();

function isChoiceQuestion(q: Question): q is ChoiceQuestion {
  return q.type === 'choice';
}

function isOrderQuestion(q: Question): q is OrderQuestion {
  return !isChoiceQuestion(q);
}

function getQuestionGroup(q: Question): QuestionGroup {
  if (q.id.startsWith('t-')) return 'choice';
  if (q.id.startsWith('f-')) return 'order';
  return isChoiceQuestion(q) ? 'choice' : 'order';
}

function normalizeQuestions(raw: unknown): Question[] {
  if (!Array.isArray(raw)) {
    throw new Error('JSONのルートは配列 [...] である必要があります。');
  }

  return raw.map((item, idx): Question => {
    if (!item || typeof item !== 'object') {
      throw new Error(`${idx + 1}件目のデータが不正です。`);
    }
    const q = item as Record<string, unknown>;
    const id = typeof q.id === 'string' && q.id ? q.id : `q-${idx + 1}`;
    const page = typeof q.page === 'number' ? q.page : 1;
    const jp = typeof q.jp === 'string' ? q.jp : '';
    const note = typeof q.note === 'string' ? q.note : undefined;
    const isChoice = q.type === 'choice' || (q.type === undefined && id.startsWith('t-'));

    if (isChoice) {
      if (!Array.isArray(q.choices) || q.choices.length !== 4) {
        throw new Error(`問題 ${id}: choices は4件の配列が必要です。`);
      }
      const choices: [string, string, string, string] = [
        String(q.choices[0]),
        String(q.choices[1]),
        String(q.choices[2]),
        String(q.choices[3]),
      ];
      const answerIndex: ChoiceQuestion['answerIndex'] =
        typeof q.answerIndex === 'number' &&
        Number.isInteger(q.answerIndex) &&
        q.answerIndex >= 0 &&
        q.answerIndex <= 3
          ? (q.answerIndex as ChoiceQuestion['answerIndex'])
          : 0;
      const choice: ChoiceQuestion = {
        type: 'choice',
        id,
        page,
        jp,
        note,
        part: q.part === 'Part 5' ? 'Part 5' : 'Part 5',
        sentence: typeof q.sentence === 'string' ? q.sentence : '_____',
        choices,
        answerIndex,
      };
      return choice;
    }

    if (!Array.isArray(q.words) || q.words.length === 0) {
      throw new Error(`問題 ${id}: 並び替え問題には words 配列が必要です。`);
    }

    return {
      type: 'order',
      id,
      page,
      jp,
      note,
      prefix: typeof q.prefix === 'string' ? q.prefix : undefined,
      suffix: typeof q.suffix === 'string' ? q.suffix : undefined,
      words: q.words.map((w) => String(w)),
    };
  });
}

function getFilteredQuestions(): Question[] {
  if (modeFilter === 'order') return allQuestions.filter(isOrderQuestion);
  if (modeFilter === 'choice') return allQuestions.filter(isChoiceQuestion);
  return allQuestions;
}

function loadSolved(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function saveSolved(): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify([...solvedIds]));
}

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// 教科書(f- / order)はページ昇順で前半、TOEIC(t- / choice)はページ番号に関係なく後半に固める
function getPageEntries(): PageEntry[] {
  const map = new Map<string, PageEntry>();

  questions.forEach((q, idx) => {
    const group = getQuestionGroup(q);
    const key = `${group}:${q.page}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { key, group, page: q.page, firstIndex: idx, questionIds: [q.id] });
    } else {
      existing.questionIds.push(q.id);
    }
  });

  const groupRank = (g: QuestionGroup) => (g === 'order' ? 0 : 1);

  return [...map.values()].sort((a, b) => {
    const rankDiff = groupRank(a.group) - groupRank(b.group);
    if (rankDiff !== 0) return rankDiff;
    return a.page - b.page;
  });
}

function updateSolvedCount(): void {
  const solvedInSet = allQuestions.filter((q) => solvedIds.has(q.id)).length;
  solvedCountEl.textContent = `クリア済み: ${solvedInSet} / ${allQuestions.length}`;
}

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <div class="card">
    <div class="loader-bar" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;">
      <label class="btn" for="jsonFileInput" style="cursor:pointer;">JSONを読み込む</label>
      <input id="jsonFileInput" type="file" accept=".json,application/json" style="display:none;" />
      <span id="sourceLabel" style="font-size:0.85rem;color:#64748b;">未読込（data.json を選択）</span>
      <select id="modeSelect" aria-label="出題モード" style="margin-left:auto;padding:6px 10px;">
        <option value="all">すべて</option>
        <option value="order">並び替え</option>
        <option value="choice">TOEIC Part5 (四択)</option>
      </select>
    </div>
    <div class="toc" id="toc" aria-label="ページ目次"></div>
    <div class="top">
      <strong id="counter"></strong>
      <span id="solvedCount"></span>
    </div>
    <p id="jp" style="margin:0 0 12px;font-weight:600;"></p>
    <div class="frame" id="frame"></div>
    <div class="zone" id="answerZone"></div>
    <div class="zone bank" id="bankZone"></div>
    <div class="actions">
      <button class="btn primary" id="checkBtn" type="button">判定する</button>
      <button class="btn" id="hintBtn" type="button">ヒント</button>
      <button class="btn" id="resetBtn" type="button">やり直す</button>
      <button class="btn" id="backBtn" type="button">一問戻る</button>
      <button class="btn" id="nextBtn" type="button">一問進む</button>
    </div>
    <div class="feedback" id="feedback"></div>
  </div>
`;

const cardEl = document.querySelector<HTMLElement>('.card')!;
const jsonFileInput = document.querySelector<HTMLInputElement>('#jsonFileInput')!;
const sourceLabelEl = document.querySelector<HTMLElement>('#sourceLabel')!;
const modeSelectEl = document.querySelector<HTMLSelectElement>('#modeSelect')!;
const tocEl = document.querySelector<HTMLElement>('#toc')!;
const counterEl = document.querySelector<HTMLElement>('#counter')!;
const solvedCountEl = document.querySelector<HTMLElement>('#solvedCount')!;
const jpEl = document.querySelector<HTMLElement>('#jp')!;
const frameEl = document.querySelector<HTMLElement>('#frame')!;
const answerZoneEl = document.querySelector<HTMLElement>('#answerZone')!;
const bankZoneEl = document.querySelector<HTMLElement>('#bankZone')!;
const feedbackEl = document.querySelector<HTMLElement>('#feedback')!;
const checkBtn = document.querySelector<HTMLButtonElement>('#checkBtn')!;
const hintBtn = document.querySelector<HTMLButtonElement>('#hintBtn')!;
const resetBtn = document.querySelector<HTMLButtonElement>('#resetBtn')!;
const backBtn = document.querySelector<HTMLButtonElement>('#backBtn')!;
const nextBtn = document.querySelector<HTMLButtonElement>('#nextBtn')!;

function updateNavButtons(): void {
  const hasQuestions = questions.length > 0;
  const isFirst = currentIndex <= 0;
  const isLast = currentIndex >= questions.length - 1;

  checkBtn.disabled = !hasQuestions;
  hintBtn.disabled = !hasQuestions;
  resetBtn.disabled = !hasQuestions;
  backBtn.style.display = !hasQuestions || isFirst ? 'none' : '';
  nextBtn.style.display = hasQuestions ? '' : 'none';
  nextBtn.textContent = isLast ? '最初から' : '一問進む';
}

function renderToc(): void {
  const currentQ = questions[currentIndex];
  const currentGroup = currentQ ? getQuestionGroup(currentQ) : null;
  const currentPage = currentQ?.page;
  const entries = getPageEntries();

  tocEl.innerHTML = '';
  let activeBtn: HTMLButtonElement | null = null;

  entries.forEach((entry) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toc-btn';
    if (entry.group === currentGroup && entry.page === currentPage) {
      btn.classList.add('active');
      activeBtn = btn;
    }
    if (entry.questionIds.every((id) => solvedIds.has(id))) btn.classList.add('solved');
    btn.textContent = entry.group === 'choice' ? `t p.${entry.page}` : `f p.${entry.page}`;
    btn.addEventListener('click', () => setupQuestion(entry.firstIndex));
    tocEl.appendChild(btn);
  });

  tocEl.querySelector<HTMLButtonElement>('button.active')?.scrollIntoView({
    behavior: 'smooth',
    inline: 'center',
    block: 'nearest',
  });
}

function setupQuestion(index: number): void {
  questions = getFilteredQuestions();
  updateSolvedCount();

  if (questions.length === 0) {
    counterEl.textContent = '0 / 0';
    jpEl.textContent = sourceName
      ? 'このモードに該当する問題がありません。'
      : '左上の「JSONを読み込む」から data.json を選択してください。';
    frameEl.textContent = '';
    answerZoneEl.innerHTML = '';
    bankZoneEl.innerHTML = '';
    tocEl.innerHTML = '';
    answerZoneEl.className = 'zone';
    feedbackEl.className = 'feedback';
    feedbackEl.textContent = '';
    checkBtn.style.display = 'none';
    hintBtn.style.display = 'none';
    updateNavButtons();
    return;
  }

  currentIndex = Math.max(0, Math.min(index, questions.length - 1));
  const q = questions[currentIndex];

  picked = [];
  bank = [];
  selectedChoice = null;

  answerZoneEl.className = 'zone';
  feedbackEl.className = 'feedback';
  feedbackEl.textContent = '';

  if (isChoiceQuestion(q)) {
    checkBtn.style.display = 'none';
    hintBtn.style.display = 'none';
    counterEl.textContent = `${q.part ?? 'Part 5'} p.${q.page}（${currentIndex + 1} / ${questions.length}）`;
    jpEl.textContent = q.jp;
    frameEl.textContent = q.sentence;
  } else {
    checkBtn.style.display = '';
    hintBtn.style.display = '';
    bank = shuffle(q.words.map((word, origIndex) => ({ word, origIndex })));
    if (bank.length > 1 && bank.every((item, i) => item.origIndex === i)) {
      bank.reverse();
    }
    counterEl.textContent = `p.${q.page}（${currentIndex + 1} / ${questions.length}）`;
    jpEl.textContent = q.jp;
    frameEl.textContent = `${q.prefix ?? ''} [ ... ] ${q.suffix ?? ''}`.trim();
  }

  renderToc();
  render();
  updateNavButtons();
}

function evaluateChoice(q: ChoiceQuestion, choiceIdx: number): void {
  if (lockedChoiceIds.has(q.id)) return;

  selectedChoice = choiceIdx;
  lockedChoiceIds.add(q.id);

  const isCorrect = choiceIdx === q.answerIndex;
  const labels = ['A', 'B', 'C', 'D'];
  const correctText = `${labels[q.answerIndex] ?? ''}. ${q.choices[q.answerIndex]}`;

  feedbackEl.className = `feedback show ${isCorrect ? 'ok' : 'ng'}`;
  if (isCorrect) {
    solvedIds.add(q.id);
    saveSolved();
    updateSolvedCount();
    answerZoneEl.className = 'zone ok';
    feedbackEl.innerHTML = `<strong>正解！</strong> ${correctText}<br>${q.note ?? ''}`;
    renderToc();
  } else {
    answerZoneEl.className = 'zone ng';
    feedbackEl.innerHTML = `<strong>不正解</strong> / 正解: <strong>${correctText}</strong><br>${q.note ?? ''}`;
  }

  render();
}

function render(): void {
  const q = questions[currentIndex];
  if (!q) return;

  answerZoneEl.innerHTML = '';
  bankZoneEl.innerHTML = '';

  if (isChoiceQuestion(q)) {
    const isLocked = lockedChoiceIds.has(q.id);
    const labels = ['A', 'B', 'C', 'D'];
    const selectedText =
      selectedChoice !== null
        ? `${labels[selectedChoice] ?? ''}. ${q.choices[selectedChoice]}`
        : '選択肢を1つ選んでください';
    answerZoneEl.textContent = isLocked ? `確定済み: ${selectedText}` : `選択中: ${selectedText}`;

    q.choices.forEach((choice, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const classes = ['chip'];
      if (isLocked) {
        if (idx === q.answerIndex) classes.push('correct');
        if (selectedChoice === idx && idx !== q.answerIndex) classes.push('wrong');
        if (selectedChoice === idx) classes.push('active');
      } else if (selectedChoice === idx) {
        classes.push('active');
      }
      btn.className = classes.join(' ');
      btn.textContent = `${labels[idx] ?? idx + 1}. ${choice}`;
      btn.disabled = isLocked;
      btn.addEventListener('click', () => {
        evaluateChoice(q, idx);
      });
      bankZoneEl.appendChild(btn);
    });
    return;
  }

  if (picked.length === 0) {
    const span = document.createElement('span');
    span.style.color = '#64748b';
    span.textContent = '下の単語をタップして並べてください';
    answerZoneEl.appendChild(span);
  } else {
    picked.forEach((bankIdx, pos) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip';
      btn.textContent = bank[bankIdx].word;
      btn.addEventListener('click', () => {
        picked.splice(pos, 1);
        answerZoneEl.className = 'zone';
        render();
      });
      answerZoneEl.appendChild(btn);
    });
  }

  bank.forEach((item, bankIdx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = item.word;
    btn.disabled = picked.includes(bankIdx);
    btn.addEventListener('click', () => {
      if (picked.length >= q.words.length) return;
      picked.push(bankIdx);
      answerZoneEl.className = 'zone';
      render();
    });
    bankZoneEl.appendChild(btn);
  });
}

checkBtn.addEventListener('click', () => {
  const q = questions[currentIndex];
  if (!q || isChoiceQuestion(q)) return;

  const userWords = picked.map((i) => bank[i].word);
  const isCorrect =
    userWords.length === q.words.length &&
    userWords.every((w, i) => w === q.words[i]);

  feedbackEl.className = `feedback show ${isCorrect ? 'ok' : 'ng'}`;
  if (isCorrect) {
    solvedIds.add(q.id);
    saveSolved();
    updateSolvedCount();
    answerZoneEl.className = 'zone ok';
    const full = [q.prefix, ...q.words, q.suffix].filter(Boolean).join(' ');
    feedbackEl.innerHTML = `<strong>正解！</strong> ${full}<br>${q.note ?? ''}`;
    renderToc();
  } else {
    answerZoneEl.className = 'zone ng';
    feedbackEl.innerHTML = `<strong>もう一度</strong> / 正答順: <strong>${q.words.join(' ')}</strong><br>${q.note ?? ''}`;
  }
});

hintBtn.addEventListener('click', () => {
  const q = questions[currentIndex];
  if (!q || isChoiceQuestion(q)) return;
  const nextWord = q.words[picked.length];
  if (!nextWord) return;
  const bankIdx = bank.findIndex((item, idx) => item.word === nextWord && !picked.includes(idx));
  if (bankIdx !== -1) {
    picked.push(bankIdx);
    render();
  }
});

resetBtn.addEventListener('click', () => {
  const q = questions[currentIndex];
  if (q && isChoiceQuestion(q)) {
    lockedChoiceIds.delete(q.id);
  }
  setupQuestion(currentIndex);
});

backBtn.addEventListener('click', () => {
  if (currentIndex > 0) setupQuestion(currentIndex - 1);
});

nextBtn.addEventListener('click', () => {
  if (currentIndex >= questions.length - 1) {
    setupQuestion(0);
  } else {
    setupQuestion(currentIndex + 1);
  }
});

modeSelectEl.addEventListener('change', () => {
  modeFilter = modeSelectEl.value as ModeFilter;
  setupQuestion(0);
});

jsonFileInput.addEventListener('change', async () => {
  const file = jsonFileInput.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    allQuestions = normalizeQuestions(parsed);
    lockedChoiceIds.clear();
    sourceName = file.name;
    sourceLabelEl.textContent = `${file.name} (${allQuestions.length}問)`;
    setupQuestion(0);
  } catch (err) {
    feedbackEl.className = 'feedback show ng';
    feedbackEl.textContent = `JSONの読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    jsonFileInput.value = '';
  }
});

// カードエリアの横スワイプで前後移動
let touchStartX = 0;
let touchStartY = 0;

cardEl.addEventListener(
  'touchstart',
  (e) => {
    const t = e.touches[0];
    touchStartX = t.clientX;
    touchStartY = t.clientY;
  },
  { passive: true }
);

cardEl.addEventListener(
  'touchend',
  (e) => {
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStartX;
    const dy = t.clientY - touchStartY;

    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;

    if (dx < 0 && currentIndex < questions.length - 1) {
      setupQuestion(currentIndex + 1);
    } else if (dx > 0 && currentIndex > 0) {
      setupQuestion(currentIndex - 1);
    }
  },
  { passive: true }
);

setupQuestion(0);