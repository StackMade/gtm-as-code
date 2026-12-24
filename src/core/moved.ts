import type { MoveDef } from '../config/schema.js';
import type { Resource } from './resource.js';

/** `${type}:${newId}` -> the old id, for every `moved:` entry that matched a live resource. */
export type MovedFrom = Map<string, string>;

/**
 * Gives a listed live resource its new id when a `moved:` entry names it, and records the old one
 * in `movedFrom`. Run on each listing before anything is keyed by logical id, so GTM ids, GA4 names
 * and trigger or folder references all use the new id from then on.
 */
export function relabelMoved(resources: Resource[], moves: readonly MoveDef[] | undefined, movedFrom: MovedFrom): Resource[] {
  if (!moves?.length) return resources;
  const live = new Set(resources.map((resource) => `${resource.type}:${resource.id}`));
  return resources.map((resource) => {
    const move = moves.find((m) => m.kind === resource.type && m.from === resource.id);
    if (!move) return resource;
    if (live.has(`${move.kind}:${move.to}`)) {
      throw new Error(
        `moved: ${move.kind} "${move.from}" and "${move.to}" both exist live, so there is nothing to rename. ` +
          'Remove this entry, and delete whichever of the two you no longer want.',
      );
    }
    movedFrom.set(`${move.kind}:${move.to}`, move.from);
    return { ...resource, id: move.to };
  });
}

/** `to` must be declared and `from` gone, checked against the compiled resources, events included. */
export function checkMovedTargets(moves: readonly MoveDef[] | undefined, desired: Resource[]): void {
  const declared = new Set(desired.map((resource) => `${resource.type}:${resource.id}`));
  for (const move of moves ?? []) {
    if (!declared.has(`${move.kind}:${move.to}`)) {
      throw new Error(`moved: ${move.kind} "${move.to}" is not declared in the config. A rename needs the new name declared.`);
    }
    if (declared.has(`${move.kind}:${move.from}`)) {
      throw new Error(`moved: ${move.kind} "${move.from}" is still declared in the config. Remove it, or drop this entry.`);
    }
  }
}
