import type { LanguagePreference } from "../preferences";

type Words = readonly [string, string, string, string];
const words = {
  en: ["Device", "Choose devices manually", "Ask this person to set up their key. You can come back later.", "That code does not match exactly one device for this person. Check it with them before continuing."],
  pl: ["Urządzenie", "Wybierz urządzenia ręcznie", "Poproś tę osobę o skonfigurowanie klucza. Możesz wrócić później.", "Kod nie wskazuje jednoznacznie urządzenia tej osoby. Upewnij się u niej, że jest poprawny."],
  de: ["Gerät", "Geräte manuell auswählen", "Bitte diese Person, ihren Schlüssel einzurichten. Du kannst später zurückkommen.", "Dieser Code lässt sich keinem eindeutigen Gerät dieser Person zuordnen. Frag bei ihr nach, bevor du fortfährst."],
  es: ["Dispositivo", "Elegir dispositivos manualmente", "Pide a esta persona que configure su clave. Puedes volver más tarde.", "El código no identifica un único dispositivo de esta persona. Confírmalo con ella antes de continuar."],
  fr: ["Appareil", "Choisir les appareils manuellement", "Demandez à cette personne de configurer sa clé. Vous pourrez revenir plus tard.", "Ce code ne désigne pas un appareil unique de cette personne. Vérifiez-le avec elle avant de continuer."],
  uk: ["Пристрій", "Вибрати пристрої вручну", "Попросіть цю людину налаштувати ключ. Ви можете повернутися пізніше.", "Код не вказує однозначно на один із пристроїв цієї людини. Уточніть його в неї, перш ніж продовжувати."],
  it: ["Dispositivo", "Scegli i dispositivi manualmente", "Chiedi a questa persona di configurare la sua chiave. Puoi tornare più tardi.", "Il codice non identifica un solo dispositivo di questa persona. Verificalo con lei prima di continuare."],
  "pt-BR": ["Dispositivo", "Escolher dispositivos manualmente", "Peça a essa pessoa para configurar a chave dela. Você pode voltar depois.", "O código não identifica um único dispositivo dessa pessoa. Confirme com ela antes de continuar."],
  nl: ["Apparaat", "Apparaten zelf kiezen", "Vraag deze persoon om een sleutel in te stellen. Je kunt later terugkomen.", "Deze code hoort niet bij precies één apparaat van deze persoon. Controleer de code samen voordat je doorgaat."],
  cs: ["Zařízení", "Vybrat zařízení ručně", "Požádejte tuto osobu, aby si nastavila klíč. Můžete se vrátit později.", "Kód neurčuje jednoznačně zařízení této osoby. Než budete pokračovat, ověřte si ho u ní."],
  sv: ["Enhet", "Välj enheter manuellt", "Be personen att ställa in sin nyckel. Du kan komma tillbaka senare.", "Koden pekar inte ut exakt en enhet för personen. Kontrollera den med personen innan du fortsätter."],
  tr: ["Cihaz", "Cihazları elle seç", "Bu kişiden anahtarını ayarlamasını iste. Daha sonra geri dönebilirsin.", "Kod bu kişinin tek bir cihazını tanımlamıyor. Devam etmeden önce kodu kendisiyle doğrula."],
  ja: ["デバイス", "デバイスを手動で選ぶ", "相手に鍵の設定をお願いしてください。後から戻ってきても大丈夫です。", "このコードでは相手のデバイスを一つに特定できません。続ける前に相手に確認してください。"],
  ko: ["기기", "기기 직접 선택", "상대방에게 키를 설정해 달라고 요청하세요. 나중에 다시 와도 됩니다.", "이 코드로는 상대방의 기기 하나를 특정할 수 없습니다. 계속하기 전에 상대방에게 확인하세요."],
  id: ["Perangkat", "Pilih perangkat secara manual", "Minta orang ini menyiapkan kuncinya. Anda bisa kembali nanti.", "Kode ini tidak menunjukkan tepat satu perangkat milik orang ini. Konfirmasikan dengannya sebelum melanjutkan."],
  vi: ["Thiết bị", "Chọn thiết bị thủ công", "Hãy đề nghị người này thiết lập khóa. Bạn có thể quay lại sau.", "Mã này không xác định được chính xác một thiết bị của người này. Hãy hỏi lại họ trước khi tiếp tục."],
  th: ["อุปกรณ์", "เลือกอุปกรณ์ด้วยตนเอง", "ขอให้อีกฝ่ายตั้งค่ากุญแจ คุณกลับมาใหม่ภายหลังได้", "รหัสนี้ไม่สามารถระบุอุปกรณ์เครื่องเดียวของบุคคลนี้ได้ โปรดยืนยันรหัสกับเจ้าตัวก่อนดำเนินการต่อ"],
  hi: ["डिवाइस", "डिवाइस खुद चुनें", "इनसे अपनी कुंजी सेट करने के लिए कहें। आप बाद में वापस आ सकते हैं।", "यह कोड इनके किसी एक डिवाइस की स्पष्ट पहचान नहीं करता। आगे बढ़ने से पहले इनसे कोड की पुष्टि करें।"],
  ro: ["Dispozitiv", "Alege manual dispozitivele", "Roagă această persoană să își configureze cheia. Poți reveni mai târziu.", "Codul nu identifică un singur dispozitiv al acestei persoane. Confirmă-l cu ea înainte de a continua."],
  el: ["Συσκευή", "Επιλογή συσκευών με μη αυτόματο τρόπο", "Ζήτησε από αυτό το άτομο να ρυθμίσει το κλειδί του. Μπορείς να επιστρέψεις αργότερα.", "Ο κωδικός δεν αντιστοιχεί σε μία και μόνο συσκευή αυτού του ατόμου. Επιβεβαίωσέ τον μαζί του πριν συνεχίσεις."],
  hu: ["Eszköz", "Eszközök kiválasztása kézzel", "Kérd meg, hogy állítsa be a kulcsát. Később visszatérhetsz.", "Ez a kód nem azonosítja egyértelműen ennek a személynek az egyik eszközét. Mielőtt folytatod, egyeztess vele."],
  da: ["Enhed", "Vælg enheder manuelt", "Bed personen om at konfigurere sin nøgle. Du kan vende tilbage senere.", "Koden udpeger ikke én bestemt enhed for denne person. Bekræft den med personen, før du fortsætter."],
  fi: ["Laite", "Valitse laitteet itse", "Pyydä tätä henkilöä ottamaan avain käyttöön. Voit palata myöhemmin.", "Koodi ei yksilöi tämän henkilön laitetta. Tarkista koodi hänen kanssaan ennen kuin jatkat."],
  nb: ["Enhet", "Velg enheter manuelt", "Be personen om å sette opp nøkkelen sin. Du kan komme tilbake senere.", "Koden identifiserer ikke én bestemt enhet for denne personen. Bekreft den med personen før du fortsetter."],
  "zh-Hans": ["设备", "手动选择设备", "请对方先设置密钥。你可以稍后回来。", "此代码无法唯一确定对方的一台设备。请先向对方核实，再继续。"],
  "zh-Hant": ["裝置", "手動選擇裝置", "請對方先設定金鑰。你可以稍後再回來。", "此代碼無法唯一識別對方的一台裝置。請先向對方確認，再繼續。"],
} satisfies Record<LanguagePreference, Words>;

export function contactDeviceCopy(language: LanguagePreference) {
  const [device, choose, notReady, mismatch] = words[language];
  return { device, choose, notReady, mismatch };
}
