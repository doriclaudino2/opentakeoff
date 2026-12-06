// Area merge proposals: an agent proposes "trim" or "union" for floor areas. Nothing changes
// until the estimator accepts it in the canvas. The accept is one swap: the target (and,
// for union, the other areas) are replaced by the proposed pieces, one undo step.
export type AreaMergeKind = "trim" | "union";

export interface AreaMergePiece {
  verts_norm: [number, number][];
  computed: { area_sf: number; perimeter_lf: number };
}

export interface AreaMergeProposal {
  id: string;
  kind: AreaMergeKind;
  sheet_id: string;
  condition_id: string;
  target_id: string;
  other_ids: string[];   // empty for trim; the earlier areas taken into a union
  pieces: AreaMergePiece[];
  overlap_sf: number;
  rationale: string;
  proposed_at: string;
}

const isRing = (r: unknown): r is [number, number][] =>
  Array.isArray(r) && r.length >= 3 && r.every((v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n)));

/** Keep only well-formed proposals, so a damaged file cannot break the canvas. */
export function sanitizeAreaMerges(raw: unknown): AreaMergeProposal[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((p: any) =>
    p && typeof p === "object" && typeof p.id === "string"
    && (p.kind === "trim" || p.kind === "union")
    && typeof p.target_id === "string" && typeof p.sheet_id === "string" && typeof p.condition_id === "string"
    && Array.isArray(p.other_ids) && Array.isArray(p.pieces) && p.pieces.length > 0
    && p.pieces.every((pc: any) => pc && isRing(pc.verts_norm) && pc.computed && Number.isFinite(pc.computed.area_sf)),
  ) as AreaMergeProposal[];
}

/**
 * The swap that accepting a proposal makes: which shapes leave and which pieces come in.
 * Null when the target (or, for union, an other area) is gone, so nothing is guessed.
 */
export function areaMergeSwap(shapes: any[], p: AreaMergeProposal): { ids: string[]; pieces: any[] } | null {
  const target = shapes.find((s) => s.id === p.target_id);
  if (!target) return null;
  const ids = p.kind === "union" ? [p.target_id, ...p.other_ids] : [p.target_id];
  if (ids.some((id) => !shapes.find((s) => s.id === id))) return null;
  const { id: _id, created_at: _at, verts_norm_holes: _holes, curved: _curved, ...rest } = target;
  const pieces = p.pieces.map((pc) => ({
    ...rest,
    verts_norm: pc.verts_norm.map(([x, y]) => [x, y]),
    computed: { area_sf: pc.computed.area_sf, perimeter_lf: pc.computed.perimeter_lf },
    origin: p.kind === "union" ? { method: "manual" } : target.origin,
  }));
  return { ids, pieces };
}
