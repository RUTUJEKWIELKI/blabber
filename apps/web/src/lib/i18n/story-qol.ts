import type { LanguagePreference } from "../preferences";

type Copy = readonly [moveHint: string, layerLimit: string, finishLayer: string, center: string, layerNumber: string, undoLayer: string];

const copy = {
  en: ["Drag a layer, or select it and use the arrow keys.", "You have 30 layers. Remove one to add another.", "Complete this layer before publishing.", "Center layer", "Layer {count}", "Undo last layer change"],
  pl: ["Przeciągnij warstwę lub zaznacz ją i użyj strzałek.", "Masz 30 warstw. Usuń jedną, aby dodać następną.", "Uzupełnij tę warstwę przed publikacją.", "Wyśrodkuj warstwę", "Warstwa {count}", "Cofnij ostatnią zmianę warstwy"],
  de: ["Ziehe eine Ebene oder wähle sie aus und nutze die Pfeiltasten.", "Du hast 30 Ebenen. Entferne eine, um eine weitere hinzuzufügen.", "Vervollständige diese Ebene vor dem Veröffentlichen.", "Ebene zentrieren", "Ebene {count}", "Letzte Ebenenänderung rückgängig machen"],
  es: ["Arrastra una capa o selecciónala y usa las teclas de flecha.", "Tienes 30 capas. Elimina una para añadir otra.", "Completa esta capa antes de publicar.", "Centrar capa", "Capa {count}", "Deshacer el último cambio de capa"],
  fr: ["Faites glisser un calque ou sélectionnez-le et utilisez les flèches du clavier.", "Vous avez 30 calques. Supprimez-en un pour en ajouter un autre.", "Complétez ce calque avant de publier.", "Centrer le calque", "Calque {count}", "Annuler la dernière modification du calque"],
  uk: ["Перетягніть шар або виберіть його й скористайтеся клавішами зі стрілками.", "У вас 30 шарів. Видаліть один, щоб додати інший.", "Заповніть цей шар перед публікацією.", "Вирівняти шар по центру", "Шар {count}", "Скасувати останню зміну шару"],
  it: ["Trascina un livello oppure selezionalo e usa i tasti freccia.", "Hai 30 livelli. Rimuovine uno per aggiungerne un altro.", "Completa questo livello prima di pubblicare.", "Centra livello", "Livello {count}", "Annulla l’ultima modifica al livello"],
  "pt-BR": ["Arraste uma camada ou selecione-a e use as teclas de seta.", "Você tem 30 camadas. Remova uma para adicionar outra.", "Complete esta camada antes de publicar.", "Centralizar camada", "Camada {count}", "Desfazer a última alteração na camada"],
  nl: ["Versleep een laag of selecteer die en gebruik de pijltjestoetsen.", "Je hebt 30 lagen. Verwijder er één om een nieuwe toe te voegen.", "Maak deze laag af voordat je publiceert.", "Laag centreren", "Laag {count}", "Laatste wijziging aan laag ongedaan maken"],
  cs: ["Přetáhni vrstvu nebo ji vyber a použij šipky na klávesnici.", "Máš 30 vrstev. Odeber jednu, abys mohl přidat další.", "Před zveřejněním dokonči tuto vrstvu.", "Vycentrovat vrstvu", "Vrstva {count}", "Vrátit poslední změnu vrstvy"],
  sv: ["Dra i ett lager eller markera det och använd piltangenterna.", "Du har 30 lager. Ta bort ett för att lägga till ett nytt.", "Gör klart lagret innan du publicerar.", "Centrera lagret", "Lager {count}", "Ångra den senaste lagerändringen"],
  tr: ["Bir katmanı sürükle veya seçip ok tuşlarını kullan.", "30 katmanın var. Yeni bir katman eklemek için birini kaldır.", "Paylaşmadan önce bu katmanı tamamla.", "Katmanı ortala", "Katman {count}", "Son katman değişikliğini geri al"],
  ja: ["レイヤーをドラッグするか、選択して矢印キーで移動します。", "レイヤーは30個あります。追加するには1個削除してください。", "このレイヤーを完成させてから公開してください。", "レイヤーを中央に配置", "レイヤー {count}", "直前のレイヤー編集を取り消す"],
  ko: ["레이어를 끌거나 선택한 뒤 방향 키로 이동하세요.", "레이어가 30개 있습니다. 하나를 삭제하면 새 레이어를 추가할 수 있어요.", "게시하기 전에 이 레이어를 완성하세요.", "레이어 가운데 맞춤", "레이어 {count}", "마지막 레이어 변경 취소"],
  id: ["Seret lapisan, atau pilih lalu gunakan tombol panah.", "Ada 30 lapisan. Hapus satu untuk menambahkan yang baru.", "Lengkapi lapisan ini sebelum menerbitkan.", "Pusatkan lapisan", "Lapisan {count}", "Urungkan perubahan lapisan terakhir"],
  vi: ["Kéo lớp hoặc chọn lớp rồi dùng các phím mũi tên.", "Bạn có 30 lớp. Hãy xóa một lớp để thêm lớp mới.", "Hoàn thiện lớp này trước khi đăng.", "Căn giữa lớp", "Lớp {count}", "Hoàn tác thay đổi lớp gần nhất"],
  th: ["ลากเลเยอร์ หรือเลือกแล้วใช้ปุ่มลูกศร", "มี 30 เลเยอร์แล้ว ลบหนึ่งเลเยอร์ก่อนเพิ่มใหม่", "ทำเลเยอร์นี้ให้เสร็จก่อนเผยแพร่", "จัดเลเยอร์ให้อยู่กึ่งกลาง", "เลเยอร์ {count}", "เลิกทำการเปลี่ยนเลเยอร์ล่าสุด"],
  hi: ["लेयर को खींचें, या उसे चुनकर ऐरो कुंजियों का इस्तेमाल करें।", "आपके पास 30 लेयर हैं। नई लेयर जोड़ने के लिए एक हटाएँ।", "प्रकाशित करने से पहले यह लेयर पूरी करें।", "लेयर बीच में रखें", "लेयर {count}", "लेयर में पिछला बदलाव वापस लें"],
  ro: ["Trage un strat sau selectează-l și folosește tastele săgeată.", "Ai 30 de straturi. Elimină unul pentru a adăuga altul.", "Completează acest strat înainte de publicare.", "Centrează stratul", "Stratul {count}", "Anulează ultima modificare a stratului"],
  el: ["Σύρε ένα επίπεδο ή επίλεξέ το και χρησιμοποίησε τα πλήκτρα βέλους.", "Έχεις 30 επίπεδα. Αφαίρεσε ένα για να προσθέσεις άλλο.", "Ολοκλήρωσε αυτό το επίπεδο πριν από τη δημοσίευση.", "Κεντράρισμα επιπέδου", "Επίπεδο {count}", "Αναίρεση τελευταίας αλλαγής επιπέδου"],
  hu: ["Húzd a réteget, vagy jelöld ki, majd használd a nyílbillentyűket.", "30 réteged van. Új réteg hozzáadásához távolíts el egyet.", "Közzététel előtt egészítsd ki ezt a réteget.", "Réteg középre igazítása", "{count}. réteg", "Utolsó rétegmódosítás visszavonása"],
  da: ["Træk et lag, eller vælg det og brug piletasterne.", "Du har 30 lag. Fjern ét for at tilføje et nyt.", "Gør dette lag færdigt, før du udgiver.", "Centrér lag", "Lag {count}", "Fortryd seneste lagændring"],
  fi: ["Vedä tasoa tai valitse se ja käytä nuolinäppäimiä.", "Sinulla on 30 tasoa. Poista yksi, jotta voit lisätä uuden.", "Viimeistele tämä taso ennen julkaisua.", "Keskitä taso", "Taso {count}", "Kumoa viimeisin tason muutos"],
  nb: ["Dra et lag, eller velg det og bruk piltastene.", "Du har 30 lag. Fjern ett for å legge til et nytt.", "Fullfør laget før du publiserer.", "Sentrer laget", "Lag {count}", "Angre siste lagendring"],
  "zh-Hans": ["拖动图层，或选中后用方向键移动。", "已有 30 个图层。请先移除一个，再添加新图层。", "请先完成此图层，再发布。", "图层居中", "图层 {count}", "撤销上次图层更改"],
  "zh-Hant": ["拖曳圖層，或選取後用方向鍵移動。", "已有 30 個圖層。請先移除一個，再新增圖層。", "請先完成此圖層，再發佈。", "圖層置中", "圖層 {count}", "復原上一次圖層變更"],
} satisfies Record<LanguagePreference, Copy>;

export function storyQolCopy(language: LanguagePreference) {
  const [moveHint, layerLimit, finishLayer, center, layerLabel, undoLayer] = copy[language];
  return {
    moveHint, layerLimit, finishLayer, center, undoLayer,
    layerNumber: (count: number) => layerLabel.replace("{count}", new Intl.NumberFormat(language).format(count)),
  };
}
