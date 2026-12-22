import { translate } from "./index";
import type { LanguagePreference } from "../preferences";

// [Delete action, consequence, typed confirmation, success, failure]
type Copy = readonly [string, string, string, string, string];
const copy = {
  en: ["Delete Space", "This permanently removes the Space, including its description, rules, and pinned discussion. Linked groups, channels, and messages stay intact.", "Type the Space name to confirm.", "Space deleted.", "Could not delete the Space. Try again."],
  pl: ["Usuń przestrzeń", "Przestrzeń zostanie usunięta na stałe wraz z opisem, zasadami i przypiętą dyskusją. Powiązane grupy, kanały i wiadomości pozostaną bez zmian.", "Wpisz nazwę przestrzeni, aby potwierdzić.", "Przestrzeń usunięta.", "Nie udało się usunąć przestrzeni. Spróbuj ponownie."],
  de: ["Space löschen", "Der Space wird dauerhaft gelöscht, einschließlich Beschreibung, Regeln und angehefteter Diskussion. Verknüpfte Gruppen, Kanäle und Nachrichten bleiben erhalten.", "Gib zur Bestätigung den Namen des Space ein.", "Space gelöscht.", "Der Space konnte nicht gelöscht werden. Versuche es erneut."],
  es: ["Eliminar espacio", "El espacio se eliminará de forma permanente, junto con su descripción, normas y discusión fijada. Los grupos, canales y mensajes vinculados se conservarán.", "Escribe el nombre del espacio para confirmar.", "Espacio eliminado.", "No se pudo eliminar el espacio. Inténtalo de nuevo."],
  fr: ["Supprimer l’espace", "L’espace sera supprimé définitivement, ainsi que sa description, ses règles et sa discussion épinglée. Les groupes, canaux et messages liés seront conservés.", "Saisissez le nom de l’espace pour confirmer.", "Espace supprimé.", "Impossible de supprimer l’espace. Réessayez."],
  uk: ["Видалити простір", "Простір буде видалено назавжди разом з описом, правилами та закріпленою дискусією. Пов’язані групи, канали й повідомлення залишаться.", "Введіть назву простору для підтвердження.", "Простір видалено.", "Не вдалося видалити простір. Спробуйте ще раз."],
  it: ["Elimina spazio", "Lo spazio verrà eliminato definitivamente, insieme a descrizione, regole e discussione fissata. I gruppi, i canali e i messaggi collegati saranno conservati.", "Digita il nome dello spazio per confermare.", "Spazio eliminato.", "Impossibile eliminare lo spazio. Riprova."],
  "pt-BR": ["Excluir espaço", "O espaço será excluído permanentemente, incluindo descrição, regras e discussão fixada. Os grupos, canais e mensagens vinculados serão mantidos.", "Digite o nome do espaço para confirmar.", "Espaço excluído.", "Não foi possível excluir o espaço. Tente novamente."],
  nl: ["Ruimte verwijderen", "Dit verwijdert de ruimte definitief, inclusief beschrijving, regels en vastgezette discussie. Gekoppelde groepen, kanalen en berichten blijven behouden.", "Typ de naam van de ruimte om te bevestigen.", "Ruimte verwijderd.", "De ruimte kon niet worden verwijderd. Probeer het opnieuw."],
  cs: ["Smazat prostor", "Prostor bude trvale smazán včetně popisu, pravidel a připnuté diskuse. Propojené skupiny, kanály a zprávy zůstanou zachovány.", "Potvrď zadáním názvu prostoru.", "Prostor byl smazán.", "Prostor se nepodařilo smazat. Zkus to znovu."],
  sv: ["Ta bort utrymmet", "Utrymmet tas bort permanent, inklusive beskrivning, regler och fäst diskussion. Länkade grupper, kanaler och meddelanden finns kvar.", "Skriv utrymmets namn för att bekräfta.", "Utrymmet har tagits bort.", "Det gick inte att ta bort utrymmet. Försök igen."],
  tr: ["Alanı sil", "Alan; açıklaması, kuralları ve sabitlenen tartışmasıyla birlikte kalıcı olarak silinir. Bağlı gruplar, kanallar ve mesajlar korunur.", "Onaylamak için alanın adını yaz.", "Alan silindi.", "Alan silinemedi. Tekrar dene."],
  ja: ["スペースを削除", "スペースは、説明、ルール、固定されたディスカッションとともに完全に削除されます。関連するグループ、チャンネル、メッセージは残ります。", "確認のため、スペース名を入力してください。", "スペースを削除しました。", "スペースを削除できませんでした。もう一度お試しください。"],
  ko: ["스페이스 삭제", "스페이스가 설명, 규칙, 고정된 토론과 함께 영구 삭제됩니다. 연결된 그룹, 채널, 메시지는 유지됩니다.", "확인하려면 스페이스 이름을 입력하세요.", "스페이스를 삭제했습니다.", "스페이스를 삭제하지 못했습니다. 다시 시도하세요."],
  id: ["Hapus ruang", "Ruang akan dihapus permanen, termasuk deskripsi, aturan, dan diskusi yang disematkan. Grup, kanal, dan pesan yang terkait tetap ada.", "Ketik nama ruang untuk mengonfirmasi.", "Ruang dihapus.", "Ruang tidak dapat dihapus. Coba lagi."],
  vi: ["Xóa không gian", "Không gian sẽ bị xóa vĩnh viễn, bao gồm mô tả, quy tắc và thảo luận đã ghim. Các nhóm, kênh và tin nhắn liên kết vẫn được giữ lại.", "Nhập tên không gian để xác nhận.", "Đã xóa không gian.", "Không thể xóa không gian. Hãy thử lại."],
  th: ["ลบพื้นที่", "พื้นที่นี้จะถูกลบถาวร รวมถึงคำอธิบาย กฎ และการสนทนาที่ปักหมุด กลุ่ม ช่อง และข้อความที่เชื่อมโยงจะยังอยู่", "พิมพ์ชื่อพื้นที่เพื่อยืนยัน", "ลบพื้นที่แล้ว", "ลบพื้นที่ไม่สำเร็จ ลองอีกครั้ง"],
  hi: ["स्पेस मिटाएँ", "स्पेस हमेशा के लिए मिट जाएगा, साथ में उसका विवरण, नियम और पिन की गई चर्चा भी। उससे जुड़े ग्रुप, चैनल और संदेश बने रहेंगे।", "पुष्टि के लिए स्पेस का नाम लिखें।", "स्पेस मिटा दिया गया।", "स्पेस नहीं मिटा सके। फिर कोशिश करें।"],
  ro: ["Șterge spațiul", "Spațiul va fi șters definitiv, împreună cu descrierea, regulile și discuția fixată. Grupurile, canalele și mesajele asociate vor rămâne.", "Scrie numele spațiului pentru a confirma.", "Spațiul a fost șters.", "Spațiul nu a putut fi șters. Încearcă din nou."],
  el: ["Διαγραφή χώρου", "Ο χώρος θα διαγραφεί οριστικά, μαζί με την περιγραφή, τους κανόνες και την καρφιτσωμένη συζήτηση. Οι συνδεδεμένες ομάδες, τα κανάλια και τα μηνύματα θα διατηρηθούν.", "Πληκτρολόγησε το όνομα του χώρου για επιβεβαίωση.", "Ο χώρος διαγράφηκε.", "Ο χώρος δεν διαγράφηκε. Δοκίμασε ξανά."],
  hu: ["Tér törlése", "A tér végleg törlődik, a leírásával, szabályaival és rögzített beszélgetésével együtt. A hozzá kapcsolt csoportok, csatornák és üzenetek megmaradnak.", "A megerősítéshez írd be a tér nevét.", "A tér törölve.", "Nem sikerült törölni a teret. Próbáld újra."],
  da: ["Slet rum", "Rummet slettes permanent, inklusive beskrivelse, regler og fastgjort diskussion. Tilknyttede grupper, kanaler og beskeder bevares.", "Skriv rummets navn for at bekræfte.", "Rummet er slettet.", "Rummet kunne ikke slettes. Prøv igen."],
  fi: ["Poista tila", "Tila poistetaan pysyvästi, mukaan lukien kuvaus, säännöt ja kiinnitetty keskustelu. Siihen liitetyt ryhmät, kanavat ja viestit säilyvät.", "Vahvista kirjoittamalla tilan nimi.", "Tila poistettu.", "Tilaa ei voitu poistaa. Yritä uudelleen."],
  nb: ["Slett rommet", "Rommet slettes permanent, inkludert beskrivelse, regler og festet diskusjon. Tilknyttede grupper, kanaler og meldinger beholdes.", "Skriv inn rommets navn for å bekrefte.", "Rommet er slettet.", "Kunne ikke slette rommet. Prøv igjen."],
  "zh-Hans": ["删除空间", "此空间将被永久删除，包括其描述、规则和置顶讨论。关联的群组、频道和消息会保留。", "输入空间名称以确认。", "空间已删除。", "无法删除空间，请重试。"],
  "zh-Hant": ["刪除空間", "此空間將永久刪除，包括其描述、規則和置頂討論。相關的群組、頻道和訊息會保留。", "輸入空間名稱以確認。", "空間已刪除。", "無法刪除空間，請再試一次。"],
} satisfies Record<LanguagePreference, Copy>;

