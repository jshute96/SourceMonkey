// A button whose label changes keeps the width of its widest label, so
// the controls beside it don't move. See docs/architecture.md, "Nothing
// moves on its own".

// `labels` are all the labels it can have. styles.css lays them out,
// hidden, inside the button (`data-fit-labels`).
export function fitLabels(button: HTMLElement, labels: readonly string[]): void {
  button.dataset.fitLabels = labels.join('\n');
}
