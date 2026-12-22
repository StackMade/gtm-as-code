/** Provider-agnostic resource model — no Google API shapes belong in this file. */
export interface Resource {
  id: string;
  type: string;
  provider: string;
  desiredState: unknown;
}

export type Change =
  | { operation: 'create'; resource: Resource }
  /** `movedFrom`: the old id, when a `moved:` entry renames this resource. */
  | { operation: 'update'; before: Resource; after: Resource; movedFrom?: string }
  | { operation: 'delete'; resource: Resource };