const deleting = {
  "en": "Deleting…",
  "pl": "Usuwanie…",
  "de": "Wird gelöscht…",
  "es": "Eliminando…",
  "fr": "Suppression…",
  "uk": "Видалення…",
  "it": "Eliminazione…",
  "pt-BR": "Excluindo…",
  "nl": "Verwijderen…",
  "cs": "Mazání…",
  "sv": "Tar bort…",
  "tr": "Siliniyor…",
  "ja": "削除中…",
  "ko": "삭제 중…",
  "id": "Menghapus…",
  "vi": "Đang xóa…",
  "th": "กำลังลบ…",
  "hi": "मिटाया जा रहा है…",
  "ro": "Se șterge…",
  "el": "Διαγραφή…",
  "hu": "Törlés…",
  "da": "Sletter…",
  "fi": "Poistetaan…",
  "nb": "Sletter…",
  "zh-Hans": "正在删除…",
  "zh-Hant": "正在刪除…"
} satisfies Record<LanguagePreference, string>;

export function spaceDeletionCopy(language: LanguagePreference) {
  const [action, body, confirmLabel, success, failure] = copy[language];
  return {
    trigger: action, title: action, body, confirmLabel, confirmAction: action,
    pending: deleting[language], cancel: translate(language, "common.cancel"),
    success, failure,
  };
}
