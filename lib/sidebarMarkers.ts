const SIDEBAR_ROOT =
  '[data-sidebar="panel"], [data-sidebar="sidebar"], [data-sidebar="content"]';
const THREAD_ID_ATTR = "data-sidebar-thread-id";
const WINDOWED_NAV_ATTR = "data-sidebar-windowed-nav";
const MANAGED_ATTR = "data-sidebar-trim-managed";
const HIDDEN_ATTR = "data-sidebar-trim-hidden";
const PLACEHOLDER_HIDDEN_ATTR = "data-sidebar-trim-placeholder-hidden";
const HOVER_ROW = ".bb-sidebar-hover-actions-row";
const REAL_THREAD_LINK = `[${THREAD_ID_ATTR}]`;

// Keep a frame's DOM work finite even when BB mounts a large sidebar subtree.
const ELEMENTS_PER_FRAME = 320;

interface SubtreeWalk {
  walker: TreeWalker;
  next: Element | null;
}

let managedIds: ReadonlySet<string> = new Set();
let hiddenIds: ReadonlySet<string> = new Set();
let delays: ReadonlyMap<string, number> = new Map();
let observer: MutationObserver | null = null;
let frame = 0;
let walks: SubtreeWalk[] = [];
const queuedWalkRoots = new Set<Element>();
const threadTargets = new Set<Element>();
const placeholderTargets = new Set<Element>();

function inSidebar(element: Element): boolean {
  return element.matches(SIDEBAR_ROOT) || element.closest(SIDEBAR_ROOT) !== null;
}

function setMarker(element: Element, attribute: string, enabled: boolean): void {
  if (element.hasAttribute(attribute) === enabled) return;
  if (enabled) element.setAttribute(attribute, "");
  else element.removeAttribute(attribute);
}

function syncMarginDelay(wrapper: Element): void {
  if (!(wrapper instanceof HTMLElement) || !wrapper.matches("[data-sidebar-windowed-item]")) return;
  const idOf = (element: Element | null) => element?.querySelector(REAL_THREAD_LINK)?.getAttribute(THREAD_ID_ATTR) ??
    element?.getAttribute(WINDOWED_NAV_ATTR)?.split(":")[0] ?? null;
  const ownId = idOf(wrapper);
  const next = wrapper.nextElementSibling;
  const nextId = next?.matches("[data-sidebar-windowed-item]") ? idOf(next) : null;
  const id = nextId !== null && hiddenIds.has(nextId) ? nextId : ownId;
  const delay = id !== null ? delays.get(id) : undefined;
  const value = delay === undefined ? "" : `${delay}ms`;
  if (wrapper.style.getPropertyValue("--bb-trim-margin-delay") === value) return;
  if (value) wrapper.style.setProperty("--bb-trim-margin-delay", value);
  else wrapper.style.removeProperty("--bb-trim-margin-delay");
}

function syncThreadLink(link: Element): void {
  const row = link.closest(HOVER_ROW);
  if (row) {
    const id = link.getAttribute(THREAD_ID_ATTR);
    setMarker(row, MANAGED_ATTR, id !== null && managedIds.has(id));
    setMarker(row, HIDDEN_ATTR, id !== null && hiddenIds.has(id));
    if (row instanceof HTMLElement) {
      const delay = id !== null ? delays.get(id) : undefined;
      const value = delay === undefined ? "" : `${delay}ms`;
      const wrapper = row.closest("[data-sidebar-windowed-item]");
      if (wrapper) {
        syncMarginDelay(wrapper);
        if (wrapper.previousElementSibling) syncMarginDelay(wrapper.previousElementSibling);
      }
      for (const target of [row, wrapper]) {
        if (!(target instanceof HTMLElement)) continue;
        if (target.style.getPropertyValue("--bb-trim-delay") !== value) {
          if (value) target.style.setProperty("--bb-trim-delay", value);
          else target.style.removeProperty("--bb-trim-delay");
        }
      }
    }
  }

  // A placeholder can be materialized without BB removing its nav attribute in
  // the same mutation batch. Drop the placeholder marker as soon as real row
  // content appears.
  const placeholder = link.closest(`[${WINDOWED_NAV_ATTR}], [${PLACEHOLDER_HIDDEN_ATTR}]`);
  if (placeholder) syncPlaceholder(placeholder);
}

function syncPlaceholder(placeholder: Element): void {
  syncMarginDelay(placeholder);
  if (placeholder.previousElementSibling) syncMarginDelay(placeholder.previousElementSibling);
  const value = placeholder.getAttribute(WINDOWED_NAV_ATTR);
  const separator = value?.indexOf(":") ?? -1;
  const id = separator > 0 ? value!.slice(0, separator) : null;
  const isEmptyPlaceholder = placeholder.querySelector(REAL_THREAD_LINK) === null;
  setMarker(
    placeholder,
    PLACEHOLDER_HIDDEN_ATTR,
    isEmptyPlaceholder && id !== null && hiddenIds.has(id),
  );
}

function syncElement(element: Element): void {
  if (!inSidebar(element)) return;
  if (element.matches(REAL_THREAD_LINK)) syncThreadLink(element);
  if (element.hasAttribute(WINDOWED_NAV_ATTR) || element.hasAttribute(PLACEHOLDER_HIDDEN_ATTR)) {
    syncPlaceholder(element);
  }
}

