import type { LanguagePreference } from "../preferences";

type Words = readonly [exchange: string, delivery: string, copy: string, copied: string, manual: string];
const words = {
  en: [
    "Exchange these public device fingerprints through a trusted channel outside Incommon. You can do this at different times.",
    "Once you both verify your devices and finish setup, you can send encrypted texts even when the other person is offline.",
    "Copy fingerprint", "Fingerprint copied.", "Copy the fingerprint manually from the field."
  ],
  pl: [
    "Wymieńcie się publicznymi odciskami kluczy urządzeń zaufanym kanałem poza Incommon. Nie musicie tego robić jednocześnie.",
    "Gdy oboje zweryfikujecie urządzenia i dokończycie konfigurację, możesz wysyłać zaszyfrowane wiadomości tekstowe, nawet gdy druga osoba jest offline.",
    "Kopiuj odcisk", "Skopiowano odcisk klucza.", "Skopiuj odcisk klucza ręcznie z pola."
  ],
  de: [
    "Tauscht die öffentlichen Fingerabdrücke eurer Geräte über einen vertrauten Kanal außerhalb von Incommon aus. Das geht auch zeitversetzt.",
    "Sobald ihr beide eure Geräte überprüft und die Einrichtung abgeschlossen habt, kannst du verschlüsselte Textnachrichten senden, auch wenn die andere Person offline ist.",
    "Fingerabdruck kopieren", "Fingerabdruck kopiert.", "Kopiere den Fingerabdruck manuell aus dem Feld."
  ],
  es: [
    "Intercambiad las huellas públicas de vuestros dispositivos por un canal de confianza fuera de Incommon. Podéis hacerlo en momentos distintos.",
    "Cuando ambos hayáis verificado los dispositivos y terminado la configuración, podrás enviar mensajes de texto cifrados aunque la otra persona no esté conectada.",
    "Copiar huella", "Huella copiada.", "Copia la huella manualmente desde el campo."
  ],
  fr: [
    "Échangez les empreintes publiques de vos appareils par un canal de confiance en dehors d’Incommon. Vous pouvez le faire à des moments différents.",
    "Une fois les appareils vérifiés et la configuration terminée des deux côtés, vous pouvez envoyer du texte chiffré même si l’autre personne est hors ligne.",
    "Copier l’empreinte", "Empreinte copiée.", "Copiez l’empreinte manuellement depuis le champ."
  ],
  uk: [
    "Обміняйтеся публічними відбитками ключів пристроїв через довірений канал поза Incommon. Це можна зробити в різний час.",
    "Коли ви обоє перевірите пристрої та завершите налаштування, можна буде надсилати зашифровані текстові повідомлення, навіть якщо співрозмовник не в мережі.",
    "Копіювати відбиток", "Відбиток скопійовано.", "Скопіюйте відбиток із поля вручну."
  ],
  it: [
    "Scambiatevi le impronte pubbliche dei dispositivi tramite un canale fidato esterno a Incommon. Potete farlo in momenti diversi.",
    "Quando avrete entrambi verificato i dispositivi e completato la configurazione, potrai inviare messaggi di testo cifrati anche se l’altra persona è offline.",
    "Copia impronta", "Impronta copiata.", "Copia manualmente l’impronta dal campo."
  ],
  "pt-BR": [
    "Troquem as impressões digitais públicas dos dispositivos por um canal confiável fora do Incommon. Isso pode ser feito em momentos diferentes.",
    "Quando ambos verificarem os dispositivos e concluírem a configuração, você poderá enviar mensagens de texto criptografadas mesmo que a outra pessoa esteja offline.",
    "Copiar impressão digital", "Impressão digital copiada.", "Copie manualmente a impressão digital do campo."
  ],
  nl: [
    "Wissel de openbare vingerafdrukken van jullie apparaten uit via een vertrouwd kanaal buiten Incommon. Dat hoeft niet tegelijkertijd.",
    "Zodra jullie beiden de apparaten hebben geverifieerd en de installatie hebben afgerond, kun je versleutelde tekstberichten sturen, ook als de ander offline is.",
    "Vingerafdruk kopiëren", "Vingerafdruk gekopieerd.", "Kopieer de vingerafdruk handmatig uit het veld."
  ],
  cs: [
    "Vyměňte si veřejné otisky klíčů zařízení důvěryhodným kanálem mimo Incommon. Nemusíte to dělat současně.",
    "Až oba ověříte zařízení a dokončíte nastavení, můžete posílat šifrované textové zprávy, i když druhý člověk není online.",
    "Kopírovat otisk", "Otisk byl zkopírován.", "Zkopírujte otisk z pole ručně."
  ],
  sv: [
    "Utbyt enheternas offentliga nyckelfingeravtryck via en betrodd kanal utanför Incommon. Ni kan göra det vid olika tillfällen.",
    "När båda har verifierat sina enheter och slutfört inställningarna kan du skicka krypterade textmeddelanden även när den andra personen är offline.",
    "Kopiera fingeravtryck", "Fingeravtrycket kopierades.", "Kopiera fingeravtrycket från fältet manuellt."
  ],
  tr: [
    "Cihazlarınızın herkese açık anahtar parmak izlerini Incommon dışında güvenilir bir kanaldan paylaşın. Bunu farklı zamanlarda yapabilirsiniz.",
    "İkiniz de cihazlarınızı doğrulayıp kurulumu tamamladığınızda, diğer kişi çevrimdışıyken de şifreli metin mesajı gönderebilirsiniz.",
    "Parmak izini kopyala", "Parmak izi kopyalandı.", "Alandaki parmak izini elle kopyalayın."
  ],
  ja: [
    "Incommon 以外の信頼できる連絡手段で、端末の公開フィンガープリントを交換してください。同時に行う必要はありません。",
    "双方が端末の確認と設定を終えると、相手がオフラインでも暗号化されたテキストを送れます。",
    "フィンガープリントをコピー", "フィンガープリントをコピーしました。", "欄内のフィンガープリントを手動でコピーしてください。"
  ],
  ko: [
    "Incommon 외부의 신뢰할 수 있는 연락 수단으로 기기의 공개 키 지문을 교환하세요. 서로 다른 시간에 해도 됩니다.",
    "두 사람 모두 기기 확인과 설정을 마치면 상대방이 오프라인이어도 암호화된 문자 메시지를 보낼 수 있습니다.",
    "키 지문 복사", "키 지문이 복사되었습니다.", "입력란의 키 지문을 직접 복사하세요."
  ],
  id: [
    "Tukarkan sidik jari kunci publik perangkat melalui saluran tepercaya di luar Incommon. Kalian bisa melakukannya pada waktu yang berbeda.",
    "Setelah kalian berdua memverifikasi perangkat dan menyelesaikan penyiapan, kamu bisa mengirim pesan teks terenkripsi meskipun orang lain sedang luring.",
    "Salin sidik jari", "Sidik jari disalin.", "Salin sidik jari secara manual dari kolom."
  ],
  vi: [
    "Trao đổi dấu vân tay khóa công khai của thiết bị qua một kênh đáng tin cậy bên ngoài Incommon. Hai người không cần làm việc này cùng lúc.",
    "Khi cả hai đã xác minh thiết bị và hoàn tất thiết lập, bạn có thể gửi tin nhắn văn bản được mã hóa ngay cả khi người kia ngoại tuyến.",
    "Sao chép dấu vân tay", "Đã sao chép dấu vân tay.", "Hãy sao chép thủ công dấu vân tay trong ô."
  ],
  th: [
    "แลกลายนิ้วมือของกุญแจสาธารณะของอุปกรณ์ผ่านช่องทางที่เชื่อถือได้นอก Incommon โดยไม่จำเป็นต้องทำพร้อมกัน",
    "เมื่อทั้งคู่ยืนยันอุปกรณ์และตั้งค่าเสร็จแล้ว คุณจะส่งข้อความที่เข้ารหัสได้แม้อีกฝ่ายจะออฟไลน์",
    "คัดลอกลายนิ้วมือ", "คัดลอกลายนิ้วมือแล้ว", "โปรดคัดลอกลายนิ้วมือจากช่องด้วยตนเอง"
  ],
  hi: [
    "अपने उपकरणों की सार्वजनिक कुंजी के फ़िंगरप्रिंट Incommon से बाहर किसी भरोसेमंद माध्यम से साझा करें। आप दोनों यह अलग-अलग समय पर कर सकते हैं।",
    "जब आप दोनों अपने उपकरणों का सत्यापन और सेटअप पूरा कर लें, तो आप दूसरे व्यक्ति के ऑफ़लाइन होने पर भी एन्क्रिप्ट किए गए टेक्स्ट संदेश भेज सकते हैं।",
    "फ़िंगरप्रिंट कॉपी करें", "फ़िंगरप्रिंट कॉपी हो गया।", "फ़ील्ड से फ़िंगरप्रिंट खुद कॉपी करें।"
  ],
  ro: [
    "Faceți schimb de amprente publice ale dispozitivelor printr-un canal de încredere din afara Incommon. Nu trebuie să faceți asta în același timp.",
    "După ce amândoi verificați dispozitivele și finalizați configurarea, poți trimite mesaje text criptate chiar dacă cealaltă persoană este offline.",
    "Copiază amprenta", "Amprenta a fost copiată.", "Copiază manual amprenta din câmp."
  ],
  el: [
    "Ανταλλάξτε τα δημόσια αποτυπώματα κλειδιών των συσκευών σας από ένα έμπιστο κανάλι εκτός Incommon. Δεν χρειάζεται να το κάνετε ταυτόχρονα.",
    "Αφού επαληθεύσετε και οι δύο τις συσκευές σας και ολοκληρώσετε τη ρύθμιση, μπορείτε να στείλετε κρυπτογραφημένα μηνύματα κειμένου ακόμη κι αν το άλλο άτομο είναι εκτός σύνδεσης.",
    "Αντιγραφή αποτυπώματος", "Το αποτύπωμα αντιγράφηκε.", "Αντιγράψτε το αποτύπωμα χειροκίνητα από το πεδίο."
  ],
  hu: [
    "Cseréljétek ki az eszközök nyilvános kulcsának ujjlenyomatát egy megbízható csatornán az Incommonon kívül. Nem kell egyszerre megtennetek.",
    "Miután mindketten ellenőriztétek az eszközöket és befejeztétek a beállítást, akkor is küldhetsz titkosított szöveges üzenetet, ha a másik fél éppen nincs online.",
    "Ujjlenyomat másolása", "Az ujjlenyomat kimásolva.", "Másold ki kézzel az ujjlenyomatot a mezőből."
  ],
  da: [
    "Udveksl enhedernes offentlige nøglefingeraftryk via en betroet kanal uden for Incommon. I kan gøre det på forskellige tidspunkter.",
    "Når I begge har bekræftet jeres enheder og afsluttet opsætningen, kan du sende krypterede tekstbeskeder, selv når den anden er offline.",
    "Kopiér fingeraftryk", "Fingeraftrykket er kopieret.", "Kopiér fingeraftrykket manuelt fra feltet."
  ],
  fi: [
    "Vaihtakaa laitteiden julkisten avainten sormenjäljet luotetun kanavan kautta Incommonin ulkopuolella. Tämän voi tehdä eri aikaan.",
    "Kun molemmat ovat vahvistaneet laitteensa ja saaneet asetukset valmiiksi, voit lähettää salattuja tekstiviestejä, vaikka toinen ei olisi verkossa.",
    "Kopioi sormenjälki", "Sormenjälki kopioitu.", "Kopioi sormenjälki kentästä käsin."
  ],
  nb: [
    "Utveksle enhetenes offentlige nøkkelfingeravtrykk via en pålitelig kanal utenfor Incommon. Dere kan gjøre det til ulike tider.",
    "Når begge har bekreftet enhetene sine og fullført oppsettet, kan du sende krypterte tekstmeldinger selv når den andre er frakoblet.",
    "Kopier fingeravtrykk", "Fingeravtrykket er kopiert.", "Kopier fingeravtrykket manuelt fra feltet."
  ],
  "zh-Hans": [
    "请通过 Incommon 以外可信的渠道交换设备的公钥指纹。双方不必同时操作。",
    "双方验证设备并完成设置后，即使对方离线，你也可以发送加密文字消息。",
    "复制指纹", "已复制指纹。", "请手动复制框中的指纹。"
  ],
  "zh-Hant": [
    "請透過 Incommon 以外可信任的管道交換裝置的公開金鑰指紋。雙方不必同時操作。",
    "雙方驗證裝置並完成設定後，即使對方離線，你也可以傳送加密文字訊息。",
    "複製指紋", "已複製指紋。", "請手動複製欄位中的指紋。"
  ],
} satisfies Record<LanguagePreference, Words>;

