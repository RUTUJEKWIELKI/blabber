import type { LanguagePreference } from "../preferences";

type Words = readonly [button: string, notice: string, failed: string, push: string];

const labels = {
  en: [
    "Remove offline worker and reload",
    "An old offline worker controls this page. Remove it and reload to allow encrypted setup. Offline mode and browser push for this site will be unavailable in this build. This action does not delete device keys. If blocked again, close the other tabs for this site before reopening.",
    "The offline worker could not be removed. Close the other tabs for this site and try again.",
    "Browser push and offline mode are unavailable in this encrypted build.",
  ],
  pl: [
    "Usuń moduł offline i odśwież",
    "Stary moduł offline kontroluje tę stronę. Usuń go i odśwież stronę, aby skonfigurować szyfrowanie. Tryb offline i powiadomienia push w przeglądarce będą niedostępne w tej wersji witryny. Ta czynność nie usuwa kluczy urządzenia. Jeśli pojawi się kolejna blokada, zamknij pozostałe karty tej witryny przed ponownym otwarciem.",
    "Nie udało się usunąć modułu offline. Zamknij pozostałe karty tej witryny i spróbuj ponownie.",
    "Powiadomienia push w przeglądarce i tryb offline są niedostępne w tej szyfrowanej wersji.",
  ],
  de: [
    "Offline-Dienst entfernen und neu laden",
    "Ein alter Offline-Dienst kontrolliert diese Seite. Entferne ihn und lade die Seite neu, um die Verschlüsselung einzurichten. Offline-Modus und Browser-Push sind in dieser Version der Website nicht verfügbar. Dabei werden keine Geräteschlüssel gelöscht. Schließe bei einer erneuten Blockierung die anderen Tabs dieser Website, bevor du sie wieder öffnest.",
    "Der Offline-Dienst konnte nicht entfernt werden. Schließe die anderen Tabs dieser Website und versuche es erneut.",
    "Browser-Push und Offline-Modus sind in dieser verschlüsselten Version nicht verfügbar.",
  ],
  es: [
    "Eliminar el servicio sin conexión y recargar",
    "Un servicio sin conexión antiguo controla esta página. Elimínalo y recarga para configurar el cifrado. El modo sin conexión y las notificaciones push del navegador no estarán disponibles para este sitio en esta versión. Esta acción no elimina las claves del dispositivo. Si vuelve a bloquearse, cierra las demás pestañas del sitio antes de volver a abrirlo.",
    "No se pudo eliminar el servicio sin conexión. Cierra las demás pestañas del sitio e inténtalo de nuevo.",
    "Las notificaciones push del navegador y el modo sin conexión no están disponibles en esta versión cifrada.",
  ],
  fr: [
    "Supprimer le service hors ligne et recharger",
    "Un ancien service hors ligne contrôle cette page. Supprimez-le et rechargez la page pour configurer le chiffrement. Le mode hors ligne et les notifications push du navigateur seront indisponibles pour ce site dans cette version. Cette opération ne supprime pas les clés de l’appareil. En cas de nouveau blocage, fermez les autres onglets de ce site avant de le rouvrir.",
    "Impossible de supprimer le service hors ligne. Fermez les autres onglets de ce site et réessayez.",
    "Les notifications push du navigateur et le mode hors ligne sont indisponibles dans cette version chiffrée.",
  ],
  uk: [
    "Видалити офлайн-службу й перезавантажити",
    "Цю сторінку контролює стара офлайн-служба. Видаліть її й перезавантажте сторінку, щоб налаштувати шифрування. Офлайн-режим і push-сповіщення браузера для цього сайту будуть недоступні в цій версії. Ця дія не видаляє ключі пристрою. Якщо блокування повториться, закрийте інші вкладки цього сайту перед повторним відкриттям.",
    "Не вдалося видалити офлайн-службу. Закрийте інші вкладки цього сайту й повторіть спробу.",
    "Push-сповіщення браузера й офлайн-режим недоступні в цій версії з шифруванням.",
  ],
  it: [
    "Rimuovi il servizio offline e ricarica",
    "Un vecchio servizio offline controlla questa pagina. Rimuovilo e ricarica per configurare la crittografia. La modalità offline e le notifiche push del browser non saranno disponibili per questo sito in questa versione. Questa azione non elimina le chiavi del dispositivo. Se il blocco continua, chiudi le altre schede del sito prima di riaprirlo.",
    "Impossibile rimuovere il servizio offline. Chiudi le altre schede del sito e riprova.",
    "Le notifiche push del browser e la modalità offline non sono disponibili in questa versione crittografata.",
  ],
  "pt-BR": [
    "Remover o serviço offline e recarregar",
    "Um serviço offline antigo controla esta página. Remova-o e recarregue para configurar a criptografia. O modo offline e as notificações push do navegador ficarão indisponíveis para este site nesta versão. Esta ação não exclui as chaves do dispositivo. Se o bloqueio continuar, feche as outras abas deste site antes de abri-lo novamente.",
    "Não foi possível remover o serviço offline. Feche as outras abas deste site e tente novamente.",
    "As notificações push do navegador e o modo offline estão indisponíveis nesta versão criptografada.",
  ],
  nl: [
    "Offline-service verwijderen en herladen",
    "Een oude offline-service beheert deze pagina. Verwijder deze en herlaad de pagina om versleuteling in te stellen. Offline-modus en browserpush zijn in deze versie van de site niet beschikbaar. Hiermee worden geen apparaatsleutels verwijderd. Sluit bij een nieuwe blokkering de andere tabbladen van deze site voordat je hem opnieuw opent.",
    "De offline-service kon niet worden verwijderd. Sluit de andere tabbladen van deze site en probeer opnieuw.",
    "Browserpush en offline-modus zijn niet beschikbaar in deze versleutelde versie.",
  ],
  cs: [
    "Odebrat offline službu a obnovit stránku",
    "Tuto stránku ovládá stará offline služba. Odeberte ji a obnovte stránku, abyste mohli nastavit šifrování. Režim offline a push oznámení prohlížeče nebudou v této verzi webu dostupné. Tato akce neodstraní klíče zařízení. Pokud se blokování opakuje, zavřete ostatní karty webu před jeho opětovným otevřením.",
    "Offline službu se nepodařilo odebrat. Zavřete ostatní karty webu a zkuste to znovu.",
    "Push oznámení prohlížeče a režim offline nejsou v této šifrované verzi dostupné.",
  ],
  sv: [
    "Ta bort offlinetjänsten och ladda om",
    "En gammal offlinetjänst styr den här sidan. Ta bort den och ladda om för att ställa in kryptering. Offlineläge och pushnotiser i webbläsaren är inte tillgängliga för webbplatsen i den här versionen. Inga enhetsnycklar raderas. Om sidan blockeras igen, stäng webbplatsens andra flikar innan du öppnar den på nytt.",
    "Det gick inte att ta bort offlinetjänsten. Stäng webbplatsens andra flikar och försök igen.",
    "Pushnotiser i webbläsaren och offlineläge är inte tillgängliga i den här krypterade versionen.",
  ],
  tr: [
    "Çevrimdışı hizmeti kaldır ve yeniden yükle",
    "Eski bir çevrimdışı hizmet bu sayfayı denetliyor. Şifrelemeyi ayarlamak için hizmeti kaldırıp sayfayı yeniden yükle. Bu sürümde site için çevrimdışı mod ve tarayıcı anlık bildirimleri kullanılamaz. Bu işlem cihaz anahtarlarını silmez. Yeniden engellenirse siteyi açmadan önce diğer sekmelerini kapat.",
    "Çevrimdışı hizmet kaldırılamadı. Bu sitenin diğer sekmelerini kapatıp tekrar dene.",
    "Bu şifreli sürümde tarayıcı anlık bildirimleri ve çevrimdışı mod kullanılamaz.",
  ],
  ja: [
    "オフラインサービスを削除して再読み込み",
    "古いオフラインサービスがこのページを制御しています。暗号化を設定するには、サービスを削除して再読み込みしてください。このバージョンでは、このサイトのオフラインモードとブラウザのプッシュ通知は利用できなくなります。この操作でデバイスの鍵が削除されることはありません。再びブロックされた場合は、このサイトのほかのタブを閉じてから開き直してください。",
    "オフラインサービスを削除できませんでした。このサイトのほかのタブを閉じてから、もう一度お試しください。",
    "この暗号化バージョンでは、ブラウザのプッシュ通知とオフラインモードは利用できません。",
  ],
  ko: [
    "오프라인 서비스 제거 및 새로고침",
    "이전 오프라인 서비스가 이 페이지를 제어하고 있습니다. 서비스를 제거하고 새로고침하여 암호화를 설정하세요. 이 버전에서는 이 사이트의 오프라인 모드와 브라우저 푸시 알림을 사용할 수 없습니다. 이 작업으로 기기 키가 삭제되지는 않습니다. 다시 차단되면 이 사이트의 다른 탭을 모두 닫고 다시 여세요.",
    "오프라인 서비스를 제거하지 못했습니다. 이 사이트의 다른 탭을 닫고 다시 시도하세요.",
    "이 암호화 버전에서는 브라우저 푸시 알림과 오프라인 모드를 사용할 수 없습니다.",
  ],
  id: [
    "Hapus layanan offline dan muat ulang",
    "Layanan offline lama mengendalikan halaman ini. Hapus layanan lalu muat ulang untuk menyiapkan enkripsi. Mode offline dan notifikasi push browser untuk situs ini tidak tersedia pada versi ini. Tindakan ini tidak menghapus kunci perangkat. Jika kembali diblokir, tutup tab lain situs ini sebelum membukanya kembali.",
    "Layanan offline tidak dapat dihapus. Tutup tab lain situs ini dan coba lagi.",
    "Notifikasi push browser dan mode offline tidak tersedia pada versi terenkripsi ini.",
  ],
  vi: [
    "Gỡ dịch vụ ngoại tuyến và tải lại",
    "Một dịch vụ ngoại tuyến cũ đang điều khiển trang này. Gỡ dịch vụ đó và tải lại để thiết lập mã hóa. Chế độ ngoại tuyến và thông báo đẩy của trình duyệt cho trang web này sẽ không khả dụng trong phiên bản này. Thao tác này không xóa khóa thiết bị. Nếu tiếp tục bị chặn, hãy đóng các tab khác của trang web trước khi mở lại.",
    "Không thể gỡ dịch vụ ngoại tuyến. Hãy đóng các tab khác của trang web và thử lại.",
    "Thông báo đẩy của trình duyệt và chế độ ngoại tuyến không khả dụng trong phiên bản mã hóa này.",
  ],
  th: [
    "นำบริการออฟไลน์ออกและโหลดใหม่",
    "บริการออฟไลน์เก่ากำลังควบคุมหน้านี้ ให้นำบริการออกและโหลดหน้าใหม่เพื่อตั้งค่าการเข้ารหัส โหมดออฟไลน์และการแจ้งเตือนแบบพุชของเบราว์เซอร์สำหรับเว็บไซต์นี้จะใช้งานไม่ได้ในเวอร์ชันนี้ การดำเนินการนี้จะไม่ลบคีย์อุปกรณ์ หากถูกบล็อกอีก ให้ปิดแท็บอื่นของเว็บไซต์นี้ก่อนเปิดใหม่",
    "ไม่สามารถนำบริการออฟไลน์ออกได้ โปรดปิดแท็บอื่นของเว็บไซต์นี้แล้วลองอีกครั้ง",
    "การแจ้งเตือนแบบพุชของเบราว์เซอร์และโหมดออฟไลน์ใช้งานไม่ได้ในเวอร์ชันที่เข้ารหัสนี้",
  ],
  hi: [
    "ऑफ़लाइन सेवा हटाएँ और पेज पुनः लोड करें",
    "एक पुरानी ऑफ़लाइन सेवा इस पेज को नियंत्रित कर रही है। एन्क्रिप्शन सेट करने के लिए इसे हटाकर पेज फिर लोड करें। इस संस्करण में साइट का ऑफ़लाइन मोड और ब्राउज़र पुश सूचनाएँ उपलब्ध नहीं होंगी। इससे डिवाइस की कुंजियाँ नहीं मिटेंगी। यदि फिर रुकावट आए, तो साइट को खोलने से पहले उसके दूसरे टैब बंद करें।",
    "ऑफ़लाइन सेवा हटाई नहीं जा सकी। इस साइट के दूसरे टैब बंद करें और फिर प्रयास करें।",
    "इस एन्क्रिप्टेड संस्करण में ब्राउज़र पुश सूचनाएँ और ऑफ़लाइन मोड उपलब्ध नहीं हैं।",
  ],
  ro: [
    "Elimină serviciul offline și reîncarcă pagina",
    "Un serviciu offline vechi controlează această pagină. Elimină-l și reîncarcă pagina pentru a configura criptarea. Modul offline și notificările push din browser nu vor fi disponibile pentru acest site în această versiune. Această acțiune nu șterge cheile dispozitivului. Dacă blocarea reapare, închide celelalte file ale site-ului înainte de a-l redeschide.",
    "Serviciul offline nu a putut fi eliminat. Închide celelalte file ale acestui site și încearcă din nou.",
    "Notificările push din browser și modul offline nu sunt disponibile în această versiune criptată.",
  ],
  el: [
    "Κατάργηση υπηρεσίας εκτός σύνδεσης και επαναφόρτωση",
    "Μια παλιά υπηρεσία εκτός σύνδεσης ελέγχει αυτή τη σελίδα. Καταργήστε την και επαναφορτώστε τη σελίδα για να ρυθμίσετε την κρυπτογράφηση. Η λειτουργία εκτός σύνδεσης και οι ειδοποιήσεις push του προγράμματος περιήγησης για αυτόν τον ιστότοπο δεν θα είναι διαθέσιμες σε αυτή την έκδοση. Η ενέργεια δεν διαγράφει τα κλειδιά της συσκευής. Αν το πρόβλημα επανέλθει, κλείστε τις άλλες καρτέλες του ιστότοπου πριν τον ανοίξετε ξανά.",
    "Η υπηρεσία εκτός σύνδεσης δεν καταργήθηκε. Κλείστε τις άλλες καρτέλες του ιστότοπου και δοκιμάστε ξανά.",
    "Οι ειδοποιήσεις push του προγράμματος περιήγησης και η λειτουργία εκτός σύνδεσης δεν είναι διαθέσιμες σε αυτή την κρυπτογραφημένη έκδοση.",
  ],
  hu: [
    "Offline szolgáltatás eltávolítása és újratöltés",
    "Egy régi offline szolgáltatás vezérli ezt az oldalt. Távolítsd el, majd töltsd újra az oldalt a titkosítás beállításához. Ebben a verzióban a webhely offline módja és a böngészős push értesítések nem lesznek elérhetők. Ez a művelet nem törli az eszközkulcsokat. Ha ismét blokkolva van, az újranyitás előtt zárd be a webhely többi lapját.",
    "Az offline szolgáltatás eltávolítása sikertelen. Zárd be a webhely többi lapját, majd próbáld újra.",
    "A böngészős push értesítések és az offline mód nem érhetők el ebben a titkosított verzióban.",
  ],
  da: [
    "Fjern offlinetjenesten og genindlæs",
    "En gammel offlinetjeneste styrer denne side. Fjern den, og genindlæs siden for at opsætte kryptering. Offline-tilstand og pushnotifikationer i browseren vil ikke være tilgængelige for dette websted i denne version. Denne handling sletter ikke enhedsnøgler. Luk webstedets andre faner, før du åbner det igen, hvis blokeringen fortsætter.",
    "Offlinetjenesten kunne ikke fjernes. Luk webstedets andre faner, og prøv igen.",
    "Pushnotifikationer i browseren og offline-tilstand er ikke tilgængelige i denne krypterede version.",
  ],
  fi: [
    "Poista offline-palvelu ja lataa sivu uudelleen",
    "Vanha offline-palvelu hallitsee tätä sivua. Poista se ja lataa sivu uudelleen salauksen määrittämiseksi. Offline-tila ja selaimen push-ilmoitukset eivät ole käytettävissä tämän sivuston tässä versiossa. Toiminto ei poista laiteavaimia. Jos esto toistuu, sulje sivuston muut välilehdet ennen uudelleen avaamista.",
    "Offline-palvelua ei voitu poistaa. Sulje sivuston muut välilehdet ja yritä uudelleen.",
    "Selaimen push-ilmoitukset ja offline-tila eivät ole käytettävissä tässä salatussa versiossa.",
  ],
  nb: [
    "Fjern frakoblet tjeneste og last inn på nytt",
    "En gammel frakoblet tjeneste styrer denne siden. Fjern den og last inn siden på nytt for å konfigurere kryptering. Frakoblet modus og pushvarsler i nettleseren vil ikke være tilgjengelige for nettstedet i denne versjonen. Handlingen sletter ikke enhetsnøkler. Hvis siden blokkeres igjen, lukk nettstedets andre faner før du åpner det på nytt.",
    "Den frakoblede tjenesten kunne ikke fjernes. Lukk nettstedets andre faner og prøv igjen.",
    "Pushvarsler i nettleseren og frakoblet modus er ikke tilgjengelige i denne krypterte versjonen.",
  ],
  "zh-Hans": [
    "移除离线服务并重新加载",
    "旧的离线服务正在控制此页面。请移除它并重新加载页面，以便设置加密。在此版本中，该网站的离线模式和浏览器推送通知将不可用。此操作不会删除设备密钥。如果再次受阻，请先关闭该网站的其他标签页，再重新打开。",
    "无法移除离线服务。请关闭该网站的其他标签页，然后重试。",
    "此加密版本不支持浏览器推送通知和离线模式。",
  ],
  "zh-Hant": [
    "移除離線服務並重新載入",
    "舊的離線服務正在控制此頁面。請移除它並重新載入頁面，以便設定加密。在此版本中，該網站的離線模式和瀏覽器推播通知將無法使用。此操作不會刪除裝置金鑰。如果再次遭到阻擋，請先關閉該網站的其他分頁，再重新開啟。",
    "無法移除離線服務。請關閉該網站的其他分頁，然後重試。",
    "此加密版本不支援瀏覽器推播通知和離線模式。",
  ],
} as const satisfies Record<LanguagePreference, Words>;

export function nativeWorkerRetirementCopy(language: LanguagePreference) {
  const [button, notice, failed, push] = labels[language];
  return {button, notice, failed, push};
}
