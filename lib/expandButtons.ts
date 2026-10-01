import type { TrimGroupKey } from "./trim";
import {
  BUTTON_ATTR,
  PROJECT_ITEM,
  findActionsHost,
  findThreadsScopes,
} from "./dom";

function chevronSvg(): string {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>`;
}

export function expandFingerprint(
  expandableGroups: Map<TrimGroupKey, number>,
  expandedGroups: ReadonlySet<TrimGroupKey>,
): string {
  const expandParts = [...expandableGroups.entries()]
    .map(([key, count]) => `${key}:${count}`)
    .sort();
  const openParts = [...expandedGroups].sort();
  return `${expandParts.join("|")}#${openParts.join("|")}`;
}

function upsertExpandButton(options: {
  scope: HTMLElement;
  key: TrimGroupKey;
  overflow: number;
  isExpanded: boolean;
  seen: Set<HTMLButtonElement>;
}): void {
  const { scope, key, overflow, isExpanded, seen } = options;
  const actions = findActionsHost(scope);

  if (overflow === 0 && !isExpanded) {
    for (const node of Array.from(
      scope.querySelectorAll(`button[${BUTTON_ATTR}]`),
    )) {
      node.remove();
    }
    return;
  }

  if (!actions) return;

  let button = actions.querySelector<HTMLButtonElement>(
    `button[${BUTTON_ATTR}]`,
  );
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.setAttribute(BUTTON_ATTR, "true");
    button.dataset.open = isExpanded ? "true" : "false";
    button.innerHTML = chevronSvg();
    actions.insertBefore(button, actions.firstChild);
  }

  const label = isExpanded
    ? key === "threads"
      ? "Show fewer threads"
      : "Show fewer project threads"
    : key === "threads"
      ? `Show ${overflow} older threads`
      : `Show ${overflow} older project threads`;

  if (button.dataset.groupKey !== key) button.dataset.groupKey = key;
  const openValue = isExpanded ? "true" : "false";
  if (button.dataset.open !== openValue) button.dataset.open = openValue;
  if (button.getAttribute("aria-label") !== label) {
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  if (!button.querySelector("svg")) button.innerHTML = chevronSvg();
  seen.add(button);
}

export function syncExpandButtons(options: {
  root: HTMLElement;
  expandableGroups: Map<TrimGroupKey, number>;
  expandedGroups: ReadonlySet<TrimGroupKey>;
}): void {
  const { root, expandableGroups, expandedGroups } = options;
  const seen = new Set<HTMLButtonElement>();

  for (const project of Array.from(root.querySelectorAll(PROJECT_ITEM))) {
    if (!(project instanceof HTMLElement)) continue;
    const projectId = project.getAttribute("data-sidebar-project-id");
    if (!projectId || projectId === "proj_personal") continue;
    const key = `project:${projectId}` as TrimGroupKey;
    upsertExpandButton({
      scope: project,
      key,
      overflow: expandableGroups.get(key) ?? 0,
      isExpanded: expandedGroups.has(key),
      seen,
    });
  }

  for (const section of findThreadsScopes(root)) {
    upsertExpandButton({
      scope: section,
      key: "threads",
      overflow: expandableGroups.get("threads") ?? 0,
      isExpanded: expandedGroups.has("threads"),
      seen,
    });
  }

  for (const stale of Array.from(
    root.querySelectorAll(`button[${BUTTON_ATTR}]`),
  )) {
    if (stale instanceof HTMLButtonElement && !seen.has(stale)) stale.remove();
  }
}

export function clearExpandButtons(root: ParentNode): void {
  for (const el of Array.from(root.querySelectorAll(`button[${BUTTON_ATTR}]`))) {
    el.remove();
  }
}

/** How many of our chevrons are live in the document right now. */
export function countExpandButtons(scope: ParentNode = document): number {
  return scope.querySelectorAll(`button[${BUTTON_ATTR}]`).length;
}

/**
 * One delegated click listener, bound to `document` in the CAPTURE phase.
 *
 * It used to bind to the sidebar root, which is a node BB owns and BB is free
 * to throw away. That is exactly what broke the chevrons in 0.43.4: the host
 * replaced the `[data-sidebar="sidebar"]` element, `syncExpandButtons` happily
 * re-injected the chevrons into the *new* element, and the listener stayed
 * behind on the old, detached one. Buttons present, correctly labelled,
 * completely dead — and nothing in the plugin noticed, because the chevrons
 * themselves looked fine. Measured: replacing that element (BB does it when it
 * swaps the desktop panel for the mobile drawer, and 0.43.4 moved the whole
 * thread list into a lazily-loaded plugin, so the subtree is remounted in more
 * situations than before) took a working expand from "4 rows -> 19 rows" to
 * "4 rows -> 4 rows", with the click event never reaching the handler.
 *
 * `document` is the one node in the page that BB cannot replace, so binding
 * here needs no rebinding, no MutationObserver, and no knowledge of how the
 * host reshuffles its own DOM. It is strictly less machinery than the version
 * that broke.
 *
 * Capture phase rather than bubble for the same reason the old code called
 * `stopPropagation` at the sidebar root: BB's section header is itself
 * clickable (collapse the section, and since 0.43.4 double-click to rename),
 * and React's own listener sits on a container between our button and the
 * document. Capturing at the top means we decide first and the host never sees
 * the event at all, instead of racing it.
 */
export function mountExpandDelegation(
  onToggle: (key: TrimGroupKey) => void,
): () => void {
  const ours = (event: Event): HTMLButtonElement | null => {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    return target.closest<HTMLButtonElement>(`button[${BUTTON_ATTR}]`);
  };

  const onClick = (event: MouseEvent) => {
    const button = ours(event);
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const group = button.dataset.groupKey as TrimGroupKey | undefined;
    if (!group) return;
    const nextOpen = button.dataset.open !== "true";
    button.dataset.open = nextOpen ? "true" : "false";
    onToggle(group);
  };

  /**
   * A host `pointerdown` handler that calls `preventDefault()` — to start a
   * drag-reorder, say — suppresses the click that would have followed, which
   * is a second, quieter way for this button to go dead. Claiming pointerdown
   * for our own chevrons (propagation only, never `preventDefault`, so focus
   * still behaves) keeps the click ours to receive.
   */
  const onPointerDown = (event: Event) => {
    if (ours(event)) event.stopPropagation();
  };

  document.addEventListener("click", onClick, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  return () => {
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("pointerdown", onPointerDown, true);
  };
}