// These are admission deadlines for the new signed asynchronous setup, not
// lifetimes of MLS keys, room history, messages, or encryption itself.
const windows = {
  en: ["Setup can take up to 7 days. A published device key package can be accepted for up to 24 hours.", "Your signed approval to close ordinary sending is valid for up to 24 hours, even if you go offline."],
  pl: ["Na konfigurację macie do 7 dni. Opublikowany pakiet kluczy urządzenia można zaakceptować przez maksymalnie 24 godziny.", "Twoja podpisana zgoda na zamknięcie zwykłego wysyłania jest ważna maksymalnie 24 godziny, nawet gdy jesteś offline."],
  de: ["Für die Einrichtung habt ihr bis zu 7 Tage. Ein veröffentlichtes Schlüsselpaket eines Geräts kann bis zu 24 Stunden lang angenommen werden.", "Deine signierte Zustimmung zum Beenden des normalen Versands gilt bis zu 24 Stunden, auch wenn du offline gehst."],
  es: ["Tenéis hasta 7 días para completar la configuración. Se puede aceptar un paquete de claves publicado por un dispositivo durante un máximo de 24 horas.", "Tu autorización firmada para cerrar el envío ordinario es válida hasta 24 horas, incluso si te desconectas."],
  fr: ["Vous avez jusqu’à 7 jours pour terminer la configuration. Un paquet de clés publié par un appareil peut être accepté pendant 24 heures au maximum.", "Votre accord signé pour mettre fin aux envois ordinaires reste valable jusqu’à 24 heures, même hors ligne."],
  uk: ["На налаштування є до 7 днів. Опублікований пакет ключів пристрою можна прийняти протягом щонайбільше 24 годин.", "Ваша підписана згода на припинення звичайного надсилання діє до 24 годин, навіть коли ви не в мережі."],
  it: ["Avete fino a 7 giorni per completare la configurazione. Il pacchetto di chiavi pubblicato da un dispositivo può essere accettato per un massimo di 24 ore.", "Il tuo consenso firmato alla chiusura dell’invio ordinario vale fino a 24 ore, anche se ti disconnetti."],
  "pt-BR": ["Vocês têm até 7 dias para concluir a configuração. Um pacote de chaves publicado por um dispositivo pode ser aceito por até 24 horas.", "Sua autorização assinada para encerrar o envio comum vale por até 24 horas, mesmo que você fique offline."],
  nl: ["Jullie hebben tot 7 dagen om de apparaten in te stellen. Een gepubliceerd sleutelpakket van een apparaat kan tot 24 uur lang worden geaccepteerd.", "Je ondertekende toestemming om gewone verzending te sluiten geldt tot 24 uur, ook als je offline gaat."],
  cs: ["Na nastavení máte až 7 dní. Zveřejněný balíček klíčů zařízení lze přijmout nejvýše 24 hodin po zveřejnění.", "Váš podepsaný souhlas s ukončením běžného odesílání platí až 24 hodin, i když se odpojíte."],
  sv: ["Ni har upp till 7 dagar på er att slutföra inställningarna. Ett publicerat nyckelpaket från en enhet kan godkännas i högst 24 timmar.", "Ditt signerade godkännande av att avsluta vanlig sändning gäller i upp till 24 timmar, även om du går offline."],
  tr: ["Kurulumu tamamlamak için en fazla 7 gününüz var. Cihazın yayımladığı anahtar paketi en fazla 24 saat içinde kabul edilebilir.", "Normal gönderimi kapatmaya yönelik imzalı onayınız, çevrimdışı olsanız bile en fazla 24 saat geçerlidir."],
  ja: ["設定の期限は最長7日間です。端末が公開した鍵パッケージは最長24時間、受け入れることができます。", "通常の送信を終了するための署名付き同意は、オフラインになっても最長24時間有効です。"],
  ko: ["설정 기한은 최대 7일입니다. 기기가 게시한 키 패키지는 최대 24시간 동안 수락할 수 있습니다.", "일반 메시지 전송을 종료하는 서명된 동의는 오프라인 상태가 되어도 최대 24시간 동안 유효합니다."],
  id: ["Kalian punya waktu hingga 7 hari untuk menyelesaikan penyiapan. Paket kunci yang dipublikasikan perangkat dapat diterima selama maksimal 24 jam.", "Persetujuan bertanda tangan untuk menghentikan pengiriman biasa berlaku hingga 24 jam, meskipun kamu luring."],
  vi: ["Hai người có tối đa 7 ngày để thiết lập. Gói khóa do thiết bị công bố có thể được chấp nhận trong tối đa 24 giờ.", "Sự chấp thuận có chữ ký của bạn để ngừng gửi tin nhắn thông thường có hiệu lực tối đa 24 giờ, kể cả khi bạn ngoại tuyến."],
  th: ["คุณทั้งคู่มีเวลาตั้งค่าสูงสุด 7 วัน โดยจะรับชุดกุญแจที่อุปกรณ์เผยแพร่ได้ภายในเวลาไม่เกิน 24 ชั่วโมง", "การอนุมัติที่คุณลงนามเพื่อปิดการส่งข้อความแบบปกติมีผลสูงสุด 24 ชั่วโมง แม้คุณออฟไลน์"],
  hi: ["सेटअप पूरा करने के लिए अधिकतम 7 दिन हैं। किसी उपकरण का प्रकाशित कुंजी पैकेज अधिकतम 24 घंटे तक स्वीकार किया जा सकता है।", "सामान्य संदेश भेजना बंद करने की आपकी हस्ताक्षरित सहमति अधिकतम 24 घंटे तक मान्य रहती है, भले ही आप ऑफ़लाइन हो जाएँ।"],
  ro: ["Aveți la dispoziție cel mult 7 zile pentru configurare. Un pachet de chei publicat de un dispozitiv poate fi acceptat timp de cel mult 24 de ore.", "Acordul tău semnat pentru închiderea trimiterii obișnuite este valabil până la 24 de ore, chiar dacă te deconectezi."],
  el: ["Έχετε έως 7 ημέρες για να ολοκληρώσετε τη ρύθμιση. Ένα δημοσιευμένο πακέτο κλειδιών συσκευής μπορεί να γίνει αποδεκτό για έως 24 ώρες.", "Η υπογεγραμμένη συγκατάθεσή σας για τη διακοπή της κανονικής αποστολής ισχύει για έως 24 ώρες, ακόμη κι αν αποσυνδεθείτε."],
  hu: ["A beállításra legfeljebb 7 nap áll rendelkezésetekre. Az eszköz által közzétett kulcscsomag legfeljebb 24 órán át fogadható el.", "A hagyományos küldés lezárásához adott, aláírt jóváhagyásod legfeljebb 24 óráig érvényes, akkor is, ha közben kilépsz a hálózatról."],
  da: ["I har op til 7 dage til opsætningen. En nøglepakke udgivet af en enhed kan accepteres i op til 24 timer.", "Din underskrevne godkendelse af at lukke for almindelig afsendelse gælder i op til 24 timer, også hvis du går offline."],
  fi: ["Asetusten määrittämiseen on enintään 7 päivää. Laitteen julkaiseman avainpaketin voi hyväksyä enintään 24 tunnin ajan.", "Allekirjoittamasi hyväksyntä tavallisen viestien lähetyksen lopettamiseen on voimassa enintään 24 tuntia, vaikka et olisi verkossa."],
  nb: ["Dere har opptil 7 dager til å fullføre oppsettet. En nøkkelpakke publisert av en enhet kan godtas i opptil 24 timer.", "Ditt signerte samtykke til å avslutte vanlig sending er gyldig i opptil 24 timer, selv om du går frakoblet."],
  "zh-Hans": ["设置期限最长为 7 天。设备发布的密钥包可在最多 24 小时内被接受。", "你签署的关闭普通发送的批准最长有效 24 小时，即使你离线也有效。"],
  "zh-Hant": ["設定期限最長為 7 天。裝置發布的金鑰套件可在最多 24 小時內獲接受。", "你簽署的關閉一般傳送的同意最長有效 24 小時，即使你離線也有效。"],
} satisfies Record<LanguagePreference, readonly [setupWindow: string, approvalWindow: string]>;

