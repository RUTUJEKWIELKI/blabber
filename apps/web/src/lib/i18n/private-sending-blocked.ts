import type {LanguagePreference} from "../preferences";

// Small shared error vocabulary: the public entry bundle need not import the
// complete authenticated setup guide to localize an API rejection on submit.
const copy={
  en: "Sending is locked until this chat is encrypted.",
  pl: "Nie wyślesz wiadomości, dopóki ta rozmowa nie będzie szyfrowana.",
  de: "Du kannst erst senden, wenn dieser Chat verschlüsselt ist.",
  es: "No podrás enviar mensajes hasta que este chat esté cifrado.",
  fr: "L’envoi est bloqué tant que cette discussion n’est pas chiffrée.",
  uk: "Надсилання недоступне, доки цей чат не зашифровано.",
  it: "Non puoi inviare messaggi finché questa chat non è crittografata.",
  "pt-BR": "O envio está bloqueado até esta conversa ser criptografada.",
  nl: "Je kunt pas berichten versturen als deze chat versleuteld is.",
  cs: "Dokud nebude tento chat zašifrovaný, nelze odesílat zprávy.",
  sv: "Du kan inte skicka meddelanden förrän chatten är krypterad.",
  tr: "Bu sohbet şifrelenene kadar mesaj gönderemezsin.",
  ja: "このチャットの暗号化が完了するまで送信できません。",
  ko: "이 채팅이 암호화될 때까지 메시지를 보낼 수 없습니다.",
  id: "Pesan belum bisa dikirim sampai obrolan ini terenkripsi.",
  vi: "Bạn chỉ có thể gửi khi cuộc trò chuyện này đã được mã hóa.",
  th: "จะส่งข้อความได้เมื่อแชตนี้เข้ารหัสแล้วเท่านั้น",
  hi: "इस चैट में एन्क्रिप्शन चालू होने तक संदेश नहीं भेज सकते।",
  ro: "Trimiterea este blocată până când această conversație este criptată.",
  el: "Δεν μπορείς να στείλεις μήνυμα μέχρι να κρυπτογραφηθεί αυτή η συνομιλία.",
  hu: "Addig nem küldhetsz üzenetet, amíg ez a beszélgetés nincs titkosítva.",
  da: "Du kan ikke sende, før denne samtale er krypteret.",
  fi: "Et voi lähettää viestejä ennen kuin keskustelu on salattu.",
  nb: "Du kan ikke sende meldinger før denne samtalen er kryptert.",
  "zh-Hans": "此聊天完成加密前无法发送消息。",
  "zh-Hant": "此聊天完成加密前無法傳送訊息。",
 } as const satisfies Record<LanguagePreference,string>;

export const privateSendingBlocked=(language:LanguagePreference)=>copy[language];
