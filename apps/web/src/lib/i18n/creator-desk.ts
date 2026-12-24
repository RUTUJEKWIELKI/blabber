import type { LanguagePreference } from "../preferences";

type Labels = readonly [outline: string, dailyFigures: string, player: string, playback: string, postReference: string];
const labels = {
  en: ["Draft outline", "Daily figures", "Video player", "Playback settings", "Post link or ID"],
  pl: ["Konspekt szkicu", "Dane dzienne", "Odtwarzacz wideo", "Ustawienia odtwarzania", "Link lub ID wpisu"],
  de: ["Entwurfsgliederung", "Tageswerte", "Videoplayer", "Wiedergabeeinstellungen", "Beitragslink oder ID"],
  es: ["Esquema del borrador", "Datos diarios", "Reproductor de vídeo", "Ajustes de reproducción", "Enlace o ID de la publicación"],
  fr: ["Plan du brouillon", "Chiffres quotidiens", "Lecteur vidéo", "Réglages de lecture", "Lien ou identifiant de publication"],
  uk: ["План чернетки", "Щоденні показники", "Відеопрогравач", "Параметри відтворення", "Посилання або ID допису"],
  it: ["Struttura della bozza", "Dati giornalieri", "Lettore video", "Impostazioni di riproduzione", "Link o ID del post"],
  "pt-BR": ["Estrutura do rascunho", "Dados diários", "Reprodutor de vídeo", "Configurações de reprodução", "Link ou ID da publicação"],
  nl: ["Conceptindeling", "Dagcijfers", "Videospeler", "Afspeelinstellingen", "Berichtlink of ID"],
  cs: ["Osnova konceptu", "Denní údaje", "Přehrávač videa", "Nastavení přehrávání", "Odkaz nebo ID příspěvku"],
  sv: ["Utkastets disposition", "Dagliga siffror", "Videospelare", "Uppspelningsinställningar", "Inläggslänk eller ID"],
  tr: ["Taslak ana hatları", "Günlük veriler", "Video oynatıcı", "Oynatma ayarları", "Gönderi bağlantısı veya kimliği"],
  ja: ["下書きの構成", "日別の数値", "動画プレーヤー", "再生設定", "投稿リンクまたはID"],
  ko: ["초안 개요", "일별 수치", "동영상 플레이어", "재생 설정", "게시물 링크 또는 ID"],
  id: ["Kerangka draf", "Angka harian", "Pemutar video", "Pengaturan pemutaran", "Tautan atau ID postingan"],
  vi: ["Dàn ý bản nháp", "Số liệu hằng ngày", "Trình phát video", "Cài đặt phát", "Liên kết hoặc ID bài viết"],
  hu: ["A piszkozat vázlata", "Napi adatok", "Videólejátszó", "Lejátszási beállítások", "Bejegyzés hivatkozása vagy azonosítója"],
  da: ["Kladdens disposition", "Daglige tal", "Videoafspiller", "Afspilningsindstillinger", "Opslagslink eller id"],
  fi: ["Luonnoksen jäsennys", "Päivittäiset luvut", "Videosoitin", "Toistoasetukset", "Julkaisun linkki tai tunniste"],
  nb: ["Utkastets disposisjon", "Daglige tall", "Videoavspiller", "Avspillingsinnstillinger", "Innleggslenke eller ID"],
  ro: ["Structura ciornei", "Date zilnice", "Player video", "Setări de redare", "Linkul sau ID-ul postării"],
  el: ["Περίγραμμα προσχεδίου", "Ημερήσια στοιχεία", "Πρόγραμμα αναπαραγωγής βίντεο", "Ρυθμίσεις αναπαραγωγής", "Σύνδεσμος ή ID ανάρτησης"],
  th: ["โครงร่างฉบับร่าง", "ตัวเลขรายวัน", "เครื่องเล่นวิดีโอ", "การตั้งค่าการเล่น", "ลิงก์หรือรหัสโพสต์"],
  hi: ["ड्राफ़्ट की रूपरेखा", "दैनिक आँकड़े", "वीडियो प्लेयर", "प्लेबैक सेटिंग", "पोस्ट का लिंक या आईडी"],
  "zh-Hans": ["草稿大纲", "每日数据", "视频播放器", "播放设置", "帖子链接或 ID"],
  "zh-Hant": ["草稿大綱", "每日數據", "影片播放器", "播放設定", "貼文連結或 ID"],
} satisfies Record<LanguagePreference, Labels>;

