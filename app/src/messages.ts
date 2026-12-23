/* 計算の部分が出す文（入力の誤りなど）を、画面と同じ言語にする。辞書は src/i18n/<言語>.json */
import { I18n } from "../../src/jaamsim/internal.ts";
import ja from "../../src/i18n/ja.json";

I18n.addDictionary("ja", ja);
export function speak(lang: string): void { I18n.setLanguage(lang); }
