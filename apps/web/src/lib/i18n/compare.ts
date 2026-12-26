import { compareHeading } from "./compare-heading";
import type { LanguagePreference } from "../preferences";
import type { PlatformId, TOPICS } from "../platform-comparison";

type Topic = (typeof TOPICS)[number];
type Copy = Record<"scope" | "checked" | "picker" | "sourceLabel" | Topic, string> & {
  details: Record<PlatformId, Record<Topic, string>>;
};

// Keep observations close to their primary sources in platform-comparison.ts. No English fallback.
const copy = {
  "en": {
    "scope": "Selected examples, not a ranking. Incommon’s code and the other platforms’ own documentation are linked below. Features can change.",
    "checked": "Last checked",
    "picker": "Compare incommon with",
    "feed": "What shows up in your feed?",
    "people": "How do you find your people?",
    "sourceLabel": "Source",
    "messages": "Messaging",
    "formats": "Publishing formats",
    "controls": "Visibility and controls",
    "details": {
      "incommon": {
        "feed": "Following shows the newest posts first. For You can reorder a page using interests and followed tags.",
        "people": "Spaces bring channels together under shared rules.",
        "messages": "Direct and group chats; supported private chats use end-to-end encryption after setup. Older ordinary messages do not.",
        "formats": "Posts can include images or a poll.",
        "controls": "Private accounts receive follow requests."
      },
      "x": {
        "feed": "For You recommends posts. Following shows posts from accounts you follow, newest first.",
        "people": "Lists give you a separate feed for a selection of accounts.",
        "messages": "One-to-one and group direct messages.",
        "formats": "Posts can include photos, GIFs or video.",
        "controls": "Protected posts limit the audience to your followers."
      },
      "facebook": {
        "feed": "Home recommends posts. Feeds shows recent posts from friends, Pages and groups.",
        "people": "Groups can be public or private.",
        "messages": "Private conversations through Messenger.",
        "formats": "You can publish Reels and Stories.",
        "controls": "Choose the audience for a post, such as friends or the public."
      },
      "bluesky": {
        "feed": "Following is chronological. Discover recommends posts, and you can choose custom feeds.",
        "people": "Starter packs let people share accounts and feeds to follow.",
        "messages": "Direct messages with controls for who can contact you.",
        "formats": "You can publish video and attach subtitles.",
        "controls": "Mute lists and block lists help control interactions."
      }
    }
  },
  "pl": {
    "scope": "Wybrane przykłady, nie ranking. Poniżej znajdziesz kod Incommon i dokumentację pozostałych platform. Funkcje mogą się zmieniać.",
    "checked": "Ostatnio sprawdzono",
    "picker": "Porównaj incommon z",
    "feed": "Co trafia do Twojego kanału?",
    "people": "Jak znaleźć swoją społeczność?",
    "sourceLabel": "Źródło",
    "messages": "Wiadomości",
    "formats": "Formaty publikacji",
    "controls": "Widoczność i ustawienia",
    "details": {
      "incommon": {
        "feed": "W Obserwowanych najnowsze wpisy są na górze. W sekcji Dla Ciebie kolejność wpisów na stronie może zależeć od zainteresowań i obserwowanych tagów.",
        "people": "Przestrzenie łączą kanały, dla których można ustalić wspólne zasady.",
        "messages": "Rozmowy indywidualne i grupowe; obsługiwane prywatne rozmowy są szyfrowane end-to-end po konfiguracji. Starsze zwykłe wiadomości nie są.",
        "formats": "Wpis może zawierać zdjęcia lub ankietę.",
        "controls": "Na koncie prywatnym otrzymujesz prośby o obserwowanie."
      },
      "x": {
        "feed": "Dla Ciebie poleca wpisy. Obserwowani pokazują wpisy z obserwowanych kont, od najnowszych.",
        "people": "Listy to osobne kanały z wpisami wybranych kont.",
        "messages": "Wiadomości prywatne do jednej osoby lub grupy.",
        "formats": "Wpis może zawierać zdjęcia, GIF-y lub wideo.",
        "controls": "Chronione wpisy widzą Twoi obserwujący."
      },
      "facebook": {
        "feed": "Strona główna poleca wpisy. W Aktualnościach znajdziesz najnowsze wpisy znajomych, stron i grup.",
        "people": "Grupy mogą być publiczne lub prywatne.",
        "messages": "Prywatne rozmowy w Messengerze.",
        "formats": "Możesz publikować rolki i relacje.",
        "controls": "Wybierasz odbiorców wpisu, np. znajomych, lub publikujesz go dla wszystkich."
      },
      "bluesky": {
        "feed": "Kanał obserwowanych jest chronologiczny. Discover poleca wpisy; możesz też wybrać inne kanały.",
        "people": "Pakiety startowe pozwalają udostępniać zestawy kont i kanałów do obserwowania.",
        "messages": "Wiadomości prywatne z możliwością wyboru, kto może do Ciebie napisać.",
        "formats": "Możesz publikować filmy i dodawać do nich napisy.",
        "controls": "Listy wyciszonych i zablokowanych kont pomagają kontrolować interakcje."
      }
    }
  },
  "de": {
    "scope": "Ausgewählte Beispiele, keine Rangliste. Unten findest du den Code von Incommon und die Dokumentation der anderen Plattformen. Funktionen können sich ändern.",
    "checked": "Zuletzt geprüft",
    "picker": "incommon vergleichen mit",
    "feed": "Was erscheint in deinem Feed?",
    "people": "Wie findest du Gleichgesinnte?",
    "sourceLabel": "Quelle",
    "messages": "Nachrichten",
    "formats": "Beitragsformate",
    "controls": "Sichtbarkeit und Kontrolle",
    "details": {
      "incommon": {
        "feed": "Im Folge-Feed stehen die neuesten Beiträge oben. Für dich kann Beiträge einer Seite nach Interessen und abonnierten Tags sortieren.",
        "people": "Spaces bündeln Kanäle unter gemeinsamen Regeln.",
        "messages": "Einzel- und Gruppenchats; unterstützte private Chats sind nach Einrichtung Ende-zu-Ende-verschlüsselt. Ältere gewöhnliche Nachrichten sind es nicht.",
        "formats": "Beiträge können Bilder oder eine Umfrage enthalten.",
        "controls": "Private Konten erhalten Folgeanfragen."
      },
      "x": {
        "feed": "Für dich empfiehlt Beiträge. Im Folge-Feed erscheinen Beiträge abonnierter Konten, die neuesten zuerst.",
        "people": "Listen bündeln Beiträge ausgewählter Konten in einem eigenen Feed.",
        "messages": "Direktnachrichten an Einzelpersonen und Gruppen.",
        "formats": "Beiträge können Fotos, GIFs oder Videos enthalten.",
        "controls": "Geschützte Beiträge sind auf deine Follower beschränkt."
      },
      "facebook": {
        "feed": "Die Startseite empfiehlt Beiträge. Feeds zeigt aktuelle Beiträge von Freunden, Seiten und Gruppen.",
        "people": "Gruppen können öffentlich oder privat sein.",
        "messages": "Private Unterhaltungen über Messenger.",
        "formats": "Du kannst Reels und Stories veröffentlichen.",
        "controls": "Du kannst für einen Beitrag etwa Freunde oder die Öffentlichkeit als Zielgruppe wählen."
      },
      "bluesky": {
        "feed": "Der Folge-Feed ist chronologisch. Discover empfiehlt Beiträge; eigene Feeds stehen zur Auswahl.",
        "people": "Mit Starterpaketen lassen sich Empfehlungen für Konten und Feeds teilen.",
        "messages": "Direktnachrichten mit Einstellungen dafür, wer dich kontaktieren darf.",
        "formats": "Videos lassen sich mit Untertiteln veröffentlichen.",
        "controls": "Stummschalt- und Blockierlisten helfen, Interaktionen zu steuern."
      }
    }
  },
  "es": {
    "scope": "Ejemplos seleccionados, no una clasificación. Consulta el código de Incommon y la documentación de cada plataforma en los enlaces. Las funciones pueden cambiar.",
    "checked": "Última revisión",
    "picker": "Comparar incommon con",
    "feed": "¿Qué aparece en tu feed?",
    "people": "¿Cómo encuentras a tu comunidad?",
    "sourceLabel": "Fuente",
    "messages": "Mensajes",
    "formats": "Formatos de publicación",
    "controls": "Visibilidad y controles",
    "details": {
      "incommon": {
        "feed": "Siguiendo muestra las publicaciones más recientes primero. Para ti puede reordenar una página según tus intereses y las etiquetas que sigues.",
        "people": "Los espacios agrupan canales bajo reglas comunes.",
        "messages": "Chats individuales y grupales; los chats privados compatibles se cifran de extremo a extremo tras configurarlos. Los mensajes ordinarios anteriores no.",
        "formats": "Las publicaciones pueden incluir imágenes o una encuesta.",
        "controls": "Las cuentas privadas reciben solicitudes de seguimiento."
      },
      "x": {
        "feed": "Para ti recomienda publicaciones. Siguiendo muestra las de las cuentas que sigues, de más recientes a más antiguas.",
        "people": "Las listas reúnen publicaciones de cuentas seleccionadas en un feed aparte.",
        "messages": "Mensajes directos individuales y grupales.",
        "formats": "Las publicaciones pueden incluir fotos, GIF o vídeos.",
        "controls": "Las publicaciones protegidas se limitan a tus seguidores."
      },
      "facebook": {
        "feed": "Inicio recomienda publicaciones. Feeds muestra las recientes de amigos, páginas y grupos.",
        "people": "Los grupos pueden ser públicos o privados.",
        "messages": "Conversaciones privadas en Messenger.",
        "formats": "Puedes publicar reels e historias.",
        "controls": "Eliges el público de cada publicación, como tus amigos o todo el mundo."
      },
      "bluesky": {
        "feed": "Siguiendo es cronológico. Discover recomienda publicaciones y puedes elegir feeds personalizados.",
        "people": "Los paquetes de inicio permiten compartir cuentas y feeds para seguir.",
        "messages": "Mensajes directos con opciones para decidir quién puede escribirte.",
        "formats": "Puedes publicar vídeos y adjuntar subtítulos.",
        "controls": "Las listas de silencio y bloqueo ayudan a controlar las interacciones."
      }
    }
  },
  "fr": {
    "scope": "Quelques exemples, sans classement. Les liens renvoient au code d’Incommon et à la documentation des autres plateformes. Les fonctionnalités peuvent évoluer.",
    "checked": "Dernière vérification",
    "picker": "Comparer incommon à",
    "feed": "Que contient votre fil ?",
    "people": "Comment trouver votre communauté ?",
    "sourceLabel": "Source",
    "messages": "Messagerie",
    "formats": "Formats de publication",
    "controls": "Visibilité et contrôles",
    "details": {
      "incommon": {
        "feed": "Le fil des abonnements affiche les publications récentes en premier. Pour vous peut réordonner une page selon vos centres d’intérêt et les mots-clés suivis.",
        "people": "Les espaces réunissent des canaux autour de règles communes.",
        "messages": "Discussions individuelles et de groupe ; les discussions privées compatibles sont chiffrées de bout en bout après configuration. Les anciens messages ordinaires ne le sont pas.",
        "formats": "Une publication peut inclure des images ou un sondage.",
        "controls": "Les comptes privés reçoivent des demandes d’abonnement."
      },
      "x": {
        "feed": "Pour vous recommande des publications. Le fil des abonnements présente celles des comptes suivis, des plus récentes aux plus anciennes.",
        "people": "Les listes réunissent les publications de comptes choisis dans un fil distinct.",
        "messages": "Messages privés à une personne ou à un groupe.",
        "formats": "Une publication peut inclure des photos, des GIF ou une vidéo.",
        "controls": "Les publications protégées sont réservées à vos abonnés."
      },
      "facebook": {
        "feed": "L’accueil recommande des publications. L’onglet Fils présente les publications récentes des amis, des Pages et des groupes.",
        "people": "Les groupes peuvent être publics ou privés.",
        "messages": "Conversations privées sur Messenger.",
        "formats": "Vous pouvez publier des reels et des stories.",
        "controls": "Vous choisissez l’audience d’une publication, par exemple vos amis ou tout le monde."
      },
      "bluesky": {
        "feed": "Le fil des abonnements est chronologique. Discover recommande des publications et vous pouvez choisir des fils personnalisés.",
        "people": "Les kits de démarrage permettent de partager des comptes et des fils à suivre.",
        "messages": "Messages privés avec choix des personnes autorisées à vous écrire.",
        "formats": "Vous pouvez publier une vidéo et y joindre des sous-titres.",
        "controls": "Les listes de masquage et de blocage aident à gérer les interactions."
      }
    }
  },
  "uk": {
    "scope": "Вибрані приклади, а не рейтинг. Нижче наведено код Incommon і документацію інших платформ. Можливості можуть змінюватися.",
    "checked": "Востаннє перевірено",
    "picker": "Порівняти incommon з",
    "feed": "Що потрапляє у вашу стрічку?",
    "people": "Як знайти свою спільноту?",
    "sourceLabel": "Джерело",
    "messages": "Повідомлення",
    "formats": "Формати дописів",
    "controls": "Видимість і налаштування",
    "details": {
      "incommon": {
        "feed": "У стрічці підписок нові дописи показуються першими. Стрічка «Для вас» може змінювати порядок дописів на сторінці за інтересами та відстежуваними тегами.",
        "people": "Простори об’єднують канали зі спільними правилами.",
        "messages": "Особисті та групові чати; підтримувані приватні чати отримують наскрізне шифрування після налаштування. Старі звичайні повідомлення не шифруються наскрізно.",
        "formats": "Допис може містити зображення або опитування.",
        "controls": "Приватні акаунти отримують запити на підписку."
      },
      "x": {
        "feed": "Стрічка «Для вас» рекомендує дописи. У стрічці підписок дописи відстежуваних акаунтів показуються від найновіших.",
        "people": "Списки об’єднують дописи вибраних акаунтів в окрему стрічку.",
        "messages": "Приватні повідомлення для однієї людини або групи.",
        "formats": "Допис може містити фото, GIF або відео.",
        "controls": "Захищені дописи доступні вашим підписникам."
      },
      "facebook": {
        "feed": "Головна сторінка рекомендує дописи. У стрічках зібрано нові дописи друзів, сторінок і груп.",
        "people": "Групи можуть бути відкритими або приватними.",
        "messages": "Приватні розмови в Messenger.",
        "formats": "Можна публікувати ролики Reels та історії.",
        "controls": "Ви обираєте аудиторію допису, наприклад друзів або всіх."
      },
      "bluesky": {
        "feed": "Стрічка підписок хронологічна. Discover рекомендує дописи; можна вибрати й власні стрічки.",
        "people": "Стартові набори дають змогу ділитися добірками акаунтів і стрічок.",
        "messages": "Приватні повідомлення з можливістю обирати, хто може вам написати.",
        "formats": "Можна публікувати відео й додавати субтитри.",
        "controls": "Списки ігнорування та блокування допомагають керувати взаємодіями."
      }
    }
  },
  "it": {
    "scope": "Esempi selezionati, non una classifica. Trovi qui il codice di Incommon e la documentazione delle altre piattaforme. Le funzioni possono cambiare.",
    "checked": "Ultima verifica",
    "picker": "Confronta incommon con",
    "feed": "Cosa appare nel tuo feed?",
    "people": "Come trovi la tua comunità?",
    "sourceLabel": "Fonte",
    "messages": "Messaggi",
    "formats": "Formati di pubblicazione",
    "controls": "Visibilità e controlli",
    "details": {
      "incommon": {
        "feed": "Il feed dei seguiti mostra prima i post recenti. Per te può riordinare i post di una pagina in base a interessi e tag seguiti.",
        "people": "Gli spazi raccolgono canali con regole comuni.",
        "messages": "Chat individuali e di gruppo; le chat private compatibili sono crittografate end-to-end dopo la configurazione. I vecchi messaggi ordinari non lo sono.",
        "formats": "I post possono includere immagini o un sondaggio.",
        "controls": "Gli account privati ricevono richieste di seguirli."
      },
      "x": {
        "feed": "Per te consiglia post. Il feed dei seguiti mostra i post degli account che segui, dal più recente.",
        "people": "Le liste creano un feed separato con i post degli account selezionati.",
        "messages": "Messaggi diretti individuali e di gruppo.",
        "formats": "I post possono includere foto, GIF o video.",
        "controls": "I post protetti sono riservati ai tuoi follower."
      },
      "facebook": {
        "feed": "Home consiglia post. Feed mostra i post recenti di amici, Pagine e gruppi.",
        "people": "I gruppi possono essere pubblici o privati.",
        "messages": "Conversazioni private su Messenger.",
        "formats": "Puoi pubblicare reel e storie.",
        "controls": "Puoi scegliere il pubblico del post, ad esempio amici o tutti."
      },
      "bluesky": {
        "feed": "Il feed dei seguiti è cronologico. Discover consiglia post e puoi scegliere feed personalizzati.",
        "people": "Gli starter pack permettono di condividere account e feed da seguire.",
        "messages": "Messaggi diretti con opzioni per scegliere chi può scriverti.",
        "formats": "Puoi pubblicare video allegando sottotitoli.",
        "controls": "Le liste per silenziare o bloccare account aiutano a gestire le interazioni."
      }
    }
  },
  "pt-BR": {
    "scope": "Exemplos selecionados, não um ranking. Consulte o código do Incommon e a documentação das outras plataformas nos links. Os recursos podem mudar.",
    "checked": "Última verificação",
    "picker": "Comparar incommon com",
    "feed": "O que aparece no seu feed?",
    "people": "Como encontrar sua comunidade?",
    "sourceLabel": "Fonte",
    "messages": "Mensagens",
    "formats": "Formatos de publicação",
    "controls": "Visibilidade e controles",
    "details": {
      "incommon": {
        "feed": "Seguindo exibe as publicações mais recentes primeiro. Para você pode reordenar uma página com base nos interesses e nas tags seguidas.",
        "people": "Espaços reúnem canais com regras em comum.",
        "messages": "Conversas individuais e em grupo; conversas privadas compatíveis têm criptografia de ponta a ponta após a configuração. Mensagens comuns antigas não têm.",
        "formats": "As publicações podem incluir imagens ou uma enquete.",
        "controls": "Contas privadas recebem solicitações para seguir."
      },
      "x": {
        "feed": "Para você recomenda publicações. Seguindo mostra as das contas que você segue, das mais recentes às mais antigas.",
        "people": "As listas reúnem publicações de contas selecionadas em um feed separado.",
        "messages": "Mensagens diretas individuais e em grupo.",
        "formats": "As publicações podem incluir fotos, GIFs ou vídeos.",
        "controls": "Publicações protegidas ficam restritas a seus seguidores."
      },
      "facebook": {
        "feed": "A página inicial recomenda publicações. Feeds mostra as publicações recentes de amigos, Páginas e grupos.",
        "people": "Os grupos podem ser públicos ou privados.",
        "messages": "Conversas privadas pelo Messenger.",
        "formats": "Você pode publicar reels e stories.",
        "controls": "Você escolhe o público da publicação, como amigos ou todas as pessoas."
      },
      "bluesky": {
        "feed": "O feed Seguindo é cronológico. Discover recomenda publicações e você pode escolher feeds personalizados.",
        "people": "Os pacotes iniciais permitem compartilhar contas e feeds para seguir.",
        "messages": "Mensagens diretas com opções para definir quem pode entrar em contato.",
        "formats": "Você pode publicar vídeos e anexar legendas.",
        "controls": "Listas de silenciamento e bloqueio ajudam a controlar interações."
      }
    }
  },
  "nl": {
    "scope": "Een selectie van voorbeelden, geen ranglijst. Hieronder staan links naar de code van Incommon en de documentatie van de andere platforms. Functies kunnen veranderen.",
    "checked": "Laatst gecontroleerd",
    "picker": "Vergelijk incommon met",
    "feed": "Wat verschijnt er in je feed?",
    "people": "Hoe vind je gelijkgestemden?",
    "sourceLabel": "Bron",
    "messages": "Berichten",
    "formats": "Publicatievormen",
    "controls": "Zichtbaarheid en instellingen",
    "details": {
      "incommon": {
        "feed": "Volgend toont de nieuwste berichten eerst. Voor jou kan de berichten op een pagina ordenen op basis van interesses en gevolgde tags.",
        "people": "Spaces brengen kanalen samen onder gedeelde regels.",
        "messages": "Individuele en groepschats; ondersteunde privéchats zijn na installatie end-to-end versleuteld. Oudere gewone berichten niet.",
        "formats": "Berichten kunnen afbeeldingen of een peiling bevatten.",
        "controls": "Privéaccounts ontvangen volgverzoeken."
      },
      "x": {
        "feed": "Voor jou beveelt berichten aan. Volgend toont berichten van gevolgde accounts, met de nieuwste bovenaan.",
        "people": "Lijsten bundelen berichten van geselecteerde accounts in een aparte feed.",
        "messages": "Directe berichten aan personen en groepen.",
        "formats": "Berichten kunnen foto’s, GIF’s of video bevatten.",
        "controls": "Afgeschermde berichten zijn beperkt tot je volgers."
      },
      "facebook": {
        "feed": "De startpagina beveelt berichten aan. Feeds toont recente berichten van vrienden, pagina’s en groepen.",
        "people": "Groepen kunnen openbaar of privé zijn.",
        "messages": "Privégesprekken via Messenger.",
        "formats": "Je kunt reels en verhalen publiceren.",
        "controls": "Je kiest het publiek voor een bericht, bijvoorbeeld vrienden of iedereen."
      },
      "bluesky": {
        "feed": "De feed Volgend is chronologisch. Discover beveelt berichten aan en je kunt aangepaste feeds kiezen.",
        "people": "Met starterspakketten kun je accounts en feeds delen om te volgen.",
        "messages": "Directe berichten met instellingen voor wie je mag benaderen.",
        "formats": "Je kunt video's publiceren en ondertitels toevoegen.",
        "controls": "Demp- en blokkeerlijsten helpen je interacties te beheren."
      }
    }
  },
  "cs": {
    "scope": "Vybrané příklady, ne žebříček. Níže najdete kód Incommon a dokumentaci ostatních platforem. Funkce se mohou změnit.",
    "checked": "Poslední kontrola",
    "picker": "Porovnat incommon s",
    "feed": "Co se objeví ve vašem kanálu?",
    "people": "Jak najdete svou komunitu?",
    "sourceLabel": "Zdroj",
    "messages": "Zprávy",
    "formats": "Formáty příspěvků",
    "controls": "Viditelnost a nastavení",
    "details": {
      "incommon": {
        "feed": "U sledovaných se zobrazují nejnovější příspěvky jako první. Sekce Pro vás může řadit příspěvky na stránce podle zájmů a sledovaných štítků.",
        "people": "Prostory sdružují kanály se společnými pravidly.",
        "messages": "Individuální a skupinové chaty; podporované soukromé chaty mají po nastavení koncové šifrování. Starší běžné zprávy ho nemají.",
        "formats": "Příspěvky mohou obsahovat obrázky nebo anketu.",
        "controls": "Soukromé účty dostávají žádosti o sledování."
      },
      "x": {
        "feed": "Pro vás doporučuje příspěvky. Kanál sledovaných zobrazuje příspěvky sledovaných účtů od nejnovějších.",
        "people": "Seznamy seskupují příspěvky vybraných účtů do samostatného kanálu.",
        "messages": "Přímé zprávy jednotlivcům i skupinám.",
        "formats": "Příspěvky mohou obsahovat fotografie, GIFy nebo video.",
        "controls": "Chráněné příspěvky mohou vidět vaši sledující."
      },
      "facebook": {
        "feed": "Domovská stránka doporučuje příspěvky. Kanály zobrazují nedávné příspěvky přátel, stránek a skupin.",
        "people": "Skupiny mohou být veřejné nebo soukromé.",
        "messages": "Soukromé konverzace přes Messenger.",
        "formats": "Můžete zveřejňovat reels a příběhy.",
        "controls": "U příspěvku vyberete publikum, například přátele nebo veřejnost."
      },
      "bluesky": {
        "feed": "Kanál sledovaných je chronologický. Discover doporučuje příspěvky a můžete si vybrat vlastní kanály.",
        "people": "Startovací balíčky umožňují sdílet účty a kanály ke sledování.",
        "messages": "Přímé zprávy s možností určit, kdo vám smí napsat.",
        "formats": "Můžete zveřejnit video a připojit titulky.",
        "controls": "Seznamy ztlumených a blokovaných účtů pomáhají řídit interakce."
      }
    }
  },
  "sv": {
    "scope": "Utvalda exempel, ingen rankning. Länkarna går till Incommons kod och de andra plattformarnas dokumentation. Funktioner kan ändras.",
    "checked": "Senast kontrollerat",
    "picker": "Jämför incommon med",
    "feed": "Vad visas i ditt flöde?",
    "people": "Hur hittar du din gemenskap?",
    "sourceLabel": "Källa",
    "messages": "Meddelanden",
    "formats": "Publiceringsformat",
    "controls": "Synlighet och inställningar",
    "details": {
      "incommon": {
        "feed": "Följer visar de senaste inläggen först. För dig kan ordna om en sida utifrån intressen och taggar du följer.",
        "people": "Spaces samlar kanaler med gemensamma regler.",
        "messages": "Enskilda chattar och gruppchattar; privata chattar som stöds är totalsträckskrypterade efter konfigurering. Äldre vanliga meddelanden är inte det.",
        "formats": "Inlägg kan innehålla bilder eller en omröstning.",
        "controls": "Privata konton tar emot följförfrågningar."
      },
      "x": {
        "feed": "För dig rekommenderar inlägg. Följer visar de senaste inläggen först från konton du följer.",
        "people": "Listor samlar inlägg från utvalda konton i ett separat flöde.",
        "messages": "Direktmeddelanden till enskilda personer och grupper.",
        "formats": "Inlägg kan innehålla foton, GIF-bilder eller video.",
        "controls": "Skyddade inlägg är begränsade till dina följare."
      },
      "facebook": {
        "feed": "Startsidan rekommenderar inlägg. Flöden visar de senaste inläggen från vänner, sidor och grupper.",
        "people": "Grupper kan vara offentliga eller privata.",
        "messages": "Privata samtal via Messenger.",
        "formats": "Du kan publicera reels och händelser.",
        "controls": "Välj målgrupp för ett inlägg, till exempel vänner eller alla."
      },
      "bluesky": {
        "feed": "Flödet Följer är kronologiskt. Discover rekommenderar inlägg och du kan välja anpassade flöden.",
        "people": "Startpaket låter dig dela konton och flöden att följa.",
        "messages": "Direktmeddelanden med möjlighet att välja vem som får kontakta dig.",
        "formats": "Du kan publicera video och lägga till undertexter.",
        "controls": "Listor för att tysta eller blockera konton hjälper dig att styra interaktioner."
      }
    }
  },
  "tr": {
    "scope": "Seçilmiş örnekler; bir sıralama değil. Aşağıda Incommon kodunu ve diğer platformların kendi belgelerini bulabilirsin. Özellikler değişebilir.",
    "checked": "Son kontrol",
    "picker": "incommon ile karşılaştır",
    "feed": "Akışında neler görünür?",
    "people": "Topluluğunu nasıl bulursun?",
    "sourceLabel": "Kaynak",
    "messages": "Mesajlaşma",
    "formats": "Paylaşım biçimleri",
    "controls": "Görünürlük ve denetimler",
    "details": {
      "incommon": {
        "feed": "Takip edilenler akışında en yeni gönderiler önce gösterilir. Sana özel, bir sayfadaki gönderileri ilgi alanlarına ve takip edilen etiketlere göre sıralayabilir.",
        "people": "Alanlar, kanalları ortak kurallar altında bir araya getirir.",
        "messages": "Bire bir ve grup sohbetleri; desteklenen özel sohbetler kurulumdan sonra uçtan uca şifrelenir. Eski normal mesajlar bu kapsama girmez.",
        "formats": "Gönderilere görsel veya anket eklenebilir.",
        "controls": "Gizli hesaplara takip isteği gönderilir."
      },
      "x": {
        "feed": "Sana özel gönderi önerir. Takip edilenler, takip ettiğin hesapların son gönderilerini önce gösterir.",
        "people": "Listeler, seçilen hesaplardan ayrı bir gönderi akışı oluşturur.",
        "messages": "Bire bir ve grup direkt mesajları.",
        "formats": "Gönderilere fotoğraf, GIF veya video eklenebilir.",
        "controls": "Korumalı gönderileri takipçilerin görebilir."
      },
      "facebook": {
        "feed": "Ana sayfa gönderi önerir. Akışlar arkadaşların, sayfaların ve grupların son gönderilerini gösterir.",
        "people": "Gruplar herkese açık veya gizli olabilir.",
        "messages": "Messenger üzerinden özel konuşmalar.",
        "formats": "Reels ve hikâyeler yayımlayabilirsin.",
        "controls": "Gönderiyi kimlerin göreceğini, örneğin arkadaşlarını veya herkesi seçebilirsin."
      },
      "bluesky": {
        "feed": "Takip edilenler akışı kronolojiktir. Discover gönderi önerir; özel akışlar da seçebilirsin.",
        "people": "Başlangıç paketleri takip edilecek hesapları ve akışları paylaşmayı sağlar.",
        "messages": "Sana kimin yazabileceğini seçebildiğin direkt mesajlar.",
        "formats": "Video yayımlayabilir ve altyazı ekleyebilirsin.",
        "controls": "Sessize alma ve engelleme listeleri etkileşimleri yönetmeye yardımcı olur."
      }
    }
  },
  "ja": {
    "scope": "順位を付けずに、機能の例を比較します。根拠はIncommonのコードと各社の公式資料です。機能は変わる場合があります。",
    "checked": "最終確認日",
    "picker": "incommonの比較対象",
    "feed": "フィードには何が表示される？",
    "people": "コミュニティを見つけるには？",
    "sourceLabel": "出典",
    "messages": "メッセージ",
    "formats": "投稿の種類",
    "controls": "公開範囲と設定",
    "details": {
      "incommon": {
        "feed": "フォロー中では新しい投稿が先に表示されます。おすすめでは、興味やフォロー中のタグに応じてページ内の投稿順が変わることがあります。",
        "people": "スペースでは、共通のルールの下に複数のチャンネルをまとめられます。",
        "messages": "個人・グループチャット。対応するプライベートチャットは設定後にエンドツーエンド暗号化されます。以前の通常メッセージは対象外です。",
        "formats": "画像やアンケート付きの投稿ができます。",
        "controls": "非公開アカウントにはフォローリクエストが届きます。"
      },
      "x": {
        "feed": "おすすめでは投稿が推薦されます。フォロー中ではフォローしているアカウントの投稿を新しい順に表示します。",
        "people": "リストを使うと、選んだアカウントの投稿を専用フィードで読めます。",
        "messages": "個人やグループにダイレクトメッセージを送れます。",
        "formats": "写真、GIF、動画を添付できます。",
        "controls": "非公開ポストの閲覧はフォロワーに制限されます。"
      },
      "facebook": {
        "feed": "ホームでは投稿が推薦されます。フィードでは友達、ページ、グループの最近の投稿を読めます。",
        "people": "グループは公開または非公開にできます。",
        "messages": "Messengerで個別に会話できます。",
        "formats": "リールやストーリーズを公開できます。",
        "controls": "友達のみ、全体に公開など、投稿の公開範囲を選べます。"
      },
      "bluesky": {
        "feed": "フォロー中は時系列順です。Discoverのおすすめのほか、カスタムフィードも選べます。",
        "people": "スターターパックを使うと、おすすめのアカウントとフィードをまとめて共有できます。",
        "messages": "ダイレクトメッセージを受け取る相手を設定できます。",
        "formats": "動画を投稿し、字幕を添付できます。",
        "controls": "ミュートリストとブロックリストで交流を管理できます。"
      }
    }
  },
  "ko": {
    "scope": "순위를 매기지 않고 기능의 예를 살펴봅니다. 아래에는 Incommon 코드와 각 플랫폼의 공식 문서를 연결했습니다. 기능은 변경될 수 있습니다.",
    "checked": "마지막 확인일",
    "picker": "incommon과 비교할 플랫폼",
    "feed": "피드에 어떤 게시물이 표시되나요?",
    "people": "나와 맞는 커뮤니티를 어떻게 찾나요?",
    "sourceLabel": "출처",
    "messages": "메시지",
    "formats": "게시물 형식",
    "controls": "공개 범위와 설정",
    "details": {
      "incommon": {
        "feed": "팔로잉은 최신 게시물을 먼저 보여 줍니다. 추천 피드에서는 관심사와 팔로우한 태그에 따라 한 페이지 안의 순서가 달라질 수 있습니다.",
        "people": "스페이스에서는 여러 채널을 공통 규칙 아래 묶을 수 있습니다.",
        "messages": "개인 및 그룹 채팅. 지원되는 비공개 채팅은 설정 후 종단 간 암호화됩니다. 이전의 일반 메시지는 적용되지 않습니다.",
        "formats": "이미지 또는 설문을 포함한 게시물을 올릴 수 있습니다.",
        "controls": "비공개 계정은 팔로우 요청을 받습니다."
      },
      "x": {
        "feed": "추천 피드는 게시물을 추천합니다. 팔로잉은 팔로우한 계정의 게시물을 최신순으로 보여 줍니다.",
        "people": "리스트를 사용하면 선택한 계정의 게시물을 별도 피드에서 볼 수 있습니다.",
        "messages": "개인이나 그룹에 쪽지를 보낼 수 있습니다.",
        "formats": "사진, GIF 또는 동영상을 첨부할 수 있습니다.",
        "controls": "비공개 게시물은 팔로워만 볼 수 있습니다."
      },
      "facebook": {
        "feed": "홈은 게시물을 추천합니다. 피드에서는 친구, 페이지, 그룹의 최근 게시물을 볼 수 있습니다.",
        "people": "그룹을 공개 또는 비공개로 설정할 수 있습니다.",
        "messages": "Messenger에서 비공개로 대화할 수 있습니다.",
        "formats": "릴스와 스토리를 게시할 수 있습니다.",
        "controls": "친구 또는 전체 공개 등 게시물의 공개 범위를 선택할 수 있습니다."
      },
      "bluesky": {
        "feed": "팔로잉은 시간순입니다. Discover는 게시물을 추천하며 맞춤 피드도 선택할 수 있습니다.",
        "people": "스타터 팩으로 팔로우할 계정과 피드를 묶어 공유할 수 있습니다.",
        "messages": "쪽지를 보낼 수 있는 사람을 정할 수 있습니다.",
        "formats": "동영상에 자막을 첨부해 게시할 수 있습니다.",
        "controls": "뮤트 목록과 차단 목록으로 상호작용을 관리할 수 있습니다."
      }
    }
  },
  "id": {
    "scope": "Contoh terpilih, bukan peringkat. Tautan di bawah mengarah ke kode Incommon dan dokumentasi resmi platform lain. Fitur dapat berubah.",
    "checked": "Terakhir diperiksa",
    "picker": "Bandingkan incommon dengan",
    "feed": "Apa yang muncul di linimasa?",
    "people": "Bagaimana cara menemukan komunitas?",
    "sourceLabel": "Sumber",
    "messages": "Pesan",
    "formats": "Format publikasi",
    "controls": "Visibilitas dan kontrol",
    "details": {
      "incommon": {
        "feed": "Linimasa Mengikuti menampilkan kiriman terbaru lebih dulu. Untuk Anda dapat mengurutkan ulang kiriman dalam satu halaman berdasarkan minat dan tag yang diikuti.",
        "people": "Ruang menghimpun kanal dengan aturan bersama.",
        "messages": "Percakapan pribadi dan grup; chat privat yang didukung dienkripsi ujung ke ujung setelah pengaturan. Pesan biasa sebelumnya tidak.",
        "formats": "Kiriman dapat memuat gambar atau jajak pendapat.",
        "controls": "Akun privat menerima permintaan mengikuti."
      },
      "x": {
        "feed": "Untuk Anda merekomendasikan kiriman. Mengikuti menampilkan kiriman dari akun yang diikuti, mulai dari yang terbaru.",
        "people": "Daftar menyediakan linimasa terpisah untuk kiriman akun pilihan.",
        "messages": "Pesan langsung untuk individu dan grup.",
        "formats": "Kiriman dapat memuat foto, GIF, atau video.",
        "controls": "Kiriman yang dilindungi hanya untuk pengikut Anda."
      },
      "facebook": {
        "feed": "Beranda merekomendasikan kiriman. Kabar menampilkan kiriman terbaru dari teman, Halaman, dan grup.",
        "people": "Grup bisa bersifat publik atau privat.",
        "messages": "Percakapan pribadi melalui Messenger.",
        "formats": "Anda dapat menerbitkan Reel dan Cerita.",
        "controls": "Pilih pemirsa kiriman, misalnya teman atau publik."
      },
      "bluesky": {
        "feed": "Linimasa Mengikuti diurutkan berdasarkan waktu. Discover merekomendasikan kiriman, dan Anda juga bisa memilih linimasa khusus.",
        "people": "Paket awal memudahkan berbagi akun dan linimasa untuk diikuti.",
        "messages": "Pesan langsung dengan pengaturan siapa yang boleh menghubungi Anda.",
        "formats": "Anda dapat mengunggah video dan melampirkan takarir.",
        "controls": "Daftar bisukan dan blokir membantu mengatur interaksi."
      }
    }
  },
  "vi": {
    "scope": "Một số ví dụ, không phải bảng xếp hạng. Các liên kết dẫn đến mã nguồn Incommon và tài liệu chính thức của các nền tảng khác. Tính năng có thể thay đổi.",
    "checked": "Kiểm tra lần cuối",
    "picker": "So sánh incommon với",
    "feed": "Bảng tin hiển thị những gì?",
    "people": "Làm sao để tìm cộng đồng?",
    "sourceLabel": "Nguồn",
    "messages": "Tin nhắn",
    "formats": "Định dạng bài đăng",
    "controls": "Phạm vi hiển thị và cài đặt",
    "details": {
      "incommon": {
        "feed": "Mục Đang theo dõi hiển thị bài mới nhất trước. Mục Dành cho bạn có thể sắp xếp lại bài trên từng trang dựa theo sở thích và thẻ bạn theo dõi.",
        "people": "Không gian tập hợp các kênh dùng chung nội quy.",
        "messages": "Trò chuyện cá nhân và nhóm; cuộc trò chuyện riêng tư được hỗ trợ sẽ mã hóa đầu cuối sau khi thiết lập. Tin nhắn thông thường trước đó không được mã hóa đầu cuối.",
        "formats": "Bài đăng có thể chứa ảnh hoặc cuộc thăm dò.",
        "controls": "Tài khoản riêng tư nhận yêu cầu theo dõi."
      },
      "x": {
        "feed": "Dành cho bạn gợi ý bài viết. Đang theo dõi hiển thị bài của các tài khoản bạn theo dõi, từ mới đến cũ.",
        "people": "Danh sách tạo bảng tin riêng cho các tài khoản bạn chọn.",
        "messages": "Tin nhắn trực tiếp cho cá nhân hoặc nhóm.",
        "formats": "Bài đăng có thể chứa ảnh, GIF hoặc video.",
        "controls": "Bài đăng được bảo vệ chỉ hiển thị với người theo dõi bạn."
      },
      "facebook": {
        "feed": "Trang chủ gợi ý bài viết. Bảng feed hiển thị bài gần đây từ bạn bè, Trang và nhóm.",
        "people": "Nhóm có thể công khai hoặc riêng tư.",
        "messages": "Trò chuyện riêng qua Messenger.",
        "formats": "Bạn có thể đăng thước phim Reels và tin.",
        "controls": "Bạn chọn đối tượng cho bài đăng, chẳng hạn bạn bè hoặc công khai."
      },
      "bluesky": {
        "feed": "Bảng tin Đang theo dõi sắp xếp theo thời gian. Discover gợi ý bài viết và bạn có thể chọn bảng tin tùy chỉnh.",
        "people": "Gói khởi đầu giúp chia sẻ các tài khoản và bảng tin nên theo dõi.",
        "messages": "Có thể chọn ai được gửi tin nhắn trực tiếp cho bạn.",
        "formats": "Bạn có thể đăng video và đính kèm phụ đề.",
        "controls": "Danh sách ẩn và chặn giúp kiểm soát tương tác."
      }
    }
  },
  "th": {
    "scope": "ตัวอย่างที่คัดมาโดยไม่จัดอันดับ ลิงก์ด้านล่างนำไปยังโค้ดของ Incommon และเอกสารทางการของแต่ละแพลตฟอร์ม ฟีเจอร์อาจเปลี่ยนแปลงได้",
    "checked": "ตรวจสอบล่าสุด",
    "picker": "เปรียบเทียบ incommon กับ",
    "feed": "คุณจะเห็นอะไรในฟีด",
    "people": "จะพบชุมชนของคุณได้อย่างไร",
    "sourceLabel": "แหล่งข้อมูล",
    "messages": "ข้อความ",
    "formats": "รูปแบบโพสต์",
    "controls": "การมองเห็นและการควบคุม",
    "details": {
      "incommon": {
        "feed": "ฟีดที่กำลังติดตามแสดงโพสต์ใหม่ก่อน ส่วนฟีดสำหรับคุณอาจเรียงโพสต์ในแต่ละหน้าใหม่ตามความสนใจและแท็กที่ติดตาม",
        "people": "พื้นที่รวบรวมช่องที่ใช้กฎร่วมกัน",
        "messages": "แชตรายบุคคลและกลุ่ม แชตส่วนตัวที่รองรับจะเข้ารหัสแบบต้นทางถึงปลายทางหลังตั้งค่า ข้อความปกติก่อนหน้านี้ไม่เข้ารหัสแบบนี้",
        "formats": "โพสต์ใส่รูปภาพหรือแบบสำรวจได้",
        "controls": "บัญชีส่วนตัวจะได้รับคำขอติดตาม"
      },
      "x": {
        "feed": "ฟีดสำหรับคุณแนะนำโพสต์ ส่วนฟีดที่กำลังติดตามแสดงโพสต์ของบัญชีที่ติดตามโดยเรียงจากใหม่ไปเก่า",
        "people": "รายการช่วยรวมโพสต์จากบัญชีที่เลือกไว้ในฟีดแยก",
        "messages": "ส่งข้อความโดยตรงถึงบุคคลหรือกลุ่มได้",
        "formats": "โพสต์ใส่ภาพถ่าย GIF หรือวิดีโอได้",
        "controls": "เฉพาะผู้ติดตามของคุณเท่านั้นที่เห็นโพสต์ที่ป้องกันไว้"
      },
      "facebook": {
        "feed": "หน้าหลักแนะนำโพสต์ ส่วนฟีดแสดงโพสต์ล่าสุดจากเพื่อน เพจ และกลุ่ม",
        "people": "กลุ่มเลือกได้ว่าจะเป็นสาธารณะหรือส่วนตัว",
        "messages": "สนทนาส่วนตัวผ่าน Messenger",
        "formats": "เผยแพร่ Reels และสตอรีได้",
        "controls": "เลือกผู้ชมโพสต์ได้ เช่น เพื่อน หรือสาธารณะ"
      },
      "bluesky": {
        "feed": "ฟีดที่กำลังติดตามเรียงตามเวลา ส่วน Discover แนะนำโพสต์ และคุณยังเลือกฟีดแบบกำหนดเองได้",
        "people": "ชุดเริ่มต้นช่วยให้แชร์บัญชีและฟีดที่แนะนำให้ติดตามได้",
        "messages": "ส่งข้อความส่วนตัวได้และเลือกได้ว่าใครจะติดต่อคุณ",
        "formats": "เผยแพร่วิดีโอและแนบคำบรรยายได้",
        "controls": "รายการปิดเสียงและรายการบล็อกช่วยจัดการการโต้ตอบ"
      }
    }
  },
  "hi": {
    "scope": "चुने हुए उदाहरण, कोई रैंकिंग नहीं। नीचे Incommon के कोड और बाकी प्लैटफ़ॉर्म के आधिकारिक दस्तावेज़ों के लिंक हैं। सुविधाएँ बदल सकती हैं।",
    "checked": "आखिरी जाँच",
    "picker": "incommon की तुलना किससे करें?",
    "feed": "आपके फ़ीड में क्या दिखता है?",
    "people": "अपनी पसंद का समुदाय कैसे खोजें?",
    "sourceLabel": "स्रोत",
    "messages": "संदेश",
    "formats": "पोस्ट के प्रारूप",
    "controls": "दृश्यता और नियंत्रण",
    "details": {
      "incommon": {
        "feed": "फ़ॉलोइंग में नई पोस्ट पहले आती हैं। आपके लिए फ़ीड आपकी रुचियों और फ़ॉलो किए गए टैग के आधार पर एक पेज की पोस्ट का क्रम बदल सकता है।",
        "people": "स्पेस में एक जैसे नियमों वाले चैनल एक साथ रखे जा सकते हैं।",
        "messages": "व्यक्तिगत और समूह चैट; समर्थित निजी चैट सेटअप के बाद एंड-टू-एंड एन्क्रिप्ट होती हैं। पुराने सामान्य संदेश नहीं।",
        "formats": "पोस्ट में चित्र या मतदान जोड़ा जा सकता है।",
        "controls": "निजी खातों को फ़ॉलो करने के अनुरोध मिलते हैं।"
      },
      "x": {
        "feed": "आपके लिए फ़ीड पोस्ट सुझाता है। फ़ॉलोइंग में फ़ॉलो किए गए खातों की नई पोस्ट पहले दिखती हैं।",
        "people": "सूचियों से चुने हुए खातों की पोस्ट के लिए अलग फ़ीड बनता है।",
        "messages": "किसी व्यक्ति या समूह को सीधे संदेश भेज सकते हैं।",
        "formats": "पोस्ट में फ़ोटो, GIF या वीडियो जोड़ा जा सकता है।",
        "controls": "सुरक्षित पोस्ट केवल आपके फ़ॉलोअर देख सकते हैं।"
      },
      "facebook": {
        "feed": "होम पोस्ट सुझाता है। फ़ीड्स में दोस्तों, पेज और समूहों की हाल की पोस्ट दिखती हैं।",
        "people": "समूह सार्वजनिक या निजी हो सकते हैं।",
        "messages": "Messenger पर निजी बातचीत की जा सकती है।",
        "formats": "आप रील और स्टोरी प्रकाशित कर सकते हैं।",
        "controls": "पोस्ट के दर्शक चुनें, जैसे दोस्त या सभी लोग।"
      },
      "bluesky": {
        "feed": "फ़ॉलोइंग फ़ीड समय के क्रम में होता है। Discover पोस्ट सुझाता है और आप कस्टम फ़ीड भी चुन सकते हैं।",
        "people": "स्टार्टर पैक से फ़ॉलो करने के लिए खाते और फ़ीड एक साथ साझा किए जा सकते हैं।",
        "messages": "आप चुन सकते हैं कि आपको सीधे संदेश कौन भेज सकता है।",
        "formats": "वीडियो पोस्ट कर सकते हैं और उपशीर्षक जोड़ सकते हैं।",
        "controls": "म्यूट और ब्लॉक सूचियाँ बातचीत नियंत्रित करने में मदद करती हैं।"
      }
    }
  },
  "ro": {
    "scope": "Exemple selectate, nu un clasament. Linkurile duc la codul Incommon și documentația oficială a celorlalte platforme. Funcțiile se pot schimba.",
    "checked": "Ultima verificare",
    "picker": "Compară incommon cu",
    "feed": "Ce apare în fluxul tău?",
    "people": "Cum îți găsești comunitatea?",
    "sourceLabel": "Sursă",
    "messages": "Mesaje",
    "formats": "Formate de publicare",
    "controls": "Vizibilitate și control",
    "details": {
      "incommon": {
        "feed": "Fluxul conturilor urmărite afișează mai întâi postările noi. Pentru tine poate reordona o pagină după interese și etichetele urmărite.",
        "people": "Spațiile reunesc canale cu reguli comune.",
        "messages": "Conversații individuale și de grup; conversațiile private compatibile sunt criptate de la un capăt la altul după configurare. Mesajele obișnuite anterioare nu.",
        "formats": "Postările pot include imagini sau un sondaj.",
        "controls": "Conturile private primesc solicitări de urmărire."
      },
      "x": {
        "feed": "Pentru tine recomandă postări. Fluxul conturilor urmărite afișează mai întâi cele mai recente postări ale acestora.",
        "people": "Listele reunesc într-un flux separat postări de la conturile selectate.",
        "messages": "Mesaje directe individuale și de grup.",
        "formats": "Postările pot include fotografii, GIF-uri sau videoclipuri.",
        "controls": "Postările protejate sunt limitate la urmăritorii tăi."
      },
      "facebook": {
        "feed": "Pagina principală recomandă postări. Fluxurile afișează postări recente de la prieteni, Pagini și grupuri.",
        "people": "Grupurile pot fi publice sau private.",
        "messages": "Conversații private prin Messenger.",
        "formats": "Poți publica reeluri și povești.",
        "controls": "Alegi audiența unei postări, de exemplu prietenii sau publicul."
      },
      "bluesky": {
        "feed": "Fluxul conturilor urmărite este cronologic. Discover recomandă postări și poți alege fluxuri personalizate.",
        "people": "Pachetele de început permit distribuirea de conturi și fluxuri de urmărit.",
        "messages": "Poți alege cine îți poate trimite mesaje directe.",
        "formats": "Poți publica videoclipuri și atașa subtitrări.",
        "controls": "Listele de conturi ignorate și blocate ajută la gestionarea interacțiunilor."
      }
    }
  },
  "el": {
    "scope": "Επιλεγμένα παραδείγματα, όχι κατάταξη. Οι σύνδεσμοι οδηγούν στον κώδικα του Incommon και στην επίσημη τεκμηρίωση των άλλων πλατφορμών. Οι λειτουργίες μπορεί να αλλάξουν.",
    "checked": "Τελευταίος έλεγχος",
    "picker": "Σύγκριση του incommon με",
    "feed": "Τι εμφανίζεται στη ροή σου;",
    "people": "Πώς βρίσκεις την κοινότητά σου;",
    "sourceLabel": "Πηγή",
    "messages": "Μηνύματα",
    "formats": "Μορφές δημοσίευσης",
    "controls": "Ορατότητα και ρυθμίσεις",
    "details": {
      "incommon": {
        "feed": "Η ροή των λογαριασμών που ακολουθείς εμφανίζει πρώτα τις νεότερες αναρτήσεις. Η ροή Για εσένα μπορεί να αλλάζει τη σειρά μιας σελίδας με βάση τα ενδιαφέροντα και τις ετικέτες που ακολουθείς.",
        "people": "Οι χώροι συγκεντρώνουν κανάλια με κοινούς κανόνες.",
        "messages": "Ατομικές και ομαδικές συνομιλίες· οι υποστηριζόμενες ιδιωτικές συνομιλίες κρυπτογραφούνται από άκρο σε άκρο μετά τη ρύθμιση. Τα παλαιότερα απλά μηνύματα όχι.",
        "formats": "Μια ανάρτηση μπορεί να περιλαμβάνει εικόνες ή δημοσκόπηση.",
        "controls": "Οι ιδιωτικοί λογαριασμοί λαμβάνουν αιτήματα παρακολούθησης."
      },
      "x": {
        "feed": "Η ροή Για εσένα προτείνει αναρτήσεις. Η ροή των λογαριασμών που ακολουθείς εμφανίζει πρώτα τις νεότερες αναρτήσεις τους.",
        "people": "Οι λίστες συγκεντρώνουν σε ξεχωριστή ροή αναρτήσεις επιλεγμένων λογαριασμών.",
        "messages": "Άμεσα μηνύματα σε άτομα και ομάδες.",
        "formats": "Μια ανάρτηση μπορεί να περιλαμβάνει φωτογραφίες, GIF ή βίντεο.",
        "controls": "Οι προστατευμένες αναρτήσεις περιορίζονται στους ακολούθους σου."
      },
      "facebook": {
        "feed": "Η αρχική σελίδα προτείνει αναρτήσεις. Οι ροές εμφανίζουν πρόσφατες αναρτήσεις φίλων, Σελίδων και ομάδων.",
        "people": "Οι ομάδες μπορούν να είναι δημόσιες ή ιδιωτικές.",
        "messages": "Ιδιωτικές συνομιλίες μέσω Messenger.",
        "formats": "Μπορείς να δημοσιεύεις reels και ιστορίες.",
        "controls": "Επιλέγεις κοινό για κάθε ανάρτηση, όπως φίλους ή όλους."
      },
      "bluesky": {
        "feed": "Η ροή των λογαριασμών που ακολουθείς είναι χρονολογική. Το Discover προτείνει αναρτήσεις και μπορείς να επιλέξεις προσαρμοσμένες ροές.",
        "people": "Τα πακέτα εκκίνησης επιτρέπουν την κοινοποίηση λογαριασμών και ροών για παρακολούθηση.",
        "messages": "Επιλέγεις ποιος μπορεί να σου στείλει άμεσο μήνυμα.",
        "formats": "Μπορείς να δημοσιεύεις βίντεο με υπότιτλους.",
        "controls": "Οι λίστες σίγασης και αποκλεισμού βοηθούν στη διαχείριση των αλληλεπιδράσεων."
      }
    }
  },
  "hu": {
    "scope": "Válogatott példák, rangsor nélkül. A hivatkozások az Incommon kódjára és a többi platform hivatalos leírásaira mutatnak. A funkciók változhatnak.",
    "checked": "Utolsó ellenőrzés",
    "picker": "Az incommon összevetése ezzel:",
    "feed": "Mi jelenik meg a hírfolyamodban?",
    "people": "Hogyan találod meg a közösséged?",
    "sourceLabel": "Forrás",
    "messages": "Üzenetek",
    "formats": "Közzétételi formák",
    "controls": "Láthatóság és beállítások",
    "details": {
      "incommon": {
        "feed": "A követett fiókok hírfolyamában a legújabb bejegyzések vannak elöl. A Neked az érdeklődési körök és követett címkék alapján átrendezheti az oldal bejegyzéseit.",
        "people": "A terek közös szabályok alá rendezik a csatornákat.",
        "messages": "Egyéni és csoportos csevegések; a támogatott privát csevegések beállítás után végpontok közötti titkosítást használnak. A korábbi hagyományos üzenetek nem.",
        "formats": "A bejegyzés képeket vagy szavazást tartalmazhat.",
        "controls": "A privát fiókok követési kérelmeket kapnak."
      },
      "x": {
        "feed": "A Neked bejegyzéseket ajánl. A követett fiókok hírfolyamában ezek legújabb bejegyzései vannak elöl.",
        "people": "A listák külön hírfolyamot adnak a kiválasztott fiókok bejegyzéseinek.",
        "messages": "Közvetlen üzenetek egyéneknek és csoportoknak.",
        "formats": "A bejegyzés fotókat, GIF-eket vagy videót tartalmazhat.",
        "controls": "A védett bejegyzéseket a követőid láthatják."
      },
      "facebook": {
        "feed": "A kezdőlap bejegyzéseket ajánl. A hírfolyamok ismerősök, oldalak és csoportok legutóbbi bejegyzéseit mutatják.",
        "people": "A csoportok nyilvánosak vagy privátak lehetnek.",
        "messages": "Privát beszélgetések a Messengerben.",
        "formats": "Reels-videókat és történeteket tehetsz közzé.",
        "controls": "Kiválaszthatod, hogy például az ismerőseid vagy bárki láthatja a bejegyzést."
      },
      "bluesky": {
        "feed": "A követett fiókok hírfolyama időrendi. A Discover bejegyzéseket ajánl, és egyéni hírfolyamokat is választhatsz.",
        "people": "A kezdőcsomagokkal követésre ajánlott fiókokat és hírfolyamokat oszthatsz meg.",
        "messages": "Beállíthatod, hogy ki küldhet közvetlen üzenetet.",
        "formats": "Videót tehetsz közzé felirattal.",
        "controls": "A némítási és tiltási listákkal szabályozhatod az interakciókat."
      }
    }
  },
  "da": {
    "scope": "Udvalgte eksempler, ikke en rangliste. Linkene fører til Incommons kode og de andre platformes egen dokumentation. Funktioner kan ændre sig.",
    "checked": "Senest tjekket",
    "picker": "Sammenlign incommon med",
    "feed": "Hvad vises i dit feed?",
    "people": "Hvordan finder du dit fællesskab?",
    "sourceLabel": "Kilde",
    "messages": "Beskeder",
    "formats": "Opslagsformater",
    "controls": "Synlighed og indstillinger",
    "details": {
      "incommon": {
        "feed": "Feedet med fulgte konti viser de nyeste opslag først. Til dig kan ændre rækkefølgen på en side ud fra interesser og fulgte tags.",
        "people": "Rum samler kanaler med fælles regler.",
        "messages": "Enkelt- og gruppechats; understøttede private chats er ende-til-ende-krypteret efter opsætning. Ældre almindelige beskeder er ikke.",
        "formats": "Opslag kan indeholde billeder eller en afstemning.",
        "controls": "Private konti modtager følgeanmodninger."
      },
      "x": {
        "feed": "Til dig anbefaler opslag. Feedet med fulgte konti viser deres nyeste opslag først.",
        "people": "Lister samler opslag fra udvalgte konti i et separat feed.",
        "messages": "Direkte beskeder til enkeltpersoner og grupper.",
        "formats": "Opslag kan indeholde fotos, GIF'er eller video.",
        "controls": "Beskyttede opslag er begrænset til dine følgere."
      },
      "facebook": {
        "feed": "Startsiden anbefaler opslag. Feeds viser nye opslag fra venner, sider og grupper.",
        "people": "Grupper kan være offentlige eller private.",
        "messages": "Private samtaler via Messenger.",
        "formats": "Du kan udgive reels og historier.",
        "controls": "Vælg en målgruppe for opslaget, for eksempel venner eller alle."
      },
      "bluesky": {
        "feed": "Feedet med fulgte konti er kronologisk. Discover anbefaler opslag, og du kan vælge tilpassede feeds.",
        "people": "Med startpakker kan du dele konti og feeds, som andre kan følge.",
        "messages": "Direkte beskeder med valg af, hvem der må kontakte dig.",
        "formats": "Du kan udgive video og vedhæfte undertekster.",
        "controls": "Lister over konti, du ignorerer eller blokerer, hjælper med at styre interaktioner."
      }
    }
  },
  "fi": {
    "scope": "Valittuja esimerkkejä ilman paremmuusjärjestystä. Linkit vievät Incommonin koodiin ja muiden alustojen omiin ohjeisiin. Ominaisuudet voivat muuttua.",
    "checked": "Tarkistettu",
    "picker": "Vertaa incommonia alustaan",
    "feed": "Mitä syötteessä näkyy?",
    "people": "Miten löydät oman yhteisösi?",
    "sourceLabel": "Lähde",
    "messages": "Viestit",
    "formats": "Julkaisumuodot",
    "controls": "Näkyvyys ja asetukset",
    "details": {
      "incommon": {
        "feed": "Seurattujen syöte näyttää uusimmat julkaisut ensin. Sinulle-syöte voi järjestää sivun julkaisuja kiinnostuksen kohteiden ja seurattujen tunnisteiden perusteella.",
        "people": "Tilat kokoavat kanavia yhteisten sääntöjen alle.",
        "messages": "Kahdenväliset keskustelut ja ryhmäkeskustelut; tuetut yksityiset keskustelut ovat päästä päähän salattuja käyttöönoton jälkeen. Aiemmat tavalliset viestit eivät ole.",
        "formats": "Julkaisuun voi lisätä kuvia tai kyselyn.",
        "controls": "Yksityiset tilit saavat seuraamispyyntöjä."
      },
      "x": {
        "feed": "Sinulle-syöte suosittelee julkaisuja. Seurattujen tilien syöte näyttää niiden uusimmat julkaisut ensin.",
        "people": "Listat kokoavat valittujen tilien julkaisut omaksi syötteekseen.",
        "messages": "Yksityisviestejä henkilöille ja ryhmille.",
        "formats": "Julkaisuun voi lisätä valokuvia, GIF-kuvia tai videon.",
        "controls": "Suojatut julkaisut näkyvät vain seuraajillesi."
      },
      "facebook": {
        "feed": "Etusivu suosittelee julkaisuja. Syötteissä näkyy ystävien, sivujen ja ryhmien uusimpia julkaisuja.",
        "people": "Ryhmät voivat olla julkisia tai yksityisiä.",
        "messages": "Yksityisiä keskusteluja Messengerissä.",
        "formats": "Voit julkaista Reels-videoita ja tarinoita.",
        "controls": "Voit rajata julkaisun yleisön esimerkiksi kavereihin tai jakaa sen julkisesti."
      },
      "bluesky": {
        "feed": "Seurattujen tilien syöte on aikajärjestyksessä. Discover suosittelee julkaisuja, ja voit valita mukautettuja syötteitä.",
        "people": "Aloituspaketeilla voi jakaa suosituksia seurattavista tileistä ja syötteistä.",
        "messages": "Voit valita, keneltä saat yksityisviestejä.",
        "formats": "Voit julkaista videoita ja liittää tekstityksen.",
        "controls": "Mykistys- ja estolistat auttavat hallitsemaan vuorovaikutusta."
      }
    }
  },
  "nb": {
    "scope": "Utvalgte eksempler, ingen rangering. Lenkene viser til Incommons kode og de andre plattformenes egen dokumentasjon. Funksjoner kan endres.",
    "checked": "Sist sjekket",
    "picker": "Sammenlign incommon med",
    "feed": "Hva vises i strømmen din?",
    "people": "Hvordan finner du fellesskapet ditt?",
    "sourceLabel": "Kilde",
    "messages": "Meldinger",
    "formats": "Publiseringsformater",
    "controls": "Synlighet og innstillinger",
    "details": {
      "incommon": {
        "feed": "Strømmen for kontoer du følger, viser de nyeste innleggene først. For deg kan sortere innlegg på en side ut fra interesser og emneknagger du følger.",
        "people": "Rom samler kanaler med felles regler.",
        "messages": "Enkelt- og gruppechatter; støttede private chatter er ende-til-ende-kryptert etter oppsett. Eldre vanlige meldinger er ikke det.",
        "formats": "Innlegg kan inneholde bilder eller en avstemning.",
        "controls": "Private kontoer mottar følgeforespørsler."
      },
      "x": {
        "feed": "For deg anbefaler innlegg. Strømmen for kontoer du følger, viser de nyeste innleggene deres først.",
        "people": "Lister samler innlegg fra utvalgte kontoer i en egen strøm.",
        "messages": "Direktemeldinger til enkeltpersoner og grupper.",
        "formats": "Innlegg kan inneholde bilder, GIF-er eller video.",
        "controls": "Beskyttede innlegg er begrenset til følgerne dine."
      },
      "facebook": {
        "feed": "Startsiden anbefaler innlegg. Strømmer viser nye innlegg fra venner, sider og grupper.",
        "people": "Grupper kan være offentlige eller private.",
        "messages": "Private samtaler via Messenger.",
        "formats": "Du kan publisere reels og historier.",
        "controls": "Du velger målgruppe for innlegget, som venner eller alle."
      },
      "bluesky": {
        "feed": "Strømmen for kontoer du følger, er kronologisk. Discover anbefaler innlegg, og du kan velge tilpassede strømmer.",
        "people": "Startpakker lar deg dele kontoer og strømmer som andre kan følge.",
        "messages": "Direktemeldinger med valg for hvem som kan kontakte deg.",
        "formats": "Du kan publisere video med undertekster.",
        "controls": "Lister over dempede og blokkerte kontoer bidrar til å styre samhandling."
      }
    }
  },
  "zh-Hans": {
    "scope": "仅列举部分功能，不做排名。下方链接指向 Incommon 的代码和其他平台的官方说明。功能可能发生变化。",
    "checked": "上次核对",
    "picker": "与 incommon 比较的平台",
    "feed": "信息流里会出现什么？",
    "people": "怎样找到自己的社群？",
    "sourceLabel": "来源",
    "messages": "消息",
    "formats": "发布形式",
    "controls": "可见范围和控制选项",
    "details": {
      "incommon": {
        "feed": "关注动态优先显示最新帖子。为你推荐可根据兴趣和关注的标签调整一页内帖子的顺序。",
        "people": "空间可以把多个频道组织在一起，并设定共同规则。",
        "messages": "一对一和群聊；受支持的私密聊天完成设置后采用端到端加密。之前的普通消息不受此加密保护。",
        "formats": "帖子可包含图片或投票。",
        "controls": "不公开的账号会收到关注请求。"
      },
      "x": {
        "feed": "为你推荐会推荐帖子。正在关注按从新到旧的顺序显示所关注账号的帖子。",
        "people": "列表让你在单独的信息流中查看选定账号的帖子。",
        "messages": "可以给个人或群组发送私信。",
        "formats": "帖子可包含照片、GIF 或视频。",
        "controls": "受保护的帖子仅对关注者可见。"
      },
      "facebook": {
        "feed": "首页会推荐帖子。动态消息显示好友、公共主页和小组的近期帖子。",
        "people": "小组可以设为公开或私密。",
        "messages": "可以通过 Messenger 私下交谈。",
        "formats": "可以发布 Reels 短视频和快拍。",
        "controls": "可选择帖子的受众，例如好友或公开。"
      },
      "bluesky": {
        "feed": "关注动态按时间排序。Discover 会推荐帖子，也可以选择自定义信息流。",
        "people": "通过入门包可以分享值得关注的账号和信息流。",
        "messages": "可以选择谁能向你发送私信。",
        "formats": "可以发布视频并附上字幕。",
        "controls": "静音和屏蔽列表有助于管理互动。"
      }
    }
  },
  "zh-Hant": {
    "scope": "僅列舉部分功能，不做排名。下方連結指向 Incommon 的程式碼與其他平台的官方說明。功能可能變動。",
    "checked": "上次核對",
    "picker": "與 incommon 比較的平台",
    "feed": "動態中會顯示什麼？",
    "people": "如何找到自己的社群？",
    "sourceLabel": "來源",
    "messages": "訊息",
    "formats": "發佈形式",
    "controls": "能見度與設定",
    "details": {
      "incommon": {
        "feed": "追蹤動態優先顯示最新貼文。「為你推薦」可依興趣與追蹤的標籤調整單頁內貼文的順序。",
        "people": "空間可將多個頻道組織在一起，並設定共同規則。",
        "messages": "一對一和群組聊天；支援的私人聊天完成設定後採用端對端加密。之前的一般訊息不受此加密保護。",
        "formats": "貼文可包含圖片或投票。",
        "controls": "不公開帳號會收到追蹤要求。"
      },
      "x": {
        "feed": "「為你推薦」會推薦貼文。「正在跟隨」按由新到舊的順序顯示所追蹤帳號的貼文。",
        "people": "列表讓你在獨立的動態中查看所選帳號的貼文。",
        "messages": "可向個人或群組傳送私人訊息。",
        "formats": "貼文可包含照片、GIF 或影片。",
        "controls": "受保護貼文僅供追蹤者查看。"
      },
      "facebook": {
        "feed": "首頁會推薦貼文。「動態消息」顯示好友、粉絲專頁與社團的近期貼文。",
        "people": "社團可以設為公開或不公開。",
        "messages": "可以透過 Messenger 私下交談。",
        "formats": "可以發佈 Reels 連續短片和限時動態。",
        "controls": "可以選擇貼文的對象，例如朋友或所有人。"
      },
      "bluesky": {
        "feed": "追蹤動態依時間排序。Discover 會推薦貼文，你也可以選擇自訂動態。",
        "people": "透過入門套件可以分享值得追蹤的帳號與動態。",
        "messages": "可以決定誰能傳送私人訊息給你。",
        "formats": "可以發佈影片並附上字幕。",
        "controls": "靜音清單和封鎖清單可協助管理互動。"
      }
    }
  }
} satisfies Record<LanguagePreference, Copy>;

export const compareCopy = (language: LanguagePreference) => ({ ...compareHeading(language), ...copy[language] });
