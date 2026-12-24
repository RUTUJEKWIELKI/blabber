import type { LanguagePreference } from "../preferences";

// Short registry labels live alongside other workspace copy so partial locales also have them.
const labels = {
  en:["Registered apps","No apps registered yet."], pl:["Zarejestrowane aplikacje","Nie masz jeszcze zarejestrowanych aplikacji."],
  de:["Registrierte Apps","Noch keine Apps registriert."], es:["Aplicaciones registradas","Todavía no hay aplicaciones registradas."],
  fr:["Applications enregistrées","Aucune application enregistrée pour le moment."], uk:["Зареєстровані застосунки","Ще немає зареєстрованих застосунків."],
  it:["App registrate","Nessuna app registrata."], "pt-BR":["Aplicativos registrados","Nenhum aplicativo registrado ainda."],
  nl:["Geregistreerde apps","Nog geen apps geregistreerd."], cs:["Registrované aplikace","Zatím tu nejsou žádné registrované aplikace."],
  sv:["Registrerade appar","Inga appar har registrerats än."], tr:["Kayıtlı uygulamalar","Henüz kayıtlı uygulama yok."],
  ja:["登録済みアプリ","まだアプリは登録されていません。"], ko:["등록된 앱","아직 등록된 앱이 없습니다."],
  id:["Aplikasi terdaftar","Belum ada aplikasi terdaftar."], vi:["Ứng dụng đã đăng ký","Chưa có ứng dụng nào được đăng ký."],
  th:["แอปที่ลงทะเบียน","ยังไม่มีแอปที่ลงทะเบียน"], hi:["पंजीकृत ऐप","अभी कोई ऐप पंजीकृत नहीं है।"],
  ro:["Aplicații înregistrate","Nu ai înregistrat încă nicio aplicație."], el:["Καταχωρισμένες εφαρμογές","Δεν έχουν καταχωριστεί ακόμη εφαρμογές."],
  hu:["Regisztrált alkalmazások","Még nincsenek regisztrált alkalmazások."], da:["Registrerede apps","Ingen apps er registreret endnu."],
  fi:["Rekisteröidyt sovellukset","Sovelluksia ei ole vielä rekisteröity."], nb:["Registrerte apper","Ingen apper er registrert ennå."],
  "zh-Hans":["已注册的应用","尚未注册任何应用。"], "zh-Hant":["已註冊的應用程式","尚未註冊任何應用程式。"],
} as const satisfies Record<LanguagePreference, readonly [string,string]>;

export const registryLabels = (language: LanguagePreference) => labels[language];
