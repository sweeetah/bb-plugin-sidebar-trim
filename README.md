# Sidebar Trim

Keeps the BB sidebar from turning into a thrift store of old chats — without archiving anything.

## Behavior

- Shows the **3 latest** threads under each project (By project sidebar)
- Shows the **24 latest** threads in the general Threads list
- Always keeps pinned threads, the active thread, and threads that need attention
- Expand control shows older threads when a group is over the limit

Limits are configurable in the plugin settings.

## Auto-collapse with the right panel

Opening the right panel collapses the left sidebar, and closing it brings the
sidebar back — the two panels stop fighting over the same width.

- Only the *transition* acts, so launching with both open leaves them alone
- Reopen the sidebar by hand and Trim drops its claim: it will not close it
  again, and will not auto-restore it later
- Desktop only — the mobile drawer overlays rather than reserving width
- Toggle it off with **Collapse sidebar when the right panel opens** in the
  plugin settings

## How it works

Desktop and phone retain BB's native list and expand chevrons. Mounted rows
receive markers and share a fixed stylesheet to collapse older rows with `max-height`/`opacity`. Empty hidden placeholders
use `display:none` so the virtualizer does not realize them.

Keeping the native list means project grouping, nested threads, hover actions
and drag-reorder stay BB's on every surface.

### Surviving BB's re-renders

Trim puts its own buttons inside DOM that BB owns, so it assumes BB can throw
them away at any moment and never anchors anything to a host element:

- **The click listener lives on `document`, in the capture phase.** It used to
  live on the sidebar root — a node BB replaces (it does so when it swaps the
  desktop panel for the mobile drawer, and since 0.43.4 the thread list is a
  lazily-loaded plugin, so that subtree is remounted in more situations). The
  chevrons were re-injected into the new element while the listener stayed on
  the old, detached one: buttons present, correctly labelled, and dead. Capture
  phase also means BB never sees the click, so the section does not collapse or
  start a rename underneath it.
- **The chevrons are re-checked, not assumed.** A render-time integrity pass
  compares the live button count against the number of expandable groups and
  re-injects on a mismatch, and the same check runs (throttled) when the
  pointer enters the sidebar, so a quiet page still heals before the user can
  reach for a button. Structural header changes also trigger one repair per
  frame, so phones recover controls without a hover. Row and chat-text changes
  do not trigger this check.

Leave **Settings → Appearance → Sidebar thread list** on **Built-in** — Trim
works as an overlay and does not replace the list.

Auto-collapse watches the DOM rather than BB internals: the right panel's
toggle reports `aria-label="Hide right panel"` when open, and the sidebar's own
`[data-sidebar="trigger"]` carries `aria-expanded`. Trim clicks that real
trigger instead of writing the `bb.sidebar.open` value itself, so BB stays the
single source of truth and its open/close transition still plays. See
`lib/autoCollapse.ts`.

## Mobile performance

The shared stylesheet stays below 3 KB regardless
of thread inventory. A filtered observer marks mounted sidebar rows and empty
placeholders in bounded batches. Inventory changes update markers without
rewriting CSS or restarting expand/collapse transitions. Reduced motion remains
instant. Cleanup removes the observer, pending frames and markers.

Desktop stagger delays remain on the individual mounted rows.

The prior joined per-thread selectors reached 371 KB with this account's
history and caused multi-second layout stalls on Agent Board and other routes.

Regression check: `node test/compact-markers.test.mjs` (requires `typescript`
and `jsdom`, available in this workspace or the sibling Agent Board checkout).
It covers recycled IDs, late materialization, cleanup, motion preference and
fixed CSS size with 10,000 managed threads.
