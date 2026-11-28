export const LANGUAGES = ["en", "vi"] as const;

export type Language = (typeof LANGUAGES)[number];

const en = {
  homeTagline: "Vietnamese fairground bingo, played live with friends",
  homeIntro: "Join with a PIN, or bring your own group with an owner link.",
  homeJoin: "Join a game",
  homeHostNote: "Hosting needs an owner link. Ask the organiser for yours.",
  languageLabel: "Language",
  languageEnglish: "English",
  languageVietnamese: "Vietnamese",
  languageEnglishShort: "EN",
  languageVietnameseShort: "VI",
  joinTitle: "Join a game",
  pinLabel: "PIN",
  pinPlaceholder: "6 digits",
  nicknameLabel: "Nickname",
  nicknamePlaceholder: "Your name",
  joinButton: "Join",
  joining: "Joining...",
  loading: "Loading...",
  lobbyTitle: "In the session",
  youMarker: "You",
  roleHost: "Host",
  roleCohost: "Co-host",
  rolePlayer: "Player",
  roleSpectator: "Spectator",
  connected: "Connected",
  disconnected: "Away",
  ticketsOne: "{count} ticket",
  ticketsOther: "{count} tickets",
  joinedCount: "{count} joined",
  errorNicknameTaken: "That nickname is taken. Try another.",
  errorNicknameInvalid: "Use a nickname of 1 to 20 characters.",
  errorInvalidPin: "That PIN is not valid.",
  errorSessionNotFound: "No session has that PIN.",
  errorSessionNotReady: "This session is not ready yet.",
  errorSessionClosed: "This session has closed.",
  errorRemoved: "You were removed from this session.",
  errorSeatExpired: "Your seat has expired. Join again.",
  errorNetwork: "Cannot reach the game server.",
  errorUnknown: "Something went wrong. Try again.",
  hostTitle: "Start a session",
  hostNameLabel: "Your name",
  hostNamePlaceholder: "Your name",
  hostCreateButton: "Create session",
  hostCreating: "Creating...",
  hostLobbyTitle: "In the session",
  hostPinLabel: "PIN",
  hostJoinLinkLabel: "Join link",
  hostMakeCohost: "Make co-host",
  hostRemove: "Remove",
  hostCredentialUsed: "This host link has already been used.",
  hostCredentialRevoked: "This host link was revoked.",
  hostCredentialInvalid: "This host link is not valid.",
  hostSessionExpired: "Your host session has expired.",
  hostJoinLinkText: "Join as a player",
  hostWaiting: "Waiting for players.",
  connecting: "Connecting...",
  hostStateError: "This session cannot be controlled with this link.",
};

export type TranslationKey = keyof typeof en;

export type TranslationParams = Record<string, string | number>;

const vi: Record<TranslationKey, string> = {
  homeTagline: "Lô tô hội chợ Việt Nam, chơi trực tiếp cùng bạn bè",
  homeIntro: "Vào bằng mã PIN, hoặc tự mở phòng bằng liên kết chủ phòng.",
  homeJoin: "Vào chơi",
  homeHostNote: "Mở phòng cần liên kết chủ phòng. Hỏi người tổ chức để lấy.",
  languageLabel: "Ngôn ngữ",
  languageEnglish: "Tiếng Anh",
  languageVietnamese: "Tiếng Việt",
  languageEnglishShort: "EN",
  languageVietnameseShort: "VI",
  joinTitle: "Vào chơi",
  pinLabel: "Mã PIN",
  pinPlaceholder: "6 chữ số",
  nicknameLabel: "Biệt danh",
  nicknamePlaceholder: "Tên của bạn",
  joinButton: "Vào",
  joining: "Đang vào...",
  loading: "Đang tải...",
  lobbyTitle: "Trong phòng",
  youMarker: "Bạn",
  roleHost: "Chủ phòng",
  roleCohost: "Phó phòng",
  rolePlayer: "Người chơi",
  roleSpectator: "Khán giả",
  connected: "Đang kết nối",
  disconnected: "Vắng mặt",
  ticketsOne: "{count} vé",
  ticketsOther: "{count} vé",
  joinedCount: "{count} người đã vào",
  errorNicknameTaken: "Biệt danh này đã có người dùng. Thử tên khác.",
  errorNicknameInvalid: "Biệt danh phải từ 1 đến 20 ký tự.",
  errorInvalidPin: "Mã PIN không hợp lệ.",
  errorSessionNotFound: "Không có phòng nào với mã PIN đó.",
  errorSessionNotReady: "Phòng này chưa sẵn sàng.",
  errorSessionClosed: "Phòng này đã đóng.",
  errorRemoved: "Bạn đã bị mời ra khỏi phòng.",
  errorSeatExpired: "Chỗ của bạn đã hết hạn. Hãy vào lại.",
  errorNetwork: "Không kết nối được tới máy chủ.",
  errorUnknown: "Đã có lỗi. Thử lại.",
  hostTitle: "Mở phòng",
  hostNameLabel: "Tên của bạn",
  hostNamePlaceholder: "Tên của bạn",
  hostCreateButton: "Tạo phòng",
  hostCreating: "Đang tạo...",
  hostLobbyTitle: "Trong phòng",
  hostPinLabel: "Mã PIN",
  hostJoinLinkLabel: "Liên kết vào phòng",
  hostMakeCohost: "Đặt làm phó phòng",
  hostRemove: "Mời ra",
  hostCredentialUsed: "Liên kết chủ phòng này đã được dùng.",
  hostCredentialRevoked: "Liên kết chủ phòng này đã bị thu hồi.",
  hostCredentialInvalid: "Liên kết chủ phòng không hợp lệ.",
  hostSessionExpired: "Phiên chủ phòng của bạn đã hết hạn.",
  hostJoinLinkText: "Vào với tư cách người chơi",
  hostWaiting: "Đang chờ người chơi.",
  connecting: "Đang kết nối...",
  hostStateError: "Không thể điều khiển phòng bằng liên kết này.",
};

export const dictionaries: Record<Language, Record<TranslationKey, string>> = {
  en: { ...en },
  vi,
};

export function isLanguage(value: unknown): value is Language {
  return LANGUAGES.includes(value as Language);
}

export function translate(
  language: Language,
  key: TranslationKey,
  params?: TranslationParams,
): string {
  const template = dictionaries[language][key] ?? dictionaries.en[key];
  if (!params) return template;

  return Object.entries(params).reduce(
    (value, [name, param]) => value.split(`{${name}}`).join(String(param)),
    template,
  );
}
