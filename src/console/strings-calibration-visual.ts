import type { Language } from 'cortico/core/language.ts';

const en = {
  saved: 'Calibration saved with visual assistance.',
  candidate: 'Candidate positions found. Nothing has been saved.',
  hint: 'Dashed boxes mark candidate controls. Set and save the recognition areas manually.',
  start: 'Upper-left control candidate', actions: 'Lower-right control candidate',
  reasons: {
    'text-unconfirmed': 'The candidate text could not be confirmed.',
    ambiguous: 'Candidate positions conflict. Calibration was not saved.',
    'budget-exhausted': 'The visual localization limit was reached. Calibration was not saved.',
    'no-candidates': 'No complete set of deployment controls was found.',
    'excluded-scene': 'This is not a supported deployment screen. Calibration was not saved.',
  },
};

const TEXT: Record<Language, typeof en> = {
  en,
  zh: {
    saved: '已通过视觉辅助完成校准。', candidate: '发现候选位置，尚未保存。',
    hint: '虚线框仅标出控件候选。请手动设置并保存识别区域。',
    start: '左上控件候选', actions: '右下控件候选',
    reasons: { 'text-unconfirmed': '尚未确认候选文字。', ambiguous: '候选位置存在冲突，未保存校准。',
      'budget-exhausted': '已达到视觉定位上限，未保存校准。', 'no-candidates': '未找到完整的准备页控件候选。',
      'excluded-scene': '当前画面不是支持的准备页，未保存校准。' },
  },
  'zh-Hant': {
    saved: '已透過視覺輔助完成校準。', candidate: '發現候選位置，尚未儲存。',
    hint: '虛線框僅標出控件候選。請手動設定並儲存辨識區域。',
    start: '左上控件候選', actions: '右下控件候選',
    reasons: { 'text-unconfirmed': '尚未確認候選文字。', ambiguous: '候選位置存在衝突，未儲存校準。',
      'budget-exhausted': '已達到視覺定位上限，未儲存校準。', 'no-candidates': '未找到完整的準備頁控件候選。',
      'excluded-scene': '目前畫面不是支援的準備頁，未儲存校準。' },
  },
  ja: {
    saved: '視覚補助による調整を保存しました。', candidate: '候補位置が見つかりました。まだ保存されていません。',
    hint: '破線は操作部品の候補です。認識範囲を手動で設定して保存してください。',
    start: '左上の操作部品候補', actions: '右下の操作部品候補',
    reasons: { 'text-unconfirmed': '候補の文字を確認できませんでした。', ambiguous: '候補位置が競合しています。調整は保存されていません。',
      'budget-exhausted': '視覚補助の処理上限に達しました。調整は保存されていません。', 'no-candidates': '準備画面の操作部品が一式見つかりませんでした。',
      'excluded-scene': '対応する準備画面ではありません。調整は保存されていません。' },
  },
  ko: {
    saved: '시각 보조로 보정을 완료했습니다.', candidate: '후보 위치를 찾았습니다. 아직 저장하지 않았습니다.',
    hint: '점선은 조작 요소 후보입니다. 인식 영역을 수동으로 설정하고 저장하세요.',
    start: '왼쪽 위 조작 요소 후보', actions: '오른쪽 아래 조작 요소 후보',
    reasons: { 'text-unconfirmed': '후보 텍스트를 확인하지 못했습니다.', ambiguous: '후보 위치가 충돌합니다. 보정은 저장하지 않았습니다.',
      'budget-exhausted': '시각 위치 탐색 한도에 도달했습니다. 보정은 저장하지 않았습니다.', 'no-candidates': '준비 화면의 조작 요소 전체를 찾지 못했습니다.',
      'excluded-scene': '지원하는 준비 화면이 아닙니다. 보정은 저장하지 않았습니다.' },
  },
  de: {
    saved: 'Kalibrierung mit visueller Hilfe gespeichert.', candidate: 'Mögliche Positionen gefunden. Es wurde nichts gespeichert.',
    hint: 'Gestrichelte Rahmen zeigen mögliche Bedienelemente. Legen Sie die Erkennungsbereiche manuell fest und speichern Sie sie.',
    start: 'Mögliches Bedienelement oben links', actions: 'Mögliches Bedienelement unten rechts',
    reasons: { 'text-unconfirmed': 'Der Text der Kandidaten konnte nicht bestätigt werden.', ambiguous: 'Die möglichen Positionen widersprechen sich. Die Kalibrierung wurde nicht gespeichert.',
      'budget-exhausted': 'Die Grenze der visuellen Suche wurde erreicht. Die Kalibrierung wurde nicht gespeichert.', 'no-candidates': 'Es wurde kein vollständiger Satz von Einsatz-Bedienelementen gefunden.',
      'excluded-scene': 'Dies ist kein unterstützter Vorbereitungsbildschirm. Die Kalibrierung wurde nicht gespeichert.' },
  },
  fr: {
    saved: 'Calibrage enregistré avec assistance visuelle.', candidate: 'Positions candidates trouvées. Rien n’a été enregistré.',
    hint: 'Les cadres en pointillés indiquent des commandes candidates. Définissez et enregistrez manuellement les zones de reconnaissance.',
    start: 'Commande candidate en haut à gauche', actions: 'Commande candidate en bas à droite',
    reasons: { 'text-unconfirmed': 'Le texte des candidats n’a pas pu être confirmé.', ambiguous: 'Les positions candidates sont contradictoires. Le calibrage n’a pas été enregistré.',
      'budget-exhausted': 'La limite de localisation visuelle a été atteinte. Le calibrage n’a pas été enregistré.', 'no-candidates': 'Aucun ensemble complet de commandes de préparation n’a été trouvé.',
      'excluded-scene': 'Cet écran de préparation n’est pas pris en charge. Le calibrage n’a pas été enregistré.' },
  },
  it: {
    saved: 'Calibrazione salvata con assistenza visiva.', candidate: 'Trovate posizioni candidate. Nulla è stato salvato.',
    hint: 'I riquadri tratteggiati indicano comandi candidati. Imposta e salva manualmente le aree di riconoscimento.',
    start: 'Comando candidato in alto a sinistra', actions: 'Comando candidato in basso a destra',
    reasons: { 'text-unconfirmed': 'Non è stato possibile confermare il testo dei candidati.', ambiguous: 'Le posizioni candidate sono in conflitto. La calibrazione non è stata salvata.',
      'budget-exhausted': 'È stato raggiunto il limite di ricerca visiva. La calibrazione non è stata salvata.', 'no-candidates': 'Non è stato trovato un insieme completo di comandi di preparazione.',
      'excluded-scene': 'Questa schermata di preparazione non è supportata. La calibrazione non è stata salvata.' },
  },
  'es-419': {
    saved: 'Calibración guardada con asistencia visual.', candidate: 'Se encontraron posiciones candidatas. No se ha guardado nada.',
    hint: 'Los recuadros punteados indican controles candidatos. Define y guarda manualmente las áreas de reconocimiento.',
    start: 'Control candidato superior izquierdo', actions: 'Control candidato inferior derecho',
    reasons: { 'text-unconfirmed': 'No se pudo confirmar el texto de los candidatos.', ambiguous: 'Las posiciones candidatas entran en conflicto. La calibración no se guardó.',
      'budget-exhausted': 'Se alcanzó el límite de localización visual. La calibración no se guardó.', 'no-candidates': 'No se encontró un conjunto completo de controles de preparación.',
      'excluded-scene': 'Esta pantalla de preparación no es compatible. La calibración no se guardó.' },
  },
  'pt-BR': {
    saved: 'Calibração salva com assistência visual.', candidate: 'Posições candidatas encontradas. Nada foi salvo.',
    hint: 'As caixas tracejadas indicam controles candidatos. Defina e salve manualmente as áreas de reconhecimento.',
    start: 'Controle candidato superior esquerdo', actions: 'Controle candidato inferior direito',
    reasons: { 'text-unconfirmed': 'Não foi possível confirmar o texto dos candidatos.', ambiguous: 'As posições candidatas estão em conflito. A calibração não foi salva.',
      'budget-exhausted': 'O limite de localização visual foi atingido. A calibração não foi salva.', 'no-candidates': 'Nenhum conjunto completo de controles de preparação foi encontrado.',
      'excluded-scene': 'Esta tela de preparação não é compatível. A calibração não foi salva.' },
  },
  ru: {
    saved: 'Калибровка сохранена с визуальной помощью.', candidate: 'Найдены возможные позиции. Ничего не сохранено.',
    hint: 'Пунктиром отмечены возможные элементы управления. Задайте и сохраните области распознавания вручную.',
    start: 'Возможный элемент слева вверху', actions: 'Возможный элемент справа внизу',
    reasons: { 'text-unconfirmed': 'Не удалось подтвердить текст кандидатов.', ambiguous: 'Возможные позиции противоречат друг другу. Калибровка не сохранена.',
      'budget-exhausted': 'Достигнут предел визуального поиска. Калибровка не сохранена.', 'no-candidates': 'Полный набор элементов экрана подготовки не найден.',
      'excluded-scene': 'Этот экран подготовки не поддерживается. Калибровка не сохранена.' },
  },
};

export function calibrationVisualText(language: Language): typeof en { return TEXT[language]; }
