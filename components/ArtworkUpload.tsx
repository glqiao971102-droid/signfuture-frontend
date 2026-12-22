"use client";

/**
 * Plain "Upload your Artwork" file input for the Mounting / Acrylic Sheet product
 * components. Previously this gated the upload behind a required "Artwork Quantity"
 * selector (1–100), but that per-artwork count was redundant with each product's own
 * Quantity stepper, so it was removed — the file input now shows directly.
 */
export default function ArtworkUpload({
  fileName,
  onFile,
  accept = ".ai,.pdf,.jpg,.jpeg,.png,.zip",
}: {
  fileName: string;
  onFile: (f: File | null) => void;
  accept?: string;
}) {
  return (
    <label className="xprod-artwork">
      <span>Upload your Artwork</span>
      <input type="file" accept={accept} onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
      {fileName && <span className="xprod-artwork-name">✓ {fileName}</span>}
    </label>
  );
}
