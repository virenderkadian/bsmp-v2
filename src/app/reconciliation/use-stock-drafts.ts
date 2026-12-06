"use client";

import { useState, useTransition } from "react";
import { saveStockCells, type StockCell } from "@/app/reconciliation/actions";
import { parseStockQty } from "@/lib/stock-entry-math";

export type StockField = "given" | "returned";
export type StockRef = { vehicleId: string; cycleDate: string; productId: string; field: StockField };

const keyOf = (ref: StockRef) => `${ref.vehicleId}|${ref.cycleDate}|${ref.productId}|${ref.field}`;

// What has been typed but not saved, on any stock form. Only figures that differ from what is
// saved are sent, so a form can never overwrite something that was not touched.
export function useStockDrafts(savedValue: (ref: StockRef) => string) {
  const [drafts, setDrafts] = useState<Map<string, { ref: StockRef; text: string }>>(new Map());
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");

  const valueOf = (ref: StockRef) => drafts.get(keyOf(ref))?.text ?? savedValue(ref);

  const set = (ref: StockRef, text: string) => {
    setError("");
    setDrafts((current) => new Map(current).set(keyOf(ref), { ref, text }));
  };

  // An emptied box goes back to showing what is saved: clearing is not a way to delete.
  const settle = (ref: StockRef) => {
    setDrafts((current) => {
      if (current.get(keyOf(ref))?.text.trim() !== "") return current;
      const next = new Map(current);
      next.delete(keyOf(ref));
      return next;
    });
  };

  const typed = (ref: StockRef): number | null => {
    const draft = drafts.get(keyOf(ref));
    const value = draft ? parseStockQty(draft.text) : null;
    return typeof value === "number" ? value : null;
  };

  const changes: Array<{ ref: StockRef; value: number }> = [];
  let invalid = 0;
  for (const { ref, text } of drafts.values()) {
    const value = parseStockQty(text);
    if (value === "invalid") invalid += 1;
    else if (value !== null) {
      const saved = savedValue(ref);
      if (saved === "" || Number(saved) !== value) changes.push({ ref, value });
    }
  }

  const isChanged = (ref: StockRef) => changes.some((change) => keyOf(change.ref) === keyOf(ref));
  const isInvalid = (ref: StockRef) => parseStockQty(drafts.get(keyOf(ref))?.text ?? "") === "invalid";

  const save = (onSaved: () => void) => {
    if (invalid > 0) {
      setError("Fix the boxes marked in red first.");
      return;
    }
    const cells = new Map<string, StockCell>();
    for (const { ref, value } of changes) {
      const id = `${ref.vehicleId}|${ref.cycleDate}|${ref.productId}`;
      const cell = cells.get(id) ?? { vehicleId: ref.vehicleId, cycleDate: ref.cycleDate, productId: ref.productId };
      cell[ref.field] = value;
      cells.set(id, cell);
    }
    if (cells.size === 0) return;
    startTransition(async () => {
      const result = await saveStockCells([...cells.values()]);
      if (result.status === "success") {
        setDrafts(new Map());
        onSaved();
      } else {
        setError(result.message ?? "Could not save. Please try again.");
      }
    });
  };

  return { valueOf, set, settle, typed, changes, invalid, isChanged, isInvalid, save, pending, error, clear: () => setDrafts(new Map()) };
}
