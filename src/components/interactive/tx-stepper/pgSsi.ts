/**
 * PostgreSQL Serializable Snapshot Isolation (README-SSI): SIREAD locks
 * record reads, a write over another transaction's SIREAD lock adds an rw
 * edge reader -> writer, and a pivot (rw in and rw out) whose T_out
 * committed first is rolled back.
 */
import { commitTickOf, isRolledBack, type TxTable } from "./mvcc";
import type { Key, Row, Siread } from "./txTypes";
import { compareValues } from "./txValues";

export type RwEdge = { readonly from: string; readonly to: string };

export type SsiTxTable = Readonly<
  Record<
    string,
    {
      readonly status: TxTable[string]["status"];
      readonly commitTick: number | null;
      readonly snapshotTick: number | null;
    }
  >
>;

export function hasEdge(edges: readonly RwEdge[], from: string, to: string) {
  return edges.some(edge => edge.from === from && edge.to === to);
}

export function withEdge(
  edges: readonly RwEdge[],
  from: string,
  to: string
): readonly RwEdge[] {
  if (from === to || hasEdge(edges, from, to)) return edges;
  return [...edges, { from, to }];
}

/** Whether `siread` covers a row with key `key` and any of `values`. */
export function sireadCovers(
  siread: Siread,
  table: string,
  key: Key,
  values: readonly Row[]
): boolean {
  if (siread.table !== table) return false;
  const { target } = siread;
  switch (target.kind) {
    case "table":
      return true;
    case "row":
      return compareValues(target.key, key) === 0;
    case "range":
      return values.some(row => {
        const value = row[target.column] ?? null;
        return (
          compareValues(value, target.from) >= 0 &&
          compareValues(value, target.to) <= 0
        );
      });
  }
}

/**
 * Reader and writer ran at the same time: the reader has not finished, or it
 * committed after the writer took its snapshot. SIREAD locks of a committed
 * transaction stay until such overlapping transactions end.
 */
export function overlaps(
  reader: string,
  writer: string,
  txs: SsiTxTable
): boolean {
  const readerTx = txs[reader];
  const writerTx = txs[writer];
  if (!readerTx || !writerTx || isRolledBack(reader, txs)) return false;
  if (readerTx.status !== "committed") return true;
  const snapshot = writerTx.snapshotTick ?? Number.POSITIVE_INFINITY;
  return commitTickOf(reader, txs) > snapshot;
}

/**
 * `pivot` has an rw edge in from T_in and out to T_out, T_out committed,
 * and T_out committed no later than T_in (T_in may still run).
 */
export function isDangerousPivot(
  pivot: string,
  edges: readonly RwEdge[],
  txs: SsiTxTable
): boolean {
  const live = (id: string) => !isRolledBack(id, txs);
  const ins = edges.filter(edge => edge.to === pivot && live(edge.from));
  const outs = edges.filter(
    edge => edge.from === pivot && txs[edge.to]?.status === "committed"
  );
  return outs.some(out =>
    ins.some(edge => {
      const tIn = txs[edge.from];
      if (tIn?.status !== "committed") return true;
      return commitTickOf(out.to, txs) <= commitTickOf(edge.from, txs);
    })
  );
}
