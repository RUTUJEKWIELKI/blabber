import type { LanguagePreference } from "../preferences";

type ReviewCopy = readonly [
  intro: string, pending: string, published: string, approve: string,
  remove: string, own: string, more: string,
];

export const communityGameReviewCopy = {
  en: ["Review submissions before they appear in the arcade. Removing a game takes it out of the directory.", "Pending review", "Published", "Approve", "Remove from arcade", "Another moderator must approve your game.", "Load more games"],
  pl: ["Sprawdź zgłoszenia, zanim trafią do salonu gier. Usunięta gra znika z katalogu.", "Do sprawdzenia", "Opublikowane", "Zatwierdź", "Usuń z salonu gier", "Twoją grę musi zatwierdzić inny moderator.", "Wczytaj więcej gier"],
  de: ["Prüfe Spiele, bevor sie in der Spielhalle erscheinen. Entfernte Spiele verschwinden aus dem Verzeichnis.", "Zur Prüfung", "Veröffentlicht", "Freigeben", "Aus der Spielhalle entfernen", "Dein Spiel muss von einem anderen Teammitglied freigegeben werden.", "Weitere Spiele laden"],
  es: ["Revisa los juegos antes de publicarlos. Al retirar un juego, deja de aparecer en el catálogo.", "Pendientes", "Publicados", "Aprobar", "Retirar del catálogo", "Otra persona del equipo debe aprobar tu juego.", "Cargar más juegos"],
  fr: ["Examinez les jeux avant leur publication. Un jeu retiré ne figure plus dans le catalogue.", "À examiner", "Publiés", "Approuver", "Retirer du catalogue", "Un autre membre de la modération doit approuver votre jeu.", "Charger plus de jeux"],
  uk: ["Перевіряйте ігри перед публікацією. Вилучена гра зникає з каталогу.", "На перевірці", "Опубліковані", "Схвалити", "Вилучити з каталогу", "Вашу гру має схвалити інший модератор.", "Завантажити ще ігри"],
  it: ["Esamina i giochi prima della pubblicazione. I giochi rimossi non compaiono più nel catalogo.", "Da esaminare", "Pubblicati", "Approva", "Rimuovi dal catalogo", "Un altro moderatore deve approvare il tuo gioco.", "Carica altri giochi"],
  "pt-BR": ["Analise os jogos antes da publicação. Um jogo removido deixa de aparecer no catálogo.", "Em análise", "Publicados", "Aprovar", "Remover do catálogo", "Outra pessoa da moderação precisa aprovar seu jogo.", "Carregar mais jogos"],
  nl: ["Beoordeel spellen voordat ze verschijnen. Verwijderde spellen staan niet langer in de catalogus.", "Te beoordelen", "Gepubliceerd", "Goedkeuren", "Uit de catalogus halen", "Een andere moderator moet je spel goedkeuren.", "Meer spellen laden"],
  cs: ["Zkontrolujte hry před zveřejněním. Odebraná hra zmizí z katalogu.", "Ke kontrole", "Zveřejněné", "Schválit", "Odebrat z katalogu", "Vaši hru musí schválit jiný moderátor.", "Načíst další hry"],
  sv: ["Granska spel före publicering. Borttagna spel visas inte längre i katalogen.", "För granskning", "Publicerade", "Godkänn", "Ta bort från katalogen", "En annan moderator måste godkänna ditt spel.", "Ladda fler spel"],
  tr: ["Oyunları yayımlamadan önce inceleyin. Kaldırılan oyunlar katalogda görünmez.", "İnceleme bekliyor", "Yayımlananlar", "Onayla", "Katalogdan kaldır", "Oyununuzu başka bir moderatör onaylamalıdır.", "Daha fazla oyun yükle"],
  ja: ["公開前に投稿されたゲームを審査します。掲載を取り消すと一覧から消えます。", "審査待ち", "公開中", "承認", "掲載を取り消す", "自分のゲームは別のモデレーターの承認が必要です。", "さらに読み込む"],
  ko: ["게임을 공개하기 전에 검토하세요. 게시를 중단한 게임은 목록에서 사라집니다.", "검토 대기", "게시됨", "승인", "목록에서 내리기", "내 게임은 다른 운영자가 승인해야 합니다.", "게임 더 보기"],
  id: ["Tinjau permainan sebelum diterbitkan. Permainan yang dihapus tidak lagi tampil di katalog.", "Menunggu tinjauan", "Diterbitkan", "Setujui", "Hapus dari katalog", "Moderator lain harus menyetujui permainan Anda.", "Muat lebih banyak permainan"],
  vi: ["Duyệt trò chơi trước khi đăng. Trò chơi bị gỡ sẽ không còn trong danh mục.", "Chờ duyệt", "Đã đăng", "Phê duyệt", "Gỡ khỏi danh mục", "Một người kiểm duyệt khác phải duyệt trò chơi của bạn.", "Tải thêm trò chơi"],
  th: ["ตรวจสอบเกมก่อนเผยแพร่ เมื่อนำเกมออก เกมจะไม่ปรากฏในรายการอีก", "รอตรวจสอบ", "เผยแพร่แล้ว", "อนุมัติ", "นำออกจากรายการ", "เกมของคุณต้องได้รับอนุมัติจากผู้ดูแลคนอื่น", "โหลดเกมเพิ่มเติม"],
  hi: ["प्रकाशन से पहले गेम की समीक्षा करें। हटाए गए गेम सूची में नहीं दिखेंगे।", "समीक्षा के लिए", "प्रकाशित", "मंज़ूर करें", "सूची से हटाएँ", "आपके गेम को कोई दूसरा मॉडरेटर मंज़ूर करेगा।", "और गेम लोड करें"],
  ro: ["Verifică jocurile înainte de publicare. Jocurile retrase nu mai apar în catalog.", "În așteptare", "Publicate", "Aprobă", "Retrage din catalog", "Un alt moderator trebuie să îți aprobe jocul.", "Încarcă mai multe jocuri"],
  el: ["Ελέγξτε τα παιχνίδια πριν δημοσιευτούν. Όσα αφαιρούνται δεν εμφανίζονται πλέον στον κατάλογο.", "Για έλεγχο", "Δημοσιευμένα", "Έγκριση", "Αφαίρεση από τον κατάλογο", "Το παιχνίδι σας πρέπει να εγκριθεί από άλλον συντονιστή.", "Φόρτωση περισσότερων παιχνιδιών"],
  hu: ["Megjelenés előtt ellenőrizd a játékokat. Az eltávolított játékok kikerülnek a katalógusból.", "Ellenőrzésre vár", "Közzétéve", "Jóváhagyás", "Eltávolítás a katalógusból", "A játékodat egy másik moderátornak kell jóváhagynia.", "További játékok betöltése"],
  da: ["Gennemgå spil før udgivelse. Fjernede spil vises ikke længere i kataloget.", "Til gennemgang", "Udgivet", "Godkend", "Fjern fra kataloget", "En anden moderator skal godkende dit spil.", "Indlæs flere spil"],
  fi: ["Tarkista pelit ennen julkaisua. Poistettu peli ei enää näy luettelossa.", "Tarkistettavat", "Julkaistut", "Hyväksy", "Poista luettelosta", "Toisen moderaattorin on hyväksyttävä pelisi.", "Lataa lisää pelejä"],
  nb: ["Vurder spill før publisering. Fjernede spill vises ikke lenger i katalogen.", "Til vurdering", "Publisert", "Godkjenn", "Fjern fra katalogen", "En annen moderator må godkjenne spillet ditt.", "Last inn flere spill"],
  "zh-Hans": ["游戏提交后须先审核才能上架。下架的游戏将从目录中移除。", "待审核", "已上架", "批准", "下架游戏", "你提交的游戏须由其他审核员批准。", "加载更多游戏"],
  "zh-Hant": ["遊戲送出後須先審核才能上架。下架的遊戲將從目錄中移除。", "待審核", "已上架", "核准", "下架遊戲", "你送出的遊戲須由其他審核員核准。", "載入更多遊戲"],
} satisfies Record<LanguagePreference, ReviewCopy>;
