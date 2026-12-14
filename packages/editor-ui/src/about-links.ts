export const ABOUT_COMMAND_ID = "help.about";

export const ABOUT_LINKS = {
  license: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/LICENSE",
  notices: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/THIRD_PARTY_NOTICES",
  codicons: "https://github.com/microsoft/vscode-codicons",
  creativeCommons: "https://creativecommons.org/licenses/by/4.0/",
} as const;
export const ABOUT_LINK_COMMAND_IDS = {
  license: "help.about.openProjectLicense",
  notices: "help.about.openThirdPartyNotices",
  codicons: "help.about.openCodicons",
  creativeCommons: "help.about.openCreativeCommonsLicense",
} as const;
