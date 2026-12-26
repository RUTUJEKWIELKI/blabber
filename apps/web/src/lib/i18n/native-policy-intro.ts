import type { LanguagePreference } from "../preferences";
type Words = readonly [title: string, scope: string, backupSteps: string, backupUnavailable: string];
const labels = {
  "en": [
    "Get ready for encrypted private messages",
    "Affected private conversations require verified devices before new messages can be sent. Earlier ordinary messages, where an archive is available, remain server-readable; they are not retroactively end-to-end encrypted.",
    "Once a verified conversation has encrypted text, prepare an optional read-only history backup. Download and keep its recovery key; paste it later to restore the saved copy, not active device keys.",
    "History backups are unavailable in this build. Losing device keys can mean losing old encrypted messages; active keys cannot be restored."
  ],
  "pl": [
    "Przygotuj się na szyfrowane wiadomości prywatne",
    "Rozmowy objęte zmianą wymagają zweryfikowanych urządzeń przed wysłaniem nowych wiadomości. Wcześniejsze zwykłe wiadomości, jeśli dostępne jest archiwum, pozostają czytelne dla serwera; nie otrzymują wstecznie szyfrowania end-to-end.",
    "Gdy zweryfikowana rozmowa zawiera zaszyfrowany tekst, przygotuj opcjonalną kopię historii tylko do odczytu. Pobierz i zachowaj jej klucz odzyskiwania; wklej go później, aby odtworzyć zapisaną kopię, nie aktywne klucze urządzenia.",
    "Kopie historii nie są dostępne w tej wersji. Utrata kluczy urządzenia może oznaczać utratę dawnych zaszyfrowanych wiadomości; nie można odzyskać aktywnych kluczy."
  ],
  "de": [
    "Mach dich bereit für verschlüsselte Privatnachrichten",
    "Betroffene private Unterhaltungen erfordern verifizierte Geräte vor dem Versand neuer Nachrichten. Frühere normale Nachrichten bleiben, sofern ein Archiv vorhanden ist, für den Server lesbar; sie werden nicht nachträglich Ende-zu-Ende-verschlüsselt.",
    "Sobald eine verifizierte Unterhaltung verschlüsselten Text enthält, erstelle optional eine schreibgeschützte Verlaufssicherung. Lade den Wiederherstellungsschlüssel herunter und bewahre ihn auf; füge ihn später ein, um die gespeicherte Kopie wiederherzustellen, nicht aktive Geräteschlüssel.",
    "Verlaufssicherungen sind in dieser Version nicht verfügbar. Der Verlust von Geräteschlüsseln kann den Verlust älterer verschlüsselter Nachrichten bedeuten; aktive Schlüssel können nicht wiederhergestellt werden."
  ],
  "es": [
    "Prepárate para los mensajes privados cifrados",
    "Las conversaciones privadas afectadas requieren dispositivos verificados antes de enviar mensajes nuevos. Los mensajes normales anteriores siguen siendo legibles por el servidor cuando hay un archivo; no se cifran de extremo a extremo retroactivamente.",
    "Cuando una conversación verificada tenga texto cifrado, prepara una copia opcional del historial de solo lectura. Descarga y guarda su clave de recuperación; pégala más adelante para restaurar la copia guardada, no las claves activas del dispositivo.",
    "Las copias de historial no están disponibles en esta versión. Perder las claves del dispositivo puede implicar perder mensajes cifrados antiguos; las claves activas no se pueden restaurar."
  ],
  "fr": [
    "Préparez-vous aux messages privés chiffrés",
    "Les conversations privées concernées exigent des appareils vérifiés avant tout nouvel envoi. Les anciens messages ordinaires restent lisibles par le serveur lorsqu’une archive est disponible ; ils ne sont pas chiffrés de bout en bout rétroactivement.",
    "Lorsqu’une conversation vérifiée contient du texte chiffré, préparez une sauvegarde facultative de l’historique en lecture seule. Téléchargez et conservez sa clé de récupération ; collez-la plus tard pour restaurer la copie enregistrée, pas les clés actives des appareils.",
    "Les sauvegardes d’historique sont indisponibles dans cette version. Perdre les clés d’un appareil peut entraîner la perte d’anciens messages chiffrés ; les clés actives ne peuvent pas être restaurées."
  ],
  "uk": [
    "Підготуйтеся до зашифрованих приватних повідомлень",
    "Приватні розмови, яких стосується зміна, потребують перевірених пристроїв перед надсиланням нових повідомлень. Попередні звичайні повідомлення залишаються доступними для читання сервером, якщо є архів; вони не отримують наскрізне шифрування заднім числом.",
    "Коли перевірена розмова містить зашифрований текст, підготуйте необов’язкову резервну копію історії лише для читання. Завантажте й збережіть ключ відновлення; вставте його пізніше, щоб відновити збережену копію, а не активні ключі пристрою.",
    "У цій версії резервні копії історії недоступні. Втрата ключів пристрою може означати втрату старих зашифрованих повідомлень; активні ключі не можна відновити."
  ],
  "it": [
    "Preparati ai messaggi privati cifrati",
    "Le conversazioni private interessate richiedono dispositivi verificati prima di inviare nuovi messaggi. I messaggi normali precedenti restano leggibili dal server dove è disponibile un archivio; non vengono cifrati end-to-end retroattivamente.",
    "Quando una conversazione verificata contiene testo cifrato, prepara un backup facoltativo della cronologia in sola lettura. Scarica e conserva la chiave di recupero; incollala in seguito per ripristinare la copia salvata, non le chiavi attive del dispositivo.",
    "I backup della cronologia non sono disponibili in questa versione. Perdere le chiavi del dispositivo può comportare la perdita dei vecchi messaggi cifrati; le chiavi attive non possono essere ripristinate."
  ],
  "pt-BR": [
    "Prepare-se para mensagens privadas criptografadas",
    "As conversas privadas afetadas exigem dispositivos verificados antes de novas mensagens. Mensagens comuns anteriores, quando há um arquivo, continuam legíveis pelo servidor; não recebem criptografia de ponta a ponta retroativamente.",
    "Quando uma conversa verificada tiver texto criptografado, prepare um backup opcional do histórico somente para leitura. Baixe e guarde sua chave de recuperação; cole-a posteriormente para restaurar a cópia salva, não as chaves ativas do dispositivo.",
    "Backups de histórico estão indisponíveis nesta versão. Perder as chaves do dispositivo pode significar perder mensagens criptografadas antigas; chaves ativas não podem ser restauradas."
  ],
  "nl": [
    "Bereid je voor op versleutelde privéberichten",
    "Betrokken privégesprekken vereisen geverifieerde apparaten voordat nieuwe berichten kunnen worden verzonden. Eerdere gewone berichten blijven leesbaar voor de server waar een archief beschikbaar is; ze worden niet met terugwerkende kracht end-to-end versleuteld.",
    "Zodra een geverifieerd gesprek versleutelde tekst heeft, kun je een optionele alleen-lezen geschiedenisback-up voorbereiden. Download en bewaar de herstelsleutel; plak deze later om de opgeslagen kopie te herstellen, niet actieve apparaatsleutels.",
    "Geschiedenisback-ups zijn niet beschikbaar in deze versie. Verlies van apparaatsleutels kan verlies van oude versleutelde berichten betekenen; actieve sleutels kunnen niet worden hersteld."
  ],
  "cs": [
    "Připravte se na šifrované soukromé zprávy",
    "Dotčené soukromé konverzace vyžadují ověřená zařízení před odesláním nových zpráv. Dřívější běžné zprávy zůstávají čitelné pro server tam, kde je dostupný archiv; nezískávají zpětně koncové šifrování.",
    "Jakmile ověřená konverzace obsahuje šifrovaný text, připravte volitelnou zálohu historie pouze pro čtení. Stáhněte a uchovejte klíč pro obnovu; později jej vložte pro obnovu uložené kopie, nikoli aktivních klíčů zařízení.",
    "Zálohy historie nejsou v této verzi dostupné. Ztráta klíčů zařízení může znamenat ztrátu starších šifrovaných zpráv; aktivní klíče nelze obnovit."
  ],
  "sv": [
    "Förbered dig för krypterade privata meddelanden",
    "Berörda privata konversationer kräver verifierade enheter innan nya meddelanden skickas. Tidigare vanliga meddelanden är fortsatt läsbara för servern där ett arkiv finns; de blir inte totalsträckskrypterade i efterhand.",
    "När en verifierad konversation har krypterad text kan du förbereda en valfri skrivskyddad historiksäkerhetskopia. Ladda ner och spara återställningsnyckeln; klistra in den senare för att återställa den sparade kopian, inte aktiva enhetsnycklar.",
    "Historiksäkerhetskopior är inte tillgängliga i den här versionen. Förlust av enhetsnycklar kan innebära förlust av gamla krypterade meddelanden; aktiva nycklar kan inte återställas."
  ],
  "tr": [
    "Şifreli özel mesajlara hazırlanın",
    "Etkilenen özel konuşmalarda yeni mesaj göndermeden önce doğrulanmış cihazlar gerekir. Önceki normal mesajlar arşiv varsa sunucu tarafından okunabilir kalır; geriye dönük uçtan uca şifrelenmez.",
    "Doğrulanmış konuşmada şifreli metin olduğunda isteğe bağlı salt okunur geçmiş yedeği hazırlayın. Kurtarma anahtarını indirip saklayın; kaydedilmiş kopyayı geri yüklemek için daha sonra yapıştırın, etkin cihaz anahtarlarını değil.",
    "Bu sürümde geçmiş yedekleri kullanılamıyor. Cihaz anahtarlarının kaybı eski şifreli mesajların kaybı anlamına gelebilir; etkin anahtarlar geri yüklenemez."
  ],
  "ja": [
    "暗号化されたプライベートメッセージの準備をしましょう",
    "対象のプライベート会話では、新しいメッセージを送信する前に端末の検証が必要です。以前の通常のメッセージはアーカイブがある場合にサーバーから読み取れるままで、さかのぼってエンドツーエンド暗号化されることはありません。",
    "検証済みの会話に暗号化テキストがある場合は、任意の読み取り専用履歴バックアップを準備できます。復元キーをダウンロードして保管し、保存済みのコピーを復元したいときに貼り付けてください。使用中の端末キーは復元されません。",
    "このバージョンでは履歴バックアップを利用できません。端末キーを失うと古い暗号化メッセージを失う可能性があり、使用中のキーは復元できません。"
  ],
  "ko": [
    "암호화된 비공개 메시지를 준비하세요",
    "변경 대상 비공개 대화에서는 새 메시지를 보내기 전에 기기 확인이 필요합니다. 이전 일반 메시지는 보관함이 있는 경우 서버에서 읽을 수 있으며, 소급하여 종단 간 암호화되지 않습니다.",
    "확인된 대화에 암호화 텍스트가 생기면 선택적 읽기 전용 기록 백업을 준비할 수 있습니다. 복구 키를 다운로드하여 보관하고 나중에 붙여넣어 저장된 복사본을 복원하세요. 활성 기기 키는 복원되지 않습니다.",
    "이 버전에서는 기록 백업을 사용할 수 없습니다. 기기 키를 잃으면 이전 암호화 메시지를 잃을 수 있으며 활성 키는 복원할 수 없습니다."
  ],
  "id": [
    "Bersiaplah untuk pesan pribadi terenkripsi",
    "Percakapan pribadi yang terdampak memerlukan perangkat terverifikasi sebelum pesan baru dikirim. Pesan biasa sebelumnya tetap dapat dibaca server jika arsip tersedia; pesan tersebut tidak dienkripsi ujung ke ujung secara retroaktif.",
    "Setelah percakapan terverifikasi berisi teks terenkripsi, siapkan cadangan riwayat hanya baca opsional. Unduh dan simpan kunci pemulihannya; tempelkan nanti untuk memulihkan salinan tersimpan, bukan kunci perangkat aktif.",
    "Cadangan riwayat tidak tersedia dalam versi ini. Kehilangan kunci perangkat dapat berarti kehilangan pesan terenkripsi lama; kunci aktif tidak dapat dipulihkan."
  ],
  "vi": [
    "Chuẩn bị cho tin nhắn riêng tư được mã hóa",
    "Các cuộc trò chuyện riêng tư bị ảnh hưởng cần thiết bị đã xác minh trước khi gửi tin nhắn mới. Máy chủ vẫn có thể đọc tin nhắn thông thường trước đây nếu có kho lưu trữ; chúng không được mã hóa đầu cuối hồi tố.",
    "Khi cuộc trò chuyện đã xác minh có văn bản mã hóa, hãy chuẩn bị bản sao lưu lịch sử chỉ đọc tùy chọn. Tải xuống và giữ khóa khôi phục; dán khóa sau này để khôi phục bản sao đã lưu, không phải khóa thiết bị đang hoạt động.",
    "Bản sao lưu lịch sử không khả dụng trong phiên bản này. Mất khóa thiết bị có thể làm mất tin nhắn mã hóa cũ; không thể khôi phục khóa đang hoạt động."
  ],
  "th": [
    "เตรียมพร้อมสำหรับข้อความส่วนตัวที่เข้ารหัส",
    "การสนทนาส่วนตัวที่ได้รับผลกระทบต้องใช้อุปกรณ์ที่ตรวจสอบแล้วก่อนส่งข้อความใหม่ เซิร์ฟเวอร์ยังอ่านข้อความทั่วไปก่อนหน้านี้ได้หากมีคลังประวัติ และจะไม่เข้ารหัสแบบต้นทางถึงปลายทางย้อนหลัง",
    "เมื่อการสนทนาที่ตรวจสอบแล้วมีข้อความเข้ารหัส สามารถเตรียมข้อมูลสำรองประวัติแบบอ่านอย่างเดียวได้ตามต้องการ ดาวน์โหลดและเก็บคีย์กู้คืนไว้ แล้ววางคีย์ในภายหลังเพื่อกู้คืนสำเนาที่บันทึกไว้ ไม่ใช่คีย์อุปกรณ์ที่ใช้งานอยู่",
    "การสำรองประวัติไม่สามารถใช้ได้ในเวอร์ชันนี้ การสูญหายของคีย์อุปกรณ์อาจทำให้สูญเสียข้อความเข้ารหัสเก่า และไม่สามารถกู้คืนคีย์ที่ใช้งานอยู่ได้"
  ],
  "hi": [
    "एन्क्रिप्टेड निजी संदेशों के लिए तैयार हों",
    "प्रभावित निजी बातचीत में नए संदेश भेजने से पहले सत्यापित डिवाइस आवश्यक हैं। जहाँ संग्रह उपलब्ध है, पुराने सामान्य संदेश सर्वर द्वारा पढ़े जा सकते हैं; उन्हें पिछली तारीख से एंड-टू-एंड एन्क्रिप्ट नहीं किया जाता।",
    "सत्यापित बातचीत में एन्क्रिप्टेड टेक्स्ट आने पर वैकल्पिक केवल-पढ़ने योग्य इतिहास बैकअप तैयार करें। उसकी रिकवरी कुंजी डाउनलोड करके सुरक्षित रखें; बाद में सहेजी गई प्रति बहाल करने के लिए चिपकाएँ, सक्रिय डिवाइस कुंजियों के लिए नहीं।",
    "इस संस्करण में इतिहास बैकअप उपलब्ध नहीं है। डिवाइस कुंजियाँ खोने पर पुराने एन्क्रिप्टेड संदेश खो सकते हैं; सक्रिय कुंजियाँ बहाल नहीं की जा सकतीं।"
  ],
  "ro": [
    "Pregătește-te pentru mesajele private criptate",
    "Conversațiile private afectate necesită dispozitive verificate înainte de a trimite mesaje noi. Mesajele obișnuite anterioare rămân lizibile de server acolo unde există o arhivă; nu sunt criptate integral retroactiv.",
    "Când o conversație verificată are text criptat, pregătește o copie de rezervă opțională a istoricului, doar pentru citire. Descarcă și păstrează cheia de recuperare; lipește-o mai târziu pentru a restaura copia salvată, nu cheile active ale dispozitivelor.",
    "Copiile de rezervă ale istoricului nu sunt disponibile în această versiune. Pierderea cheilor dispozitivului poate însemna pierderea mesajelor criptate vechi; cheile active nu pot fi restaurate."
  ],
  "el": [
    "Προετοιμαστείτε για κρυπτογραφημένα ιδιωτικά μηνύματα",
    "Οι ιδιωτικές συζητήσεις που επηρεάζονται απαιτούν επαληθευμένες συσκευές πριν από την αποστολή νέων μηνυμάτων. Τα παλαιότερα απλά μηνύματα παραμένουν αναγνώσιμα από τον διακομιστή όπου υπάρχει αρχείο· δεν κρυπτογραφούνται αναδρομικά από άκρο σε άκρο.",
    "Όταν μια επαληθευμένη συζήτηση έχει κρυπτογραφημένο κείμενο, δημιουργήστε προαιρετικό αντίγραφο ασφαλείας ιστορικού μόνο για ανάγνωση. Κατεβάστε και φυλάξτε το κλειδί ανάκτησης· επικολλήστε το αργότερα για την επαναφορά του αποθηκευμένου αντιγράφου, όχι των ενεργών κλειδιών συσκευής.",
    "Τα αντίγραφα ασφαλείας ιστορικού δεν είναι διαθέσιμα σε αυτή την έκδοση. Η απώλεια κλειδιών συσκευής μπορεί να σημαίνει απώλεια παλαιών κρυπτογραφημένων μηνυμάτων· τα ενεργά κλειδιά δεν επαναφέρονται."
  ],
  "hu": [
    "Készülj fel a titkosított privát üzenetekre",
    "Az érintett privát beszélgetésekben új üzenetek küldése előtt ellenőrzött eszközök szükségesek. A korábbi hagyományos üzenetek olvashatók maradnak a szerver számára, ahol archívum elérhető; nem kapnak visszamenőleg végpontok közötti titkosítást.",
    "Ha egy ellenőrzött beszélgetés titkosított szöveget tartalmaz, készíts választható, csak olvasható előzménymentést. Töltsd le és őrizd meg a helyreállítási kulcsát; később illeszd be a mentett példány visszaállításához, nem az aktív eszközkulcsokhoz.",
    "Az előzménymentés ebben a verzióban nem érhető el. Az eszközkulcs elvesztése régi titkosított üzenetek elvesztését jelentheti; az aktív kulcsok nem állíthatók vissza."
  ],
  "da": [
    "Gør dig klar til krypterede private beskeder",
    "Berørte private samtaler kræver verificerede enheder, før nye beskeder sendes. Tidligere almindelige beskeder kan fortsat læses af serveren, hvor et arkiv er tilgængeligt; de bliver ikke end-to-end-krypteret med tilbagevirkende kraft.",
    "Når en verificeret samtale har krypteret tekst, kan du lave en valgfri skrivebeskyttet historiksikkerhedskopi. Download og gem gendannelsesnøglen; indsæt den senere for at gendanne den gemte kopi, ikke aktive enhedsnøgler.",
    "Historiksikkerhedskopier er ikke tilgængelige i denne version. Tab af enhedsnøgler kan betyde tab af gamle krypterede beskeder; aktive nøgler kan ikke gendannes."
  ],
  "fi": [
    "Valmistaudu salattuihin yksityisviesteihin",
    "Muutos koskee yksityisiä keskusteluja, joissa tarvitaan varmennettuja laitteita ennen uusien viestien lähettämistä. Aiemmat tavalliset viestit pysyvät palvelimen luettavissa, jos arkisto on saatavilla; niitä ei jälkikäteen päästä päähän -salata.",
    "Kun varmennetussa keskustelussa on salattua tekstiä, voit valmistella valinnaisen vain luku -historiavarmuuskopion. Lataa ja säilytä palautusavain; liitä se myöhemmin tallennetun kopion palauttamiseksi, ei aktiivisten laiteavainten palauttamiseksi.",
    "Historiavarmuuskopiot eivät ole käytettävissä tässä versiossa. Laiteavainten menetys voi tarkoittaa vanhojen salattujen viestien menetystä; aktiivisia avaimia ei voida palauttaa."
  ],
  "nb": [
    "Gjør deg klar for krypterte private meldinger",
    "Berørte private samtaler krever verifiserte enheter før nye meldinger kan sendes. Tidligere vanlige meldinger er fortsatt lesbare for serveren der et arkiv er tilgjengelig; de blir ikke ende-til-ende-kryptert i ettertid.",
    "Når en verifisert samtale har kryptert tekst, kan du klargjøre en valgfri skrivebeskyttet historikksikkerhetskopi. Last ned og oppbevar gjenopprettingsnøkkelen; lim den inn senere for å gjenopprette den lagrede kopien, ikke aktive enhetsnøkler.",
    "Historikksikkerhetskopier er ikke tilgjengelige i denne versjonen. Tap av enhetsnøkler kan bety tap av gamle krypterte meldinger; aktive nøkler kan ikke gjenopprettes."
  ],
  "zh-Hans": [
    "为加密私信做好准备",
    "受影响的私密会话需要先验证设备才能发送新消息。如果有档案，之前的普通消息仍可由服务器读取；它们不会被追溯性地进行端到端加密。",
    "当经过验证的会话包含加密文本后，可以准备可选的只读历史备份。下载并妥善保管恢复密钥；之后粘贴密钥以恢复已保存的副本，而不是活动设备密钥。",
    "此版本无法使用历史备份。丢失设备密钥可能意味着丢失旧加密消息；活动密钥无法恢复。"
  ],
  "zh-Hant": [
    "為加密私人訊息做好準備",
    "受影響的私人對話需要先驗證裝置才能傳送新訊息。如果有檔案，先前的一般訊息仍可由伺服器讀取；它們不會被追溯性地進行端對端加密。",
    "經過驗證的對話包含加密文字後，可以準備選用的唯讀歷史備份。下載並妥善保管復原金鑰；之後貼上金鑰以還原已儲存的副本，而不是使用中的裝置金鑰。",
    "此版本無法使用歷史備份。遺失裝置金鑰可能意味著遺失舊加密訊息；使用中的金鑰無法還原。"
  ]
} as const satisfies Record<LanguagePreference, Words>;

export function nativePolicyIntroCopy(language: LanguagePreference) {
  const [title, scope, backupSteps, backupUnavailable] = labels[language];
  return { title, scope, backupSteps, backupUnavailable };
}
