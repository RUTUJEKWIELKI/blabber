import type { LanguagePreference } from "../preferences";
type Words = readonly [frozen: string, boundary: string, unavailable: string, heldTitle: string, heldBoundary: string, heldDraft: string, tooLarge: string, heldEmpty: string, uploadDraining: string];
const labels = {
  "en": [
    "Encryption transition pending",
    "Ordinary sending is closed. New messages require verified encryption. Earlier ordinary messages remain server-readable in the separate legacy archive.",
    "Encryption setup is unavailable. Ordinary sending remains locked.",
    "Canceled scheduled drafts",
    "Only their sender can see these canceled scheduled drafts. They will not be sent automatically. Write a new encrypted message after verification if you want to send the text.",
    "Canceled draft — not sent",
    "This conversation exceeds the current limit of {limit} members. Nobody was removed. Ordinary sending stays locked.",
    "No canceled scheduled drafts.",
    "A previously issued ordinary upload is still expiring. New encrypted text works when ready; encrypted files become available after the upload window closes."
  ],
  "pl": [
    "Oczekiwanie na przejście na szyfrowanie",
    "Wysyłanie zwykłych wiadomości jest zamknięte. Nowe wiadomości wymagają zweryfikowanego szyfrowania. Wcześniejsze zwykłe wiadomości pozostają czytelne dla serwera w oddzielnym archiwum.",
    "Konfiguracja szyfrowania jest niedostępna. Wysyłanie zwykłych wiadomości pozostaje zablokowane.",
    "Anulowane zaplanowane szkice",
    "Te anulowane zaplanowane szkice widzi wyłącznie ich nadawca. Nie zostaną wysłane automatycznie. Jeśli chcesz wysłać tekst, po weryfikacji napisz nową zaszyfrowaną wiadomość.",
    "Anulowany szkic — niewysłany",
    "Ta rozmowa przekracza obecny limit uczestników: {limit}. Nikogo nie usunięto. Wysyłanie bez szyfrowania pozostaje zablokowane.",
    "Brak anulowanych zaplanowanych szkiców.",
    "Wcześniej wydane uprawnienie do zwykłego przesyłania pliku wciąż wygasa. Po weryfikacji można wysyłać nowy zaszyfrowany tekst; zaszyfrowane pliki będą dostępne po zamknięciu okna przesyłania."
  ],
  "de": [
    "Umstellung auf Verschlüsselung ausstehend",
    "Normales Senden ist geschlossen. Neue Nachrichten erfordern verifizierte Verschlüsselung. Frühere normale Nachrichten bleiben im separaten Altarchiv für den Server lesbar.",
    "Die Verschlüsselungseinrichtung ist nicht verfügbar. Normales Senden bleibt gesperrt.",
    "Abgebrochene geplante Entwürfe",
    "Nur der Absender kann diese abgebrochenen geplanten Entwürfe sehen. Sie werden nicht automatisch gesendet. Schreibe nach der Verifizierung eine neue verschlüsselte Nachricht, wenn du den Text senden möchtest.",
    "Abgebrochener Entwurf — nicht gesendet",
    "Diese Unterhaltung überschreitet das aktuelle Limit von {limit} Mitgliedern. Niemand wurde entfernt. Unverschlüsseltes Senden bleibt gesperrt.",
    "Keine abgebrochenen geplanten Entwürfe.",
    "Ein zuvor freigegebener normaler Upload läuft noch ab. Neuer verschlüsselter Text funktioniert nach der Einrichtung; verschlüsselte Dateien werden nach Ende des Upload-Fensters verfügbar."
  ],
  "es": [
    "Transición al cifrado pendiente",
    "El envío normal está cerrado. Los mensajes nuevos requieren cifrado verificado. Los mensajes normales anteriores siguen siendo legibles por el servidor en el archivo separado.",
    "La configuración de cifrado no está disponible. El envío normal sigue bloqueado.",
    "Borradores programados cancelados",
    "Solo su remitente puede ver estos borradores programados cancelados. No se enviarán automáticamente. Escribe un nuevo mensaje cifrado tras la verificación si quieres enviar el texto.",
    "Borrador cancelado — no enviado",
    "Esta conversación supera el límite actual de {limit} miembros. No se ha eliminado a nadie. El envío sin cifrar sigue bloqueado.",
    "No hay borradores programados cancelados.",
    "Una autorización de subida normal anterior aún está caducando. El texto cifrado nuevo funciona cuando esté listo; los archivos cifrados estarán disponibles cuando termine el plazo de subida."
  ],
  "fr": [
    "Transition vers le chiffrement en attente",
    "L’envoi ordinaire est fermé. Les nouveaux messages exigent un chiffrement vérifié. Les anciens messages ordinaires restent lisibles par le serveur dans l’archive distincte.",
    "La configuration du chiffrement est indisponible. L’envoi ordinaire reste bloqué.",
    "Brouillons programmés annulés",
    "Seul leur expéditeur peut voir ces brouillons programmés annulés. Ils ne seront pas envoyés automatiquement. Rédigez un nouveau message chiffré après vérification si vous souhaitez envoyer le texte.",
    "Brouillon annulé — non envoyé",
    "Cette conversation dépasse la limite actuelle de {limit} membres. Personne n’a été retiré. L’envoi sans chiffrement reste bloqué.",
    "Aucun brouillon programmé annulé.",
    "Une autorisation d’envoi de fichier ordinaire déjà émise arrive encore à expiration. Le nouveau texte chiffré fonctionne une fois prêt ; les fichiers chiffrés seront disponibles après la fin du délai d’envoi."
  ],
  "uk": [
    "Очікування переходу до шифрування",
    "Надсилання звичайних повідомлень закрито. Нові повідомлення потребують перевіреного шифрування. Попередні звичайні повідомлення залишаються доступними для читання сервером в окремому архіві.",
    "Налаштування шифрування недоступне. Надсилання звичайних повідомлень залишається заблокованим.",
    "Скасовані заплановані чернетки",
    "Лише відправник може бачити ці скасовані заплановані чернетки. Їх не буде надіслано автоматично. Якщо хочете надіслати текст, після перевірки напишіть нове зашифроване повідомлення.",
    "Скасована чернетка — не надіслано",
    "У цій розмові перевищено поточний ліміт учасників: {limit}. Нікого не вилучено. Надсилання без шифрування залишається заблокованим.",
    "Немає скасованих запланованих чернеток.",
    "Раніше виданий дозвіл на звичайне завантаження ще спливає. Новий зашифрований текст буде доступний після перевірки; зашифровані файли — після завершення вікна завантаження."
  ],
  "it": [
    "Passaggio alla crittografia in sospeso",
    "L’invio normale è chiuso. I nuovi messaggi richiedono la crittografia verificata. I messaggi normali precedenti restano leggibili dal server nell’archivio separato.",
    "La configurazione della crittografia non è disponibile. L’invio normale resta bloccato.",
    "Bozze programmate annullate",
    "Solo il mittente può vedere queste bozze programmate annullate. Non saranno inviate automaticamente. Se vuoi inviare il testo, scrivi un nuovo messaggio cifrato dopo la verifica.",
    "Bozza annullata — non inviata",
    "Questa conversazione supera il limite attuale di {limit} membri. Nessuno è stato rimosso. L’invio senza cifratura resta bloccato.",
    "Nessuna bozza programmata annullata.",
    "Un’autorizzazione di caricamento normale emessa in precedenza è ancora in scadenza. Il nuovo testo cifrato funziona quando pronto; i file cifrati saranno disponibili alla chiusura della finestra di caricamento."
  ],
  "pt-BR": [
    "Transição para criptografia pendente",
    "O envio comum foi encerrado. Novas mensagens exigem criptografia verificada. Mensagens comuns anteriores continuam legíveis pelo servidor no arquivo separado.",
    "A configuração da criptografia está indisponível. O envio comum permanece bloqueado.",
    "Rascunhos agendados cancelados",
    "Apenas o remetente pode ver esses rascunhos agendados cancelados. Eles não serão enviados automaticamente. Escreva uma nova mensagem criptografada após a verificação se quiser enviar o texto.",
    "Rascunho cancelado — não enviado",
    "Esta conversa excede o limite atual de {limit} membros. Ninguém foi removido. O envio sem criptografia continua bloqueado.",
    "Nenhum rascunho agendado cancelado.",
    "Uma autorização anterior de upload comum ainda está expirando. O novo texto criptografado funciona quando estiver pronto; arquivos criptografados ficam disponíveis após o fim do prazo de upload."
  ],
  "nl": [
    "Overgang naar versleuteling in afwachting",
    "Gewoon verzenden is gesloten. Nieuwe berichten vereisen geverifieerde versleuteling. Eerdere gewone berichten blijven leesbaar voor de server in het aparte oude archief.",
    "Versleuteling instellen is niet beschikbaar. Gewoon verzenden blijft geblokkeerd.",
    "Geannuleerde geplande concepten",
    "Alleen de afzender kan deze geannuleerde geplande concepten zien. Ze worden niet automatisch verzonden. Schrijf na verificatie een nieuw versleuteld bericht als je de tekst wilt verzenden.",
    "Geannuleerd concept — niet verzonden",
    "Dit gesprek overschrijdt de huidige limiet van {limit} leden. Niemand is verwijderd. Onversleuteld verzenden blijft geblokkeerd.",
    "Geen geannuleerde geplande concepten.",
    "Een eerdere gewone uploadautorisatie loopt nog af. Nieuwe versleutelde tekst werkt zodra de groep gereed is; versleutelde bestanden worden beschikbaar na afloop van het uploadvenster."
  ],
  "cs": [
    "Čeká se na přechod k šifrování",
    "Běžné odesílání je uzavřeno. Nové zprávy vyžadují ověřené šifrování. Dřívější běžné zprávy zůstávají čitelné pro server v samostatném starším archivu.",
    "Nastavení šifrování není dostupné. Běžné odesílání zůstává uzamčeno.",
    "Zrušené naplánované koncepty",
    "Tyto zrušené naplánované koncepty vidí pouze odesílatel. Nebudou odeslány automaticky. Chcete-li text odeslat, po ověření napište novou šifrovanou zprávu.",
    "Zrušený koncept — neodesláno",
    "Tato konverzace překračuje aktuální limit počtu členů: {limit}. Nikdo nebyl odebrán. Nešifrované odesílání zůstává zablokované.",
    "Žádné zrušené naplánované koncepty.",
    "Dříve vydané oprávnění k běžnému nahrávání ještě vyprší. Nový šifrovaný text funguje po ověření; šifrované soubory budou dostupné po skončení doby nahrávání."
  ],
  "sv": [
    "Övergång till kryptering väntar",
    "Vanlig sändning är stängd. Nya meddelanden kräver verifierad kryptering. Tidigare vanliga meddelanden förblir läsbara för servern i det separata äldre arkivet.",
    "Krypteringskonfiguration är inte tillgänglig. Vanlig sändning förblir låst.",
    "Avbrutna schemalagda utkast",
    "Endast avsändaren kan se dessa avbrutna schemalagda utkast. De skickas inte automatiskt. Skriv ett nytt krypterat meddelande efter verifiering om du vill skicka texten.",
    "Avbrutet utkast — inte skickat",
    "Samtalet överskrider den aktuella gränsen på {limit} medlemmar. Ingen har tagits bort. Okrypterade meddelanden är fortfarande blockerade.",
    "Inga avbrutna schemalagda utkast.",
    "Ett tidigare utfärdat vanligt uppladdningstillstånd håller fortfarande på att löpa ut. Ny krypterad text fungerar när gruppen är klar; krypterade filer blir tillgängliga efter uppladdningsfönstret."
  ],
  "tr": [
    "Şifrelemeye geçiş bekleniyor",
    "Normal gönderim kapalıdır. Yeni mesajlar doğrulanmış şifreleme gerektirir. Önceki normal mesajlar ayrı eski arşivde sunucu tarafından okunabilir kalır.",
    "Şifreleme kurulumu kullanılamıyor. Normal gönderim kilitli kalır.",
    "İptal edilmiş zamanlanmış taslaklar",
    "Bu iptal edilmiş zamanlanmış taslakları yalnızca gönderen görebilir. Otomatik gönderilmeyecekler. Metni göndermek istiyorsanız doğrulamadan sonra yeni bir şifreli mesaj yazın.",
    "İptal edilmiş taslak — gönderilmedi",
    "Bu sohbet şu anki {limit} üye sınırını aşıyor. Kimse çıkarılmadı. Şifresiz gönderim kapalı kalır.",
    "İptal edilmiş zamanlanmış taslak yok.",
    "Daha önce verilen normal yükleme izninin süresi henüz dolmadı. Hazır olduğunda yeni şifreli metin çalışır; şifreli dosyalar yükleme süresi sona erdiğinde kullanılabilir."
  ],
  "ja": [
    "暗号化への移行待ち",
    "通常の送信は終了しました。新しいメッセージには検証済みの暗号化が必要です。以前の通常のメッセージは別の旧履歴アーカイブでサーバーから読み取り可能なままです。",
    "暗号化の設定を利用できません。通常の送信はロックされたままです。",
    "取り消された予約送信の下書き",
    "取り消された予約送信の下書きは送信者だけが閲覧できます。自動的に送信されることはありません。テキストを送信したい場合は、検証後に新しい暗号化メッセージを作成してください。",
    "取り消された下書き — 未送信",
    "この会話の参加者数は現在の上限（{limit} 人）を超えています。削除された参加者はいません。暗号化されていないメッセージは送信できません。",
    "取り消された予約送信の下書きはありません。",
    "以前に発行した通常のアップロード許可はまだ期限切れになっていません。準備完了後は新しい暗号化テキストを送信でき、アップロード期限が終了すると暗号化ファイルが利用できます。"
  ],
  "ko": [
    "암호화 전환 대기 중",
    "일반 메시지 보내기가 종료되었습니다. 새 메시지에는 검증된 암호화가 필요합니다. 이전 일반 메시지는 별도의 기존 기록 보관함에서 서버가 읽을 수 있습니다.",
    "암호화 설정을 사용할 수 없습니다. 일반 메시지 보내기는 계속 잠겨 있습니다.",
    "취소된 예약 초안",
    "취소된 예약 초안은 발신자만 볼 수 있습니다. 자동으로 발송되지 않습니다. 텍스트를 보내려면 확인 후 새 암호화 메시지를 작성하세요.",
    "취소된 초안 — 보내지 않음",
    "이 대화의 참여자 수가 현재 한도({limit}명)를 초과합니다. 제외된 사람은 없습니다. 암호화되지 않은 메시지는 보낼 수 없습니다.",
    "취소된 예약 초안이 없습니다.",
    "이전에 발급된 일반 업로드 권한이 아직 만료되지 않았습니다. 준비되면 새 암호화 텍스트를 보낼 수 있으며, 업로드 기간이 끝나면 암호화 파일을 사용할 수 있습니다."
  ],
  "id": [
    "Transisi ke enkripsi tertunda",
    "Pengiriman biasa ditutup. Pesan baru memerlukan enkripsi terverifikasi. Pesan biasa sebelumnya tetap dapat dibaca server dalam arsip lama yang terpisah.",
    "Penyiapan enkripsi tidak tersedia. Pengiriman biasa tetap terkunci.",
    "Draf terjadwal yang dibatalkan",
    "Hanya pengirimnya yang dapat melihat draf terjadwal yang dibatalkan ini. Draf tidak akan dikirim otomatis. Tulis pesan terenkripsi baru setelah verifikasi jika ingin mengirim teksnya.",
    "Draf dibatalkan — tidak dikirim",
    "Jumlah anggota percakapan ini melebihi batas saat ini ({limit}). Tidak ada yang dikeluarkan. Pengiriman tanpa enkripsi tetap diblokir.",
    "Tidak ada draf terjadwal yang dibatalkan.",
    "Izin unggah biasa yang sebelumnya diterbitkan belum kedaluwarsa. Teks terenkripsi baru berfungsi saat siap; berkas terenkripsi tersedia setelah jendela unggah ditutup."
  ],
  "vi": [
    "Đang chờ chuyển sang mã hóa",
    "Việc gửi tin nhắn thông thường đã đóng. Tin nhắn mới cần mã hóa đã xác minh. Máy chủ vẫn có thể đọc tin nhắn thông thường trước đây trong kho lưu trữ riêng.",
    "Không thể thiết lập mã hóa. Việc gửi thông thường vẫn bị khóa.",
    "Bản nháp đã lên lịch bị hủy",
    "Chỉ người gửi mới có thể xem các bản nháp đã lên lịch bị hủy này. Chúng sẽ không tự động được gửi. Hãy viết tin nhắn mã hóa mới sau khi xác minh nếu muốn gửi nội dung.",
    "Bản nháp bị hủy — chưa gửi",
    "Cuộc trò chuyện vượt quá giới hạn hiện tại là {limit} thành viên. Không ai bị xóa. Tin nhắn không mã hóa vẫn bị chặn.",
    "Không có bản nháp đã lên lịch bị hủy.",
    "Quyền tải lên thông thường được cấp trước đó vẫn đang chờ hết hạn. Có thể gửi văn bản mã hóa mới khi sẵn sàng; tệp mã hóa sẽ khả dụng sau khi thời hạn tải lên kết thúc."
  ],
  "th": [
    "รอการเปลี่ยนไปใช้การเข้ารหัส",
    "ปิดการส่งข้อความทั่วไปแล้ว ข้อความใหม่ต้องใช้การเข้ารหัสที่ตรวจสอบแล้ว ข้อความทั่วไปก่อนหน้านี้ยังอ่านได้โดยเซิร์ฟเวอร์ในคลังประวัติเดิมที่แยกต่างหาก",
    "ไม่สามารถตั้งค่าการเข้ารหัสได้ การส่งข้อความทั่วไปยังคงถูกล็อก",
    "แบบร่างที่กำหนดเวลาส่งและถูกยกเลิก",
    "เฉพาะผู้ส่งเท่านั้นที่ดูแบบร่างที่กำหนดเวลาส่งและถูกยกเลิกเหล่านี้ได้ ระบบจะไม่ส่งโดยอัตโนมัติ หากต้องการส่งข้อความ ให้เขียนข้อความเข้ารหัสใหม่หลังจากตรวจสอบแล้ว",
    "แบบร่างถูกยกเลิก — ไม่ได้ส่ง",
    "จำนวนสมาชิกในการสนทนานี้เกินขีดจำกัดปัจจุบันที่ {limit} คน ไม่มีใครถูกนำออก และยังส่งข้อความที่ไม่ได้เข้ารหัสไม่ได้",
    "ไม่มีแบบร่างที่กำหนดเวลาส่งและถูกยกเลิก",
    "สิทธิ์อัปโหลดไฟล์แบบทั่วไปที่ออกก่อนหน้านี้ยังไม่หมดอายุ เมื่อพร้อมแล้วจะส่งข้อความเข้ารหัสใหม่ได้ และจะส่งไฟล์เข้ารหัสได้เมื่อช่วงเวลาอัปโหลดสิ้นสุดลง"
  ],
  "hi": [
    "एन्क्रिप्शन पर जाना लंबित है",
    "सामान्य संदेश भेजना बंद है। नए संदेशों के लिए सत्यापित एन्क्रिप्शन आवश्यक है। पुराने सामान्य संदेश अलग पुराने संग्रह में सर्वर द्वारा पढ़े जा सकते हैं।",
    "एन्क्रिप्शन सेटअप उपलब्ध नहीं है। सामान्य संदेश भेजना बंद रहेगा।",
    "रद्द किए गए निर्धारित ड्राफ़्ट",
    "इन रद्द किए गए निर्धारित ड्राफ़्ट को केवल प्रेषक देख सकता है। ये अपने आप नहीं भेजे जाएँगे। यदि टेक्स्ट भेजना चाहते हैं तो सत्यापन के बाद नया एन्क्रिप्टेड संदेश लिखें।",
    "रद्द ड्राफ़्ट — भेजा नहीं गया",
    "इस बातचीत में सदस्यों की मौजूदा सीमा ({limit}) पार हो गई है। किसी को हटाया नहीं गया है। बिना एन्क्रिप्शन के संदेश भेजना अभी भी बंद है।",
    "कोई रद्द किया गया निर्धारित ड्राफ़्ट नहीं है।",
    "पहले जारी सामान्य अपलोड अनुमति अभी समाप्त नहीं हुई है। तैयार होने पर नया एन्क्रिप्टेड टेक्स्ट भेज सकते हैं; अपलोड अवधि समाप्त होने पर एन्क्रिप्टेड फ़ाइलें उपलब्ध होंगी।"
  ],
  "ro": [
    "Trecerea la criptare în așteptare",
    "Trimiterea obișnuită este închisă. Mesajele noi necesită criptare verificată. Mesajele obișnuite anterioare rămân lizibile de server în arhiva veche separată.",
    "Configurarea criptării nu este disponibilă. Trimiterea obișnuită rămâne blocată.",
    "Ciorne programate anulate",
    "Numai expeditorul poate vedea aceste ciorne programate anulate. Nu vor fi trimise automat. Scrie un mesaj criptat nou după verificare dacă dorești să trimiți textul.",
    "Ciornă anulată — netrimisă",
    "Conversația depășește limita actuală de {limit} membri. Nimeni nu a fost eliminat. Trimiterea fără criptare rămâne blocată.",
    "Nu există ciorne programate anulate.",
    "O autorizație anterioară de încărcare obișnuită încă expiră. Textul criptat nou funcționează când este pregătit; fișierele criptate vor fi disponibile după închiderea intervalului de încărcare."
  ],
  "el": [
    "Εκκρεμεί μετάβαση σε κρυπτογράφηση",
    "Η απλή αποστολή έχει κλείσει. Τα νέα μηνύματα απαιτούν επαληθευμένη κρυπτογράφηση. Ο διακομιστής μπορεί ακόμη να διαβάσει τα προηγούμενα απλά μηνύματα στο ξεχωριστό παλαιό αρχείο.",
    "Η ρύθμιση κρυπτογράφησης δεν είναι διαθέσιμη. Η απλή αποστολή παραμένει κλειδωμένη.",
    "Ακυρωμένα προγραμματισμένα πρόχειρα",
    "Μόνο ο αποστολέας μπορεί να δει αυτά τα ακυρωμένα προγραμματισμένα πρόχειρα. Δεν θα αποσταλούν αυτόματα. Γράψτε νέο κρυπτογραφημένο μήνυμα μετά την επαλήθευση αν θέλετε να στείλετε το κείμενο.",
    "Ακυρωμένο πρόχειρο — δεν εστάλη",
    "Η συνομιλία ξεπερνά το τρέχον όριο των {limit} μελών. Δεν αφαιρέθηκε κανείς. Η αποστολή χωρίς κρυπτογράφηση παραμένει αποκλεισμένη.",
    "Δεν υπάρχουν ακυρωμένα προγραμματισμένα πρόχειρα.",
    "Μια προηγούμενη άδεια απλής μεταφόρτωσης δεν έχει λήξει ακόμη. Το νέο κρυπτογραφημένο κείμενο λειτουργεί όταν είναι έτοιμο· τα κρυπτογραφημένα αρχεία θα είναι διαθέσιμα μετά τη λήξη του χρονικού παραθύρου μεταφόρτωσης."
  ],
  "hu": [
    "Átállás titkosításra függőben",
    "A hagyományos küldés lezárult. Az új üzenetekhez ellenőrzött titkosítás szükséges. A korábbi hagyományos üzenetek a külön régi archívumban továbbra is olvashatók a szerver számára.",
    "A titkosítás beállítása nem érhető el. A hagyományos küldés zárolva marad.",
    "Visszavont ütemezett piszkozatok",
    "Ezeket a visszavont ütemezett piszkozatokat csak a feladó láthatja. Automatikusan nem kerülnek elküldésre. Ha a szöveget elküldenéd, az ellenőrzés után írj új titkosított üzenetet.",
    "Visszavont piszkozat — nincs elküldve",
    "A beszélgetés létszáma meghaladja a jelenlegi {limit} fős korlátot. Senkit sem távolítottunk el. Titkosítás nélkül továbbra sem lehet küldeni.",
    "Nincsenek visszavont ütemezett piszkozatok.",
    "Egy korábban kiadott hagyományos feltöltési engedély még nem járt le. Az új titkosított szöveg készenlét után küldhető; a titkosított fájlok a feltöltési időablak lezárulta után lesznek elérhetők."
  ],
  "da": [
    "Afventer overgang til kryptering",
    "Almindelig afsendelse er lukket. Nye beskeder kræver verificeret kryptering. Tidligere almindelige beskeder kan fortsat læses af serveren i det separate gamle arkiv.",
    "Krypteringsopsætning er ikke tilgængelig. Almindelig afsendelse forbliver låst.",
    "Annullerede planlagte kladder",
    "Kun afsenderen kan se disse annullerede planlagte kladder. De sendes ikke automatisk. Skriv en ny krypteret besked efter verificering, hvis du vil sende teksten.",
    "Annulleret kladde — ikke sendt",
    "Samtalen overskrider den nuværende grænse på {limit} medlemmer. Ingen er fjernet. Afsendelse uden kryptering er stadig blokeret.",
    "Ingen annullerede planlagte kladder.",
    "En tidligere udstedt almindelig uploadtilladelse er endnu ikke udløbet. Ny krypteret tekst fungerer, når gruppen er klar; krypterede filer bliver tilgængelige, når uploadvinduet lukker."
  ],
  "fi": [
    "Siirtyminen salaukseen kesken",
    "Tavallinen lähettäminen on suljettu. Uudet viestit vaativat varmennetun salauksen. Aiemmat tavalliset viestit pysyvät palvelimen luettavissa erillisessä vanhassa arkistossa.",
    "Salauksen määritys ei ole käytettävissä. Tavallinen lähettäminen pysyy lukittuna.",
    "Perutut ajastetut luonnokset",
    "Vain lähettäjä voi nähdä nämä perutut ajastetut luonnokset. Niitä ei lähetetä automaattisesti. Jos haluat lähettää tekstin, kirjoita uusi salattu viesti varmennuksen jälkeen.",
    "Peruttu luonnos — ei lähetetty",
    "Keskustelun osallistujamäärä ylittää nykyisen rajan ({limit}). Ketään ei ole poistettu. Salaamattomien viestien lähetys on edelleen estetty.",
    "Ei peruttuja ajastettuja luonnoksia.",
    "Aiemmin myönnetty tavallinen latausoikeus ei ole vielä vanhentunut. Uusi salattu teksti toimii, kun ryhmä on valmis; salatut tiedostot tulevat saataville latausajan päätyttyä."
  ],
  "nb": [
    "Overgang til kryptering venter",
    "Vanlig sending er stengt. Nye meldinger krever verifisert kryptering. Tidligere vanlige meldinger er fortsatt lesbare for serveren i det separate gamle arkivet.",
    "Krypteringsoppsett er ikke tilgjengelig. Vanlig sending forblir låst.",
    "Avbrutte planlagte utkast",
    "Bare avsenderen kan se disse avbrutte planlagte utkastene. De sendes ikke automatisk. Skriv en ny kryptert melding etter verifisering hvis du vil sende teksten.",
    "Avbrutt utkast — ikke sendt",
    "Samtalen overskrider den nåværende grensen på {limit} medlemmer. Ingen er fjernet. Sending uten kryptering er fortsatt blokkert.",
    "Ingen avbrutte planlagte utkast.",
    "En tidligere utstedt vanlig opplastingstillatelse har ennå ikke utløpt. Ny kryptert tekst fungerer når gruppen er klar; krypterte filer blir tilgjengelige når opplastingsvinduet lukkes."
  ],
  "zh-Hans": [
    "等待切换为加密",
    "普通消息发送已关闭。新消息需要经过验证的加密。此前的普通消息仍可由服务器在单独的旧档案中读取。",
    "加密设置不可用。普通消息发送仍处于锁定状态。",
    "已取消的定时草稿",
    "只有发送者可以查看这些已取消的定时草稿。它们不会自动发送。如果想发送文本，请在验证后编写新的加密消息。",
    "已取消的草稿 — 未发送",
    "此对话的人数超过当前上限（{limit} 人）。没有成员被移除，仍无法发送未加密消息。",
    "没有已取消的定时草稿。",
    "之前发放的普通上传权限尚未过期。准备就绪后可发送新的加密文本；上传窗口关闭后可使用加密文件。"
  ],
  "zh-Hant": [
    "等待切換為加密",
    "一般訊息傳送已關閉。新訊息需要經過驗證的加密。先前的一般訊息仍可由伺服器在獨立的舊檔案中讀取。",
    "加密設定無法使用。一般訊息傳送仍處於鎖定狀態。",
    "已取消的排程草稿",
    "只有傳送者可以查看這些已取消的排程草稿。它們不會自動傳送。如果要傳送文字，請在驗證後編寫新的加密訊息。",
    "已取消的草稿 — 未傳送",
    "此對話的人數超過目前上限（{limit} 人）。沒有成員被移除，仍無法傳送未加密訊息。",
    "沒有已取消的排程草稿。",
    "先前發放的一般上傳權限尚未過期。準備就緒後可傳送新的加密文字；上傳期限結束後可使用加密檔案。"
  ]
} as const satisfies Record<LanguagePreference, Words>;

export function nativeRequiredLegacyCopy(language: LanguagePreference, memberLimit: 4 | 8 = 4) {
  const [frozen, boundary, unavailable, heldTitle, heldBoundary, heldDraft, tooLarge, heldEmpty, uploadDraining] = labels[language];
  return { frozen, boundary, unavailable, heldTitle, heldBoundary, heldDraft, tooLarge: tooLarge.replace("{limit}", new Intl.NumberFormat(language).format(memberLimit)), heldEmpty, uploadDraining };
}
