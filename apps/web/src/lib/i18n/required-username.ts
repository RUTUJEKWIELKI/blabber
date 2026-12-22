import type { LanguagePreference } from "../preferences";

type Copy = readonly [title: string, body: string, hint: string, manage: string, taken: string];

const copy = {
  en: ["Choose your @username", "Add a unique username to continue using incommon. Your display name stays the same.", "Use 3–20 letters (a–z), digits or underscores.", "Manage your account", "That username is taken. Try another one."],
  pl: ["Wybierz swój @username", "Ustaw unikalną nazwę użytkownika, aby dalej korzystać z incommon. Twoja nazwa wyświetlana się nie zmieni.", "Użyj od 3 do 20 liter (a–z), cyfr lub podkreśleń.", "Zarządzaj kontem", "Ta nazwa jest już zajęta. Wybierz inną."],
  de: ["Wähle deinen @Benutzernamen", "Lege einen eindeutigen Benutzernamen fest, um incommon weiter zu nutzen. Dein Anzeigename bleibt unverändert.", "Verwende 3–20 Buchstaben (a–z), Ziffern oder Unterstriche.", "Konto verwalten", "Dieser Benutzername ist vergeben. Wähle einen anderen."],
  es: ["Elige tu @nombre de usuario", "Añade un nombre de usuario único para seguir usando incommon. Tu nombre visible no cambiará.", "Usa de 3 a 20 letras (a–z), dígitos o guiones bajos.", "Gestionar tu cuenta", "Ese nombre de usuario ya está ocupado. Prueba otro."],
  fr: ["Choisissez votre @nom d’utilisateur", "Ajoutez un nom d’utilisateur unique pour continuer à utiliser incommon. Votre nom affiché reste inchangé.", "Utilisez 3 à 20 lettres (a–z), chiffres ou tirets bas.", "Gérer votre compte", "Ce nom d’utilisateur est déjà pris. Essayez-en un autre."],
  uk: ["Виберіть своє @ім’я користувача", "Додайте унікальне ім’я користувача, щоб і далі користуватися incommon. Ваше видиме ім’я не зміниться.", "Використовуйте 3–20 літер (a–z), цифр або знаків підкреслення.", "Керувати обліковим записом", "Це ім’я вже зайняте. Спробуйте інше."],
  it: ["Scegli il tuo @nome utente", "Aggiungi un nome utente univoco per continuare a usare incommon. Il tuo nome visualizzato non cambia.", "Usa da 3 a 20 lettere (a–z), cifre o trattini bassi.", "Gestisci il tuo account", "Questo nome utente è già in uso. Provane un altro."],
  "pt-BR": ["Escolha seu @nome de usuário", "Adicione um nome de usuário único para continuar usando o incommon. Seu nome de exibição não muda.", "Use de 3 a 20 letras (a–z), dígitos ou sublinhados.", "Gerenciar sua conta", "Esse nome de usuário já está em uso. Tente outro."],
  nl: ["Kies je @gebruikersnaam", "Voeg een unieke gebruikersnaam toe om incommon te blijven gebruiken. Je weergavenaam verandert niet.", "Gebruik 3–20 letters (a–z), cijfers of liggende streepjes.", "Je account beheren", "Die gebruikersnaam is al in gebruik. Probeer een andere."],
  cs: ["Vyber si své @uživatelské jméno", "Přidej jedinečné uživatelské jméno, abys mohl dál používat incommon. Na zobrazovaném jménu se nic nemění.", "Použij 3–20 písmen (a–z), číslic nebo podtržítek.", "Spravovat účet", "Toto uživatelské jméno už někdo používá. Zkus jiné."],
  sv: ["Välj ditt @användarnamn", "Lägg till ett unikt användarnamn för att fortsätta använda incommon. Ditt visningsnamn ändras inte.", "Använd 3–20 bokstäver (a–z), siffror eller understreck.", "Hantera ditt konto", "Användarnamnet är upptaget. Prova ett annat."],
  tr: ["@Kullanıcı adını seç", "incommon’ı kullanmaya devam etmek için benzersiz bir kullanıcı adı ekle. Görünen adın değişmez.", "3–20 harf (a–z), rakam veya alt çizgi kullan.", "Hesabını yönet", "Bu kullanıcı adı alınmış. Başka bir ad dene."],
  ja: ["@ユーザー名を選ぶ", "incommon を使い続けるには、他の人が使っていないユーザー名を設定してください。表示名は変わりません。", "英小文字（a〜z）、数字、アンダースコアを3〜20文字使えます。", "アカウントを管理", "このユーザー名は使用済みです。別の名前をお試しください。"],
  ko: ["@사용자 이름을 선택하세요", "incommon을 계속 사용하려면 고유한 사용자 이름을 추가하세요. 표시 이름은 그대로 유지됩니다.", "영문자(a–z), 숫자 또는 밑줄을 3~20자 사용하세요.", "계정 관리", "이미 사용 중인 이름입니다. 다른 이름을 선택하세요."],
  id: ["Pilih @nama pengguna", "Tambahkan nama pengguna yang unik untuk melanjutkan penggunaan incommon. Nama tampilan tidak berubah.", "Gunakan 3–20 huruf (a–z), angka, atau garis bawah.", "Kelola akun", "Nama pengguna itu sudah dipakai. Coba yang lain."],
  vi: ["Chọn @tên người dùng", "Thêm tên người dùng riêng để tiếp tục sử dụng incommon. Tên hiển thị của bạn không thay đổi.", "Dùng từ 3 đến 20 chữ cái (a–z), chữ số hoặc dấu gạch dưới.", "Quản lý tài khoản", "Tên người dùng này đã được sử dụng. Hãy thử tên khác."],
  th: ["เลือก @ชื่อผู้ใช้", "เพิ่มชื่อผู้ใช้ที่ไม่ซ้ำเพื่อใช้งาน incommon ต่อ ชื่อที่แสดงของคุณจะไม่เปลี่ยน", "ใช้ตัวอักษร (a–z) ตัวเลข หรือขีดล่าง 3–20 ตัว", "จัดการบัญชี", "ชื่อผู้ใช้นี้มีคนใช้แล้ว ลองชื่ออื่น"],
  hi: ["अपना @यूज़रनेम चुनें", "incommon का इस्तेमाल जारी रखने के लिए एक अलग यूज़रनेम जोड़ें। आपका दिखने वाला नाम नहीं बदलेगा।", "3–20 अक्षर (a–z), अंक या अंडरस्कोर इस्तेमाल करें।", "अपना खाता प्रबंधित करें", "यह यूज़रनेम पहले से लिया गया है। कोई दूसरा आज़माएँ।"],
  ro: ["Alege-ți @numele de utilizator", "Adaugă un nume de utilizator unic pentru a continua să folosești incommon. Numele afișat nu se schimbă.", "Folosește între 3 și 20 de litere (a–z), cifre sau caractere de subliniere.", "Gestionează-ți contul", "Acest nume de utilizator este deja folosit. Încearcă altul."],
  el: ["Επίλεξε το @όνομα χρήστη σου", "Πρόσθεσε ένα μοναδικό όνομα χρήστη για να συνεχίσεις να χρησιμοποιείς το incommon. Το εμφανιζόμενο όνομά σου δεν αλλάζει.", "Χρησιμοποίησε 3–20 γράμματα (a–z), ψηφία ή κάτω παύλες.", "Διαχείριση λογαριασμού", "Αυτό το όνομα χρήστη χρησιμοποιείται ήδη. Δοκίμασε άλλο."],
  hu: ["Válaszd ki a @felhasználóneved", "Adj meg egy egyedi felhasználónevet az incommon további használatához. A megjelenített neved nem változik.", "Használj 3–20 betűt (a–z), számjegyet vagy aláhúzást.", "Fiók kezelése", "Ez a felhasználónév már foglalt. Próbálj másikat."],
  da: ["Vælg dit @brugernavn", "Tilføj et unikt brugernavn for at fortsætte med at bruge incommon. Dit visningsnavn ændres ikke.", "Brug 3–20 bogstaver (a–z), tal eller understregninger.", "Administrer din konto", "Brugernavnet er allerede i brug. Prøv et andet."],
  fi: ["Valitse @käyttäjätunnuksesi", "Lisää yksilöllinen käyttäjätunnus, jotta voit jatkaa incommonin käyttöä. Näyttönimesi ei muutu.", "Käytä 3–20 kirjainta (a–z), numeroa tai alaviivaa.", "Hallinnoi tiliäsi", "Käyttäjätunnus on jo käytössä. Kokeile toista."],
  nb: ["Velg ditt @brukernavn", "Legg til et unikt brukernavn for å fortsette å bruke incommon. Visningsnavnet ditt endres ikke.", "Bruk 3–20 bokstaver (a–z), tall eller understreker.", "Administrer kontoen din", "Brukernavnet er opptatt. Prøv et annet."],
  "zh-Hans": ["选择你的 @用户名", "设置一个唯一的用户名以继续使用 incommon。你的显示名称不会改变。", "使用 3–20 个字母（a–z）、数字或下划线。", "管理你的账号", "该用户名已被使用，请尝试其他名称。"],
  "zh-Hant": ["選擇你的 @使用者名稱", "設定唯一的使用者名稱以繼續使用 incommon。你的顯示名稱不會改變。", "使用 3–20 個英文字母（a–z）、數字或底線。", "管理你的帳號", "此使用者名稱已被使用，請試試其他名稱。"],
} satisfies Record<LanguagePreference, Copy>;

export function usernameCopy(language: LanguagePreference) {
  const [title, body, hint, manage, taken] = copy[language];
  return { title, body, hint, manage, taken };
}
