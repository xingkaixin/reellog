import { useEffect, useState } from "react";
import { X } from "lucide-react";

interface NoteModalProps {
  title: string;
  seasons?: Array<{
    seasonNumber: number;
    episodes: Array<{ episodeNumber: number; name: string }>;
  }>;
  onClose: () => void;
  onSubmit: (payload: {
    content: string;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
  }) => Promise<void>;
}

export function NoteModal({ title, seasons, onClose, onSubmit }: NoteModalProps) {
  const [content, setContent] = useState("");
  const [scope, setScope] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      let seasonNumber: number | null = null;
      let episodeNumber: number | null = null;
      if (scope.startsWith("s:")) {
        seasonNumber = Number(scope.slice(2));
      } else if (scope.startsWith("e:")) {
        const [s, ep] = scope.slice(2).split("-");
        seasonNumber = Number(s);
        episodeNumber = Number(ep);
      }
      await onSubmit({ content: trimmed, seasonNumber, episodeNumber });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="modal-veil" onClick={onClose}>
      <form className="modal-card" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="section-bar">
          <h2>{title}</h2>
          <span className="push" />
          <button type="button" onClick={onClose} aria-label="取消">
            <X size={18} />
          </button>
        </div>

        <textarea
          autoFocus
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="记下此刻的想法（不限条数）..."
          required
        />

        <div className="actions-row">
          {seasons && seasons.length > 0 && (
            <select
              className="compact-select"
              aria-label="短评关联范围"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="">整部剧</option>
              {seasons.map((s) => (
                <optgroup
                  key={s.seasonNumber}
                  label={s.seasonNumber === 0 ? "特别篇" : `第 ${s.seasonNumber} 季`}
                >
                  <option value={`s:${s.seasonNumber}`}>
                    {s.seasonNumber === 0 ? "特别篇" : `第 ${s.seasonNumber} 季`}
                  </option>
                  {s.episodes.map((ep) => (
                    <option
                      key={`${s.seasonNumber}-${ep.episodeNumber}`}
                      value={`e:${s.seasonNumber}-${ep.episodeNumber}`}
                    >
                      S{String(s.seasonNumber).padStart(2, "0")}E
                      {String(ep.episodeNumber).padStart(2, "0")} · {ep.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          <span className="push" />
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? "保存中..." : "保存"}
          </button>
        </div>
      </form>
    </div>
  );
}
