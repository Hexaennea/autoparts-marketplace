/**
 * Phones show portal tables as stacked cards (see `.table` in components.css): every cell sits on
 * its own line with its column name beside it. CSS can't read the header text, so this copies each
 * `<th>` label onto the matching `<td data-label>`. One observer covers every table, including rows
 * that React adds or re-renders later, so individual tables need no changes.
 */
function labelTable(table: HTMLTableElement) {
  const heads = table.tHead?.rows[0]?.cells;
  if (!heads) return;
  const labels = Array.from(heads, (th) => th.textContent?.trim() ?? "");
  for (const body of Array.from(table.tBodies)) {
    for (const row of Array.from(body.rows)) {
      let col = 0;
      for (const cell of Array.from(row.cells)) {
        const label = labels[col] ?? "";
        if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
        col += cell.colSpan || 1;
      }
    }
  }
}

export function stackTablesOnPhones() {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
  let queued = false;
  const run = () => {
    queued = false;
    document.querySelectorAll<HTMLTableElement>("table.table:not(.skel-table)").forEach(labelTable);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true });
  schedule();
}