export function creatorDeskCopy(language: LanguagePreference) {
  const [outline, dailyFigures, player, playback, postReference] = labels[language];
  return { outline, dailyFigures, player, playback, postReference };
}

const preview = {
  en: ["Local file preview", "Preview a photo or video before you share it. This file stays on your device."],
  pl: ["Podgląd pliku z urządzenia", "Obejrzyj zdjęcie lub film przed udostępnieniem. Plik nie opuszcza urządzenia."],
  de: ["Lokale Dateivorschau", "Sieh dir Fotos und Videos vor dem Teilen an. Die Datei bleibt auf deinem Gerät."],
  es: ["Vista previa de archivo local", "Revisa una foto o un vídeo antes de compartirlo. El archivo permanece en tu dispositivo."],
  fr: ["Aperçu d’un fichier local", "Prévisualisez une photo ou une vidéo avant de la partager. Le fichier reste sur votre appareil."],
  uk: ["Перегляд локального файлу", "Перегляньте фото або відео, перш ніж ділитися. Файл залишається на вашому пристрої."],
  it: ["Anteprima di un file locale", "Controlla una foto o un video prima di condividerlo. Il file rimane sul dispositivo."],
  "pt-BR": ["Prévia de arquivo local", "Confira uma foto ou um vídeo antes de compartilhar. O arquivo fica no seu dispositivo."],
  nl: ["Lokaal bestandsvoorbeeld", "Bekijk een foto of video voordat je deze deelt. Het bestand blijft op je apparaat."],
  cs: ["Náhled místního souboru", "Před sdílením si prohlédněte fotku nebo video. Soubor zůstane ve vašem zařízení."],
  sv: ["Förhandsvisa lokal fil", "Titta på en bild eller video innan du delar den. Filen stannar på din enhet."],
  tr: ["Yerel dosya önizlemesi", "Paylaşmadan önce fotoğrafı veya videoyu incele. Dosya cihazında kalır."],
  ja: ["ローカルファイルのプレビュー", "共有前に写真や動画を確認できます。ファイルは端末の外に送信されません。"],
  ko: ["로컬 파일 미리보기", "공유하기 전에 사진이나 동영상을 확인하세요. 파일은 기기에만 보관됩니다."],
  id: ["Pratinjau berkas lokal", "Periksa foto atau video sebelum membagikannya. Berkas tetap di perangkat Anda."],
  vi: ["Xem trước tệp trên máy", "Xem ảnh hoặc video trước khi chia sẻ. Tệp vẫn nằm trên thiết bị của bạn."],
  hu: ["Helyi fájl előnézete", "Nézd meg a képet vagy videót megosztás előtt. A fájl az eszközödön marad."],
  da: ["Forhåndsvis lokal fil", "Se et billede eller en video, før du deler. Filen bliver på din enhed."],
  fi: ["Paikallisen tiedoston esikatselu", "Katso kuva tai video ennen jakamista. Tiedosto pysyy laitteellasi."],
  nb: ["Forhåndsvis lokal fil", "Se på et bilde eller en video før du deler. Filen blir på enheten din."],
  ro: ["Previzualizare fișier local", "Vezi o fotografie sau un videoclip înainte să îl distribui. Fișierul rămâne pe dispozitiv."],
  el: ["Προεπισκόπηση τοπικού αρχείου", "Δείτε φωτογραφίες ή βίντεο πριν τα μοιραστείτε. Το αρχείο παραμένει στη συσκευή σας."],
  th: ["ดูตัวอย่างไฟล์ในเครื่อง", "ดูรูปภาพหรือวิดีโอก่อนแชร์ ไฟล์นี้จะอยู่ในอุปกรณ์ของคุณเท่านั้น"],
  hi: ["स्थानीय फ़ाइल का पूर्वावलोकन", "साझा करने से पहले फ़ोटो या वीडियो देखें। फ़ाइल आपके डिवाइस पर ही रहती है।"],
  "zh-Hans": ["本地文件预览", "分享前先预览照片或视频。文件不会离开你的设备。"],
  "zh-Hant": ["本機檔案預覽", "分享前先預覽相片或影片。檔案不會離開你的裝置。"],
} satisfies Record<LanguagePreference, readonly [string, string]>;

export const localFilePreviewCopy = (language: LanguagePreference) => preview[language];
