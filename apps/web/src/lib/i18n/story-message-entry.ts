import type { LanguagePreference } from "../preferences";

type Words = readonly [button: string, hint: string];
const labels = {
  en: ["Reply or react in Messages", "Write your reply or emoji in the conversation. Nothing is sent from here."],
  pl: ["Odpowiedz lub zareaguj w Wiadomościach", "Napisz odpowiedź lub emoji w rozmowie. Nic nie jest wysyłane z tego miejsca."],
  de: ["In Nachrichten antworten oder reagieren", "Schreibe deine Antwort oder dein Emoji im Chat. Von hier aus wird nichts gesendet."],
  es: ["Responder o reaccionar en Mensajes", "Escribe tu respuesta o emoji en la conversación. Desde aquí no se envía nada."],
  fr: ["Répondre ou réagir dans Messages", "Écrivez votre réponse ou emoji dans la conversation. Rien n’est envoyé depuis ici."],
  uk: ["Відповісти або відреагувати в Повідомленнях", "Напишіть відповідь або емодзі в розмові. Звідси нічого не надсилається."],
  it: ["Rispondi o reagisci nei Messaggi", "Scrivi la risposta o un emoji nella conversazione. Da qui non viene inviato nulla."],
  "pt-BR": ["Responder ou reagir em Mensagens", "Escreva sua resposta ou emoji na conversa. Nada é enviado daqui."],
  nl: ["Reageren of antwoorden in Berichten", "Schrijf je antwoord of emoji in het gesprek. Vanaf hier wordt niets verzonden."],
  cs: ["Odpovědět nebo reagovat ve Zprávách", "Napište odpověď nebo emoji v konverzaci. Odtud se nic neodesílá."],
  sv: ["Svara eller reagera i Meddelanden", "Skriv ditt svar eller din emoji i konversationen. Inget skickas härifrån."],
  tr: ["Mesajlar’da yanıtla veya tepki ver", "Yanıtınızı veya emojinizi sohbette yazın. Buradan hiçbir şey gönderilmez."],
  ja: ["メッセージで返信・リアクション", "会話で返信や絵文字を入力してください。ここからは何も送信されません。"],
  ko: ["메시지에서 답장 또는 반응하기", "대화에서 답장이나 이모지를 작성하세요. 여기에서는 아무것도 전송되지 않습니다."],
  id: ["Balas atau beri reaksi di Pesan", "Tulis balasan atau emoji di percakapan. Tidak ada yang dikirim dari sini."],
  vi: ["Trả lời hoặc bày tỏ cảm xúc trong Tin nhắn", "Nhập câu trả lời hoặc emoji trong cuộc trò chuyện. Không có nội dung nào được gửi từ đây."],
  th: ["ตอบกลับหรือแสดงความรู้สึกในข้อความ", "พิมพ์ข้อความตอบกลับหรืออีโมจิในการสนทนา ไม่มีการส่งข้อความจากที่นี่"],
  hi: ["संदेशों में जवाब दें या प्रतिक्रिया दें", "बातचीत में अपना जवाब या इमोजी लिखें। यहाँ से कुछ भी नहीं भेजा जाता।"],
  ro: ["Răspunde sau reacționează în Mesaje", "Scrie răspunsul sau emojiul în conversație. De aici nu se trimite nimic."],
  el: ["Απάντηση ή αντίδραση στα Μηνύματα", "Γράψτε την απάντηση ή το emoji στη συνομιλία. Δεν αποστέλλεται τίποτα από εδώ."],
  hu: ["Válasz vagy reakció az Üzenetekben", "Írd meg a válaszodat vagy emojidat a beszélgetésben. Innen semmi nem kerül elküldésre."],
  da: ["Svar eller reagér i Beskeder", "Skriv dit svar eller din emoji i samtalen. Intet sendes herfra."],
  fi: ["Vastaa tai reagoi Viesteissä", "Kirjoita vastauksesi tai emojisi keskusteluun. Täältä ei lähetetä mitään."],
  nb: ["Svar eller reager i Meldinger", "Skriv svaret eller emojien din i samtalen. Ingenting sendes herfra."],
  "zh-Hans": ["在消息中回复或回应", "请在对话中填写回复或表情符号。这里不会发送任何内容。"],
  "zh-Hant": ["在訊息中回覆或回應", "請在對話中填寫回覆或表情符號。這裡不會傳送任何內容。"],
} as const satisfies Record<LanguagePreference, Words>;

export function storyMessageEntryCopy(language: LanguagePreference) {
  const [button, hint] = labels[language];
  return { button, hint };
}
