import type { LanguagePreference } from "../preferences";

// Short confirmation prompts for actions that change how someone can sign in.
const copy = {
  en: ["Sign out every device except this one?", "Remove this passkey?", "Deactivate your account?"],
  pl: ["Wylogować wszystkie urządzenia oprócz tego?", "Usunąć ten klucz dostępu?", "Dezaktywować konto?"],
  de: ["Alle anderen Geräte abmelden?", "Diesen Passkey entfernen?", "Dein Konto deaktivieren?"],
  es: ["¿Cerrar la sesión en todos los demás dispositivos?", "¿Eliminar esta clave de acceso?", "¿Desactivar tu cuenta?"],
  fr: ["Déconnecter tous les autres appareils ?", "Supprimer cette clé d’accès ?", "Désactiver votre compte ?"],
  uk: ["Вийти на всіх інших пристроях?", "Видалити цей ключ доступу?", "Деактивувати обліковий запис?"],
  it: ["Disconnettere tutti gli altri dispositivi?", "Rimuovere questa passkey?", "Disattivare il tuo account?"],
  "pt-BR": ["Sair de todos os outros dispositivos?", "Remover esta chave de acesso?", "Desativar sua conta?"],
  nl: ["Alle andere apparaten uitloggen?", "Deze toegangssleutel verwijderen?", "Je account deactiveren?"],
  cs: ["Odhlásit všechna ostatní zařízení?", "Odstranit tento přístupový klíč?", "Deaktivovat účet?"],
  sv: ["Logga ut från alla andra enheter?", "Ta bort den här nyckeln?", "Inaktivera ditt konto?"],
  tr: ["Diğer tüm cihazların oturumları kapatılsın mı?", "Bu geçiş anahtarı kaldırılsın mı?", "Hesabın devre dışı bırakılsın mı?"],
  ja: ["他のすべての端末からログアウトしますか？", "このパスキーを削除しますか？", "アカウントを無効にしますか？"],
  ko: ["다른 모든 기기에서 로그아웃할까요?", "이 패스키를 삭제할까요?", "계정을 비활성화할까요?"],
  id: ["Keluar dari semua perangkat lain?", "Hapus kunci sandi ini?", "Nonaktifkan akun Anda?"],
  vi: ["Đăng xuất khỏi tất cả thiết bị khác?", "Xóa khóa truy cập này?", "Vô hiệu hóa tài khoản của bạn?"],
  th: ["ออกจากระบบในอุปกรณ์อื่นทั้งหมดหรือไม่", "ลบพาสคีย์นี้หรือไม่", "ปิดใช้งานบัญชีของคุณหรือไม่"],
  hi: ["बाकी सभी डिवाइस से साइन आउट करें?", "यह पासकी हटाएँ?", "अपना खाता निष्क्रिय करें?"],
  ro: ["Deconectezi toate celelalte dispozitive?", "Ștergi această cheie de acces?", "Îți dezactivezi contul?"],
  el: ["Αποσύνδεση από όλες τις άλλες συσκευές;", "Αφαίρεση αυτού του κλειδιού πρόσβασης;", "Απενεργοποίηση του λογαριασμού σου;"],
  hu: ["Kijelentkezel az összes többi eszközről?", "Eltávolítod ezt a hozzáférési kulcsot?", "Inaktiválod a fiókodat?"],
  da: ["Log ud på alle andre enheder?", "Fjern denne adgangsnøgle?", "Deaktiver din konto?"],
  fi: ["Kirjataanko kaikki muut laitteet ulos?", "Poistetaanko tämä pääsyavain?", "Poistetaanko tilisi käytöstä?"],
  nb: ["Logg ut av alle andre enheter?", "Fjern denne tilgangsnøkkelen?", "Deaktiver kontoen din?"],
  "zh-Hans": ["退出其他所有设备？", "移除此通行密钥？", "停用你的账号？"],
  "zh-Hant": ["登出其他所有裝置？", "移除此通行密鑰？", "停用你的帳號？"],
} satisfies Record<LanguagePreference, readonly [string, string, string]>;

export const securityConfirmation = (language: LanguagePreference, action: "signOut" | "removeKey" | "deactivate") =>
  copy[language][{ signOut: 0, removeKey: 1, deactivate: 2 }[action]];
