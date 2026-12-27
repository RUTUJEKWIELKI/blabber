import type { LanguagePreference } from "../preferences";
import { nativeAccountKeyCopy } from "./native-account-key";

type Words = readonly [
  summary: string,
  workingTitle: string,
  workingBody: string,
  lostTitle: string,
  lostBody: string,
];

// This is account/device enrollment help, not a promise of history backup.
const words = {
  en: [
    "What if I lose my key file?",
    "I can still use my usual browser",
    "Keep using it. Don’t clear its site data or reset your key. Look in Downloads or wherever you saved a private copy of the .txt file.",
    "I have no copy and no working browser",
    "Confirm your account again to start fresh and save a new key. This does not erase your contacts’ copies of messages.",
  ],
  pl: [
    "Co zrobić, jeśli zgubię plik z kluczem?",
    "Moja dotychczasowa przeglądarka nadal działa",
    "Możesz z niej dalej korzystać. Nie usuwaj danych witryny ani nie resetuj klucza. Sprawdź folder Pobrane i miejsce, gdzie przechowujesz prywatną kopię pliku .txt.",
    "Nie mam ani kopii, ani działającej przeglądarki",
    "Potwierdź ponownie swoje konto, aby zacząć od nowa i zapisać nowy klucz. Kopie wiadomości u Twoich rozmówców nie zostaną usunięte.",
  ],
  de: [
    "Was tun, wenn meine Schlüsseldatei fehlt?",
    "Mein bisheriger Browser funktioniert noch",
    "Nutze ihn weiter. Lösche weder die Websitedaten noch setze den Schlüssel zurück. Suche im Downloadordner oder dort, wo du eine private Kopie der .txt-Datei gespeichert hast.",
    "Ich habe weder eine Kopie noch einen funktionierenden Browser",
    "Bestätige dein Konto erneut, um neu anzufangen und einen neuen Schlüssel zu speichern. Die Nachrichtenkopien deiner Kontakte werden dabei nicht gelöscht.",
  ],
  es: [
    "¿Qué hago si pierdo el archivo de la clave?",
    "Mi navegador habitual sigue funcionando",
    "Puedes seguir usándolo. No borres los datos del sitio ni restablezcas la clave. Busca en Descargas o donde guardaste una copia privada del archivo .txt.",
    "No tengo ninguna copia ni un navegador que funcione",
    "Vuelve a confirmar tu cuenta para empezar de cero y guardar una clave nueva. No se borrarán las copias de los mensajes que tengan tus contactos.",
  ],
  fr: [
    "Que faire si je perds le fichier de ma clé ?",
    "Mon navigateur habituel fonctionne encore",
    "Continuez à l’utiliser. N’effacez pas les données du site et ne réinitialisez pas la clé. Cherchez dans Téléchargements ou à l’endroit où vous avez gardé une copie privée du fichier .txt.",
    "Je n’ai ni copie ni navigateur qui fonctionne",
    "Confirmez à nouveau votre compte pour repartir à zéro et enregistrer une nouvelle clé. Les copies des messages de vos contacts ne seront pas effacées.",
  ],
  uk: [
    "Що робити, якщо файл із ключем загублено?",
    "Мій звичний браузер досі працює",
    "Користуйтеся ним і далі. Не очищайте дані сайту й не скидайте ключ. Пошукайте в завантаженнях або там, де зберегли особисту копію файлу .txt.",
    "У мене немає ані копії, ані робочого браузера",
    "Щоб почати спочатку й зберегти новий ключ, знову підтвердьте обліковий запис. Копії повідомлень у співрозмовників не видаляються.",
  ],
  it: [
    "Cosa faccio se perdo il file della chiave?",
    "Il mio solito browser funziona ancora",
    "Continua a usarlo. Non cancellare i dati del sito e non reimpostare la chiave. Cerca in Download o dove hai conservato una copia privata del file .txt.",
    "Non ho una copia né un browser funzionante",
    "Conferma di nuovo il tuo account per ricominciare e salvare una nuova chiave. Le copie dei messaggi dei tuoi contatti non verranno cancellate.",
  ],
  "pt-BR": [
    "E se eu perder o arquivo da chave?",
    "Meu navegador de sempre ainda funciona",
    "Continue usando esse navegador. Não limpe os dados do site nem redefina a chave. Procure em Downloads ou onde guardou uma cópia privada do arquivo .txt.",
    "Não tenho uma cópia nem um navegador que funcione",
    "Confirme sua conta novamente para recomeçar e salvar uma nova chave. As cópias das mensagens dos seus contatos não serão apagadas.",
  ],
  nl: [
    "Wat als ik mijn sleutelbestand kwijt ben?",
    "Mijn vertrouwde browser werkt nog",
    "Blijf die gebruiken. Wis de sitegegevens niet en stel de sleutel niet opnieuw in. Kijk bij Downloads of op de plek waar je een privékopie van het .txt-bestand hebt bewaard.",
    "Ik heb geen kopie en geen werkende browser",
    "Bevestig je account opnieuw om opnieuw te beginnen en een nieuwe sleutel op te slaan. De berichtenkopieën van je contacten worden niet gewist.",
  ],
  cs: [
    "Co když ztratím soubor s klíčem?",
    "Můj obvyklý prohlížeč stále funguje",
    "Používej ho dál. Nemaž data webu ani neresetuj klíč. Podívej se do stažených souborů nebo tam, kde máš uloženou soukromou kopii souboru .txt.",
    "Nemám kopii ani funkční prohlížeč",
    "Znovu ověř svůj účet, abys mohl začít od začátku a uložit nový klíč. Kopie zpráv u tvých kontaktů se tím nesmažou.",
  ],
  sv: [
    "Vad gör jag om jag tappar bort nyckelfilen?",
    "Min vanliga webbläsare fungerar fortfarande",
    "Fortsätt använda den. Rensa inte webbplatsens data och återställ inte nyckeln. Leta bland hämtade filer eller där du har sparat en privat kopia av .txt-filen.",
    "Jag har varken en kopia eller en fungerande webbläsare",
    "Bekräfta ditt konto igen för att börja om och spara en ny nyckel. Dina kontakters kopior av meddelandena raderas inte.",
  ],
  tr: [
    "Anahtar dosyamı kaybedersem ne yapmalıyım?",
    "Her zamanki tarayıcımı hâlâ kullanabiliyorum",
    "Kullanmaya devam edin. Site verilerini temizlemeyin veya anahtarı sıfırlamayın. İndirilenler klasörüne veya .txt dosyasının özel kopyasını sakladığınız yere bakın.",
    "Ne bir kopyam ne de çalışan bir tarayıcım var",
    "Baştan başlamak ve yeni bir anahtar kaydetmek için hesabınızı yeniden doğrulayın. Kişilerinizdeki mesaj kopyaları silinmez.",
  ],
  ja: [
    "鍵ファイルをなくしたら？",
    "いつものブラウザはまだ使えます",
    "そのまま使えます。サイトデータの消去や鍵のリセットはしないでください。ダウンロードフォルダーや、.txt ファイルの控えを保管した場所を確認してください。",
    "ファイルの控えも、使えるブラウザもありません",
    "最初から設定するには、アカウントを再確認して新しい鍵を保存します。相手が持っているメッセージのコピーは削除されません。",
  ],
  ko: [
    "키 파일을 잃어버리면 어떻게 하나요?",
    "기존 브라우저를 아직 사용할 수 있어요",
    "계속 사용하세요. 사이트 데이터를 지우거나 키를 초기화하지 마세요. 다운로드 폴더나 .txt 파일의 개인 사본을 보관한 곳을 확인하세요.",
    "사본도 없고 사용할 수 있는 브라우저도 없어요",
    "새로 시작하려면 계정을 다시 확인하고 새 키를 저장하세요. 상대방이 가진 메시지 사본은 삭제되지 않습니다.",
  ],
  id: [
    "Bagaimana jika berkas kunci saya hilang?",
    "Peramban yang biasa saya pakai masih berfungsi",
    "Tetap gunakan peramban itu. Jangan hapus data situs atau atur ulang kunci. Periksa folder Unduhan atau tempat Anda menyimpan salinan pribadi berkas .txt.",
    "Saya tidak punya salinan atau peramban yang masih berfungsi",
    "Konfirmasikan kembali akun Anda untuk memulai dari awal dan menyimpan kunci baru. Salinan pesan yang dimiliki kontak Anda tidak akan terhapus.",
  ],
  vi: [
    "Nếu tôi mất tệp khóa thì sao?",
    "Trình duyệt thường dùng của tôi vẫn hoạt động",
    "Bạn có thể tiếp tục dùng trình duyệt đó. Đừng xóa dữ liệu trang web hay đặt lại khóa. Kiểm tra thư mục Tải xuống hoặc nơi bạn đã lưu bản sao riêng của tệp .txt.",
    "Tôi không có bản sao và cũng không còn trình duyệt dùng được",
    "Xác nhận lại tài khoản để bắt đầu lại và lưu khóa mới. Bản sao tin nhắn của người bạn trò chuyện sẽ không bị xóa.",
  ],
  th: [
    "ถ้าทำไฟล์กุญแจหายต้องทำอย่างไร",
    "เบราว์เซอร์เดิมของฉันยังใช้ได้",
    "ใช้เบราว์เซอร์เดิมต่อไป อย่าล้างข้อมูลเว็บไซต์หรือรีเซ็ตกุญแจ ลองดูในโฟลเดอร์ดาวน์โหลดหรือที่ที่คุณเก็บสำเนาส่วนตัวของไฟล์ .txt ไว้",
    "ฉันไม่มีทั้งสำเนาและเบราว์เซอร์เดิมที่ใช้ได้",
    "ยืนยันบัญชีอีกครั้งเพื่อเริ่มใหม่และบันทึกกุญแจใหม่ สำเนาข้อความที่คู่สนทนามีอยู่จะไม่ถูกลบ",
  ],
  hi: [
    "अगर मेरी कुंजी की फ़ाइल खो जाए तो क्या करूँ?",
    "मेरा पहले वाला ब्राउज़र अभी काम कर रहा है",
    "उसी का इस्तेमाल जारी रखें। साइट का डेटा न मिटाएँ और कुंजी रीसेट न करें। डाउनलोड फ़ोल्डर में या जहाँ आपने .txt फ़ाइल की निजी कॉपी रखी थी, वहाँ देखें।",
    "मेरे पास न कॉपी है, न ही पहले वाला कोई ब्राउज़र काम कर रहा है",
    "नए सिरे से शुरू करने और नई कुंजी सहेजने के लिए अपने खाते की फिर से पुष्टि करें। इससे आपके संपर्कों के पास मौजूद संदेशों की कॉपियाँ नहीं मिटेंगी।",
  ],
  ro: [
    "Ce fac dacă pierd fișierul cu cheia?",
    "Browserul meu obișnuit încă funcționează",
    "Folosește-l în continuare. Nu șterge datele site-ului și nu reseta cheia. Caută în Descărcări sau unde ai păstrat o copie privată a fișierului .txt.",
    "Nu mai am nici copie, nici browser funcțional",
    "Confirmă-ți din nou contul ca să o iei de la capăt și să salvezi o cheie nouă. Copiile mesajelor păstrate de contactele tale nu se șterg.",
  ],
  el: [
    "Τι κάνω αν χάσω το αρχείο του κλειδιού;",
    "Το συνηθισμένο μου πρόγραμμα περιήγησης λειτουργεί ακόμη",
    "Συνέχισε να το χρησιμοποιείς. Μη διαγράψεις τα δεδομένα του ιστοτόπου και μην επαναφέρεις το κλειδί. Ψάξε στις Λήψεις ή εκεί όπου φύλαξες ένα προσωπικό αντίγραφο του αρχείου .txt.",
    "Δεν έχω ούτε αντίγραφο ούτε πρόγραμμα περιήγησης που να λειτουργεί",
    "Για να αρχίσεις από την αρχή και να αποθηκεύσεις νέο κλειδί, επιβεβαίωσε ξανά τον λογαριασμό σου. Τα αντίγραφα των μηνυμάτων που έχουν οι επαφές σου δεν διαγράφονται.",
  ],
  hu: [
    "Mit tegyek, ha elveszett a kulcsfájlom?",
    "A megszokott böngészőm még működik",
    "Használd tovább. Ne töröld a webhely adatait, és ne állítsd alaphelyzetbe a kulcsot. Nézd meg a Letöltések mappát, vagy azt a helyet, ahol a .txt fájl saját másolatát tároltad.",
    "Nincs másolatom, és a régi böngészőmet sem tudom használni",
    "Az újrakezdéshez és az új kulcs mentéséhez erősítsd meg ismét a fiókodat. A beszélgetőpartnereidnél lévő üzenetmásolatok nem törlődnek.",
  ],
  da: [
    "Hvad gør jeg, hvis jeg mister nøglefilen?",
    "Min sædvanlige browser virker stadig",
    "Brug den fortsat. Ryd ikke webstedets data, og nulstil ikke nøglen. Kig i Overførsler eller der, hvor du gemte en privat kopi af .txt-filen.",
    "Jeg har hverken en kopi eller en browser, der virker",
    "Bekræft din konto igen for at starte forfra og gemme en ny nøgle. Dine kontakters kopier af beskederne bliver ikke slettet.",
  ],
  fi: [
    "Mitä teen, jos avaintiedosto katoaa?",
    "Tavallinen selaimeni toimii yhä",
    "Jatka sen käyttöä. Älä tyhjennä sivuston tietoja äläkä nollaa avainta. Etsi .txt-tiedostoa latauskansiosta tai paikasta, johon tallensit oman kopiosi.",
    "Minulla ei ole kopiota eikä toimivaa selainta",
    "Vahvista tilisi uudelleen, jotta voit aloittaa alusta ja tallentaa uuden avaimen. Tämä ei poista yhteystiedoillasi olevia viestien kopioita.",
  ],
  nb: [
    "Hva gjør jeg hvis jeg mister nøkkelfilen?",
    "Den vanlige nettleseren min fungerer fortsatt",
    "Fortsett å bruke den. Ikke slett nettstedsdata eller nullstill nøkkelen. Se i Nedlastinger eller der du lagret en privat kopi av .txt-filen.",
    "Jeg har verken en kopi eller en nettleser som fungerer",
    "Bekreft kontoen på nytt for å starte på nytt og lagre en ny nøkkel. Kontaktenes kopier av meldingene blir ikke slettet.",
  ],
  "zh-Hans": [
    "密钥文件丢了怎么办？",
    "原来使用的浏览器还能用",
    "可以继续使用。不要清除网站数据或重置密钥。看看下载文件夹，或找找你保存 .txt 文件私人副本的地方。",
    "没有副本，原来的浏览器也不能用了",
    "如需重新开始，请再次验证账户，然后保存新密钥。这不会删除联系人保留的消息副本。",
  ],
  "zh-Hant": [
    "金鑰檔遺失了怎麼辦？",
    "原本使用的瀏覽器還能用",
    "可以繼續使用。請勿清除網站資料或重設金鑰。看看下載資料夾，或找找你儲存 .txt 檔私人備份的地方。",
    "沒有備份，原本的瀏覽器也不能用了",
    "若要重新開始，請再次驗證帳號，並儲存新金鑰。這不會刪除聯絡人保留的訊息副本。",
  ],
} as const satisfies Record<LanguagePreference, Words>;

export function nativeKeyLossCopy(language: LanguagePreference) {
  const [summary, workingTitle, workingBody, lostTitle, lostBody] = words[language];
  const { purpose, resetWarning } = nativeAccountKeyCopy(language);
  return { summary, workingTitle, workingBody, lostTitle, lostBody, purpose, resetWarning };
}
