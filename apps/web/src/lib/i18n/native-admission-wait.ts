import type { LanguagePreference } from "../preferences";

// An absolute, localized time stays useful to a screen reader without a live
// countdown. Neither the 429 nor the temporarily unavailable limiter is a ban.
const copy = {
  en: "Message access checks are paused. Try again after {time}.",
  pl: "Sprawdzanie dostępu do wiadomości jest wstrzymane. Spróbuj ponownie po {time}.",
  de: "Die Prüfung des Nachrichtenzugriffs pausiert. Versuche es nach {time} erneut.",
  es: "La comprobación de acceso a los mensajes está en pausa. Vuelve a intentarlo después de las {time}.",
  fr: "La vérification de l’accès aux messages est en pause. Réessayez après {time}.",
  uk: "Перевірку доступу до повідомлень призупинено. Спробуйте ще раз після {time}.",
  it: "La verifica dell’accesso ai messaggi è in pausa. Riprova dopo le {time}.",
  "pt-BR": "A verificação de acesso às mensagens está pausada. Tente novamente após {time}.",
  nl: "De controle van de toegang tot berichten is gepauzeerd. Probeer het na {time} opnieuw.",
  cs: "Ověřování přístupu ke zprávám je pozastaveno. Zkuste to znovu po {time}.",
  sv: "Kontrollen av åtkomst till meddelanden är pausad. Försök igen efter {time}.",
  tr: "Mesajlara erişim kontrolü duraklatıldı. {time} sonrasında yeniden deneyin.",
  ja: "メッセージへのアクセス確認を一時停止しています。{time}以降にもう一度お試しください。",
  ko: "메시지 접근 확인이 일시 중지되었습니다. {time} 이후에 다시 시도하세요.",
  id: "Pemeriksaan akses pesan dijeda. Coba lagi setelah pukul {time}.",
  vi: "Việc kiểm tra quyền truy cập tin nhắn đang tạm dừng. Hãy thử lại sau {time}.",
  th: "พักการตรวจสอบสิทธิ์เข้าถึงข้อความชั่วคราว โปรดลองอีกครั้งหลัง {time}",
  hi: "मैसेज का ऐक्सेस जाँचना फ़िलहाल रुका हुआ है। {time} के बाद फिर कोशिश करें।",
  ro: "Verificarea accesului la mesaje este suspendată. Încearcă din nou după {time}.",
  el: "Ο έλεγχος πρόσβασης στα μηνύματα έχει διακοπεί προσωρινά. Δοκιμάστε ξανά μετά τις {time}.",
  hu: "Az üzenetekhez való hozzáférés ellenőrzése szünetel. Próbáld újra {time} után.",
  da: "Kontrollen af adgangen til beskeder er sat på pause. Prøv igen efter {time}.",
  fi: "Viestien käyttöoikeuden tarkistus on tauolla. Yritä uudelleen kello {time} jälkeen.",
  nb: "Kontrollen av tilgang til meldinger er satt på pause. Prøv igjen etter kl. {time}.",
  "zh-Hans": "消息访问权限检查已暂停。请在 {time} 后重试。",
  "zh-Hant": "訊息存取權限檢查已暫停。請於 {time} 後重試。",
} satisfies Record<LanguagePreference, string>;

export function nativeAdmissionWait(language: LanguagePreference, until: number) {
  const time = new Intl.DateTimeFormat(language, {hour:"numeric", minute:"2-digit", second:"2-digit"}).format(until);
  return copy[language].replace("{time}", time);
}
