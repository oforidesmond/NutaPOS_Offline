/** User-facing label for temporary / one-off sale items. */
export const ONE_OFF_LABEL = 'One-off';

/** Synthetic product id for the aggregated one-off bucket in top-products reports. */
export const ONE_OFF_BUCKET_PRODUCT_ID = '__one_off__';

/** Short suffix for thermal receipt line labels (keeps paper width usable). */
export const ONE_OFF_RECEIPT_SUFFIX = ' (one-off)';

/** Append receipt suffix when the sale line is a one-off product. */
export function labelForReceiptLine(name: string, isTemporaryProduct: boolean): string {
  if (!isTemporaryProduct) return name;
  return `${name}${ONE_OFF_RECEIPT_SUFFIX}`;
}
