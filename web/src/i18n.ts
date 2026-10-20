// Board editor strings.
//
// The extension uses chrome.i18n, but this is a plain web app served from
// Vercel and loaded inside a Notion iframe, so it picks its own language from
// the browser. Keys mirror the board* entries in the extension's _locales.

type Strings = {
  boardLoading: string;
  boardSaving: string;
  boardSaved: string;
  boardSaveFailed: string;
  boardReadOnly: string;
};

const STRINGS: Record<string, Strings> = {
  "en": {
    boardLoading: "Loading...",
    boardSaving: "Saving...",
    boardSaved: "Saved",
    boardSaveFailed: "Save failed",
    boardReadOnly: "Read only",
  },
  "de": {
    boardLoading: "Wird geladen ...",
    boardSaving: "Wird gespeichert ...",
    boardSaved: "Gespeichert",
    boardSaveFailed: "Speichern fehlgeschlagen",
    boardReadOnly: "Nur Lesen",
  },
  "es": {
    boardLoading: "Cargando...",
    boardSaving: "Guardando...",
    boardSaved: "Guardado",
    boardSaveFailed: "Error al guardar",
    boardReadOnly: "Solo lectura",
  },
  "fr": {
    boardLoading: "Chargement...",
    boardSaving: "Enregistrement...",
    boardSaved: "Enregistré",
    boardSaveFailed: "Échec de l'enregistrement",
    boardReadOnly: "Lecture seule",
  },
  "ja": {
    boardLoading: "読み込み中...",
    boardSaving: "保存中...",
    boardSaved: "保存しました",
    boardSaveFailed: "保存に失敗しました",
    boardReadOnly: "閲覧のみ",
  },
  "pt-br": {
    boardLoading: "Carregando...",
    boardSaving: "Salvando...",
    boardSaved: "Salvo",
    boardSaveFailed: "Falha ao salvar",
    boardReadOnly: "Somente leitura",
  },
  "zh-cn": {
    boardLoading: "加载中...",
    boardSaving: "正在保存...",
    boardSaved: "已保存",
    boardSaveFailed: "保存失败",
    boardReadOnly: "只读",
  },
};

// Exact match first ("pt-br"), then the base language ("pt"), then English.
function pickLocale(): Strings {
  const tags = (navigator.languages && navigator.languages.length
    ? navigator.languages
    : [navigator.language || "en"]);
  for (const raw of tags) {
    const tag = raw.toLowerCase();
    if (STRINGS[tag]) return STRINGS[tag];
    const base = tag.split("-")[0];
    const match = Object.keys(STRINGS).find((k) => k.split("-")[0] === base);
    if (match) return STRINGS[match];
  }
  return STRINGS.en;
}

export const t = pickLocale();
