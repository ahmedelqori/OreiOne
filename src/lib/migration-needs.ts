// What a move needs from the data. Marketing Cloud Next has no lists, prospect fields or data extensions of its
// own: a segment reads model objects joined to the Unified Individual, a message and a decision read the data graph,
// a flow can also read Salesforce. Each source of a move gives a list of these.

/** What it's for, hence where it has to be. */
export type NeedFor = 'audience' | 'text' | 'decision' | 'flow';

export interface Need {
  /** Stable: the source's object and field, in small letters. */
  key: string;
  label: string;
  /** As the source calls it: "Prospect" and "budget", or a data extension and its column. */
  from: { object: string; field: string; type?: string };
  /** `asset`: assetKey of the thing in the plan. */
  uses: { asset: string; how: NeedFor }[];
  /** Salesforce fields known to hold the same value. */
  crm: { object: string; field: string }[];
}
