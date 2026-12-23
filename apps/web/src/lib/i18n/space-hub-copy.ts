import type { LanguagePreference } from "../preferences";

type Words = readonly [string,string,string,string,string,string,string,string,string,string,string,string,string,string,string];
const words = {
  en:["Space invitations","Joining a Space does not join any conversations.","Leave Space","Icon","Previous","Next","Withdraw invitation","Saved", "Announcement", "Banner", "Members", "Member", "moderator", "Confirm", "Remove"],
  pl:["Zaproszenia do przestrzeni","Dołączenie do przestrzeni nie dodaje Cię do żadnej rozmowy.","Opuść przestrzeń","Ikona","Wstecz","Dalej","Wycofaj zaproszenie","Zapisano", "Ogłoszenie", "Baner", "Członkowie", "Członek", "Moderator", "Potwierdź", "Usuń"],
  de:["Space-Einladungen","Beim Beitritt zu einem Space trittst du keinem Gespräch bei.","Space verlassen","Symbol","Zurück","Weiter","Einladung zurückziehen","Gespeichert", "Ankündigung", "Banner", "Mitglieder", "Mitglied", "Moderator", "Bestätigen", "Entfernen"],
  es:["Invitaciones a espacios","Unirte a un espacio no te añade a ninguna conversación.","Salir del espacio","Icono","Anterior","Siguiente","Retirar invitación","Guardado", "Anuncio", "Banner", "Miembros", "Miembro", "Moderador", "Confirmar", "Quitar"],
  fr:["Invitations aux espaces","Rejoindre un espace ne vous inscrit à aucune conversation.","Quitter l’espace","Icône","Précédent","Suivant","Retirer l’invitation","Enregistré", "Annonce", "Bannière", "Membres", "Membre", "Modérateur", "Confirmer", "Retirer"],
  uk:["Запрошення до просторів","Приєднання до простору не додає вас до жодної розмови.","Вийти з простору","Піктограма","Назад","Далі","Відкликати запрошення","Збережено", "Оголошення", "Банер", "Учасники", "Учасник", "Модератор", "Підтвердити", "Вилучити"],
  it:["Inviti agli spazi","Entrare in uno spazio non ti aggiunge alle conversazioni.","Lascia lo spazio","Icona","Indietro","Avanti","Ritira invito","Salvato", "Annuncio", "Banner", "Membri", "Membro", "Moderatore", "Conferma", "Rimuovi"],
  "pt-BR":["Convites para espaços","Entrar em um espaço não adiciona você às conversas.","Sair do espaço","Ícone","Anterior","Próximo","Retirar convite","Salvo", "Aviso", "Banner", "Membros", "Membro", "Moderador", "Confirmar", "Remover"],
  nl:["Uitnodigingen voor ruimten","Als je lid wordt van een ruimte, neem je niet automatisch deel aan gesprekken.","Ruimte verlaten","Pictogram","Vorige","Volgende","Uitnodiging intrekken","Opgeslagen", "Mededeling", "Banner", "Leden", "Lid", "Moderator", "Bevestigen", "Verwijderen"],
  cs:["Pozvánky do prostorů","Připojením k prostoru se nepřipojíte k žádné konverzaci.","Opustit prostor","Ikona","Předchozí","Další","Odvolat pozvánku","Uloženo", "Oznámení", "Banner", "Členové", "Člen", "Moderátor", "Potvrdit", "Odebrat"],
  sv:["Inbjudningar till utrymmen","Du går inte med i några konversationer när du går med i ett utrymme.","Lämna utrymmet","Ikon","Föregående","Nästa","Återkalla inbjudan","Sparat", "Meddelande", "Banderoll", "Medlemmar", "Medlem", "Moderator", "Bekräfta", "Ta bort"],
  tr:["Alan davetleri","Bir alana katılmak sizi herhangi bir sohbete eklemez.","Alandan ayrıl","Simge","Önceki","Sonraki","Daveti geri çek","Kaydedildi", "Duyuru", "Kapak görseli", "Üyeler", "Üye", "Moderatör", "Onayla", "Kaldır"],
  ja:["スペースへの招待","スペースに参加しても、会話には自動参加しません。","スペースを退出","アイコン","前へ","次へ","招待を取り消す","保存しました", "お知らせ", "バナー", "メンバー", "メンバー", "モデレーター", "確認", "削除"],
  ko:["스페이스 초대","스페이스에 참여해도 대화에 자동 참여하지 않습니다.","스페이스 나가기","아이콘","이전","다음","초대 취소","저장됨", "공지", "배너", "멤버", "멤버", "운영자", "확인", "삭제"],
  id:["Undangan ruang","Bergabung ke ruang tidak membuat Anda ikut percakapan apa pun.","Keluar dari ruang","Ikon","Sebelumnya","Berikutnya","Tarik undangan","Tersimpan", "Pengumuman", "Banner", "Anggota", "Anggota", "Moderator", "Konfirmasi", "Hapus"],
  vi:["Lời mời vào không gian","Tham gia không gian không tự động thêm bạn vào cuộc trò chuyện nào.","Rời không gian","Biểu tượng","Trước","Tiếp","Thu hồi lời mời","Đã lưu", "Thông báo", "Ảnh bìa", "Thành viên", "Thành viên", "Người điều hành", "Xác nhận", "Gỡ"],
  hu:["Meghívók terekbe","A térhez csatlakozás nem ad hozzá egyetlen beszélgetéshez sem.","Tér elhagyása","Ikon","Előző","Következő","Meghívó visszavonása","Mentve", "Közlemény", "Borítókép", "Tagok", "Tag", "Moderátor", "Megerősítés", "Eltávolítás"],
  da:["Invitationer til rum","Når du deltager i et rum, bliver du ikke tilføjet til nogen samtaler.","Forlad rummet","Ikon","Forrige","Næste","Træk invitation tilbage","Gemt", "Meddelelse", "Banner", "Medlemmer", "Medlem", "Moderator", "Bekræft", "Fjern"],
  fi:["Kutsut tiloihin","Tilaan liittyminen ei lisää sinua keskusteluihin.","Poistu tilasta","Kuvake","Edellinen","Seuraava","Peru kutsu","Tallennettu", "Tiedote", "Kansikuva", "Jäsenet", "Jäsen", "Moderaattori", "Vahvista", "Poista"],
  nb:["Invitasjoner til rom","Du blir ikke med i noen samtaler når du blir med i et rom.","Forlat rommet","Ikon","Forrige","Neste","Trekk tilbake invitasjon","Lagret", "Kunngjøring", "Banner", "Medlemmer", "Medlem", "Moderator", "Bekreft", "Fjern"],
  ro:["Invitații în spații","Intrarea într-un spațiu nu te adaugă în conversații.","Părăsește spațiul","Pictogramă","Înapoi","Înainte","Retrage invitația","Salvat", "Anunț", "Banner", "Membri", "Membru", "Moderator", "Confirmă", "Elimină"],
  el:["Προσκλήσεις σε χώρους","Η συμμετοχή σε έναν χώρο δεν σας προσθέτει σε συνομιλίες.","Αποχώρηση από τον χώρο","Εικονίδιο","Προηγούμενο","Επόμενο","Ανάκληση πρόσκλησης","Αποθηκεύτηκε", "Ανακοίνωση", "Εικόνα εξωφύλλου", "Μέλη", "Μέλος", "Συντονιστής", "Επιβεβαίωση", "Αφαίρεση"],
  th:["คำเชิญเข้าร่วมสเปซ","การเข้าร่วมสเปซจะไม่เพิ่มคุณในการสนทนาใดโดยอัตโนมัติ","ออกจากสเปซ","ไอคอน","ก่อนหน้า","ถัดไป","ถอนคำเชิญ","บันทึกแล้ว", "ประกาศ", "แบนเนอร์", "สมาชิก", "สมาชิก", "ผู้ดูแล", "ยืนยัน", "นำออก"],
  hi:["स्पेस के आमंत्रण","स्पेस से जुड़ने पर आप किसी बातचीत में अपने आप शामिल नहीं होते।","स्पेस छोड़ें","आइकन","पिछला","अगला","आमंत्रण वापस लें","सहेजा गया", "घोषणा", "बैनर", "सदस्य", "सदस्य", "मॉडरेटर", "पुष्टि करें", "हटाएँ"],
  "zh-Hans":["空间邀请","加入空间不会让你自动加入任何对话。","退出空间","图标","上一页","下一页","撤回邀请","已保存", "公告", "横幅", "成员", "成员", "版主", "确认", "移除"],
  "zh-Hant":["空間邀請","加入空間不會讓你自動加入任何對話。","退出空間","圖示","上一頁","下一頁","撤回邀請","已儲存", "公告", "橫幅", "成員", "成員", "版主", "確認", "移除"],
} satisfies Record<LanguagePreference,Words>;

export function spaceHubCopy(language:LanguagePreference) {
  const [invites,consent,leave,icon,prev,next,withdraw,saved,announcement,banner,members,member,moderator,confirm,remove]=words[language];
  return {invites,consent,leave,icon,prev,next,withdraw,saved,announcement,banner,members,member,moderator,confirm,remove};
}
