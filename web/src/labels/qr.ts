import { encode } from "uqr";

export interface QrMatrix {
  /** Modules per side, without quiet zone. */
  n: number;
  version: number;
  /** cells[row][col], true is dark. */
  cells: boolean[][];
}

/** Error correction is a trade: low keeps the code small enough for narrow tape, medium survives a scuffed sticker. */
export function qrMatrix(text: string, ecc: "L" | "M" = "M"): QrMatrix {
  const r = encode(text, { ecc, border: 0, boostEcc: false });
  return { n: r.size, version: r.version, cells: r.data };
}
