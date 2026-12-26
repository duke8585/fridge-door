import { useEffect, useState } from "react";
import type { AuthProvider } from "../../shared/schema";
import { loginHref } from "../lib/api";
import { Link } from "../lib/router";
import { useSignal } from "../lib/signal";
import { theme, toggleTheme } from "../lib/theme";
import { currentProvider, currentUser, forgetUser, refreshUser, userKnown, userLoadState } from "../lib/user";
import { syncStatus } from "../store/sync";
import { Drawer } from "./Drawer";

const PROVIDER_LABEL: Record<AuthProvider, string> = {
  google: "Google",
  github: "GitHub",
  dev: "Dev login",
};

export function SettingsMenu({
  open,
  onClose,
  helpInNewTab,
  returnFocusTo,
}: {
  open: boolean;
  onClose: () => void;
  helpInNewTab: boolean;
  returnFocusTo?: HTMLElement | null;
}) {
  const mode = useSignal(theme);
  const user = useSignal(currentUser);
  const known = useSignal(userKnown);
  const loadState = useSignal(userLoadState);
  const provider = useSignal(currentProvider);
  const status = useSignal(syncStatus);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) void refreshUser();
  }, [open]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(t);
  }, [copied]);

  const mcpUrl = `${location.origin}/mcp`;

  const copyMcpUrl = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(mcpUrl);
      setCopied(true);
    } catch {
      // Clipboard unavailable (e.g. non-secure context): URL stays selectable in <code>.
    }
  };

  return (
    <Drawer open={open} onClose={onClose} title="Settings" returnFocusTo={returnFocusTo}>
      <div className="settings-menu">
        <section className="settings-section">
          <div className="settings-head">
            <h3>Appearance</h3>
            <span className="settings-scope">This device</span>
          </div>
          <div className="row between gap">
            <span>Theme: {mode === "dark" ? "Dark" : "Light"}</span>
            <button type="button" className="secondary" onClick={toggleTheme}>
              {mode === "dark" ? "Switch to light" : "Switch to dark"}
            </button>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-head">
            <h3>Account</h3>
            <span className="settings-scope">Account</span>
          </div>
          <p className="settings-account">
            {status.authRequired ? (
              <>
                Your session has expired. <a href={loginHref()}>Log in again</a>.
              </>
            ) : known ? (
              <>
                Signed in as <b>{user}</b>
                {provider ? ` via ${PROVIDER_LABEL[provider]}` : ""}
              </>
            ) : !status.online ? (
              <span className="muted">Offline — account details will load when reconnected.</span>
            ) : loadState === "error" ? (
              <>
                <span className="muted">Could not load account details. </span>
                <button type="button" className="link small" onClick={() => void refreshUser()}>
                  Retry
                </button>
              </>
            ) : (
              <span className="muted">Loading account…</span>
            )}
          </p>
          <form method="post" action="/logout" onSubmit={forgetUser}>
            <button type="submit" className="secondary">
              Sign out
            </button>
          </form>
          <p className="muted small">Signs out on this device only.</p>
        </section>

        <section className="settings-section">
          <div className="settings-head">
            <h3>MCP &amp; Help</h3>
            <span className="settings-scope">Household</span>
          </div>
          <p className="small muted">
            Connect Claude (claude.ai or Claude Code) to search, create and edit recipes and manage the shared shopping list as you.
          </p>
          <div className="settings-mcp-row">
            <code className="settings-mcp-url">{mcpUrl}</code>
            <button type="button" className="secondary small" onClick={() => void copyMcpUrl()}>
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <div className="row wrap gap">
            <Link
              href="/help"
              className="button secondary"
              target={helpInNewTab ? "_blank" : undefined}
              rel={helpInNewTab ? "noopener" : undefined}
              onClick={helpInNewTab ? undefined : onClose}
            >
              {helpInNewTab ? "Help & guide ↗" : "Help & guide"}
            </Link>
            <Link
              href="/help#mcp"
              className="link small"
              target={helpInNewTab ? "_blank" : undefined}
              rel={helpInNewTab ? "noopener" : undefined}
              onClick={helpInNewTab ? undefined : onClose}
            >
              MCP setup guide
            </Link>
          </div>
        </section>
      </div>
    </Drawer>
  );
}
