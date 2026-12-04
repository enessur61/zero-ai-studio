import { useState } from 'react';
import { downloadVideoSubtitles } from '../lib/videoExport.ts';

export function SubtitleDownloadButton({ srt, projectTitle }: { srt: string; projectTitle: string }) {
  const [notice, setNotice] = useState('');
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => {
          try {
            const action = downloadVideoSubtitles(srt, projectTitle);
            setNotice(action === 'download-requested'
              ? 'SRT-Download angefordert. Bitte in „Dateien“ prüfen.'
              : 'SRT-Übergabe angefordert. Nutze bei Bedarf das Teilen-Menü des Browsers.');
          } catch (error) {
            setNotice(error instanceof Error ? error.message : 'Untertitel konnten nicht übergeben werden.');
          }
        }}
        className="w-full min-h-[44px] rounded-xl bg-white/[0.06] border border-white/[0.08] text-xs font-medium text-white inline-flex items-center justify-center"
      >
        Untertitel (.srt) speichern · geschätzte Zeitmarken
      </button>
      {notice && <p role="status" className="text-xs text-slate-400">{notice}</p>}
    </div>
  );
}
