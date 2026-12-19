import { useState } from "react";
import { api } from "../api";

interface LoginViewProps {
  onSuccess: () => void;
}

export function LoginView({ onSuccess }: LoginViewProps) {
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.login(trimmed);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "口令不正确");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="login-brand">
          <svg viewBox="0 0 100 100" width="34" height="34" aria-hidden="true">
            <use href="/icon.svg#reel" fill="currentColor" />
          </svg>
          <span>ReelLog</span>
        </div>

        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="输入访问口令（REEL_API_TOKEN）"
          aria-label="访问口令"
          required
        />

        {error && <div className="login-error">{error}</div>}

        <button type="submit" className="btn-primary login-submit" disabled={submitting}>
          {submitting ? "验证中..." : "进入影库"}
        </button>
      </form>
    </div>
  );
}