function addWalk(root: Element): void {
  if (!inSidebar(root) || queuedWalkRoots.has(root)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  queuedWalkRoots.add(root);
  walks.push({ walker, next: root });
}

function addSubtree(node: Element): void {
  const containingRoot = node.matches(SIDEBAR_ROOT)
    ? node
    : node.closest(SIDEBAR_ROOT);
  if (containingRoot) {
    addWalk(node);
    return;
  }

  // A host subtree can introduce a sidebar root. Search only that new subtree,
  // then walk each discovered sidebar root in later bounded frames.
  if (node.matches(SIDEBAR_ROOT)) addWalk(node);
  for (const root of Array.from(node.querySelectorAll(SIDEBAR_ROOT))) addWalk(root);
}

function hasWork(): boolean {
  return threadTargets.size > 0 || placeholderTargets.size > 0 || walks.length > 0;
}

function schedule(): void {
  if (frame || !hasWork()) return;
  frame = requestAnimationFrame(processFrame);
}

function processFrame(): void {
  frame = 0;
  let budget = ELEMENTS_PER_FRAME;

  while (budget > 0 && threadTargets.size > 0) {
    const target = threadTargets.values().next().value as Element | undefined;
    if (!target) break;
    threadTargets.delete(target);
    if (inSidebar(target)) syncThreadLink(target);
    budget -= 1;
  }

  while (budget > 0 && placeholderTargets.size > 0) {
    const target = placeholderTargets.values().next().value as Element | undefined;
    if (!target) break;
    placeholderTargets.delete(target);
    if (inSidebar(target)) syncPlaceholder(target);
    budget -= 1;
  }

  while (budget > 0 && walks.length > 0) {
    const walk = walks[0];
    const element = walk.next;
    if (!element) {
      queuedWalkRoots.delete(walk.walker.root as Element);
      walks.shift();
      continue;
    }

    syncElement(element);
    walk.next = walk.walker.nextNode() as Element | null;
    budget -= 1;
  }

  if (hasWork()) schedule();
}

function startObserver(): void {
  if (observer || !document.body) return;
  observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        const target = record.target;
        if (target instanceof Element && inSidebar(target)) {
          if (record.attributeName === THREAD_ID_ATTR) threadTargets.add(target);
          else if (record.attributeName === WINDOWED_NAV_ATTR) placeholderTargets.add(target);
        }
        continue;
      }

      for (const node of Array.from(record.addedNodes)) {
        if (node instanceof Element) addSubtree(node);
      }
    }
    schedule();
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: [THREAD_ID_ATTR, WINDOWED_NAV_ATTR],
  });
}

function queueExistingSidebarRoots(): void {
  if (!document.body) return;
  const roots = Array.from(document.body.querySelectorAll(SIDEBAR_ROOT));
  for (const root of roots) {
    if (root.parentElement?.closest(SIDEBAR_ROOT)) continue;
    addWalk(root);
  }
}

/** Apply sidebar row markers for the current managed and hidden thread ids. */
export function syncSidebarMarkers(
  nextManagedIds: ReadonlySet<string>,
  nextHiddenIds: ReadonlySet<string>,
  nextDelays: ReadonlyMap<string, number> = new Map(),
): void {
  const sameIds = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
    a.size === b.size && Array.from(a).every((id) => b.has(id));
  const changed = observer === null || !sameIds(managedIds, nextManagedIds) ||
    !sameIds(hiddenIds, nextHiddenIds) || delays.size !== nextDelays.size ||
    Array.from(delays).some(([id, delay]) => nextDelays.get(id) !== delay);
  managedIds = nextManagedIds;
  hiddenIds = nextHiddenIds;
  delays = nextDelays;
  startObserver();
  if (changed) {
    // Restart partial walks: earlier rows may have used the prior decision.
    // Identical inventories need no re-scan; the observer handles new DOM.
    walks = [];
    queuedWalkRoots.clear();
    queueExistingSidebarRoots();
  }
  schedule();
}

/** Stop observing and remove every marker owned by this module. */
export function clearSidebarMarkers(): void {
  observer?.disconnect();
  observer = null;
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  walks = [];
  queuedWalkRoots.clear();
  threadTargets.clear();
  placeholderTargets.clear();
  managedIds = new Set();
  hiddenIds = new Set();
  delays = new Map();

  if (!document.body) return;
  for (const element of Array.from(document.body.querySelectorAll(`${HOVER_ROW},[data-sidebar-windowed-item]`))) {
    if (element instanceof HTMLElement) {
      element.style.removeProperty("--bb-trim-delay");
      element.style.removeProperty("--bb-trim-margin-delay");
    }
  }
  for (const attribute of [MANAGED_ATTR, HIDDEN_ATTR, PLACEHOLDER_HIDDEN_ATTR]) {
    for (const element of Array.from(document.body.querySelectorAll(`[${attribute}]`))) {
      element.removeAttribute(attribute);
      if (element instanceof HTMLElement) {
        element.style.removeProperty("--bb-trim-delay");
        element.style.removeProperty("--bb-trim-margin-delay");
      }
    }
  }
}
