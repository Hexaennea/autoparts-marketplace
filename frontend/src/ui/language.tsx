// The language switch: English, Hindi, Tamil. Picking a language never changes it straight away —
// a second step asks "Change language?" (in the current and in the new language), so a slip of the
// finger can't leave someone on a page they cannot read.
import { useState } from "react";
import { LuCheck, LuLanguages } from "react-icons/lu";
import { LANGUAGES, chooseLanguage, currentLang, t, type Lang } from "../i18n";
import { Button, Dialog } from "./core";

/** What the confirmation says in the language being switched to (its word list isn't loaded yet). */
const IN_OWN_WORDS: Record<Lang, { question: string; note: string; yes: string }> = {
  en: { question: "Change the language to English?", note: "The page will reload in English.", yes: "Yes, change to English" },
  hi: { question: "भाषा बदलकर हिन्दी करें?", note: "पेज हिन्दी में दोबारा खुलेगा।", yes: "हाँ, हिन्दी में बदलें" },
  ta: { question: "மொழியைத் தமிழுக்கு மாற்றவா?", note: "பக்கம் தமிழில் மீண்டும் திறக்கும்.", yes: "ஆம், தமிழுக்கு மாற்று" },
};

export function useLanguageDialog() {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Lang | null>(null);
  const now = currentLang();
  const close = () => { setOpen(false); setTarget(null); };
  const from = LANGUAGES.find((l) => l.code === now);
  const to = target ? LANGUAGES.find((l) => l.code === target) : undefined;
  const own = target ? IN_OWN_WORDS[target] : null;

  const dialog = (
    <Dialog
      open={open}
      onClose={close}
      title={to ? "Change language?" : "Choose language"}
      footer={to && own ? (
        <>
          <Button variant="ghost" onClick={() => setTarget(null)}>Back</Button>
          <Button variant="primary" onClick={() => chooseLanguage(to.code)}><span translate="no">{own.yes}</span></Button>
        </>
      ) : undefined}
    >
      {to && own ? (
        <div className="lang-confirm">
          <p className="lang-confirm__q">Switch the site from {from?.name ?? "English"} to {to.name}?</p>
          <p className="lang-confirm__sub">The page will reload in the new language. You can change it back at any time from the same button.</p>
          {target !== now && (
            <div className="lang-confirm__sample" lang={to.code}>
              <strong translate="no">{own.question}</strong>
              <div translate="no">{own.note}</div>
            </div>
          )}
        </div>
      ) : (
        <ul className="lang-list">
          {LANGUAGES.map((l) => (
            <li key={l.code}>
              <button type="button" lang={l.code} className={`lang-option${l.code === now ? " is-current" : ""}`} aria-current={l.code === now ? "true" : undefined} onClick={() => { if (l.code !== now) setTarget(l.code); else close(); }}>
                <span>
                  <span className="lang-option__native" translate="no">{l.native}</span>
                  {t(l.name) !== l.native && <span className="lang-option__name" translate="no"> · {t(l.name)}</span>}
                </span>
                {l.code === now && <span className="lang-option__mark"><LuCheck aria-hidden="true" /><span className="sr-only">Current language</span></span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
  return { ask: () => setOpen(true), dialog, current: from };
}

/** The button that shows the current language and opens the switch. */
export function LanguageSwitch({ light }: { light?: boolean }) {
  const lang = useLanguageDialog();
  return (
    <>
      <button type="button" className={`lang-btn${light ? " lang-btn--light" : ""}`} onClick={lang.ask} aria-label="Change language" aria-haspopup="dialog">
        <LuLanguages aria-hidden="true" /><span translate="no">{lang.current?.native ?? "English"}</span>
      </button>
      {lang.dialog}
    </>
  );
}
