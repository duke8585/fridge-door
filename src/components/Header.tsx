import { useCallback, useEffect, useRef, useState } from "react";
import type { AuthProvider } from "../../shared/schema";
import { loginHref } from "../lib/api";
import { Link } from "../lib/router";
import { useSignal } from "../lib/signal";
import { currentProvider, currentUser, repoUrl, userKnown } from "../lib/user";
import { pendingCount } from "../store/outbox";
import { dismissRejected, rejected, syncStatus } from "../store/sync";
import { SettingsMenu } from "./SettingsMenu";
import { useUncheckedCount } from "./ShoppingList";

const PROVIDER_NAME: Record<AuthProvider, string> = {
  google: "Google",
  github: "GitHub",
  dev: "Dev",
};

export function Header({ onOpenShopping, helpInNewTab }: { onOpenShopping: (trigger?: HTMLElement | null) => void; helpInNewTab: boolean }) {
  const user = useSignal(currentUser);
  const known = useSignal(userKnown);
  const provider = useSignal(currentProvider);
  const repo = useSignal(repoUrl);
  const status = useSignal(syncStatus);
  const pending = useSignal(pendingCount);
  const count = useUncheckedCount();
  const rej = useSignal(rejected);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTrigger, setSettingsTrigger] = useState<HTMLElement | null>(null);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const openSettings = (el: HTMLElement | null) => {
    setSettingsTrigger(el);
    setSettingsOpen(true);
  };
  const ref = useRef<HTMLElement>(null);

  // Publish the header's height (it wraps to two rows on phones) so sticky bars below it can sit flush.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement.style;
    const observer = new ResizeObserver(() => root.setProperty("--header-h", `${el.offsetHeight}px`));
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.removeProperty("--header-h");
    };
  }, []);

  const syncLabel = status.authRequired ? "logged out" : !status.online ? "offline" : pending > 0 ? `${pending} to sync` : "synced";
  const identityTitle = known ? (provider ? `Signed in as ${user} via ${PROVIDER_NAME[provider]}` : `Signed in as ${user}`) : undefined;

  return (
    <>
      <header className="app-header" ref={ref}>
        <Link href="/" className="brand">
          Fridge Door
        </Link>

        <span className={`sync ${status.online && !status.authRequired ? (pending ? "pending" : "ok") : "off"}`} title={status.lastError ?? syncLabel}>
          <i />
          {status.authRequired ? <a href={loginHref()}>log in{pending > 0 ? ` (${pending} to sync)` : ""}</a> : syncLabel}
        </span>

        {rej.count > 0 && (
          <button type="button" className="sync-rejected" title={rej.last} onClick={dismissRejected} aria-label="Dismiss rejected changes notice">
            {rej.count === 1 ? "1 change was rejected" : `${rej.count} changes were rejected`} ×
          </button>
        )}

        <button
          type="button"
          className="cart header-icon"
          onClick={(e) => onOpenShopping(e.currentTarget)}
          aria-label={count > 0 ? `Shopping list (${count} unchecked)` : "Shopping list"}
          title="Shopping list"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="9" cy="20" r="1.5" />
            <circle cx="18" cy="20" r="1.5" />
            <path d="M2.5 3.5h2.7l2.2 11a1.5 1.5 0 0 0 1.47 1.2h9.36a1.5 1.5 0 0 0 1.46-1.15l1.56-6.55H6.2" />
          </svg>
          {count > 0 && <span className="badge">{count}</span>}
        </button>

        <div className="header-right">
          {known && (
            <button type="button" className="header-identity ghost small" title={identityTitle} onClick={(e) => openSettings(e.currentTarget)}>
              <span className="header-identity-name">{user}</span>
            </button>
          )}
          {repo && (
            <a className="header-icon" href={repo} target="_blank" rel="noreferrer" aria-label="Fridge Door on GitHub" title="Fridge Door on GitHub">
              <span className="sr-only">Fridge Door on GitHub</span>
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 .75a11.25 11.25 0 0 0-3.56 21.92c.56.1.77-.24.77-.54v-2.1c-3.13.68-3.79-1.33-3.79-1.33-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.68.08-.68 1.13.08 1.72 1.16 1.72 1.16 1 1.72 2.63 1.22 3.27.93.1-.73.4-1.22.72-1.5-2.5-.29-5.13-1.25-5.13-5.56 0-1.23.44-2.23 1.16-3.02-.12-.28-.5-1.43.11-2.98 0 0 .95-.3 3.1 1.15A10.8 10.8 0 0 1 12 6.17c.96 0 1.92.13 2.81.38 2.15-1.45 3.1-1.15 3.1-1.15.61 1.55.23 2.7.11 2.98.72.79 1.16 1.79 1.16 3.02 0 4.32-2.63 5.27-5.14 5.55.4.35.76 1.04.76 2.1v3.08c0 .3.2.65.78.54A11.25 11.25 0 0 0 12 .75Z" />
              </svg>
            </a>
          )}
          <button
            type="button"
            className="header-icon ghost"
            aria-label="Settings"
            title="Settings"
            aria-expanded={settingsOpen}
            onClick={(e) => openSettings(e.currentTarget)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
            </svg>
          </button>
        </div>
      </header>
      <SettingsMenu open={settingsOpen} onClose={closeSettings} helpInNewTab={helpInNewTab} returnFocusTo={settingsTrigger} />
    </>
  );
}
