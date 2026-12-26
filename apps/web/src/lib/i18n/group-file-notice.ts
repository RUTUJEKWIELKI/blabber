import type { LanguagePreference } from "../preferences";

// Keep membership retirement distinct from a participant temporarily pausing file access.
// Invitation recipients may not be members yet; don't tell them to download private files.
type Words = readonly [beforeChange: string, beforeJoin: string, afterChange: string];
const notices = {
  en: [
    "Download important encrypted files before changing members or roles. Even people who stay may lose access to older files.",
    "If you join an encrypted group, its members may lose access to older files. Give them time to save important files first.",
    "Older encrypted files may no longer be available after the group changed. The text archive cannot restore them. Ask the sender to share a saved copy.",
  ],
  pl: [
    "Przed zmianą składu grupy lub ról pobierz ważne zaszyfrowane pliki. Nawet osoby, które zostaną w grupie, mogą stracić dostęp do starszych plików.",
    "Jeśli dołączysz do szyfrowanej grupy, jej uczestnicy mogą stracić dostęp do starszych plików. Daj im czas na zapisanie ważnych plików.",
    "Po zmianie w grupie starsze zaszyfrowane pliki mogą być niedostępne. Archiwum tekstowe ich nie przywróci. Poproś nadawcę o ponowne wysłanie zapisanej kopii.",
  ],
  de: [
    "Lade wichtige verschlüsselte Dateien herunter, bevor du Mitglieder oder Rollen änderst. Auch wer in der Gruppe bleibt, kann den Zugriff auf ältere Dateien verlieren.",
    "Wenn du einer verschlüsselten Gruppe beitrittst, können Mitglieder den Zugriff auf ältere Dateien verlieren. Gib ihnen vorher Zeit, wichtige Dateien zu sichern.",
    "Nach einer Gruppenänderung sind ältere verschlüsselte Dateien möglicherweise nicht mehr verfügbar. Das Textarchiv kann sie nicht wiederherstellen. Bitte die Person, die sie gesendet hat, um eine gespeicherte Kopie.",
  ],
  es: [
    "Descarga los archivos cifrados importantes antes de cambiar los miembros o sus roles. Incluso quienes sigan en el grupo pueden perder acceso a archivos anteriores.",
    "Si te unes a un grupo cifrado, sus miembros pueden perder acceso a archivos anteriores. Dales tiempo para guardar los importantes.",
    "Tras un cambio en el grupo, los archivos cifrados anteriores pueden dejar de estar disponibles. El archivo de texto no puede recuperarlos. Pide a quien los envió que comparta una copia guardada.",
  ],
  fr: [
    "Télécharge les fichiers chiffrés importants avant de modifier les membres ou leurs rôles. Même les personnes qui restent peuvent perdre l’accès aux anciens fichiers.",
    "Si tu rejoins un groupe chiffré, ses membres risquent de perdre l’accès aux anciens fichiers. Laisse-leur le temps de sauvegarder les fichiers importants.",
    "Après un changement dans le groupe, les anciens fichiers chiffrés peuvent être indisponibles. Les archives de texte ne peuvent pas les restaurer. Demande à la personne qui les a envoyés de partager une copie.",
  ],
  uk: [
    "Завантажте важливі зашифровані файли перед зміною складу групи чи ролей. Навіть ті, хто залишиться, можуть втратити доступ до старіших файлів.",
    "Коли ви приєднаєтеся до зашифрованої групи, її учасники можуть втратити доступ до старіших файлів. Дайте їм час заздалегідь зберегти важливі файли.",
    "Після змін у групі старіші зашифровані файли можуть бути недоступними. Текстовий архів їх не відновить. Попросіть відправника надіслати збережену копію.",
  ],
  it: [
    "Scarica i file cifrati importanti prima di cambiare membri o ruoli. Anche chi rimane nel gruppo potrebbe perdere l’accesso ai vecchi file.",
    "Se entri in un gruppo cifrato, i membri potrebbero perdere l’accesso ai vecchi file. Dai loro il tempo di salvare quelli importanti.",
    "Dopo una modifica al gruppo, i vecchi file cifrati potrebbero non essere più disponibili. L’archivio di testo non può ripristinarli. Chiedi al mittente di inviarne una copia salvata.",
  ],
  "pt-BR": [
    "Baixe os arquivos criptografados importantes antes de alterar os membros ou as funções. Até quem ficar no grupo pode perder o acesso aos arquivos antigos.",
    "Se você entrar em um grupo criptografado, os membros podem perder o acesso aos arquivos antigos. Dê tempo para que salvem os arquivos importantes.",
    "Após uma mudança no grupo, os arquivos criptografados antigos podem ficar indisponíveis. O arquivo de texto não pode restaurá-los. Peça a quem enviou para compartilhar uma cópia salva.",
  ],
  nl: [
    "Download belangrijke versleutelde bestanden voordat je leden of rollen wijzigt. Ook wie in de groep blijft, kan de toegang tot oudere bestanden verliezen.",
    "Als je lid wordt van een versleutelde groep, kunnen leden de toegang tot oudere bestanden verliezen. Geef ze eerst tijd om belangrijke bestanden op te slaan.",
    "Na een wijziging in de groep zijn oudere versleutelde bestanden mogelijk niet meer beschikbaar. Het tekstarchief kan ze niet herstellen. Vraag de afzender om een opgeslagen kopie.",
  ],
  cs: [
    "Před změnou členů nebo rolí stáhni důležité šifrované soubory. Přístup ke starším souborům mohou ztratit i lidé, kteří ve skupině zůstanou.",
    "Když se připojíš k šifrované skupině, její členové mohou ztratit přístup ke starším souborům. Dej jim čas uložit si ty důležité.",
    "Po změně ve skupině už starší šifrované soubory nemusí být dostupné. Z textového archivu je nelze obnovit. Požádej odesílatele o uloženou kopii.",
  ],
  sv: [
    "Ladda ner viktiga krypterade filer innan du ändrar medlemmar eller roller. Även de som stannar kvar kan förlora åtkomsten till äldre filer.",
    "Om du går med i en krypterad grupp kan medlemmarna förlora åtkomsten till äldre filer. Ge dem tid att spara viktiga filer först.",
    "Efter en ändring i gruppen kan äldre krypterade filer vara otillgängliga. Textarkivet kan inte återställa dem. Be avsändaren dela en sparad kopia.",
  ],
  tr: [
    "Üyeleri veya rolleri değiştirmeden önce önemli şifreli dosyaları indir. Grupta kalanlar bile eski dosyalara erişimini kaybedebilir.",
    "Şifreli bir gruba katıldığında üyeler eski dosyalara erişimini kaybedebilir. Önce önemli dosyalarını kaydetmeleri için onlara zaman ver.",
    "Gruptaki değişiklikten sonra eski şifreli dosyalara erişilemeyebilir. Metin arşivi bunları geri yükleyemez. Gönderenden kayıtlı bir kopyayı paylaşmasını iste.",
  ],
  ja: [
    "メンバーや役割を変更する前に、大切な暗号化ファイルをダウンロードしてください。グループに残る人も、以前のファイルを開けなくなる場合があります。",
    "暗号化されたグループに参加すると、現在のメンバーが以前のファイルを開けなくなる場合があります。大切なファイルを保存する時間を取ってもらってから参加してください。",
    "グループの変更後は、以前の暗号化ファイルを開けない場合があります。テキストのアーカイブからは復元できません。送信者に、保存済みのコピーをもう一度共有してもらってください。",
  ],
  ko: [
    "멤버나 역할을 변경하기 전에 중요한 암호화 파일을 다운로드하세요. 그룹에 남는 사람도 이전 파일을 열 수 없게 될 수 있습니다.",
    "암호화된 그룹에 가입하면 기존 멤버가 이전 파일에 접근하지 못할 수 있습니다. 먼저 중요한 파일을 저장할 시간을 주세요.",
    "그룹이 변경되면 이전 암호화 파일을 열 수 없을 수 있습니다. 텍스트 보관함에서는 복원할 수 없습니다. 보낸 사람에게 저장한 사본을 다시 공유해 달라고 요청하세요.",
  ],
  id: [
    "Unduh berkas terenkripsi yang penting sebelum mengubah anggota atau peran. Anggota yang tetap di grup pun bisa kehilangan akses ke berkas lama.",
    "Jika kamu bergabung dengan grup terenkripsi, anggotanya bisa kehilangan akses ke berkas lama. Beri mereka waktu untuk menyimpan berkas penting terlebih dahulu.",
    "Setelah ada perubahan di grup, berkas terenkripsi lama mungkin tidak tersedia lagi. Arsip teks tidak dapat memulihkannya. Minta pengirim membagikan salinan yang tersimpan.",
  ],
  vi: [
    "Hãy tải các tệp mã hóa quan trọng xuống trước khi thay đổi thành viên hoặc vai trò. Ngay cả người ở lại cũng có thể mất quyền truy cập tệp cũ.",
    "Nếu bạn tham gia nhóm mã hóa, các thành viên có thể mất quyền truy cập tệp cũ. Hãy cho họ thời gian lưu các tệp quan trọng trước.",
    "Sau khi nhóm thay đổi, các tệp mã hóa cũ có thể không còn truy cập được. Kho lưu trữ văn bản không thể khôi phục chúng. Hãy nhờ người gửi chia sẻ lại bản sao đã lưu.",
  ],
  th: [
    "ดาวน์โหลดไฟล์เข้ารหัสที่สำคัญก่อนเปลี่ยนสมาชิกหรือบทบาท แม้แต่คนที่ยังอยู่ในกลุ่มก็อาจเข้าถึงไฟล์เก่าไม่ได้",
    "หากคุณเข้าร่วมกลุ่มที่เข้ารหัส สมาชิกเดิมอาจเข้าถึงไฟล์เก่าไม่ได้ ให้เวลาพวกเขาบันทึกไฟล์สำคัญก่อน",
    "หลังจากมีการเปลี่ยนแปลงในกลุ่ม ไฟล์เข้ารหัสเก่าอาจไม่พร้อมใช้งานอีก คลังข้อความกู้คืนไฟล์เหล่านี้ไม่ได้ โปรดขอให้ผู้ส่งแชร์สำเนาที่บันทึกไว้อีกครั้ง",
  ],
  hi: [
    "सदस्य या भूमिकाएँ बदलने से पहले ज़रूरी एन्क्रिप्टेड फ़ाइलें डाउनलोड करें। समूह में बने रहने वाले लोग भी पुरानी फ़ाइलें नहीं खोल पाएँगे, ऐसा हो सकता है।",
    "अगर आप किसी एन्क्रिप्टेड समूह में शामिल होते हैं, तो उसके सदस्य पुरानी फ़ाइलों तक पहुँच खो सकते हैं। उन्हें पहले ज़रूरी फ़ाइलें सहेजने का समय दें।",
    "समूह में बदलाव के बाद पुरानी एन्क्रिप्टेड फ़ाइलें उपलब्ध न रहें, ऐसा हो सकता है। टेक्स्ट संग्रह से वे बहाल नहीं हो सकतीं। भेजने वाले से सहेजी हुई कॉपी दोबारा साझा करने को कहें।",
  ],
  ro: [
    "Descarcă fișierele criptate importante înainte de a schimba membrii sau rolurile. Chiar și cei care rămân pot pierde accesul la fișierele vechi.",
    "Dacă te alături unui grup criptat, membrii pot pierde accesul la fișierele vechi. Lasă-le timp să salveze fișierele importante.",
    "După o schimbare în grup, fișierele criptate vechi pot deveni indisponibile. Arhiva de text nu le poate restaura. Cere-i expeditorului să trimită din nou o copie salvată.",
  ],
  el: [
    "Κατέβασε τα σημαντικά κρυπτογραφημένα αρχεία πριν αλλάξεις μέλη ή ρόλους. Ακόμη και όσοι παραμείνουν μπορεί να χάσουν την πρόσβαση σε παλιότερα αρχεία.",
    "Αν μπεις σε κρυπτογραφημένη ομάδα, τα μέλη της μπορεί να χάσουν την πρόσβαση σε παλιότερα αρχεία. Δώσε τους χρόνο να αποθηκεύσουν πρώτα τα σημαντικά αρχεία.",
    "Μετά από αλλαγή στην ομάδα, παλιότερα κρυπτογραφημένα αρχεία μπορεί να μην είναι διαθέσιμα. Το αρχείο κειμένου δεν μπορεί να τα επαναφέρει. Ζήτησε από τον αποστολέα να στείλει ξανά ένα αποθηκευμένο αντίγραφο.",
  ],
  hu: [
    "A tagok vagy szerepkörök módosítása előtt töltsd le a fontos titkosított fájlokat. A csoportban maradók is elveszíthetik a hozzáférést a régebbi fájlokhoz.",
    "Ha csatlakozol egy titkosított csoporthoz, a tagok elveszíthetik a hozzáférést a régebbi fájlokhoz. Előbb adj nekik időt a fontos fájlok mentésére.",
    "A csoport változása után a régebbi titkosított fájlok elérhetetlenné válhatnak. A szöveges archívumból nem állíthatók vissza. Kérd meg a küldőt, hogy osszon meg egy mentett példányt.",
  ],
  da: [
    "Download vigtige krypterede filer, før du ændrer medlemmer eller roller. Selv dem, der bliver i gruppen, kan miste adgangen til ældre filer.",
    "Hvis du tilmelder dig en krypteret gruppe, kan medlemmerne miste adgangen til ældre filer. Giv dem tid til at gemme vigtige filer først.",
    "Efter en ændring i gruppen er ældre krypterede filer muligvis ikke længere tilgængelige. Tekstarkivet kan ikke gendanne dem. Bed afsenderen om at dele en gemt kopi.",
  ],
  fi: [
    "Lataa tärkeät salatut tiedostot ennen kuin muutat ryhmän jäseniä tai rooleja. Myös ryhmään jäävät voivat menettää pääsyn aiempiin tiedostoihin.",
    "Jos liityt salattuun ryhmään, sen jäsenet voivat menettää pääsyn aiempiin tiedostoihin. Anna heille ensin aikaa tallentaa tärkeät tiedostot.",
    "Ryhmän muutoksen jälkeen aiempia salattuja tiedostoja ei ehkä voi enää ladata. Tekstiarkistosta niitä ei voi palauttaa. Pyydä lähettäjää jakamaan tallennettu kopio.",
  ],
  nb: [
    "Last ned viktige krypterte filer før du endrer medlemmer eller roller. Også de som blir i gruppen, kan miste tilgangen til eldre filer.",
    "Hvis du blir med i en kryptert gruppe, kan medlemmene miste tilgangen til eldre filer. Gi dem tid til å lagre viktige filer først.",
    "Etter en endring i gruppen kan eldre krypterte filer være utilgjengelige. Tekstarkivet kan ikke gjenopprette dem. Be avsenderen dele en lagret kopi.",
  ],
  "zh-Hans": [
    "更改成员或角色前，请先下载重要的加密文件。即使留在群里的成员也可能无法再访问旧文件。",
    "你加入加密群组后，现有成员可能无法再访问旧文件。请先留出时间，让他们保存重要文件。",
    "群组变更后，旧的加密文件可能无法再访问。文字存档无法恢复这些文件。请让发送者重新分享已保存的副本。",
  ],
  "zh-Hant": [
    "變更成員或角色前，請先下載重要的加密檔案。即使留在群組的成員也可能無法再存取舊檔案。",
    "你加入加密群組後，現有成員可能無法再存取舊檔案。請先給他們時間儲存重要檔案。",
    "群組變更後，舊的加密檔案可能無法再存取。文字封存無法還原這些檔案。請傳送者重新分享已儲存的副本。",
  ],
} as const satisfies Record<LanguagePreference, Words>;

export function groupFileNotice(language: LanguagePreference) {
  const [beforeChange, beforeJoin, afterChange] = notices[language];
  return { beforeChange, beforeJoin, afterChange };
}

// The invitation list is deliberately a minimal, recipient-scoped summary. Its
// public transport discriminator suffices; never fetch a roster to render a notice.
export function groupCanRetireEncryptedFiles(group: {
  type: string;
  transport?: string;
  isPublic?: boolean;
  nativePolicyConverted?: boolean;
}): boolean {
  return group.type === "group" && group.isPublic !== true && (
    group.transport === "native" || group.transport === "native-required" ||
    (group.transport === "native-policy-required" && group.nativePolicyConverted === true)
  );
}
