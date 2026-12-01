// The sortablejs module surface this project consumes (T-198, D-398
// reading 1). sortablejs 1.15.7 ships no TypeScript types (the package
// carries no `types` field and no .d.ts — verified against the
// installed package), and the brief rules out a second dependency, so
// the ONE consumer's surface is declared here — every member mirrors
// the installed source (`node_modules/sortablejs/modular/
// sortable.esm.js`, the build `import Sortable from 'sortablejs'`
// resolves), cited per member. Anything beyond this surface is a new
// verified fact and extends the declaration with its citation.
//
// This is the project's contract with the library, not a re-typing of
// it: fields the code never reads stay out on purpose.

declare module 'sortablejs' {
  /** The instance options (sortable.esm.js `defaults`, lines
   *  1059–1109; only the members row-drag.ts sets). */
  export interface SortableOptions {
    /** Prevent reordering inside the list (the default `true`,
     *  line 1066). row-drag.ts runs `false`: the dragged element never
     *  leaves Vue's control (D-398 reading 2). */
    sort?: boolean
    /** The drag-start handle selector inside an item (line 1069). */
    handle?: string
    /** The item selector among the container's children (line
     *  1070). */
    draggable?: string
    /** The classes sortable toggles on the dragged item (lines
     *  1081–1083). */
    ghostClass?: string
    chosenClass?: string
    dragClass?: string
    /** Elements that never start a drag (line 1085); with
     *  `preventOnFilter: false` their native behavior (click, focus)
     *  is untouched — the default `true` would preventDefault them
     *  (line 1086). */
    filter?: string
    preventOnFilter?: boolean
    /** FLIP animation length in ms — the default is already 0
     *  (line 1087); pinned explicitly as the virtualization posture
     *  (no style reads against the absolute-positioned rows). */
    animation?: number
    /** The drag-start handler (the `start` event — dispatched once a
     *  drag actually begins, `sortable.esm.js` ~1421; every event
     *  option rides the `on` + Capitalized-name lookup, line 812). */
    onStart?: (event: SortableEvent) => void
    /** The drop handler (the `end` event, dispatched with
     *  `evt.originalEvent` — line 801). */
    onEnd?: (event: SortableEvent) => void
  }

  /** The `end` event's shape (sortable.esm.js line 801: the dispatched
   *  event object carries `originalEvent`; the item/from/to members
   *  and the indexes are the dispatch payload — lines 793–799:
   *  `evt.item = targetEl || rootEl` with `targetEl: dragEl` defaulted
   *  in `_dispatchEvent`, line 858). */
  export interface SortableEvent {
    /** The dragged element (sortable's `dragEl`). */
    readonly item: HTMLElement
    /** The list the drag started from. */
    readonly from: HTMLElement
    /** The list the drop landed in (the same element as `from` for a
     *  single-list instance). */
    readonly to: HTMLElement
    /** The element's indexes before and after the drop (sortable's
     *  own index bookkeeping — the code never reads them, the
     *  synthetic end events carry them). */
    readonly oldIndex?: number
    readonly newIndex?: number
    /** The original pointer event — the drop coordinates' source
     *  (`clientX`/`clientY`, or `changedTouches[0]` for touch). */
    readonly originalEvent: MouseEvent | TouchEvent
  }

  /** The sortable instance (the default export class; the constructor
   *  guards `el.nodeType === 1`, line 1056, and mounts the instance on
   *  `el[expando]`). */
  export default class Sortable {
    constructor(el: HTMLElement, options?: SortableOptions)
    /** Tears the instance down (unbinds its listeners, line 2148). */
    destroy(): void
  }
}
