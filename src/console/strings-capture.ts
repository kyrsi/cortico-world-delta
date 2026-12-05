import type { Language } from 'cortico/core/language.ts';

const en = {
  standalone: 'World screen capture', host: 'Coopanion screen capture', unsupported: 'Screen capture is unavailable on this platform.',
  choose: 'Select a display', refresh: 'Refresh displays', empty: 'No displays found.',
  calibrationReady: 'This display is authorized for calibration. Use One-click calibration below.',
  grant: 'Allow viewing this display', consent: 'Allow screen access to calibrate. Start observation separately to capture periodically and send event screenshots to Coo’s model. Pause or stop observation, or restart the app, to revoke access.',
  authorized: 'This display is authorized.',
  pauseCapture: 'Pausing Coo does not stop standalone screen capture; pause or stop observation here to stop capturing.',
};

const TEXT: Record<Language, typeof en> = {
  en,
  zh: {
    standalone: 'World 独立采集', host: 'Coopanion 屏幕采集', unsupported: '当前平台没有可用的屏幕采集来源。',
    choose: '选择显示器', refresh: '刷新显示器', empty: '未找到显示器。',
    calibrationReady: '此屏幕已允许用于校准，请使用下方的「一键校准」。',
    grant: '允许读取此屏幕', consent: '允许后可进行校准。另行点击「开始观察」才会定时读取屏幕，并可能将事件截图发送给 Coo 使用的模型。暂停、停止观察或重启应用可撤回授权。',
    authorized: '此屏幕已允许读取。',
    pauseCapture: '暂停 Coo 不会停止独立屏幕采集，请在此面板暂停或停止观察。',
  },
  'zh-Hant': {
    standalone: 'World 獨立擷取', host: 'Coopanion 螢幕擷取', unsupported: '目前平台沒有可用的螢幕擷取來源。',
    choose: '選擇顯示器', refresh: '重新整理顯示器', empty: '找不到顯示器。',
    calibrationReady: '此螢幕已允許用於校準，請使用下方的「一鍵校準」。',
    grant: '允許讀取此螢幕', consent: '允許後可進行校準。另行點選「開始觀察」才會定期讀取螢幕，並可能將事件截圖傳給 Coo 使用的模型。暫停、停止觀察或重新啟動應用程式可撤回授權。',
    authorized: '此螢幕已允許讀取。',
    pauseCapture: '暫停 Coo 不會停止獨立螢幕擷取，請在此面板暫停或停止觀察。',
  },
  ja: {
    standalone: 'World による画面キャプチャ', host: 'Coopanion による画面キャプチャ', unsupported: 'この環境では画面を取得できません。',
    choose: 'ディスプレイを選択', refresh: 'ディスプレイ一覧を更新', empty: 'ディスプレイが見つかりません。',
    calibrationReady: 'この画面での調整は許可されています。下の「ワンクリック調整」を使用してください。',
    grant: 'この画面の読み取りを許可', consent: '許可すると調整できます。別途観察を開始すると、定期的に画面を取得し、イベントの画像を Coo のモデルに送信する場合があります。観察の一時停止、停止、またはアプリの再起動で許可を取り消せます。',
    authorized: 'この画面の読み取りは許可されています。',
    pauseCapture: 'Coo を一時停止しても World による画面キャプチャは停止しないため、ここで観察を一時停止または停止してください。',
  },
  ko: {
    standalone: 'World 화면 캡처', host: 'Coopanion 화면 캡처', unsupported: '이 플랫폼에서는 화면을 캡처할 수 없습니다.',
    choose: '디스플레이 선택', refresh: '디스플레이 새로 고침', empty: '디스플레이를 찾을 수 없습니다.',
    calibrationReady: '이 화면의 보정이 허용되었습니다. 아래의 원클릭 보정을 사용하세요.',
    grant: '이 화면 읽기 허용', consent: '허용하면 보정할 수 있습니다. 관찰을 별도로 시작해야 화면을 주기적으로 캡처하며, 이벤트 스크린샷을 Coo의 모델로 보낼 수 있습니다. 관찰을 일시 중지하거나 중지하거나 앱을 다시 시작하면 권한이 해제됩니다.',
    authorized: '이 화면 읽기가 허용되었습니다.',
    pauseCapture: 'Coo를 일시 중지해도 World 화면 캡처는 멈추지 않으므로, 여기서 관찰을 일시 중지하거나 중지하세요.',
  },
  de: {
    standalone: 'Bildschirmaufnahme durch die World', host: 'Bildschirmaufnahme durch Coopanion', unsupported: 'Die Bildschirmaufnahme ist auf dieser Plattform nicht verfügbar.',
    choose: 'Bildschirm auswählen', refresh: 'Bildschirme aktualisieren', empty: 'Keine Bildschirme gefunden.',
    calibrationReady: 'Dieser Bildschirm ist zur Kalibrierung freigegeben. Verwenden Sie unten die Ein-Klick-Kalibrierung.',
    grant: 'Zugriff auf diesen Bildschirm erlauben', consent: 'Erlauben Sie den Zugriff zum Kalibrieren. Starten Sie die Beobachtung separat für regelmäßige Aufnahmen und mögliche Ereignisbilder an Coos Modell. Pausieren oder beenden Sie die Beobachtung oder starten Sie die App neu, um den Zugriff zu widerrufen.',
    authorized: 'Der Zugriff auf diesen Bildschirm ist erlaubt.',
    pauseCapture: 'Coo zu pausieren stoppt die Bildschirmaufnahme durch die World nicht; pausieren oder beenden Sie die Beobachtung hier, um die Aufnahme zu stoppen.',
  },
  fr: {
    standalone: 'Capture par le World', host: 'Capture par Coopanion', unsupported: 'La capture d’écran est indisponible sur cette plateforme.',
    choose: 'Choisir un écran', refresh: 'Actualiser les écrans', empty: 'Aucun écran détecté.',
    calibrationReady: 'Cet écran est autorisé pour le calibrage. Utilisez le calibrage en un clic ci-dessous.',
    grant: 'Autoriser la lecture de cet écran', consent: 'Autorisez l’accès pour calibrer. Démarrez séparément l’observation pour les captures régulières et l’envoi éventuel d’images d’événements au modèle de Coo. Mettez en pause ou arrêtez l’observation, ou redémarrez l’application, pour retirer l’autorisation.',
    authorized: 'La lecture de cet écran est autorisée.',
    pauseCapture: 'Mettre Coo en pause n’arrête pas la capture du World ; mettez l’observation en pause ou arrêtez-la ici pour arrêter la capture.',
  },
  it: {
    standalone: 'Acquisizione tramite World', host: 'Acquisizione tramite Coopanion', unsupported: 'L’acquisizione dello schermo non è disponibile su questa piattaforma.',
    choose: 'Seleziona uno schermo', refresh: 'Aggiorna gli schermi', empty: 'Nessuno schermo rilevato.',
    calibrationReady: 'Questo schermo è autorizzato per la calibrazione. Usa la calibrazione con un clic qui sotto.',
    grant: 'Consenti la lettura di questo schermo', consent: 'Consenti l’accesso per calibrare. Avvia separatamente l’osservazione per le acquisizioni periodiche e l’eventuale invio delle immagini degli eventi al modello di Coo. Metti in pausa o interrompi l’osservazione oppure riavvia l’app per revocare l’accesso.',
    authorized: 'La lettura di questo schermo è autorizzata.',
    pauseCapture: 'Mettere Coo in pausa non interrompe l’acquisizione del World; metti in pausa o interrompi qui l’osservazione per fermare l’acquisizione.',
  },
  'es-419': {
    standalone: 'Captura del World', host: 'Captura de Coopanion', unsupported: 'La captura de pantalla no está disponible en esta plataforma.',
    choose: 'Seleccionar pantalla', refresh: 'Actualizar pantallas', empty: 'No se encontraron pantallas.',
    calibrationReady: 'Esta pantalla está autorizada para calibrar. Usa la calibración con un clic de abajo.',
    grant: 'Permitir la lectura de esta pantalla', consent: 'Permite el acceso para calibrar. Inicia la observación por separado para capturar periódicamente y posiblemente enviar imágenes de eventos al modelo de Coo. Pausa o detén la observación, o reinicia la aplicación, para revocar el acceso.',
    authorized: 'La lectura de esta pantalla está autorizada.',
    pauseCapture: 'Pausar a Coo no detiene la captura del World; pausa o detén la observación aquí para detener la captura.',
  },
  'pt-BR': {
    standalone: 'Captura pelo World', host: 'Captura pelo Coopanion', unsupported: 'A captura de tela está indisponível nesta plataforma.',
    choose: 'Selecionar tela', refresh: 'Atualizar telas', empty: 'Nenhuma tela encontrada.',
    calibrationReady: 'Esta tela está autorizada para calibração. Use a calibração com um clique abaixo.',
    grant: 'Permitir a leitura desta tela', consent: 'Permita o acesso para calibrar. Inicie a observação separadamente para capturas periódicas e possível envio de imagens de eventos ao modelo do Coo. Pause ou encerre a observação, ou reinicie o aplicativo, para revogar o acesso.',
    authorized: 'A leitura desta tela está autorizada.',
    pauseCapture: 'Pausar o Coo não interrompe a captura do World; pause ou encerre a observação aqui para parar a captura.',
  },
  ru: {
    standalone: 'Захват экрана через World', host: 'Захват экрана через Coopanion', unsupported: 'На этой платформе захват экрана недоступен.',
    choose: 'Выбрать монитор', refresh: 'Обновить список мониторов', empty: 'Мониторы не найдены.',
    calibrationReady: 'Этот экран разрешён для калибровки. Используйте калибровку одним нажатием ниже.',
    grant: 'Разрешить чтение этого экрана', consent: 'Разрешите доступ для калибровки. Отдельно запустите наблюдение для периодического захвата и возможной отправки снимков событий модели Coo. Чтобы отозвать доступ, приостановите или остановите наблюдение либо перезапустите приложение.',
    authorized: 'Чтение этого экрана разрешено.',
    pauseCapture: 'Пауза Coo не останавливает захват экрана через World; чтобы остановить захват, приостановите или остановите наблюдение здесь.',
  },
};

export function captureText(language: Language): typeof en { return TEXT[language]; }
