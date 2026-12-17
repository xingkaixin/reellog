import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { api, formatDateShort, type DiaryNote } from "../api";

interface DiaryViewProps {
  onOpenDetail: (id: number) => void;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function DiaryView({ onOpenDetail }: DiaryViewProps) {
  const [notes, setNotes] = useState<DiaryNote[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .listNotes()
      .then((res) => setNotes(res.notes))
      .finally(() => setLoading(false));
  }, []);

  return (
    <section className="diary-page">
      <h1>观影手记</h1>
      {loading ? (
        <div className="empty-state">加载中...</div>
      ) : notes.length === 0 ? (
        <div className="empty-state">还没有写过短评，打开任意电影或剧集即可记录第一条观影笔记。</div>
      ) : (
        <div>
          {notes.map((n) => (
            <article key={n.id} className="note-entry">
              <button
                type="button"
                className="accent"
                style={{ marginBottom: 6 }}
                onClick={() => onOpenDetail(n.mediaId)}
              >
                <span>{n.title}</span>
                <ChevronRight size={14} />
              </button>
              <small>
                {formatDateShort(n.createdAt)}
                {n.seasonNumber !== null
                  ? n.episodeNumber !== null
                    ? `　S${pad(n.seasonNumber)}E${pad(n.episodeNumber)}`
                    : `　第 ${n.seasonNumber} 季`
                  : ""}
              </small>
              <p>{n.content}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
