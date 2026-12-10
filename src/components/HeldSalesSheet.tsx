import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';
import {
  CART_DRAFT_CAP,
  draftItemCount,
  draftSubtotal,
  formatDraftTime,
  type CartDraft,
} from '@/stores/cartDraftsStore';
import { text } from '@/theme';

type Props = {
  open: boolean;
  drafts: CartDraft[];
  atCapHint?: boolean;
  onClose: () => void;
  onResume: (id: string) => void;
  onDiscard: (id: string) => void;
};

export function HeldSalesSheet({ open, drafts, atCapHint = false, onClose, onResume, onDiscard }: Props) {
  return (
    <Sheet open={open} title="Held sales" onClose={onClose}>
      <h2 style={text.title2}>Held sales</h2>
      {atCapHint ? (
        <p className="hint" style={text.caption}>
          Limit reached ({CART_DRAFT_CAP}). Resume or discard one before holding another cart.
        </p>
      ) : (
        <p className="hint" style={text.caption}>
          Parked carts on this device. Tap resume to bring one back.
        </p>
      )}
      {drafts.length === 0 ? (
        <p style={text.subheadline}>No held sales</p>
      ) : (
        <ul className="held-sheet-list">
          {drafts.map((draft) => {
            const items = draft.lines.length;
            const qty = draftItemCount(draft.lines);
            return (
              <li key={draft.id} className="held-sheet-row">
                <div className="held-sheet-meta">
                  <span style={text.headline}>
                    {items} item{items === 1 ? '' : 's'}
                    {qty !== items ? ` · qty ${qty}` : ''}
                  </span>
                  <span style={text.caption}>
                    GHS {draftSubtotal(draft.lines).toFixed(2)}
                    {formatDraftTime(draft.createdAt) ? ` · ${formatDraftTime(draft.createdAt)}` : ''}
                  </span>
                </div>
                <div className="held-sheet-actions">
                  <Button
                    title="Resume"
                    variant="secondary"
                    onClick={() => {
                      onResume(draft.id);
                    }}
                  />
                  <Button title="Discard" variant="dangerOutline" onClick={() => onDiscard(draft.id)} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="sheet-actions">
        <Button title="Close" variant="ghost" onClick={onClose} />
      </div>
    </Sheet>
  );
}
