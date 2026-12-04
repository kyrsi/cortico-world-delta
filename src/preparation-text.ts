import type { DeltaOcrBox, DeltaOcrLine } from './ocr.ts';
import { unionRect } from './rect.ts';

export type PreparationLabel = 'start' | 'solo';
export interface PreparationTextCandidate {
  label: PreparationLabel;
  text: string;
  matched: number;
  box: DeltaOcrBox;
}
const targets: Record<PreparationLabel, string> = { start: '开始游戏', solo: '行前备战' };

/** Count matching characters in their original order, without joining different UI labels. */
function orderedMatches(text: string, target: string): number {
  let previous = new Uint8Array(target.length + 1);
  for (const character of text) {
    const next = new Uint8Array(target.length + 1);
    for (let i = 0; i < target.length; i++) next[i + 1] = character === target[i]
      ? previous[i] + 1 : Math.max(previous[i + 1], next[i]);
    previous = next;
  }
  return previous[target.length];
}

export function preparationTextCandidates(line: DeltaOcrLine): PreparationTextCandidate[] {
  const result: PreparationTextCandidate[] = [];
  for (let first = 0; first < line.words.length; first++) {
    let text = '', box = line.words[first].box;
    for (let last = first; last < Math.min(first + 5, line.words.length); last++) {
      const word = line.words[last];
      const preceding = line.words[last - 1];
      if (last > first && word.box.x - preceding.box.x - preceding.box.width > Math.max(word.box.height, preceding.box.height) * 1.5) break;
      text += word.text.normalize('NFKC').replace(/\s+/gu, '');
      if (text.length > 5) break;
      box = unionRect(box, word.box);
      if (!/^[\p{Script=Han}]{2,5}$/u.test(text)) continue;
      const previous = line.words[first - 1], next = line.words[last + 1];
      if (previous && /[\p{L}\p{N}]$/u.test(previous.text.trim()) && box.x - previous.box.x - previous.box.width < box.height * .6) continue;
      if (next && /^[\p{L}\p{N}]/u.test(next.text.trim()) && next.box.x - box.x - box.width < box.height * .6) continue;
      for (const label of ['start', 'solo'] as const) {
        const matched = orderedMatches(text, targets[label]);
        if (matched >= 2) result.push({ label, text, matched, box });
      }
    }
  }
  return result;
}

export function confirmedPreparationText(candidate: PreparationTextCandidate): boolean {
  return candidate.matched >= 3 && candidate.text.length <= 4;
}
