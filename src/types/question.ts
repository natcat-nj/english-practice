export interface BaseQuestion {
  id: string;
  page: number; // 問題集のページ番号（またはセクション番号）
  jp: string;
  note?: string;
}

export interface OrderQuestion extends BaseQuestion {
  type?: 'order'; // 省略時は並び替え問題
  prefix?: string;
  words: string[];
  suffix?: string;
}

export interface ChoiceQuestion extends BaseQuestion {
  type: 'choice';
  part?: 'Part 5';
  sentence: string; // 例: "The manager _____ the report."
  choices: [string, string, string, string]; // A, B, C, D
  answerIndex: 0 | 1 | 2 | 3; // 0=A, 1=B, 2=C, 3=D
}

export type Question = OrderQuestion | ChoiceQuestion;