const setupSteps = {
  en: ["Setup progress", "You can leave and return at different times within the setup limits. These recorded steps do not prove device trust or that encryption is ready.", "Signed consents recorded", "Public key packages deposited", "Group confirmations recorded", "A key package has expired. It cannot be renewed in this setup. Restart setup explicitly to continue."],
  pl: ["Postęp konfiguracji", "Możecie wyjść i wrócić w różnym czasie, w granicach terminów konfiguracji. Zapisane etapy nie potwierdzają zaufania do urządzeń ani gotowości szyfrowania.", "Zapisane podpisane zgody", "Przekazane publiczne pakiety kluczy", "Zapisane potwierdzenia grupy", "Pakiet kluczy wygasł. Nie można go odnowić w tej konfiguracji. Aby kontynuować, rozpocznij konfigurację od nowa."],
  de: ["Einrichtungsfortschritt", "Ihr könnt innerhalb der Einrichtungsfristen zu verschiedenen Zeiten gehen und zurückkehren. Die erfassten Schritte belegen weder vertrauenswürdige Geräte noch eine einsatzbereite Verschlüsselung.", "Erfasste signierte Zustimmungen", "Hinterlegte öffentliche Schlüsselpakete", "Erfasste Gruppenbestätigungen", "Ein Schlüsselpaket ist abgelaufen. Es kann in dieser Einrichtung nicht erneuert werden. Starte die Einrichtung ausdrücklich neu, um fortzufahren."],
  es: ["Progreso de configuración", "Podéis salir y volver en diferentes momentos dentro de los plazos de configuración. Estos pasos registrados no prueban la confianza en los dispositivos ni que el cifrado esté listo.", "Consentimientos firmados registrados", "Paquetes de claves públicas depositados", "Confirmaciones de grupo registradas", "Un paquete de claves ha caducado. No puede renovarse en esta configuración. Reinicia expresamente la configuración para continuar."],
  fr: ["Progression de la configuration", "Vous pouvez quitter et revenir à des moments différents dans les délais prévus. Ces étapes enregistrées ne prouvent ni la confiance dans les appareils ni que le chiffrement est prêt.", "Consentements signés enregistrés", "Paquets de clés publiques déposés", "Confirmations du groupe enregistrées", "Un paquet de clés a expiré. Il ne peut pas être renouvelé dans cette configuration. Relancez explicitement la configuration pour continuer."],
  uk: ["Хід налаштування", "Ви можете вийти й повернутися в різний час у межах термінів налаштування. Ці зафіксовані етапи не доводять надійність пристроїв чи готовність шифрування.", "Зафіксовані підписані згоди", "Опубліковані пакети публічних ключів", "Зафіксовані підтвердження групи", "Термін дії пакета ключів минув. Його не можна поновити в цьому налаштуванні. Щоб продовжити, почніть налаштування заново."],
  it: ["Avanzamento della configurazione", "Potete uscire e tornare in momenti diversi, entro i termini della configurazione. Questi passaggi registrati non dimostrano l’affidabilità dei dispositivi né che la crittografia sia pronta.", "Consensi firmati registrati", "Pacchetti di chiavi pubbliche depositati", "Conferme del gruppo registrate", "Un pacchetto di chiavi è scaduto. Non può essere rinnovato in questa configurazione. Riavvia esplicitamente la configurazione per continuare."],
  "pt-BR": ["Progresso da configuração", "Vocês podem sair e voltar em momentos diferentes dentro dos prazos da configuração. Essas etapas registradas não comprovam a confiança nos dispositivos nem que a criptografia esteja pronta.", "Consentimentos assinados registrados", "Pacotes de chaves públicas depositados", "Confirmações do grupo registradas", "Um pacote de chaves expirou. Ele não pode ser renovado nesta configuração. Reinicie explicitamente a configuração para continuar."],
  nl: ["Voortgang van de configuratie", "Jullie kunnen op verschillende momenten weggaan en terugkomen binnen de configuratietermijnen. Deze geregistreerde stappen bewijzen niet dat de apparaten vertrouwd zijn of dat versleuteling gereed is.", "Vastgelegde ondertekende toestemmingen", "Gedeponeerde openbare sleutelpakketten", "Vastgelegde groepsbevestigingen", "Een sleutelpakket is verlopen. Het kan in deze configuratie niet worden vernieuwd. Start de configuratie bewust opnieuw om verder te gaan."],
  cs: ["Průběh nastavení", "V rámci lhůt nastavení můžete odejít a vrátit se v různou dobu. Zaznamenané kroky nedokládají důvěryhodnost zařízení ani připravenost šifrování.", "Zaznamenané podepsané souhlasy", "Uložené balíčky veřejných klíčů", "Zaznamenaná potvrzení skupiny", "Platnost balíčku klíčů vypršela. V tomto nastavení ho nelze obnovit. Chcete-li pokračovat, spusťte výslovně nové nastavení."],
  sv: ["Inställningsförlopp", "Ni kan lämna och återkomma vid olika tillfällen inom inställningens tidsgränser. De registrerade stegen bevisar varken tillit till enheterna eller att krypteringen är klar.", "Registrerade signerade samtycken", "Inlämnade offentliga nyckelpaket", "Registrerade gruppbekräftelser", "Ett nyckelpaket har löpt ut. Det kan inte förnyas i den här inställningen. Starta uttryckligen om inställningen för att fortsätta."],
  tr: ["Kurulum ilerlemesi", "Kurulum süreleri içinde farklı zamanlarda ayrılıp geri dönebilirsiniz. Bu kayıtlı adımlar, cihazlara güvenilebildiğini veya şifrelemenin hazır olduğunu kanıtlamaz.", "Kaydedilen imzalı onaylar", "Teslim edilen açık anahtar paketleri", "Kaydedilen grup doğrulamaları", "Bir anahtar paketinin süresi doldu. Bu kurulumda yenilenemez. Devam etmek için kurulumu açıkça yeniden başlatın."],
  ja: ["設定の進捗", "設定期限内なら、双方が別々の時間に退出して再開できます。記録された手順は、端末の信頼性や暗号化の準備完了を証明するものではありません。", "記録済みの署名付き同意", "登録済みの公開鍵パッケージ", "記録済みのグループ確認", "鍵パッケージの有効期限が切れました。この設定の中では更新できません。続けるには、明示的に設定をやり直してください。"],
  ko: ["설정 진행 상황", "설정 기한 내라면 서로 다른 시간에 나갔다 돌아와도 됩니다. 기록된 단계만으로 기기를 신뢰할 수 있거나 암호화 준비가 완료되었다고 판단할 수 없습니다.", "기록된 서명 동의", "등록된 공개 키 패키지", "기록된 그룹 확인", "키 패키지가 만료되었습니다. 이 설정에서는 갱신할 수 없습니다. 계속하려면 직접 설정을 다시 시작하세요."],
  id: ["Progres penyiapan", "Kalian bisa pergi dan kembali pada waktu yang berbeda selama masih dalam batas waktu penyiapan. Langkah yang tercatat ini bukan bukti bahwa perangkat tepercaya atau enkripsi siap.", "Persetujuan bertanda tangan yang tercatat", "Paket kunci publik yang disetorkan", "Konfirmasi grup yang tercatat", "Paket kunci telah kedaluwarsa. Paket ini tidak dapat diperbarui dalam penyiapan tersebut. Mulai ulang penyiapan secara eksplisit untuk melanjutkan."],
  vi: ["Tiến độ thiết lập", "Hai người có thể rời đi và quay lại vào các thời điểm khác nhau trong thời hạn thiết lập. Các bước đã ghi nhận không chứng minh thiết bị đáng tin hay quá trình mã hóa đã sẵn sàng.", "Đồng ý có chữ ký đã ghi nhận", "Gói khóa công khai đã nộp", "Xác nhận nhóm đã ghi nhận", "Gói khóa đã hết hạn. Không thể gia hạn trong lần thiết lập này. Hãy chủ động thiết lập lại để tiếp tục."],
  th: ["ความคืบหน้าการตั้งค่า", "คุณทั้งคู่สามารถออกและกลับมาในเวลาที่ต่างกันได้ภายในกำหนดเวลาการตั้งค่า ขั้นตอนที่บันทึกไว้นี้ไม่ยืนยันว่าอุปกรณ์เชื่อถือได้หรือการเข้ารหัสพร้อมใช้งาน", "ความยินยอมที่ลงนามและบันทึกไว้", "ชุดกุญแจสาธารณะที่ฝากไว้", "การยืนยันกลุ่มที่บันทึกไว้", "ชุดกุญแจหมดอายุแล้ว ไม่สามารถต่ออายุในการตั้งค่านี้ได้ โปรดเริ่มการตั้งค่าใหม่ด้วยตนเองเพื่อดำเนินการต่อ"],
  hi: ["सेटअप की प्रगति", "सेटअप की समय-सीमा के भीतर आप अलग-अलग समय पर जा और वापस आ सकते हैं। दर्ज किए गए चरण उपकरणों पर भरोसे या एन्क्रिप्शन की तैयारी का प्रमाण नहीं हैं।", "दर्ज हस्ताक्षरित सहमतियाँ", "जमा सार्वजनिक कुंजी पैकेज", "दर्ज समूह पुष्टियाँ", "एक कुंजी पैकेज की समय-सीमा समाप्त हो गई है। इस सेटअप में उसका नवीनीकरण नहीं हो सकता। आगे बढ़ने के लिए खुद सेटअप फिर से शुरू करें।"],
  ro: ["Progresul configurării", "Puteți pleca și reveni în momente diferite, în limitele de timp ale configurării. Etapele înregistrate nu dovedesc încrederea în dispozitive sau faptul că criptarea este pregătită.", "Acorduri semnate înregistrate", "Pachete de chei publice depuse", "Confirmări ale grupului înregistrate", "Un pachet de chei a expirat. Nu poate fi reînnoit în această configurare. Pentru a continua, repornește explicit configurarea."],
  el: ["Πρόοδος ρύθμισης", "Μπορείτε να φύγετε και να επιστρέψετε σε διαφορετικές χρονικές στιγμές εντός των προθεσμιών ρύθμισης. Τα καταγεγραμμένα βήματα δεν αποδεικνύουν ότι οι συσκευές είναι έμπιστες ή ότι η κρυπτογράφηση είναι έτοιμη.", "Καταγεγραμμένες υπογεγραμμένες συγκαταθέσεις", "Κατατεθειμένα πακέτα δημόσιων κλειδιών", "Καταγεγραμμένες επιβεβαιώσεις ομάδας", "Ένα πακέτο κλειδιών έχει λήξει. Δεν μπορεί να ανανεωθεί σε αυτή τη ρύθμιση. Επανεκκινήστε ρητά τη ρύθμιση για να συνεχίσετε."],
  hu: ["A beállítás előrehaladása", "A beállítás határidején belül különböző időpontokban távozhattok és térhettek vissza. A rögzített lépések nem bizonyítják az eszközök megbízhatóságát vagy a titkosítás készenlétét.", "Rögzített aláírt jóváhagyások", "Letétbe helyezett nyilvánoskulcs-csomagok", "Rögzített csoportmegerősítések", "Egy kulcscsomag lejárt. Ebben a beállításban nem lehet megújítani. A folytatáshoz kifejezetten indíts új beállítást."],
  da: ["Status for opsætningen", "I kan gå og vende tilbage på forskellige tidspunkter inden for opsætningens tidsfrister. De registrerede trin beviser ikke, at enhederne er pålidelige, eller at krypteringen er klar.", "Registrerede signerede samtykker", "Indleverede offentlige nøglepakker", "Registrerede gruppebekræftelser", "En nøglepakke er udløbet. Den kan ikke fornyes i denne opsætning. Genstart aktivt opsætningen for at fortsætte."],
  fi: ["Asetusten määrittämisen eteneminen", "Voitte poistua ja palata eri aikoina määrityksen aikarajojen puitteissa. Tallennetut vaiheet eivät todista laitteiden luotettavuutta tai salauksen valmiutta.", "Tallennetut allekirjoitetut suostumukset", "Tallennetut julkisten avainten paketit", "Tallennetut ryhmävahvistukset", "Avainpaketti on vanhentunut. Sitä ei voi uusia tässä määrityksessä. Jatka aloittamalla määritys itse alusta."],
  nb: ["Fremdrift i oppsettet", "Dere kan gå og komme tilbake til ulike tider innenfor tidsfristene for oppsettet. De registrerte trinnene beviser ikke at enhetene er pålitelige eller at krypteringen er klar.", "Registrerte signerte samtykker", "Deponerte offentlige nøkkelpakker", "Registrerte gruppebekreftelser", "En nøkkelpakke har utløpt. Den kan ikke fornyes i dette oppsettet. Start oppsettet på nytt selv for å fortsette."],
  "zh-Hans": ["设置进度", "在设置期限内，双方可以在不同时间离开并返回。这些记录的步骤不能证明设备可信或加密已就绪。", "已记录的签名同意", "已提交的公钥包", "已记录的群组确认", "有密钥包已过期，无法在本次设置中续期。请明确重新开始设置以继续。"],
  "zh-Hant": ["設定進度", "在設定期限內，雙方可以在不同時間離開並返回。這些記錄的步驟無法證明裝置可信或加密已就緒。", "已記錄的簽署同意", "已提交的公開金鑰套件", "已記錄的群組確認", "有金鑰套件已過期，無法在本次設定中續期。請明確重新開始設定以繼續。"],
} satisfies Record<LanguagePreference, readonly [progress: string, leaveAndReturn: string, signedConsents: string, packages: string, confirmations: string, packageExpired: string]>;

export function nativeDmOfflineCopy(language: LanguagePreference) {
  const [exchange, delivery, copy, copied, manual] = words[language];
  const [setupWindow, approvalWindow] = windows[language];
  const [progress, leaveAndReturn, signedConsents, packages, confirmations, packageExpired] = setupSteps[language];
  return { exchange, delivery, copy, copied, manual, setupWindow, approvalWindow, progress, leaveAndReturn, signedConsents, packages, confirmations, packageExpired };
}
