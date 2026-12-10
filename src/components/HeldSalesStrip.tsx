import { formatDraftChipLabel, type CartDraft } from '@/stores/cartDraftsStore';
import { text } from '@/theme';

type Props = {
  drafts: CartDraft[];
  onResume: (id: string) => void;
  onManage: () => void;
};

export function HeldSalesStrip({ drafts, onResume, onManage }: Props) {
  if (!drafts.length) return null;

  return (
    <div className="held-strip" aria-label="Held sales">
      <div className="held-strip-head">
        <span style={text.caption}>Held · {drafts.length}</span>
        <button type="button" className="held-manage" onClick={onManage}>
          Manage
        </button>
      </div>
      <div className="held-chips" role="list">
        {drafts.map((draft) => (
          <button
            key={draft.id}
            type="button"
            className="held-chip"
            role="listitem"
            onClick={() => onResume(draft.id)}
          >
            {formatDraftChipLabel(draft)}
          </button>
        ))}
      </div>
    </div>
  );
}
